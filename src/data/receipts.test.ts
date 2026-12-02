import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'
import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it } from 'vitest'
import { createUploads, RECEIPT_COULD_NOT_ADD, type ReceiptPlace } from '../lib/photos/uploads'
import { NOT_ATTACHED, onExpense, onPurchase, receiptPaths, whereToAdd, type ReceiptHome } from '../lib/receipts/receipts'
import {
  DataError,
  downloadMyPhoto,
  loadAll,
  putReceiptWhereMeant,
  RECEIPT_CHANGED_ELSEWHERE,
  RECEIPT_CHANGED_UNREAD,
  RECEIPT_COLUMNS,
  RECEIPT_NOT_STORED,
  RECEIPT_ONE_HOME,
  RECEIPT_RECORD_GONE,
  RECEIPT_TOO_LARGE,
  receiptFromRow,
  receiptMoveDone,
  receiptNotPutOn,
  receiptRecordMissing,
  RECEIPTS_NOT_READY,
  RECEIPTS_PER_WRITE,
  receiptsWithoutExpense,
  receiptsWithoutPurchase,
  removeReceiptRecord,
  saveReceipt,
  sendReceiptMove,
  settleReceipts,
  withReceipt,
  withReceiptsMoved,
  type ReadyPicture,
} from './inventory'
import type { Db, Receipt } from './types'

/**
 * Pictures of receipts, as the data layer handles them: reading them, what memory does when
 * a purchase or an expense is removed, adding one so that it is never added twice and never
 * lost, and putting them on a purchase or taking them off "only where the row still is what
 * this device saw". Greg's real database and storage are never touched.
 */

const receipt = (id: string, more: Partial<Receipt> = {}): Receipt => ({
  id,
  purchase_id: null,
  expense_id: null,
  path: `u-1/receipts/${id}.jpg`,
  thumb_path: `u-1/receipts/${id}_t.jpg`,
  width: 800,
  height: 2400,
  bytes: 600000,
  created_at: '2026-12-01T12:00:00Z',
  ...more,
})

/** Where each receipt is, by id: the purchase, the expense, or "-". */
const where = (receipts: Array<Pick<Receipt, 'id' | 'purchase_id' | 'expense_id'>>) =>
  Object.fromEntries([...receipts].sort((a, b) => a.id.localeCompare(b.id)).map((item) => [item.id, item.purchase_id ?? item.expense_id ?? '-']))

const said = async (work: Promise<unknown>): Promise<string> => {
  try {
    await work
  } catch (problem) {
    expect(problem).toBeInstanceOf(DataError)
    return (problem as Error).message
  }
  throw new Error('it did not fail')
}

// ---------------------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------------------

type Answer = { data?: unknown[]; error?: { code: string; message: string } }

/** A stand-in for the database connection: answers each table's read from the list given, and notes what was asked. */
function fakeReads(tables: Record<string, Answer>) {
  const asked: Array<{ table: string; columns: string; order: string[] }> = []
  const client = {
    from: (table: string) => ({
      select: (columns: string) => {
        const order: string[] = []
        const query = {
          order: (column: string) => {
            order.push(column)
            return query
          },
          range: async (from: number, to: number) => {
            if (from === 0) asked.push({ table, columns, order })
            const answer = tables[table] ?? { data: [] }
            return answer.error ? { data: null, error: answer.error } : { data: (answer.data ?? []).slice(from, to + 1), error: null }
          },
        }
        return query
      },
    }),
  }
  return { client: client as unknown as SupabaseClient, asked }
}

describe('loadAll: receipt pictures', () => {
  it('names exactly the columns the app holds, and reads them in a fixed order', async () => {
    const { client, asked } = fakeReads({})
    await loadAll(client)
    expect(asked.find((read) => read.table === 'receipts')).toEqual({ table: 'receipts', columns: 'id, purchase_id, expense_id, path, thumb_path, width, height, bytes, created_at', order: ['id'] })
    expect(RECEIPT_COLUMNS).toBe('id, purchase_id, expense_id, path, thumb_path, width, height, bytes, created_at')
  })

  it('puts the rows in memory, with sizes as numbers even when the database sends text', async () => {
    const row = { ...receipt('r-1', { purchase_id: 'p-1' }), width: '800', height: '2400', bytes: '612345' }
    const { client } = fakeReads({ receipts: { data: [row] }, purchases: { data: [{ id: 'p-1' }] } })
    const db = await loadAll(client)
    expect(db.receipts).toEqual([receipt('r-1', { purchase_id: 'p-1', bytes: 612345 })])
  })

  it('still opens, with no receipts, when the app is published before the table exists', async () => {
    for (const error of [
      { code: 'PGRST205', message: "Could not find the table 'public.receipts' in the schema cache" },
      { code: '42P01', message: 'relation "public.receipts" does not exist' },
    ]) {
      const { client } = fakeReads({ receipts: { error }, purchases: { data: [{ id: 'p-1' }] } })
      const db = await loadAll(client)
      expect(db.receipts).toEqual([])
      expect(db.purchases).toHaveLength(1)
    }
  })

  it('does not hide any other problem reading them', async () => {
    const { client } = fakeReads({ receipts: { error: { code: '42501', message: 'permission denied for table receipts' } } })
    await expect(loadAll(client)).rejects.toThrow(/The database refused this/)
  })

  it('a receipt whose purchase or expense is not in memory is held the way the database leaves it when one is removed: on nothing', async () => {
    const { client } = fakeReads({
      receipts: { data: [receipt('r-kept', { purchase_id: 'p-1' }), receipt('r-lost-purchase', { purchase_id: 'p-gone' }), receipt('r-lost-expense', { expense_id: 'e-gone' }), receipt('r-expense', { expense_id: 'e-1' })] },
      purchases: { data: [{ id: 'p-1' }] },
      expenses: { data: [{ id: 'e-1' }] },
    })
    expect(where((await loadAll(client)).receipts)).toEqual({ 'r-kept': 'p-1', 'r-lost-purchase': '-', 'r-lost-expense': '-', 'r-expense': 'e-1' })
  })
})

describe('memory follows the database', () => {
  const held = [receipt('a', { purchase_id: 'p-1' }), receipt('b', { purchase_id: 'p-2' }), receipt('c', { expense_id: 'e-1' }), receipt('d')]

  it('reads a row with its sizes as numbers; a size that is missing counts as nothing, a pixel size that is missing stays unknown', () => {
    expect(receiptFromRow({ ...receipt('a'), width: null, height: null, bytes: null as unknown as number })).toMatchObject({ width: null, height: null, bytes: 0 })
  })

  it('settles receipts whose record is gone, and hands the others back as the very same objects', () => {
    const settled = settleReceipts(held, [{ id: 'p-1' }], [{ id: 'e-1' }])
    expect(where(settled)).toEqual({ a: 'p-1', b: '-', c: 'e-1', d: '-' })
    expect(settled[0]).toBe(held[0])
    expect(settled[2]).toBe(held[2])
    expect(settled[3]).toBe(held[3])
    // The list handed in is never changed.
    expect(held[1].purchase_id).toBe('p-2')
  })

  it('a purchase removed: its receipt pictures are KEPT, on nothing', () => {
    const after = receiptsWithoutPurchase(held, 'p-1')
    expect(after).toHaveLength(4)
    expect(where(after)).toEqual({ a: '-', b: 'p-2', c: 'e-1', d: '-' })
    expect(after[1]).toBe(held[1])
  })

  it('an expense removed: its receipt pictures are KEPT, on nothing', () => {
    const after = receiptsWithoutExpense(held, 'e-1')
    expect(after).toHaveLength(4)
    expect(where(after)).toEqual({ a: 'p-1', b: 'p-2', c: '-', d: '-' })
    // A purchase with that id is another thing altogether.
    expect(where(receiptsWithoutExpense(held, 'p-1'))).toEqual({ a: 'p-1', b: 'p-2', c: 'e-1', d: '-' })
  })

  it('a receipt just saved joins the end; saved again (a retry) it takes its own place, never a second one', () => {
    const fresh = receipt('e', { purchase_id: 'p-1' })
    expect(withReceipt(held, fresh).map((item) => item.id)).toEqual(['a', 'b', 'c', 'd', 'e'])
    const again = withReceipt(withReceipt(held, fresh), { ...fresh, bytes: 1 })
    expect(again.map((item) => item.id)).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(again[4].bytes).toBe(1)
  })

  it('a receipt the database put on a purchase this device does not hold yet (the read after that purchase’s save failed) stays under "not attached" in memory, instead of showing nowhere', () => {
    // What the store's `moved` does: move in memory, then settle against the records memory holds.
    const moved = withReceiptsMoved(held, ['d'], onPurchase('not-in-memory'))
    expect(where(moved).d).toBe('not-in-memory')
    const behind = settleReceipts(moved, [{ id: 'p-1' }, { id: 'p-2' }], [{ id: 'e-1' }])
    expect(behind.find((item) => item.id === 'd')).toMatchObject({ purchase_id: null, expense_id: null })
    // The same for an expense, and every other receipt is the very same object as before.
    expect(settleReceipts(withReceiptsMoved(held, ['d'], onExpense('not-in-memory')), [{ id: 'p-1' }, { id: 'p-2' }], [{ id: 'e-1' }]).find((item) => item.id === 'd')).toMatchObject({ purchase_id: null, expense_id: null })
    expect(behind[0]).toBe(held[0])
    // Once the purchase is in memory (the next read), the receipt is on it.
    const caughtUp = settleReceipts(moved, [{ id: 'p-1' }, { id: 'p-2' }, { id: 'not-in-memory' }], [{ id: 'e-1' }])
    expect(caughtUp.find((item) => item.id === 'd')).toMatchObject({ purchase_id: 'not-in-memory', expense_id: null })
    expect(caughtUp[3]).toBe(moved[3])
  })

  it('moves in memory exactly the receipts the database says it moved', () => {
    const after = withReceiptsMoved(held, ['d', 'c', 'not-held'], onPurchase('p-9'))
    expect(where(after)).toEqual({ a: 'p-1', b: 'p-2', c: 'p-9', d: 'p-9' })
    expect(after[2]).toMatchObject({ purchase_id: 'p-9', expense_id: null })
    expect(after[0]).toBe(held[0])
    expect(where(withReceiptsMoved(held, ['a'], NOT_ATTACHED))).toEqual({ a: '-', b: 'p-2', c: 'e-1', d: '-' })
    expect(where(withReceiptsMoved(held, ['a'], onExpense('e-7')))).toEqual({ a: 'e-7', b: 'p-2', c: 'e-1', d: '-' })
  })
})

// ---------------------------------------------------------------------------------------
// A stand-in for the database table and the private file storage
// ---------------------------------------------------------------------------------------

type Problem = { code?: string; message?: string; status?: number; statusCode?: string }
type Row = Record<string, unknown>

const picture = (full: number, thumb: number): ReadyPicture => ({ full: new Blob([new Uint8Array(full)], { type: 'image/jpeg' }), thumb: new Blob([new Uint8Array(thumb)], { type: 'image/jpeg' }), width: 800, height: 2400 })
const LOST: Problem = { message: 'TypeError: Load failed' }
const DUPLICATE_FILE = { statusCode: '409', error: 'Duplicate', message: 'The resource already exists', status: 400 }
const NOT_YOURS: Problem = { code: '42501', message: 'new row violates row-level security policy for table "receipts"' }

/**
 * It keeps the receipt records and the files, and follows the real table's rules: an id is
 * taken once, a receipt is never on a purchase and an expense at once, and a receipt can
 * only name a purchase or an expense that exists (and is his): otherwise the write is
 * refused the way the real policy refuses it. A change or a removal touches only the rows
 * that match EVERY condition sent with it, and answers with the rows it touched. It can be
 * out of reach (nothing lands), lose an answer (the write lands, the reply does not), or
 * turn a request away.
 */
function fakeBackend(start: { rows?: Row[]; files?: string[]; purchases?: string[]; expenses?: string[] } = {}) {
  const rows: Row[] = structuredClone(start.rows ?? [])
  const files = new Map<string, Blob>((start.files ?? []).map((path) => [path, new Blob(['x'])]))
  const purchases = new Set(start.purchases ?? [])
  const expenses = new Set(start.expenses ?? [])
  /** Every request sent, in order: "upload <path>", "insert", "read", "remove <paths>", "update …", "delete …". */
  const sent: string[] = []
  const uploads: Array<{ path: string; options: unknown }> = []
  const lose: string[] = []
  const refuse: Array<{ call: string; problem: Problem }> = []
  let offline = false

  const turnedAway = (call: string) => {
    const at = refuse.findIndex((item) => item.call === call)
    return at >= 0 ? refuse.splice(at, 1)[0].problem : null
  }
  const lost = (call: string) => {
    const at = lose.indexOf(call)
    if (at < 0) return false
    lose.splice(at, 1)
    return true
  }
  /** The real table's policy: a receipt may only name a purchase or an expense that is there. */
  const allowed = (values: Row): Problem | null => {
    if (values.purchase_id != null && values.expense_id != null) return { code: '23514', message: 'new row for relation "receipts" violates check constraint "receipts_one_home"' }
    if (values.purchase_id != null && !purchases.has(values.purchase_id as string)) return NOT_YOURS
    if (values.expense_id != null && !expenses.has(values.expense_id as string)) return NOT_YOURS
    return null
  }
  type Condition = { column: string; test: (value: unknown) => boolean; text: string }
  /** The conditions of one change or removal, gathered as they are chained; `select` sends it. */
  function filtered(kind: 'update' | 'delete', values: Row | null) {
    const conditions: Condition[] = []
    const chain = {
      in: (column: string, list: unknown[]) => {
        conditions.push({ column, test: (value) => list.includes(value), text: `${column} in (${list.join(',')})` })
        return chain
      },
      eq: (column: string, wanted: unknown) => {
        conditions.push({ column, test: (value) => value === wanted, text: `${column}=${String(wanted)}` })
        return chain
      },
      is: (column: string, wanted: null) => {
        expect(wanted).toBeNull()
        conditions.push({ column, test: (value) => value === null || value === undefined, text: `${column} is null` })
        return chain
      },
      select: async (columns: string) => {
        expect(columns).toBe('id')
        sent.push(`${kind}${values ? ` ${JSON.stringify(values)}` : ''} where ${conditions.map((item) => item.text).join(' and ')}`)
        if (offline) return { data: null, error: LOST }
        const problem = turnedAway(kind)
        if (problem) return { data: null, error: problem }
        const hit = rows.filter((row) => conditions.every((item) => item.test(row[item.column])))
        if (kind === 'update' && values) {
          // All or nothing, as in the real database: one row that may not be written refuses the whole change.
          for (const row of hit) {
            const no = allowed({ ...row, ...values })
            if (no) return { data: null, error: no }
          }
          for (const row of hit) Object.assign(row, values)
        } else {
          for (const row of hit) rows.splice(rows.indexOf(row), 1)
        }
        if (lost(kind)) return { data: null, error: LOST }
        return { data: hit.map((row) => ({ id: row.id })), error: null }
      },
    }
    return chain
  }

  const client = {
    storage: {
      from: (bucket: string) => ({
        upload: async (path: string, file: Blob, options: { upsert?: boolean }) => {
          sent.push(`upload ${path}`)
          uploads.push({ path, options })
          expect(bucket).toBe('photos')
          if (offline) return { data: null, error: LOST }
          const problem = turnedAway('upload') ?? turnedAway(`upload ${path}`)
          if (problem) return { data: null, error: problem }
          if (files.has(path) && !options.upsert) return { data: null, error: DUPLICATE_FILE }
          files.set(path, file)
          return { data: { path }, error: null }
        },
        remove: async (paths: string[]) => {
          sent.push(`remove ${paths.join(' ')}`)
          if (offline) return { data: null, error: LOST }
          for (const path of paths) files.delete(path)
          return { data: [], error: null }
        },
      }),
    },
    from: (table: string) => {
      expect(table).toBe('receipts')
      return {
        insert: (values: Row) => ({
          select: (columns: string) => ({
            single: async () => {
              sent.push(`insert ${String(values.purchase_id ?? values.expense_id ?? '-')}`)
              expect(columns).toBe(RECEIPT_COLUMNS)
              if (offline) return { data: null, error: LOST }
              const problem = turnedAway('insert')
              if (problem) return { data: null, error: problem }
              if (rows.some((row) => row.id === values.id)) return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "receipts_pkey"' } }
              const no = allowed(values)
              if (no) return { data: null, error: no }
              const row = { ...values, created_at: '2026-12-01T12:00:00+00:00' }
              rows.push(row)
              if (lost('insert')) return { data: null, error: LOST }
              return { data: structuredClone(row), error: null }
            },
          }),
        }),
        select: (columns: string) => ({
          eq: (column: string, value: unknown) => ({
            maybeSingle: async () => {
              sent.push('read')
              expect(columns).toBe(RECEIPT_COLUMNS)
              if (offline) return { data: null, error: LOST }
              const problem = turnedAway('read')
              if (problem) return { data: null, error: problem }
              return { data: structuredClone(rows.find((row) => row[column] === value) ?? null), error: null }
            },
          }),
        }),
        update: (values: Row) => filtered('update', values),
        delete: () => filtered('delete', null),
      }
    },
  }
  return {
    client: client as unknown as SupabaseClient,
    rows,
    files,
    purchases,
    expenses,
    sent,
    uploads,
    lose,
    refuse,
    setOffline: (value: boolean) => void (offline = value),
    /** The records as a device would hold them after reading. */
    read: (): Receipt[] => rows.map((row) => receiptFromRow(structuredClone(row) as unknown as Receipt)),
  }
}

/** One device: what it holds in memory, a re-read that fills it from the stand-in database (unless the device is out of reach), and what it was told was moved. */
function deviceOn(backend: ReturnType<typeof fakeBackend>, held?: Receipt[]) {
  const memory: Pick<Db, 'receipts'> = { receipts: held ?? backend.read() }
  let reads = 0
  let online = true
  const moved: string[][] = []
  return {
    memory: () => memory,
    reread: async () => {
      reads += 1
      if (!online) throw new Error('offline')
      memory.receipts = backend.read()
    },
    // Memory follows what the database says it moved, as the store's own `moved` does.
    moved: (ids: string[]) => {
      moved.push([...ids].sort())
      const now = new Map(backend.read().map((row) => [row.id, row]))
      memory.receipts = memory.receipts.map((held) => (ids.includes(held.id) ? (now.get(held.id) ?? held) : held))
    },
    told: () => moved,
    reads: () => reads,
    setOnline: (value: boolean) => void (online = value),
  }
}

// ---------------------------------------------------------------------------------------
// Adding a receipt picture: the two files, then its record, once however often it is tried
// ---------------------------------------------------------------------------------------

describe('saveReceipt: a receipt picture is added once, however often it is tried, and is never lost', () => {
  const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  const ID = '33333333-3333-4333-8333-333333333333'
  const FULL = `${USER}/receipts/${ID}.jpg`
  const THUMB = `${USER}/receipts/${ID}_t.jpg`
  const shot = picture(612000, 18500)
  const save = (backend: ReturnType<typeof fakeBackend>, on: ReturnType<typeof deviceOn>, input: { purchaseId?: string | null; expenseId?: string | null } = {}, id = ID) =>
    saveReceipt(backend.client, 'photos', USER, shot, { new_id: id, ...input }, on.memory, on.reread)

  it('stores the two files in his own receipts folder, then the record under the id made up for it', async () => {
    const backend = fakeBackend()
    const on = deviceOn(backend)
    const saved = await save(backend, on)
    expect(backend.uploads).toEqual([
      { path: FULL, options: { contentType: 'image/jpeg', cacheControl: '31536000', upsert: false } },
      { path: THUMB, options: { contentType: 'image/jpeg', cacheControl: '31536000', upsert: false } },
    ])
    expect(backend.rows).toEqual([{ id: ID, purchase_id: null, expense_id: null, path: FULL, thumb_path: THUMB, width: 800, height: 2400, bytes: 630500, created_at: '2026-12-01T12:00:00+00:00' }])
    expect(saved).toEqual(backend.rows[0])
    expect({ path: FULL, thumb_path: THUMB }).toEqual(receiptPaths(USER, ID))
    expect(backend.sent).toEqual([`upload ${FULL}`, `upload ${THUMB}`, 'insert -'])
    expect(on.reads()).toBe(0)
  })

  it('goes straight onto a purchase, or onto a supply expense, when it is for one', async () => {
    const backend = fakeBackend({ purchases: ['p-1'], expenses: ['e-1'] })
    const on = deviceOn(backend)
    expect(await save(backend, on, { purchaseId: 'p-1' })).toMatchObject({ purchase_id: 'p-1', expense_id: null })
    expect(await save(backend, on, { expenseId: 'e-1' }, '44444444-4444-4444-8444-444444444444')).toMatchObject({ purchase_id: null, expense_id: 'e-1' })
    expect(backend.rows).toHaveLength(2)
  })

  it('refuses a purchase AND an expense before anything is sent', async () => {
    const backend = fakeBackend({ purchases: ['p-1'], expenses: ['e-1'] })
    expect(await said(save(backend, deviceOn(backend), { purchaseId: 'p-1', expenseId: 'e-1' }))).toBe(RECEIPT_ONE_HOME)
    expect(backend.sent).toEqual([])
  })

  it('a receipt this device already holds was saved by an earlier try: it is handed back and nothing is sent', async () => {
    const backend = fakeBackend()
    const held = receipt(ID)
    expect(await save(backend, deviceOn(backend, [held]))).toBe(held)
    expect(backend.sent).toEqual([])
  })

  it('the record was saved but its answer was lost: the app reads again, finds it, and does not add it twice', async () => {
    const backend = fakeBackend({ purchases: ['p-1'] })
    backend.lose.push('insert')
    const on = deviceOn(backend)
    expect(await save(backend, on, { purchaseId: 'p-1' })).toMatchObject({ id: ID, purchase_id: 'p-1' })
    expect(on.reads()).toBe(1)
    expect(backend.rows).toHaveLength(1)
    // The files are kept: the record uses them.
    expect([...backend.files.keys()]).toEqual([FULL, THUMB])
    expect(backend.sent.filter((call) => call.startsWith('remove'))).toEqual([])
  })

  it('the same, when the app could not even read again: it says to try again, and the next try adds nothing more', async () => {
    const backend = fakeBackend()
    backend.lose.push('insert')
    const on = deviceOn(backend)
    on.setOnline(false)
    expect(await said(save(backend, on))).toMatch(/Can’t reach the database/)
    expect(backend.rows).toHaveLength(1)
    expect(backend.files.size).toBe(2)
    // "Try again": the same picture, the same id. Both files are already there, and so is the record.
    on.setOnline(true)
    const again = await save(backend, on)
    expect(again).toEqual(backend.rows[0])
    expect(backend.rows).toHaveLength(1)
    expect(backend.files.size).toBe(2)
    expect(backend.sent.slice(3)).toEqual([`upload ${FULL}`, `upload ${THUMB}`, 'insert -', 'read'])
    expect(backend.sent.filter((call) => call.startsWith('remove'))).toEqual([])
  })

  it('nothing reached the storage at all: it says so, removes nothing, and the next try saves it once', async () => {
    const backend = fakeBackend()
    const on = deviceOn(backend)
    backend.setOffline(true)
    expect(await said(save(backend, on))).toBe(RECEIPT_NOT_STORED)
    expect(backend.sent).toEqual([`upload ${FULL}`, `upload ${THUMB}`])
    backend.setOffline(false)
    await save(backend, on)
    expect(backend.rows).toHaveLength(1)
    expect(backend.files.size).toBe(2)
  })

  it('one file got there and the other did not: the next try carries on from the one that is there', async () => {
    const backend = fakeBackend()
    const on = deviceOn(backend)
    backend.refuse.push({ call: `upload ${THUMB}`, problem: LOST })
    expect(await said(save(backend, on))).toBe(RECEIPT_NOT_STORED)
    expect([...backend.files.keys()]).toEqual([FULL])
    expect(backend.rows).toEqual([])
    await save(backend, on)
    expect([...backend.files.keys()]).toEqual([FULL, THUMB])
    expect(backend.rows).toHaveLength(1)
  })

  it('a picture too large for the storage says so, not "check your connection"', async () => {
    const backend = fakeBackend()
    backend.refuse.push({ call: 'upload', problem: { statusCode: '413', message: 'The object exceeded the maximum allowed size' } })
    expect(await said(save(backend, deviceOn(backend)))).toBe(RECEIPT_TOO_LARGE)
    expect(backend.rows).toEqual([])
  })

  it('the purchase was removed on the other device: the picture is NOT lost. The app reads again and keeps it on nothing', async () => {
    // This device still believes the purchase is there; the database knows it is gone.
    const backend = fakeBackend({ purchases: [] })
    const on = deviceOn(backend)
    const saved = await save(backend, on, { purchaseId: 'p-gone' })
    expect(saved).toMatchObject({ id: ID, purchase_id: null, expense_id: null })
    expect(backend.rows).toHaveLength(1)
    expect(backend.files.size).toBe(2)
    expect(on.reads()).toBe(1)
    expect(backend.sent).toEqual([`upload ${FULL}`, `upload ${THUMB}`, 'insert p-gone', 'insert -'])
    expect(backend.sent.filter((call) => call.startsWith('remove'))).toEqual([])
  })

  it('the same for an expense, and however the database words "that record is not there"', async () => {
    const backend = fakeBackend({ expenses: ['e-1'] })
    backend.refuse.push({ call: 'insert', problem: { code: '23503', message: 'insert or update on table "receipts" violates foreign key constraint "receipts_expense_id_fkey"' } })
    const saved = await save(backend, deviceOn(backend), { expenseId: 'e-1' })
    expect(saved).toMatchObject({ purchase_id: null, expense_id: null })
    expect(backend.files.size).toBe(2)
  })

  it('knows "that record is not there" both ways the database says it, and nothing else as that', () => {
    expect(receiptRecordMissing({ code: '23503', message: 'violates foreign key constraint' })).toBe(true)
    expect(receiptRecordMissing(NOT_YOURS)).toBe(true)
    expect(receiptRecordMissing({ code: '42501', message: 'permission denied for table receipts' })).toBe(false)
    expect(receiptRecordMissing({ code: '23505', message: 'duplicate key' })).toBe(false)
    expect(receiptRecordMissing(LOST)).toBe(false)
  })

  it('refused although it is for nothing (he is signed out): no second try on nothing, the files are taken away again and it says so', async () => {
    const backend = fakeBackend()
    backend.refuse.push({ call: 'insert', problem: NOT_YOURS })
    expect(await said(save(backend, deviceOn(backend)))).toMatch(/The database refused this/)
    expect(backend.sent).toEqual([`upload ${FULL}`, `upload ${THUMB}`, 'insert -', 'read', `remove ${FULL} ${THUMB}`])
    expect(backend.files.size).toBe(0)
  })

  it('before the receipts table exists: no record can be using the files, so they are removed again, and the message says what is missing', async () => {
    for (const problem of [
      { code: 'PGRST205', message: "Could not find the table 'public.receipts' in the schema cache" },
      { code: '42P01', message: 'relation "public.receipts" does not exist' },
    ]) {
      const backend = fakeBackend()
      backend.refuse.push({ call: 'insert', problem })
      const on = deviceOn(backend)
      expect(await said(save(backend, on))).toBe(RECEIPTS_NOT_READY)
      expect(backend.files.size).toBe(0)
      expect(backend.rows).toEqual([])
      // Not looked up (there is no table to look in), and nothing read again.
      expect(backend.sent).toEqual([`upload ${FULL}`, `upload ${THUMB}`, 'insert -', `remove ${FULL} ${THUMB}`])
      expect(on.reads()).toBe(0)
    }
    expect(RECEIPTS_NOT_READY).toContain('database update that has not been applied yet')
  })

  it('any other definite "no": the files are taken away again, once a lookup proves no record uses them, and the reason is in plain words', async () => {
    const backend = fakeBackend()
    backend.refuse.push({ call: 'insert', problem: { code: '23514', message: 'violates check constraint "receipts_bytes_check"' } })
    expect(await said(save(backend, deviceOn(backend)))).toMatch(/refused one of the rows/)
    expect(backend.sent).toEqual([`upload ${FULL}`, `upload ${THUMB}`, 'insert -', 'read', `remove ${FULL} ${THUMB}`])
    expect(backend.files.size).toBe(0)
  })

  it('a "no" for a receipt whose record is there after all (an earlier try saved it): handed back, its files kept', async () => {
    const backend = fakeBackend({ rows: [{ ...receipt(ID), path: FULL, thumb_path: THUMB }], files: [FULL, THUMB] })
    backend.refuse.push({ call: 'insert', problem: { code: '40001', message: 'could not serialize access' } })
    expect(await save(backend, deviceOn(backend, []))).toMatchObject({ id: ID })
    expect(backend.files.size).toBe(2)
    expect(backend.sent.filter((call) => call.startsWith('remove'))).toEqual([])
  })

  it('a "no" when the app cannot even look the record up: the files are left alone (a record may be using them)', async () => {
    const backend = fakeBackend()
    backend.refuse.push({ call: 'insert', problem: { code: '40001', message: 'could not serialize access' } })
    backend.refuse.push({ call: 'read', problem: LOST })
    await expect(save(backend, deviceOn(backend))).rejects.toBeInstanceOf(DataError)
    expect(backend.files.size).toBe(2)
    expect(backend.sent.filter((call) => call.startsWith('remove'))).toEqual([])
  })

  it('"already there" but it cannot be looked up: the app reads everything again and hands back what it finds', async () => {
    const backend = fakeBackend({ rows: [{ ...receipt(ID), path: FULL, thumb_path: THUMB }], files: [FULL, THUMB] })
    backend.refuse.push({ call: 'read', problem: LOST })
    const on = deviceOn(backend, [])
    expect(await save(backend, on)).toMatchObject({ id: ID })
    expect(on.reads()).toBe(1)
    expect(backend.rows).toHaveLength(1)
  })

  it('refuses an id that could leave his folder before anything is sent', async () => {
    const backend = fakeBackend()
    expect(await said(save(backend, deviceOn(backend), {}, '../someone-else/x'))).toMatch(/no proper id/)
    expect(backend.sent).toEqual([])
  })
})

// ---------------------------------------------------------------------------------------
// Putting receipts on a purchase or an expense, and taking them off: only where the row
// still is what this device saw
// ---------------------------------------------------------------------------------------

describe('sendReceiptMove: a device with old data cannot move a receipt the other device just attached elsewhere', () => {
  const start = () => fakeBackend({ purchases: ['p-1', 'p-2'], expenses: ['e-1'], rows: [receipt('a'), receipt('b'), receipt('c'), receipt('on-p2', { purchase_id: 'p-2' }), receipt('on-e1', { expense_id: 'e-1' })] })
  const move = (backend: ReturnType<typeof fakeBackend>, on: ReturnType<typeof deviceOn>, ids: string[], from: ReceiptHome, to: ReceiptHome, options?: { ifThere?: boolean }) =>
    sendReceiptMove(backend.client, { ids, from, to }, on, options)

  it('"Put on a purchase": one write, with "still on nothing" in it; memory is told which were moved and nothing is read again', async () => {
    const backend = start()
    const on = deviceOn(backend)
    await move(backend, on, ['a', 'b'], NOT_ATTACHED, onPurchase('p-1'))
    expect(backend.sent).toEqual(['update {"purchase_id":"p-1","expense_id":null} where id in (a,b) and purchase_id is null and expense_id is null'])
    expect(where(backend.rows as unknown as Receipt[])).toEqual({ a: 'p-1', b: 'p-1', c: '-', 'on-e1': 'e-1', 'on-p2': 'p-2' })
    expect(on.told()).toEqual([['a', 'b']])
    expect(on.reads()).toBe(0)
  })

  it('"Put on an expense" is the same write', async () => {
    const backend = start()
    await move(backend, deviceOn(backend), ['c'], NOT_ATTACHED, onExpense('e-1'))
    expect(backend.sent).toEqual(['update {"purchase_id":null,"expense_id":"e-1"} where id in (c) and purchase_id is null and expense_id is null'])
    expect(where(backend.rows as unknown as Receipt[]).c).toBe('e-1')
  })

  it('"Take it off this purchase": only while it still is on the purchase the screen showed', async () => {
    const backend = start()
    const on = deviceOn(backend)
    await move(backend, on, ['on-p2'], onPurchase('p-2'), NOT_ATTACHED)
    expect(backend.sent).toEqual(['update {"purchase_id":null,"expense_id":null} where id in (on-p2) and purchase_id=p-2 and expense_id is null'])
    expect(where(backend.rows as unknown as Receipt[])['on-p2']).toBe('-')
    await move(backend, on, ['on-e1'], onExpense('e-1'), NOT_ATTACHED)
    expect(backend.sent[1]).toBe('update {"purchase_id":null,"expense_id":null} where id in (on-e1) and purchase_id is null and expense_id=e-1')
    expect(where(backend.rows as unknown as Receipt[])['on-e1']).toBe('-')
  })

  it('a phone that still shows a receipt as "not attached" after the computer put it on a purchase: that receipt stays put, the rest move, it reads again and says so', async () => {
    const backend = start()
    // The phone read everything a while ago...
    const phone = deviceOn(backend)
    // ...then, on the computer, "a" was put on purchase p-2.
    backend.rows.find((row) => row.id === 'a')!.purchase_id = 'p-2'
    // On the phone he ticks a, b and c and puts them on p-1.
    expect(await said(move(backend, phone, ['a', 'b', 'c'], NOT_ATTACHED, onPurchase('p-1')))).toBe(RECEIPT_CHANGED_ELSEWHERE)
    expect(where(backend.rows as unknown as Receipt[])).toEqual({ a: 'p-2', b: 'p-1', c: 'p-1', 'on-e1': 'e-1', 'on-p2': 'p-2' })
    expect(phone.told()).toEqual([['b', 'c']])
    expect(phone.reads()).toBe(1)
    // What the phone holds now is the truth.
    expect(where(phone.memory().receipts)).toEqual({ a: 'p-2', b: 'p-1', c: 'p-1', 'on-e1': 'e-1', 'on-p2': 'p-2' })
  })

  it('a phone cannot take a receipt off a purchase it is no longer on', async () => {
    const backend = start()
    const phone = deviceOn(backend)
    // The computer moved it from p-2 onto the expense.
    Object.assign(backend.rows.find((row) => row.id === 'on-p2')!, { purchase_id: null, expense_id: 'e-1' })
    expect(await said(move(backend, phone, ['on-p2'], onPurchase('p-2'), NOT_ATTACHED))).toBe(RECEIPT_CHANGED_ELSEWHERE)
    expect(where(backend.rows as unknown as Receipt[])['on-p2']).toBe('e-1')
    expect(phone.told()).toEqual([])
  })

  it('the other device did the very same thing already: nothing is written, the app reads again, and it counts as done', async () => {
    const backend = start()
    const phone = deviceOn(backend)
    for (const id of ['a', 'b']) backend.rows.find((row) => row.id === id)!.purchase_id = 'p-1'
    await move(backend, phone, ['a', 'b'], NOT_ATTACHED, onPurchase('p-1'))
    expect(phone.told()).toEqual([])
    expect(phone.reads()).toBe(1)
    expect(where(phone.memory().receipts).a).toBe('p-1')
  })

  it('sent a second time (a second try), it changes nothing more and still counts as done', async () => {
    const backend = start()
    const on = deviceOn(backend)
    await move(backend, on, ['a', 'b'], NOT_ATTACHED, onPurchase('p-1'))
    const before = structuredClone(backend.rows)
    await move(backend, on, ['a', 'b'], NOT_ATTACHED, onPurchase('p-1'))
    expect(backend.rows).toEqual(before)
  })

  it('no answer, but the read that follows shows it was done: it was, and nothing says "try again"', async () => {
    const backend = start()
    backend.lose.push('update')
    const on = deviceOn(backend)
    await move(backend, on, ['a'], NOT_ATTACHED, onPurchase('p-1'))
    expect(on.reads()).toBe(1)
    expect(where(on.memory().receipts).a).toBe('p-1')
  })

  it('no answer, and the read that follows shows it was not done: it fails, and trying again is safe', async () => {
    const backend = start()
    const on = deviceOn(backend)
    backend.setOffline(true)
    expect(await said(move(backend, on, ['a'], NOT_ATTACHED, onPurchase('p-1')))).toMatch(/Can’t reach the database/)
    expect(where(backend.rows as unknown as Receipt[]).a).toBe('-')
    backend.setOffline(false)
    await move(backend, on, ['a'], NOT_ATTACHED, onPurchase('p-1'))
    expect(where(backend.rows as unknown as Receipt[]).a).toBe('p-1')
  })

  it('no answer, and the app could not read again either: what it holds proves nothing, so it fails', async () => {
    const backend = start()
    backend.lose.push('update')
    const on = deviceOn(backend)
    on.setOnline(false)
    expect(await said(move(backend, on, ['a'], NOT_ATTACHED, onPurchase('p-1')))).toMatch(/Can’t reach the database/)
  })

  it('some were changed elsewhere and the app cannot read again to show it: it says exactly that', async () => {
    const backend = start()
    const phone = deviceOn(backend)
    backend.rows.find((row) => row.id === 'a')!.purchase_id = 'p-2'
    phone.setOnline(false)
    expect(await said(move(backend, phone, ['a', 'b'], NOT_ATTACHED, onPurchase('p-1')))).toBe(RECEIPT_CHANGED_UNREAD)
    // The one the database did move is still told to memory.
    expect(phone.told()).toEqual([['b']])
  })

  it('the purchase itself is gone (removed on the other device): nothing is moved, the app reads again and says the pictures are safe', async () => {
    const backend = start()
    const phone = deviceOn(backend)
    backend.purchases.delete('p-1')
    expect(await said(move(backend, phone, ['a', 'b'], NOT_ATTACHED, onPurchase('p-1')))).toBe(RECEIPT_RECORD_GONE)
    expect(where(backend.rows as unknown as Receipt[])).toMatchObject({ a: '-', b: '-' })
    expect(phone.reads()).toBe(1)
    expect(RECEIPT_RECORD_GONE).toContain('Your receipt pictures are safe')
  })

  it('before the receipts table exists it says what is missing', async () => {
    const backend = start()
    backend.refuse.push({ call: 'update', problem: { code: 'PGRST205', message: "Could not find the table 'public.receipts' in the schema cache" } })
    expect(await said(move(backend, deviceOn(backend), ['a'], NOT_ATTACHED, onPurchase('p-1')))).toBe(RECEIPTS_NOT_READY)
  })

  it('before the receipts table exists, the Save of a new purchase is not told about it: with no table there is no picture to put on (`ifThere`)', async () => {
    // The app was published ahead of migration 0015. Adding the picture has already said what is missing; the
    // purchase itself was saved, and its Save must end at the purchases list, not at "nothing was added or changed".
    for (const problem of [
      { code: 'PGRST205', message: "Could not find the table 'public.receipts' in the schema cache" },
      { code: '42P01', message: 'relation "public.receipts" does not exist' },
    ]) {
      const backend = fakeBackend({ purchases: ['p-1'] })
      backend.refuse.push({ call: 'update', problem })
      const on = deviceOn(backend)
      await move(backend, on, ['never-stored'], NOT_ATTACHED, onPurchase('p-1'), { ifThere: true })
      expect(backend.sent).toHaveLength(1)
      expect(on.told()).toEqual([])
      expect(on.reads()).toBe(0)
    }
  })

  it('any other definite "no" is said in plain words, with nothing read again', async () => {
    const backend = start()
    backend.refuse.push({ call: 'update', problem: { code: '42501', message: 'permission denied for table receipts' } })
    const on = deviceOn(backend)
    expect(await said(move(backend, on, ['a'], NOT_ATTACHED, onPurchase('p-1')))).toMatch(/The database refused this/)
    expect(on.reads()).toBe(0)
  })

  it('names each receipt once, and sends nothing for an empty list or a move to where they already are', async () => {
    const backend = start()
    const on = deviceOn(backend)
    await move(backend, on, ['a', 'a', 'b'], NOT_ATTACHED, onPurchase('p-1'))
    expect(backend.sent[0]).toContain('id in (a,b)')
    await move(backend, on, [], NOT_ATTACHED, onPurchase('p-1'))
    await move(backend, on, ['c'], NOT_ATTACHED, NOT_ATTACHED)
    await move(backend, on, ['on-p2'], onPurchase('p-2'), onPurchase('p-2'))
    expect(backend.sent).toHaveLength(1)
  })

  it('a long list goes in several writes, every one guarded the same way, and still stops at what was changed elsewhere', async () => {
    const many = Array.from({ length: RECEIPTS_PER_WRITE * 2 + 5 }, (_, i) => `r-${String(i).padStart(3, '0')}`)
    const backend = fakeBackend({ purchases: ['p-1', 'p-2'], rows: many.map((id) => receipt(id)) })
    const on = deviceOn(backend)
    await move(backend, on, many, NOT_ATTACHED, onPurchase('p-1'))
    expect(backend.sent).toHaveLength(3)
    expect(backend.sent.every((call) => call.endsWith('and purchase_id is null and expense_id is null'))).toBe(true)
    expect(backend.rows.every((row) => row.purchase_id === 'p-1')).toBe(true)
    expect(on.told().flat()).toHaveLength(many.length)
    expect(on.reads()).toBe(0)
    // Again from a phone with old data: one in the LAST write was put elsewhere on the computer.
    const again = fakeBackend({ purchases: ['p-1', 'p-2'], rows: many.map((id) => receipt(id)) })
    const phone = deviceOn(again)
    again.rows[many.length - 1].purchase_id = 'p-2'
    expect(await said(move(again, phone, many, NOT_ATTACHED, onPurchase('p-1')))).toBe(RECEIPT_CHANGED_ELSEWHERE)
    expect(again.rows.filter((row) => row.purchase_id === 'p-1')).toHaveLength(many.length - 1)
    expect(again.rows[many.length - 1].purchase_id).toBe('p-2')
  })

  it('refuses a move onto a purchase AND an expense before anything is sent', async () => {
    const backend = start()
    expect(await said(move(backend, deviceOn(backend), ['a'], NOT_ATTACHED, { purchaseId: 'p-1', expenseId: 'e-1' }))).toBe(RECEIPT_ONE_HOME)
    expect(backend.sent).toEqual([])
  })

  describe('the pictures of a form that was just saved (`ifThere`): one that is not in the database yet is no problem', () => {
    it('the ones that have landed go on the new purchase; one still on its way is left to land there by itself', async () => {
      const backend = start()
      const on = deviceOn(backend)
      await move(backend, on, ['a', 'still-uploading'], NOT_ATTACHED, onPurchase('p-1'), { ifThere: true })
      expect(where(backend.rows as unknown as Receipt[]).a).toBe('p-1')
      expect(on.told()).toEqual([['a']])
    })
    it('none has landed yet: nothing to do, and that is fine', async () => {
      const backend = start()
      await move(backend, deviceOn(backend), ['still-uploading', 'given-up-on'], NOT_ATTACHED, onPurchase('p-1'), { ifThere: true })
      expect(backend.rows.every((row) => row.purchase_id !== 'p-1')).toBe(true)
    })
    it('a picture the other device has put on something else is still not taken from it, and that is said', async () => {
      const backend = start()
      const phone = deviceOn(backend)
      backend.rows.find((row) => row.id === 'a')!.purchase_id = 'p-2'
      expect(await said(move(backend, phone, ['a', 'b'], NOT_ATTACHED, onPurchase('p-1'), { ifThere: true }))).toBe(RECEIPT_CHANGED_ELSEWHERE)
      expect(where(backend.rows as unknown as Receipt[])).toMatchObject({ a: 'p-2', b: 'p-1' })
    })
    it('when the app cannot read again afterwards, the save is not held up: what could be moved was moved', async () => {
      const backend = start()
      const on = deviceOn(backend)
      on.setOnline(false)
      await move(backend, on, ['a', 'still-uploading'], NOT_ATTACHED, onPurchase('p-1'), { ifThere: true })
      expect(where(backend.rows as unknown as Receipt[]).a).toBe('p-1')
      await move(backend, on, ['still-uploading'], NOT_ATTACHED, onPurchase('p-1'), { ifThere: true })
      expect(on.told()).toEqual([['a']])
    })
    it('without it, a picture that is not there is a problem (he ticked it on a screen that showed it)', async () => {
      const backend = start()
      expect(await said(move(backend, deviceOn(backend), ['a', 'removed-elsewhere'], NOT_ATTACHED, onPurchase('p-1')))).toBe(RECEIPT_CHANGED_ELSEWHERE)
    })
    it('a picture whose own add lands between the write and the read that follows is put on by one more guarded write, not blamed on "your other device"', async () => {
      const backend = start()
      const on = deviceOn(backend)
      // Save was tapped while "still-uploading" was on its way. The guarded write finds only "a"; then the
      // picture's own record lands (on nothing, because its purchase did not exist when it set off), just
      // before the app reads again.
      const reread = on.reread
      let landed = false
      on.reread = async () => {
        if (!landed) backend.rows.push({ ...receipt('still-uploading') })
        landed = true
        await reread()
      }
      await move(backend, on, ['a', 'still-uploading'], NOT_ATTACHED, onPurchase('p-1'), { ifThere: true })
      expect(where(backend.rows as unknown as Receipt[])).toMatchObject({ a: 'p-1', 'still-uploading': 'p-1' })
      expect(backend.sent).toEqual([
        'update {"purchase_id":"p-1","expense_id":null} where id in (a,still-uploading) and purchase_id is null and expense_id is null',
        // Once more, for just the one that is on nothing now, and guarded the same way.
        'update {"purchase_id":"p-1","expense_id":null} where id in (still-uploading) and purchase_id is null and expense_id is null',
      ])
      expect(on.told()).toEqual([['a'], ['still-uploading']])
      expect(on.reads()).toBe(1)
      expect(where(on.memory().receipts)).toMatchObject({ a: 'p-1', 'still-uploading': 'p-1' })
    })
    it('that second write is never sent for a picture the other device put elsewhere: it stays there, and that is said', async () => {
      const backend = start()
      const phone = deviceOn(backend)
      backend.rows.find((row) => row.id === 'a')!.purchase_id = 'p-2'
      const reread = phone.reread
      phone.reread = async () => {
        if (!backend.rows.some((row) => row.id === 'still-uploading')) backend.rows.push({ ...receipt('still-uploading') })
        await reread()
      }
      expect(await said(move(backend, phone, ['a', 'still-uploading'], NOT_ATTACHED, onPurchase('p-1'), { ifThere: true }))).toBe(RECEIPT_CHANGED_ELSEWHERE)
      expect(where(backend.rows as unknown as Receipt[])).toMatchObject({ a: 'p-2', 'still-uploading': 'p-1' })
      expect(backend.sent[1]).toContain('id in (still-uploading)')
      expect(backend.sent).toHaveLength(2)
    })
    it('the second try of a save that had already put them on changes nothing and is fine', async () => {
      const backend = start()
      const on = deviceOn(backend)
      await move(backend, on, ['a', 'b'], NOT_ATTACHED, onPurchase('p-1'), { ifThere: true })
      await move(backend, on, ['a', 'b'], NOT_ATTACHED, onPurchase('p-1'), { ifThere: true })
      expect(where(backend.rows as unknown as Receipt[])).toMatchObject({ a: 'p-1', b: 'p-1' })
    })
  })

  it('knows when what a move asks for is already so', () => {
    const held = [receipt('a', { purchase_id: 'p-1' }), receipt('b', { purchase_id: 'p-1' }), receipt('c'), receipt('d', { expense_id: 'p-1' })]
    const to = onPurchase('p-1')
    expect(receiptMoveDone(held, { ids: ['a', 'b'], from: NOT_ATTACHED, to })).toBe(true)
    expect(receiptMoveDone(held, { ids: ['a', 'c'], from: NOT_ATTACHED, to })).toBe(false)
    // An expense with the same id is not the purchase.
    expect(receiptMoveDone(held, { ids: ['d'], from: NOT_ATTACHED, to })).toBe(false)
    expect(receiptMoveDone(held, { ids: ['a', 'not-held'], from: NOT_ATTACHED, to })).toBe(false)
    expect(receiptMoveDone(held, { ids: ['a', 'not-held'], from: NOT_ATTACHED, to }, true)).toBe(true)
    expect(receiptMoveDone(held, { ids: ['c'], from: to, to: NOT_ATTACHED })).toBe(true)
    expect(receiptMoveDone(held, { ids: ['a'], from: to, to: NOT_ATTACHED })).toBe(false)
    expect(receiptMoveDone(held, { ids: [], from: NOT_ATTACHED, to })).toBe(true)
  })
})

describe('putReceiptWhereMeant: a picture added for a purchase whose form was saved meanwhile is put on it, and a failure to do so is said', () => {
  const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  const ID = '44444444-4444-4444-8444-444444444444'
  type Records = Pick<Db, 'receipts' | 'purchases' | 'expenses'>
  /** One device with the purchases and expenses it holds, and the guarded move the store uses for this step. */
  function setUp(start: Parameters<typeof fakeBackend>[0], holds: { purchases?: string[]; expenses?: string[] }) {
    const backend = fakeBackend(start)
    const on = deviceOn(backend)
    const records = { purchases: (holds.purchases ?? []).map((id) => ({ id })) as Db['purchases'], expenses: (holds.expenses ?? []).map((id) => ({ id })) as Db['expenses'] }
    const memory = (): Records => ({ receipts: on.memory().receipts, ...records })
    const putOn = (wanted: ReceiptHome) => (id: string) => sendReceiptMove(backend.client, { ids: [id], from: NOT_ATTACHED, to: wanted }, on)
    return { backend, on, records, memory, putOn }
  }

  it('a picture that was not meant for a purchase or expense, or whose record is not saved yet, is left where it is and nothing is sent', async () => {
    const { backend, memory, putOn } = setUp({ rows: [receipt('a')] }, {})
    const saved = memory().receipts[0]
    expect(await putReceiptWhereMeant(saved, NOT_ATTACHED, memory, putOn(NOT_ATTACHED))).toBe(saved)
    // Meant for a purchase this device does not hold: its form has not been saved yet.
    expect(await putReceiptWhereMeant(saved, onPurchase('not-saved-yet'), memory, putOn(onPurchase('not-saved-yet')))).toBe(saved)
    expect(backend.sent).toEqual([])
  })

  it('its purchase is here by now: it is put on it, with "still on nothing" in the write, and handed back as it is then', async () => {
    const { backend, memory, putOn } = setUp({ purchases: ['p-1'], rows: [receipt('a')] }, { purchases: ['p-1'] })
    const after = await putReceiptWhereMeant(memory().receipts[0], onPurchase('p-1'), memory, putOn(onPurchase('p-1')))
    expect(after).toMatchObject({ id: 'a', purchase_id: 'p-1' })
    expect(backend.sent).toEqual(['update {"purchase_id":"p-1","expense_id":null} where id in (a) and purchase_id is null and expense_id is null'])
  })

  it('it could not be put on: that is an error that says the picture is safe and where it is, not a silent "added"', async () => {
    const { backend, memory, putOn } = setUp({ purchases: ['p-1'], expenses: ['e-1'], rows: [receipt('a')] }, { purchases: ['p-1'], expenses: ['e-1'] })
    backend.setOffline(true)
    expect(await said(putReceiptWhereMeant(memory().receipts[0], onPurchase('p-1'), memory, putOn(onPurchase('p-1'))))).toBe('The picture is saved, under “Not attached yet”, but it could not be put on its purchase. Tap Try again.')
    expect(await said(putReceiptWhereMeant(memory().receipts[0], onExpense('e-1'), memory, putOn(onExpense('e-1'))))).toBe(receiptNotPutOn(onExpense('e-1')))
    expect(receiptNotPutOn(onExpense('e-1'))).toContain('could not be put on its expense')
    expect(where(backend.rows as unknown as Receipt[]).a).toBe('-')
    // Trying again is the same guarded write, and it works once the signal is back.
    backend.setOffline(false)
    expect(await putReceiptWhereMeant(memory().receipts[0], onPurchase('p-1'), memory, putOn(onPurchase('p-1')))).toMatchObject({ purchase_id: 'p-1' })
  })

  it('the move was refused because his other device had put the picture somewhere: nothing is left to do, so it is not an error', async () => {
    const { backend, memory, putOn } = setUp({ purchases: ['p-1', 'p-2'], rows: [receipt('a')] }, { purchases: ['p-1', 'p-2'] })
    const stale = memory().receipts[0]
    backend.rows[0].purchase_id = 'p-2'
    const after = await putReceiptWhereMeant(stale, onPurchase('p-1'), memory, putOn(onPurchase('p-1')))
    expect(after).toMatchObject({ purchase_id: 'p-2' })
    expect(where(backend.rows as unknown as Receipt[]).a).toBe('p-2')
  })

  it('the purchase was removed on his other device meanwhile: the picture waits under "Not attached yet", which is where it is, and that is not an error', async () => {
    const { backend, on, records, memory, putOn } = setUp({ purchases: [], rows: [receipt('a')] }, { purchases: ['p-1'] })
    // The read the refusal triggers shows the purchase is gone.
    const reread = on.reread
    on.reread = async () => {
      records.purchases = []
      await reread()
    }
    const after = await putReceiptWhereMeant(memory().receipts[0], onPurchase('p-1'), memory, putOn(onPurchase('p-1')))
    expect(after).toMatchObject({ purchase_id: null, expense_id: null })
    expect(backend.sent).toHaveLength(1)
  })

  it('in the list of pictures being added: a failed put-on shows as failed with those words, and "Try again" stores nothing a second time', async () => {
    const { backend, on, records, memory, putOn } = setUp({ purchases: ['p-1'] }, { purchases: [] })
    const shot = picture(612000, 18500)
    const wanted = onPurchase('p-1')
    let afterStored = () => {}
    // The store's addReceipt, without the browser's part (shrinking the picture, who is signed in).
    const add = async (_file: Blob, input: { new_id: string } & ReceiptPlace) => {
      const meant: ReceiptHome = { purchaseId: input.purchaseId, expenseId: input.expenseId }
      let saved = memory().receipts.find((item) => item.id === input.new_id)
      if (!saved) {
        saved = await saveReceipt(backend.client, 'photos', USER, shot, { new_id: input.new_id, ...whereToAdd(memory(), meant) }, on.memory, on.reread)
        on.memory().receipts = withReceipt(on.memory().receipts, saved)
        afterStored()
      }
      return putReceiptWhereMeant(saved, meant, memory, putOn(meant))
    }
    const settle = async (list: { read: () => Array<{ state: string }> }) => {
      for (let turn = 0; turn < 50 && list.read().some((item) => item.state === 'waiting' || item.state === 'working'); turn += 1) await new Promise((resolve) => setTimeout(resolve, 0))
    }
    const uploads = createUploads<ReceiptPlace>(NOT_ATTACHED, RECEIPT_COULD_NOT_ADD)
    uploads.setSender(add)
    // The picture sets off before its purchase is saved, so it is stored on nothing. While it is on its way the
    // form's Save lands (the purchase is in memory by the time the picture is stored), and then the signal goes.
    afterStored = () => {
      records.purchases = [{ id: 'p-1' }] as Db['purchases']
      backend.setOffline(true)
    }
    uploads.add([{ id: ID, file: new Blob(['x']), name: 'IMG_1.jpg' }], wanted)
    await settle(uploads)
    // Not "added": it is not where he was told it would be. The picture itself is safe.
    expect(uploads.read()[0]).toMatchObject({ state: 'failed', message: receiptNotPutOn(wanted), canRetry: true })
    expect(where(backend.rows as unknown as Receipt[])[ID]).toBe('-')
    expect(backend.files.size).toBe(2)

    // "Try again" once the signal is back: nothing is stored again, only the guarded move is repeated.
    backend.setOffline(false)
    afterStored = () => {
      throw new Error('the picture was stored a second time')
    }
    uploads.retry([ID])
    await settle(uploads)
    expect(uploads.read()[0]).toMatchObject({ state: 'done', message: null })
    expect(where(backend.rows as unknown as Receipt[])[ID]).toBe('p-1')
    expect(backend.rows).toHaveLength(1)
    expect(backend.sent.filter((call) => call.startsWith('insert'))).toHaveLength(1)
    expect(backend.sent.filter((call) => call.startsWith('upload'))).toHaveLength(2)
    expect(backend.sent.filter((call) => call.startsWith('update'))).toHaveLength(2)
  })
})

describe('removeReceiptRecord: a receipt picture is removed only while it still is where this device shows it', () => {
  const start = () => fakeBackend({ purchases: ['p-1'], rows: [receipt('loose'), receipt('on-p1', { purchase_id: 'p-1' })] })

  it('removes one that is on nothing, with "still on nothing" in the write', async () => {
    const backend = start()
    const on = deviceOn(backend)
    expect(await removeReceiptRecord(backend.client, 'loose', NOT_ATTACHED, on)).toBe(true)
    expect(backend.sent).toEqual(['delete where id=loose and purchase_id is null and expense_id is null'])
    expect(backend.rows.map((row) => row.id)).toEqual(['on-p1'])
    expect(on.reads()).toBe(0)
  })

  it('removes one that is on a purchase, with that purchase in the write', async () => {
    const backend = start()
    expect(await removeReceiptRecord(backend.client, 'on-p1', onPurchase('p-1'), deviceOn(backend))).toBe(true)
    expect(backend.sent).toEqual(['delete where id=on-p1 and purchase_id=p-1 and expense_id is null'])
    expect(backend.rows.map((row) => row.id)).toEqual(['loose'])
  })

  it('a phone that still shows it as "not attached" after the computer put it on a purchase: it is KEPT, the app reads again and says so', async () => {
    const backend = start()
    const phone = deviceOn(backend)
    backend.rows.find((row) => row.id === 'loose')!.purchase_id = 'p-1'
    expect(await said(removeReceiptRecord(backend.client, 'loose', NOT_ATTACHED, phone))).toBe(RECEIPT_CHANGED_ELSEWHERE)
    expect(backend.rows).toHaveLength(2)
    expect(where(phone.memory().receipts).loose).toBe('p-1')
  })

  it('already removed (a second tap, or the other device): that is what he asked for', async () => {
    const backend = start()
    const phone = deviceOn(backend)
    backend.rows.splice(0, 1)
    expect(await removeReceiptRecord(backend.client, 'loose', NOT_ATTACHED, phone)).toBe(true)
    expect(phone.reads()).toBe(1)
  })

  it('no answer, but it was removed: the app looks, and it counts as removed', async () => {
    const backend = start()
    backend.lose.push('delete')
    expect(await removeReceiptRecord(backend.client, 'loose', NOT_ATTACHED, deviceOn(backend))).toBe(true)
  })

  it('no answer, and it is still there: it fails, and trying again is safe', async () => {
    const backend = start()
    const on = deviceOn(backend)
    backend.setOffline(true)
    expect(await said(removeReceiptRecord(backend.client, 'loose', NOT_ATTACHED, on))).toMatch(/Can’t reach the database/)
    backend.setOffline(false)
    expect(await removeReceiptRecord(backend.client, 'loose', NOT_ATTACHED, on)).toBe(true)
  })

  it('when the app cannot look, it never says "removed"', async () => {
    const backend = start()
    const phone = deviceOn(backend)
    backend.rows.find((row) => row.id === 'loose')!.purchase_id = 'p-1'
    phone.setOnline(false)
    expect(await said(removeReceiptRecord(backend.client, 'loose', NOT_ATTACHED, phone))).toBe(RECEIPT_CHANGED_UNREAD)
    backend.lose.push('delete')
    expect(await said(removeReceiptRecord(backend.client, 'on-p1', onPurchase('p-1'), phone))).toMatch(/Can’t reach the database/)
  })

  it('a definite "no" is said in plain words, with nothing read again', async () => {
    const backend = start()
    backend.refuse.push({ call: 'delete', problem: { code: '42501', message: 'permission denied for table receipts' } })
    const on = deviceOn(backend)
    expect(await said(removeReceiptRecord(backend.client, 'loose', NOT_ATTACHED, on))).toMatch(/The database refused this/)
    expect(on.reads()).toBe(0)
    backend.refuse.push({ call: 'delete', problem: { code: '42P01', message: 'relation "public.receipts" does not exist' } })
    expect(await said(removeReceiptRecord(backend.client, 'loose', NOT_ATTACHED, on))).toBe(RECEIPTS_NOT_READY)
  })
})

describe('downloading a receipt picture', () => {
  const storage = (answer: { data: Blob | null; error: Problem | null }) => ({ storage: { from: () => ({ download: async () => answer }) } }) as unknown as SupabaseClient

  it('fetches the full picture’s bytes straight from the private storage, like one of his photos', async () => {
    const bytes = await downloadMyPhoto(storage({ data: new Blob([new Uint8Array([1, 2, 3])]), error: null }), 'photos', 'u-1/receipts/r-1.jpg', 'receipt picture')
    expect([...bytes]).toEqual([1, 2, 3])
  })

  it('when it cannot, it is called a receipt picture, not a photo', async () => {
    expect(await said(downloadMyPhoto(storage({ data: null, error: LOST }), 'photos', 'u-1/receipts/r-1.jpg', 'receipt picture'))).toBe('That receipt picture could not be fetched. Check your connection and try again.')
    expect(await said(downloadMyPhoto(storage({ data: null, error: { message: 'Object not found', statusCode: '404' } }), 'photos', 'u-1/receipts/r-1.jpg', 'receipt picture'))).toBe(
      'The file for that receipt picture is no longer in storage, so it cannot be downloaded.',
    )
    // Asked for one of his photos (nothing said about what it is), the words are as they always were.
    expect(await said(downloadMyPhoto(storage({ data: null, error: LOST }), 'photos', 'u-1/mine/p-1.jpg'))).toBe('That photo could not be fetched. Check your connection and try again.')
  })
})

// ---------------------------------------------------------------------------------------
// The real table (a throwaway in-memory database) takes what the app sends, and refuses a
// missing purchase the way the app expects
// ---------------------------------------------------------------------------------------

const MIGRATIONS = fileURLToPath(new URL('../../supabase/migrations/', import.meta.url))
const U1 = '11111111-1111-1111-1111-111111111111'
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

async function throwawayDatabase() {
  const pg = new PGlite()
  await pg.exec(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to anon, authenticated;
    grant usage on schema public to anon, authenticated;
    create schema storage;
    create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner_id text);
    alter table storage.objects enable row level security;
    create function storage.foldername(name text) returns text[] language sql immutable as $f$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $f$;
    grant usage on schema storage to authenticated;
    grant select, insert, update, delete on storage.objects to authenticated;
    insert into auth.users values ('${U1}');
  `)
  const files = readdirSync(MIGRATIONS)
    .filter((name) => /^\d{4}_.*\.sql$/.test(name))
    .sort()
  expect(files).toContain('0015_receipts.sql')
  for (const file of files) await pg.exec(readFileSync(MIGRATIONS + file, 'utf8'))
  // Everything from here on is done as the signed-in owner, as the app does it.
  await pg.exec(`select set_config('request.jwt.claim.sub', '${U1}', false); set role authenticated;`)
  return pg
}

describe('the real receipts table (migration 0015) and what the app sends it', () => {
  it('takes the record the app adds for a new receipt picture, once, and reads back as the app holds it', async () => {
    const pg = await throwawayDatabase()
    const one = async (sql: string, params?: unknown[]) => ((await pg.query(sql, params)).rows as Row[])[0].id as string
    const purchase = await one(`insert into public.purchases (bought_on, source, total_cents) values ('2026-11-20', 'Target', 4500) returning id`)
    const expense = await one(`insert into public.expenses (spent_on, description, amount_cents) values ('2026-11-21', 'Tape', 450) returning id`)
    const readReceipts = async (): Promise<Receipt[]> => {
      const { rows } = await pg.query(`select ${RECEIPT_COLUMNS} from public.receipts order by id`)
      return (rows as Row[]).map((row) => receiptFromRow({ ...row, created_at: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at) } as unknown as Receipt))
    }
    // What saveReceipt sends is caught by the stand-in, then given to the real table as it is.
    const insertInto = async (values: Row) => {
      const columns = Object.keys(values).filter((column) => column !== 'created_at')
      await pg.query(`insert into public.receipts (${columns.join(', ')}) select ${columns.join(', ')} from json_populate_record(null::public.receipts, $1::text::json)`, [JSON.stringify(values)])
    }
    const add = async (id: string, home: { purchaseId?: string; expenseId?: string }) => {
      const backend = fakeBackend({ purchases: [purchase], expenses: [expense] })
      await saveReceipt(backend.client, 'photos', U1, picture(600000, 20000), { new_id: id, ...home }, () => ({ receipts: [] }), async () => {})
      await insertInto(backend.rows[0])
      return backend.rows[0]
    }
    await add(uuid(1), { purchaseId: purchase })
    await add(uuid(2), { expenseId: expense })
    await add(uuid(3), {})
    const held = await readReceipts()
    expect(where(held)).toEqual({ [uuid(1)]: purchase, [uuid(2)]: expense, [uuid(3)]: '-' })
    expect(held[0]).toMatchObject({ ...receiptPaths(U1, uuid(1)), width: 800, height: 2400, bytes: 620000 })
    expect(typeof held[0].created_at).toBe('string')
    // The same receipt a second time is refused by the table (the app then reads the first one back).
    await expect(add(uuid(1), {})).rejects.toThrow(/receipts_pkey/)
    expect(await readReceipts()).toHaveLength(3)
    await pg.close()
  }, 60_000)

  it('refuses a receipt for a purchase or an expense that is not there in the way the app looks for, and keeps the receipts of a removed purchase', async () => {
    const pg = await throwawayDatabase()
    const one = async (sql: string, params?: unknown[]) => ((await pg.query(sql, params)).rows as Row[])[0].id as string
    const refusal = async (sql: string, params: unknown[]): Promise<Problem> => {
      try {
        await pg.query(sql, params)
      } catch (problem) {
        return { code: (problem as { code?: string }).code, message: (problem as Error).message }
      }
      throw new Error('it was not refused')
    }
    const missing = uuid(404)
    const add = `insert into public.receipts (id, purchase_id, expense_id, path, thumb_path, bytes) values ($1, $2, $3, $4, $5, 5)`
    expect(receiptRecordMissing(await refusal(add, [uuid(1), missing, null, 'a.jpg', 'a_t.jpg']))).toBe(true)
    expect(receiptRecordMissing(await refusal(add, [uuid(1), null, missing, 'a.jpg', 'a_t.jpg']))).toBe(true)
    const purchase = await one(`insert into public.purchases (bought_on, source, total_cents) values ('2026-11-20', 'Target', 4500) returning id`)
    await pg.query(add, [uuid(1), purchase, null, 'a.jpg', 'a_t.jpg'])
    await pg.query(add, [uuid(2), null, null, 'b.jpg', 'b_t.jpg'])
    // The guarded move onto a purchase that is gone: refused the same way, and nothing is moved.
    expect(receiptRecordMissing(await refusal(`update public.receipts set purchase_id = $1, expense_id = null where id = any($2::uuid[]) and purchase_id is null and expense_id is null`, [missing, [uuid(2)]]))).toBe(true)
    // Removing the purchase (the way the app does) keeps its receipt, now on nothing.
    await pg.query('select public.delete_purchase($1)', [purchase])
    const { rows } = await pg.query(`select id, purchase_id, expense_id from public.receipts order by id`)
    expect(rows).toEqual([
      { id: uuid(1), purchase_id: null, expense_id: null },
      { id: uuid(2), purchase_id: null, expense_id: null },
    ])
    await pg.close()
  }, 60_000)
})
