import { describe, expect, it } from 'vitest'
import type { Db, Expense, Purchase, Receipt } from '../../data/types'
import { todayIso } from '../form-values'
import type { UploadState } from '../photos/mine'
import {
  choiceLine,
  dayText,
  downloadScopes,
  formReceipts,
  groupOf,
  holdsRecord,
  homeOf,
  isAttached,
  MOST_CHOICES,
  newRecordAddress,
  NOT_ATTACHED,
  onExpense,
  onPurchase,
  picturesWord,
  RECEIPT_SIZE,
  RECEIPT_WORDS,
  receiptBaseName,
  receiptChip,
  receiptCounts,
  receiptDownloads,
  receiptGroups,
  receiptIdsFromAddress,
  receiptPaths,
  receiptsOn,
  receiptSummary,
  receiptsUseText,
  recordChoices,
  sameHome,
  shouldPutOn,
  unattachedReceipts,
  unsettledUploads,
  uploadsLine,
  whereToAdd,
} from './receipts'

/**
 * Pictures of receipts, the pure part: where the files live, what each picture is on, the
 * lists of the Receipts screen, the chip, the choices of "Put on a purchase or expense…",
 * the download names, and what a form that is not saved yet shows.
 */

const purchase = (id: string, more: Partial<Purchase> = {}): Purchase => ({ id, code: null, bought_on: '2026-11-20', source: 'Target', total_cents: 4500, note: null, created_at: '2026-11-20T18:00:00Z', ...more })
const expense = (id: string, more: Partial<Expense> = {}): Expense => ({ id, spent_on: '2026-11-21', description: 'Pop protectors', amount_cents: 1899, note: null, created_at: '2026-11-21T18:00:00Z', ...more })
const receipt = (id: string, more: Partial<Receipt> = {}): Receipt => ({
  id,
  purchase_id: null,
  expense_id: null,
  path: `u-1/receipts/${id}.jpg`,
  thumb_path: `u-1/receipts/${id}_t.jpg`,
  width: 800,
  height: 2400,
  bytes: 600_000,
  created_at: '2026-11-20T19:00:00Z',
  ...more,
})
type Records = Pick<Db, 'receipts' | 'purchases' | 'expenses'>
const ids = (receipts: Receipt[]) => receipts.map((item) => item.id)

const db: Records = {
  purchases: [
    purchase('p-target'),
    purchase('p-older', { bought_on: '2026-10-02', source: 'Hot Topic', total_cents: 1299, created_at: '2026-10-02T10:00:00Z' }),
    purchase('p-undated', { bought_on: null, source: null, total_cents: 500, created_at: '2026-11-25T10:00:00Z' }),
    purchase('p-bare', { bought_on: '2025-12-24', source: 'Walmart', total_cents: 999, created_at: '2025-12-24T10:00:00Z' }),
  ],
  expenses: [expense('e-protectors'), expense('e-tape', { spent_on: '2026-11-20', description: 'Tape', amount_cents: 450, created_at: '2026-11-20T09:00:00Z' })],
  receipts: [
    // Added at an hour that is the same day everywhere from Hawaii to central Europe, so the day in a file name does not depend on this computer's time zone.
    receipt('r-loose-old', { created_at: '2026-11-01T18:00:00Z' }),
    // A long receipt in two shots: listed here second shot first.
    receipt('r-target-2', { purchase_id: 'p-target', created_at: '2026-11-20T19:05:00Z' }),
    receipt('r-target-1', { purchase_id: 'p-target', created_at: '2026-11-20T19:00:00Z' }),
    receipt('r-older', { purchase_id: 'p-older', created_at: '2026-11-30T12:00:00Z' }),
    receipt('r-undated', { purchase_id: 'p-undated' }),
    receipt('r-protectors', { expense_id: 'e-protectors', bytes: 400_000 }),
    receipt('r-loose-new', { created_at: '2026-12-02T18:00:00Z', bytes: 1_000_000 }),
  ],
}

describe('the fixed numbers and words', () => {
  it('keeps a receipt picture at 2400 pixels, larger than a listing photo, so small print stays readable', () => {
    expect(RECEIPT_SIZE).toBe(2400)
  })
  it('calls them receipt pictures', () => {
    expect(RECEIPT_WORDS).toEqual({ one: 'receipt picture', many: 'receipt pictures' })
    expect(picturesWord(1)).toBe('1 receipt picture')
    expect(picturesWord(12)).toBe('12 receipt pictures')
    expect(picturesWord(1200)).toBe('1,200 receipt pictures')
  })
})

describe('receiptPaths: where a receipt picture’s two files live', () => {
  const user = '0b8f6c1e-7a52-4d0c-9a3e-2f1d5c7b9e10'
  const id = '6f1c2a34-5b6d-4e7f-8a9b-0c1d2e3f4a5b'
  it('puts both under the user’s own "receipts" folder, with no purchase in the path', () => {
    expect(receiptPaths(user, id)).toEqual({ path: `${user}/receipts/${id}.jpg`, thumb_path: `${user}/receipts/${id}_t.jpg` })
  })
  it('always starts with the user’s id, which is what the storage lock checks', () => {
    const paths = receiptPaths(user, id)
    expect(paths.path.split('/')[0]).toBe(user)
    expect(paths.thumb_path.split('/')[0]).toBe(user)
  })
  it('is apart from his own photos’ folder', () => {
    expect(receiptPaths(user, id).path).not.toContain('/mine/')
  })
  it('refuses an id that could change the folder, and a missing user', () => {
    for (const bad of ['', '../other', 'a/b', 'a b', 'a.jpg', '..']) {
      expect(() => receiptPaths(user, bad)).toThrow('That receipt picture has no proper id')
      expect(() => receiptPaths(bad, id)).toThrow('needs to know who is signed in')
    }
  })
})

describe('what a receipt picture is on', () => {
  it('a purchase, an expense, or nothing', () => {
    expect(homeOf(receipt('a', { purchase_id: 'p-1' }))).toEqual({ purchaseId: 'p-1', expenseId: null })
    expect(homeOf(receipt('a', { expense_id: 'e-1' }))).toEqual({ purchaseId: null, expenseId: 'e-1' })
    expect(homeOf(receipt('a'))).toEqual(NOT_ATTACHED)
    expect(onPurchase('p-1')).toEqual({ purchaseId: 'p-1', expenseId: null })
    expect(onExpense('e-1')).toEqual({ purchaseId: null, expenseId: 'e-1' })
    expect(isAttached(receipt('a'))).toBe(false)
    expect(isAttached(receipt('a', { purchase_id: 'p-1' }))).toBe(true)
    expect(isAttached(receipt('a', { expense_id: 'e-1' }))).toBe(true)
  })
  it('tells two places apart', () => {
    expect(sameHome(onPurchase('p-1'), onPurchase('p-1'))).toBe(true)
    expect(sameHome(onPurchase('p-1'), onPurchase('p-2'))).toBe(false)
    // A purchase and an expense are never the same place, even with the same id.
    expect(sameHome(onPurchase('x'), onExpense('x'))).toBe(false)
    expect(sameHome(NOT_ATTACHED, { purchaseId: null, expenseId: null })).toBe(true)
  })
  it('knows whether this device holds the purchase or expense a picture is meant for', () => {
    expect(holdsRecord(db, onPurchase('p-target'))).toBe(true)
    expect(holdsRecord(db, onExpense('e-tape'))).toBe(true)
    // A purchase that is not saved yet (its form knows the id it will have), and "on nothing".
    expect(holdsRecord(db, onPurchase('not-saved-yet'))).toBe(false)
    expect(holdsRecord(db, onExpense('p-target'))).toBe(false)
    expect(holdsRecord(db, NOT_ATTACHED)).toBe(false)
  })
  it('a new picture is first recorded on its purchase or expense only when that record exists; otherwise on nothing', () => {
    expect(whereToAdd(db, onPurchase('p-target'))).toEqual(onPurchase('p-target'))
    expect(whereToAdd(db, onExpense('e-tape'))).toEqual(onExpense('e-tape'))
    // The purchase of a form that is not saved yet: the database would refuse a receipt naming it.
    expect(whereToAdd(db, onPurchase('not-saved-yet'))).toEqual(NOT_ATTACHED)
    expect(whereToAdd(db, NOT_ATTACHED)).toEqual(NOT_ATTACHED)
  })
  it('a picture that landed on nothing is put on the record it was meant for once that record exists, and never taken off another', () => {
    const loose = receipt('x')
    // The form was saved while the picture was on its way: the purchase is here now.
    expect(shouldPutOn(db, onPurchase('p-target'), loose)).toBe(true)
    expect(shouldPutOn(db, onExpense('e-tape'), loose)).toBe(true)
    // Still not saved: it waits under "Not attached yet" (the form puts it on after its Save).
    expect(shouldPutOn(db, onPurchase('not-saved-yet'), loose)).toBe(false)
    // It was meant for nothing.
    expect(shouldPutOn(db, NOT_ATTACHED, loose)).toBe(false)
    // It is on something already (where it was meant to be, or put elsewhere on his other device): left alone.
    expect(shouldPutOn(db, onPurchase('p-target'), receipt('x', { purchase_id: 'p-target' }))).toBe(false)
    expect(shouldPutOn(db, onPurchase('p-target'), receipt('x', { purchase_id: 'p-older' }))).toBe(false)
    expect(shouldPutOn(db, onPurchase('p-target'), receipt('x', { expense_id: 'e-tape' }))).toBe(false)
  })
  it('lists a purchase’s or an expense’s pictures in the order they were added', () => {
    expect(ids(receiptsOn(db, onPurchase('p-target')))).toEqual(['r-target-1', 'r-target-2'])
    expect(ids(receiptsOn(db, onExpense('e-protectors')))).toEqual(['r-protectors'])
    expect(receiptsOn(db, onPurchase('p-bare'))).toEqual([])
    // An expense with the same id as a purchase has none of that purchase's pictures.
    expect(receiptsOn(db, onExpense('p-target'))).toEqual([])
  })
  it('"Not attached yet": the ones on nothing, the newest on top', () => {
    expect(ids(unattachedReceipts(db))).toEqual(['r-loose-new', 'r-loose-old'])
    expect(unattachedReceipts({ receipts: [] })).toEqual([])
  })
  it('never changes the list it was given', () => {
    const before = ids(db.receipts)
    unattachedReceipts(db)
    receiptsOn(db, onPurchase('p-target'))
    receiptGroups(db)
    expect(ids(db.receipts)).toEqual(before)
  })
})

describe('the chip on the Purchases and Supplies lists', () => {
  it('counts the pictures of each purchase and each expense; a record with none is not there', () => {
    const counts = receiptCounts(db)
    expect([...counts.purchases]).toEqual([
      ['p-target', 2],
      ['p-older', 1],
      ['p-undated', 1],
    ])
    expect([...counts.expenses]).toEqual([['e-protectors', 1]])
    expect(counts.purchases.get('p-bare')).toBeUndefined()
  })
  it('says "Receipt", or how many; nothing at all for a row with none', () => {
    expect(receiptChip(1)).toBe('Receipt')
    expect(receiptChip(2)).toBe('Receipt ×2')
    expect(receiptChip(0)).toBeNull()
    expect(receiptChip(undefined)).toBeNull()
  })
})

describe('the Receipts screen’s list of attached receipts', () => {
  it('has one entry per purchase or expense that has a picture, newest first by its own date, undated purchases last', () => {
    const groups = receiptGroups(db)
    expect(groups.map((group) => [group.key, group.date, group.month, group.title, group.cents, ids(group.receipts)])).toEqual([
      ['expense:e-protectors', '2026-11-21', '2026-11', 'Pop protectors', 1899, ['r-protectors']],
      ['purchase:p-target', '2026-11-20', '2026-11', 'Target', 4500, ['r-target-1', 'r-target-2']],
      ['purchase:p-older', '2026-10-02', '2026-10', 'Hot Topic', 1299, ['r-older']],
      ['purchase:p-undated', null, null, 'Purchase', 500, ['r-undated']],
    ])
  })
  it('links each to its purchase or its expense', () => {
    const groups = receiptGroups(db)
    expect(groups.map((group) => [group.kind, group.recordId, group.to, group.linkWords])).toEqual([
      ['expense', 'e-protectors', '/expense/e-protectors', 'Open the expense'],
      ['purchase', 'p-target', '/purchase/p-target', 'Open the purchase'],
      ['purchase', 'p-older', '/purchase/p-older', 'Open the purchase'],
      ['purchase', 'p-undated', '/purchase/p-undated', 'Open the purchase'],
    ])
  })
  it('a purchase and an expense on the same day: the one entered later comes first', () => {
    const same: Records = {
      purchases: [purchase('p', { bought_on: '2026-11-20', created_at: '2026-11-20T10:00:00Z' })],
      expenses: [expense('e', { spent_on: '2026-11-20', created_at: '2026-11-20T11:00:00Z' })],
      receipts: [receipt('a', { purchase_id: 'p' }), receipt('b', { expense_id: 'e' })],
    }
    expect(receiptGroups(same).map((group) => group.key)).toEqual(['expense:e', 'purchase:p'])
  })
  it('leaves out a record with no picture, and a picture whose record this device does not hold', () => {
    const groups = receiptGroups({ ...db, receipts: [...db.receipts, receipt('r-orphan', { purchase_id: 'gone' })] })
    expect(groups.map((group) => group.recordId)).not.toContain('p-bare')
    expect(groups.flatMap((group) => ids(group.receipts))).not.toContain('r-orphan')
  })
  it('finds the entry a picture belongs to', () => {
    const groups = receiptGroups(db)
    expect(groupOf(groups, 'r-target-2')?.key).toBe('purchase:p-target')
    expect(groupOf(groups, 'r-loose-new')).toBeUndefined()
  })
  it('sums them up for the More screen', () => {
    expect(receiptSummary(db)).toBe('7 receipt pictures · 2 not attached yet')
    expect(receiptSummary({ receipts: [receipt('a', { purchase_id: 'p' })] })).toBe('1 receipt picture · none waiting to be attached')
    expect(receiptSummary({ receipts: [] })).toBeNull()
  })
  it('says how much room they take', () => {
    expect(receiptsUseText(db)).toBe('Your 7 receipt pictures use about 4 MB.')
    expect(receiptsUseText({ receipts: [receipt('a', { bytes: 300_000 })] })).toBe('Your 1 receipt picture uses less than 1 MB.')
    expect(receiptsUseText({ receipts: [] })).toBeNull()
  })
  it('writes a day the way the purchase screens do', () => {
    expect(dayText('2026-11-20')).toBe('20 Nov 2026')
    expect(dayText('2026-01-05T10:00:00Z')).toBe('5 Jan 2026')
  })
})

describe('"Put on a purchase or expense…": the choices', () => {
  it('offers the purchases newest first, undated last, each with its date, amount and how many pictures it has', () => {
    const { choices, more } = recordChoices(db, 'purchase', '')
    expect(choices.map((choice) => [choice.id, choice.title, choice.facts, choice.receipts])).toEqual([
      ['p-target', 'Target', '20 Nov 2026 · $45.00', 2],
      ['p-older', 'Hot Topic', '2 Oct 2026 · $12.99', 1],
      ['p-bare', 'Walmart', '24 Dec 2025 · $9.99', 0],
      ['p-undated', 'Purchase', 'Date not recorded · $5.00', 1],
    ])
    expect(more).toBe(0)
    expect(choices[0]).toMatchObject({ kind: 'purchase', home: { purchaseId: 'p-target', expenseId: null } })
  })
  it('offers the supply expenses the same way', () => {
    const { choices } = recordChoices(db, 'expense', '')
    expect(choices.map((choice) => [choice.id, choice.title, choice.facts, choice.receipts, choice.home])).toEqual([
      ['e-protectors', 'Pop protectors', '21 Nov 2026 · $18.99', 1, { purchaseId: null, expenseId: 'e-protectors' }],
      ['e-tape', 'Tape', '20 Nov 2026 · $4.50', 0, { purchaseId: null, expenseId: 'e-tape' }],
    ])
  })
  it('narrows them by place, date (either way of writing it), amount, note or code; every word must fit', () => {
    const noted: Records = { ...db, purchases: [...db.purchases, purchase('p-noted', { source: 'eBay', note: 'from a collector in Ohio', code: 'AP-014', bought_on: '2026-09-09', total_cents: 12000 })] }
    const found = (search: string) => recordChoices(noted, 'purchase', search).choices.map((choice) => choice.id)
    expect(found('target')).toEqual(['p-target'])
    expect(found('  TARGET  ')).toEqual(['p-target'])
    expect(found('2026-10')).toEqual(['p-older'])
    expect(found('oct')).toEqual(['p-older'])
    expect(found('45.00')).toEqual(['p-target'])
    expect(found('ohio')).toEqual(['p-noted'])
    expect(found('ap-014')).toEqual(['p-noted'])
    expect(found('nov 2026 target')).toEqual(['p-target'])
    expect(found('nov 2026 walmart')).toEqual([])
    expect(recordChoices(noted, 'expense', 'tape').choices.map((choice) => choice.id)).toEqual(['e-tape'])
  })
  it('shows the newest few and says how many more there are', () => {
    const many: Records = { receipts: [], expenses: [], purchases: Array.from({ length: 11 }, (_, i) => purchase(`p-${i}`, { bought_on: `2026-11-${String(i + 1).padStart(2, '0')}` })) }
    const { choices, more } = recordChoices(many, 'purchase', '')
    expect(MOST_CHOICES).toBe(8)
    expect(choices.map((choice) => choice.id)).toEqual(['p-10', 'p-9', 'p-8', 'p-7', 'p-6', 'p-5', 'p-4', 'p-3'])
    expect(more).toBe(3)
    expect(recordChoices(many, 'purchase', '', 2).choices).toHaveLength(2)
    expect(recordChoices(many, 'purchase', '', Number.MAX_SAFE_INTEGER).choices).toHaveLength(11)
  })
  it('names a chosen one in a line', () => {
    expect(choiceLine(recordChoices(db, 'purchase', 'target').choices[0])).toBe('Target, 20 Nov 2026 · $45.00')
  })
})

describe('the file names used when receipts are downloaded', () => {
  it('starts each with the date and where it was bought, or what the expense was for', () => {
    const byId = (id: string) => db.receipts.find((item) => item.id === id)!
    expect(receiptBaseName(db, byId('r-target-1'))).toBe('2026-11-20-Target')
    expect(receiptBaseName(db, byId('r-protectors'))).toBe('2026-11-21-Pop-protectors')
    expect(receiptBaseName(db, byId('r-undated'))).toBe('No-date-Purchase')
    // On nothing yet: the day it was added.
    expect(receiptBaseName(db, byId('r-loose-new'))).toBe('Not-attached-2026-12-02')
    // A record this device does not hold is treated as on nothing.
    expect(receiptBaseName(db, receipt('x', { purchase_id: 'gone', created_at: 'not a date' }))).toBe('Not-attached')
  })
  it('names a picture that is on nothing after the day it was added ON THIS DEVICE, the same day the export gives, not the day it was in UTC', () => {
    // 8 pm on 1 December in California is 04:00 on the 2nd in UTC: the file must not be named for tomorrow.
    for (const stamp of ['2026-12-02T04:00:00Z', '2026-12-01T23:30:00+00:00', '2026-06-15T00:10:00Z']) {
      const local = todayIso(new Date(stamp))
      expect(receiptBaseName(db, receipt('x', { created_at: stamp }))).toBe(`Not-attached-${local}`)
      expect(receiptDownloads(db, [receipt('x', { created_at: stamp })])[0].name).toBe(`Not-attached-${local}-01.jpg`)
    }
    // Wherever the tests run, the name is built from the local calendar, never by cutting the text of the UTC stamp.
    const evening = new Date(2026, 11, 1, 20, 0, 0)
    expect(receiptBaseName(db, receipt('x', { created_at: evening.toISOString() }))).toBe('Not-attached-2026-12-01')
    const justAfterMidnight = new Date(2026, 11, 1, 0, 30, 0)
    expect(receiptBaseName(db, receipt('x', { created_at: justAfterMidnight.toISOString() }))).toBe('Not-attached-2026-12-01')
  })
  it('numbers the pictures of one day and place in the order given: 2026-11-20-Target-01.jpg, -02.jpg', () => {
    const files = receiptDownloads(db, [...receiptsOn(db, onPurchase('p-target')), ...receiptsOn(db, onExpense('e-protectors')), ...unattachedReceipts(db)])
    expect(files.map((file) => [file.photo.id, file.name])).toEqual([
      ['r-target-1', '2026-11-20-Target-01.jpg'],
      ['r-target-2', '2026-11-20-Target-02.jpg'],
      ['r-protectors', '2026-11-21-Pop-protectors-01.jpg'],
      ['r-loose-new', 'Not-attached-2026-12-02-01.jpg'],
      ['r-loose-old', 'Not-attached-2026-11-01-01.jpg'],
    ])
  })
  it('two purchases at the same place on the same day carry on the numbering, so no two names are alike', () => {
    const twin: Records = {
      expenses: [],
      purchases: [purchase('p-1'), purchase('p-2', { source: 'TARGET' })],
      receipts: [receipt('a', { purchase_id: 'p-1' }), receipt('b', { purchase_id: 'p-2' }), receipt('c', { purchase_id: 'p-1', created_at: '2026-11-20T20:00:00Z' })],
    }
    const names = receiptDownloads(twin, twin.receipts).map((file) => file.name)
    expect(names).toEqual(['2026-11-20-Target-01.jpg', '2026-11-20-TARGET-02.jpg', '2026-11-20-Target-03.jpg'])
    expect(new Set(names.map((name) => name.toLowerCase())).size).toBe(3)
  })
  it('makes a place with awkward characters safe for a file name', () => {
    const odd: Records = { expenses: [], purchases: [purchase('p', { source: 'Mom & Pop: "Toys" / Games?' })], receipts: [receipt('a', { purchase_id: 'p' })] }
    const name = receiptDownloads(odd, odd.receipts)[0].name
    expect(name).toBe('2026-11-20-Mom-&-Pop-Toys-Games-01.jpg')
    expect(name).not.toMatch(/[\\/:*?"<>|\s]/)
  })
  it('widens the number when one place has a hundred pictures', () => {
    const lots: Records = { expenses: [], purchases: [purchase('p')], receipts: Array.from({ length: 100 }, (_, i) => receipt(`r-${String(i).padStart(3, '0')}`, { purchase_id: 'p' })) }
    const names = receiptDownloads(lots, lots.receipts).map((file) => file.name)
    expect(names[0]).toBe('2026-11-20-Target-001.jpg')
    expect(names[99]).toBe('2026-11-20-Target-100.jpg')
    expect(new Set(names).size).toBe(100)
  })
  it('gives nothing for nothing', () => {
    expect(receiptDownloads(db, [])).toEqual([])
  })
})

describe('"Download receipts": which ones', () => {
  it('offers everything, each year newest first, the ones on undated purchases, and the ones not attached yet', () => {
    const scopes = downloadScopes({ ...db, receipts: [...db.receipts, receipt('r-bare', { purchase_id: 'p-bare' })] })
    expect(scopes.map((scope) => [scope.value, scope.label, scope.zipName, ids(scope.receipts)])).toEqual([
      ['all', 'All receipt pictures (8)', 'Receipts (all).zip', ['r-protectors', 'r-target-1', 'r-target-2', 'r-older', 'r-bare', 'r-undated', 'r-loose-new', 'r-loose-old']],
      ['2026', '2026 (4)', 'Receipts 2026.zip', ['r-protectors', 'r-target-1', 'r-target-2', 'r-older']],
      ['2025', '2025 (1)', 'Receipts 2025.zip', ['r-bare']],
      ['undated', 'On purchases with no date (1)', 'Receipts (no date).zip', ['r-undated']],
      ['none', 'Not attached yet (2)', 'Receipts (not attached).zip', ['r-loose-new', 'r-loose-old']],
    ])
  })
  it('offers one choice only when everything is of one kind', () => {
    const oneYear: Records = { expenses: [], purchases: [purchase('p')], receipts: [receipt('a', { purchase_id: 'p' })] }
    expect(downloadScopes(oneYear).map((scope) => scope.value)).toEqual(['all'])
    const loose: Records = { expenses: [], purchases: [], receipts: [receipt('a'), receipt('b')] }
    expect(downloadScopes(loose).map((scope) => [scope.value, scope.label])).toEqual([['all', 'All receipt pictures (2)']])
  })
  it('offers nothing when there are no receipt pictures', () => {
    expect(downloadScopes({ purchases: db.purchases, expenses: db.expenses, receipts: [] })).toEqual([])
  })
})

describe('a purchase or expense form that is not saved yet', () => {
  it('reads the receipt pictures handed to it in the address, each once, dropping anything that is not an id', () => {
    expect(receiptIdsFromAddress('6f1c2a34-5b6d-4e7f-8a9b-0c1d2e3f4a5b,r-2')).toEqual(['6f1c2a34-5b6d-4e7f-8a9b-0c1d2e3f4a5b', 'r-2'])
    expect(receiptIdsFromAddress('a, b ,a,,../x,c d,e.jpg')).toEqual(['a', 'b'])
    expect(receiptIdsFromAddress('')).toEqual([])
    expect(receiptIdsFromAddress(null)).toEqual([])
    expect(receiptIdsFromAddress(undefined)).toEqual([])
  })
  it('makes the address "Log a purchase with these" opens, and reads it back', () => {
    expect(newRecordAddress('purchase', ['a', 'b'])).toBe('/purchase/new?receipts=a,b')
    expect(newRecordAddress('expense', ['a'])).toBe('/expense/new?receipts=a')
    expect(newRecordAddress('purchase', [])).toBe('/purchase/new')
    expect(receiptIdsFromAddress(new URL(`https://app.invalid${newRecordAddress('purchase', ['a', 'b'])}`).searchParams.get('receipts'))).toEqual(['a', 'b'])
  })
  it('a saved record shows the pictures that are on it', () => {
    expect(ids(formReceipts(db, onPurchase('p-target'), null))).toEqual(['r-target-1', 'r-target-2'])
    expect(formReceipts(db, onPurchase('p-bare'), null)).toEqual([])
  })
  it('a record that is not saved yet shows the pictures chosen on it that this device holds and that are still on nothing, in the order chosen', () => {
    const home = onPurchase('new-purchase')
    // r-loose-new was chosen first; "still-uploading" has not landed; r-target-1 has been put on another purchase since.
    expect(ids(formReceipts(db, home, ['r-loose-new', 'still-uploading', 'r-loose-old', 'r-target-1']))).toEqual(['r-loose-new', 'r-loose-old'])
    expect(formReceipts(db, home, [])).toEqual([])
  })
  it('...and the ones already on this very record, once its save has gone through', () => {
    const saved: Pick<Db, 'receipts'> = { receipts: [receipt('a', { purchase_id: 'new-purchase' }), receipt('b'), receipt('c', { expense_id: 'new-purchase' })] }
    expect(ids(formReceipts(saved, onPurchase('new-purchase'), ['a', 'b', 'c']))).toEqual(['a', 'b'])
  })
  it('never shows a picture that is on nothing but was not chosen on this form', () => {
    expect(ids(formReceipts(db, onPurchase('new-purchase'), ['r-loose-old']))).toEqual(['r-loose-old'])
  })
})

describe('receipt pictures that are still being added', () => {
  const item = (id: string, state: UploadState) => ({ id, state })
  const home = onPurchase('p-new')
  // Where each picture in the list is headed.
  const places: Record<string, ReturnType<typeof onPurchase>> = { a: home, b: home, c: home, d: home, other: onPurchase('p-target'), tape: onExpense('p-new'), loose: NOT_ATTACHED }
  const placeOf = (id: string) => places[id] ?? NOT_ATTACHED

  it('counts the pictures headed for one purchase that are not added yet: waiting, being added, and failed', () => {
    const items = [item('a', 'done'), item('b', 'working'), item('c', 'waiting'), item('d', 'failed'), item('other', 'failed'), item('tape', 'working'), item('loose', 'waiting')]
    expect(unsettledUploads(items, placeOf, home)).toEqual({ adding: 2, failed: 1, ids: ['b', 'c', 'd'] })
    // An expense with the same id is another record.
    expect(unsettledUploads(items, placeOf, onExpense('p-new'))).toEqual({ adding: 1, failed: 0, ids: ['tape'] })
  })
  it('nothing is left when every one of them was added, or none was chosen', () => {
    expect(unsettledUploads([item('a', 'done'), item('other', 'failed')], placeOf, home)).toEqual({ adding: 0, failed: 0, ids: [] })
    expect(unsettledUploads([], placeOf, home)).toEqual({ adding: 0, failed: 0, ids: [] })
  })
  it('also counts the pictures the form itself chose, wherever the list says they are headed, each once', () => {
    const items = [item('b', 'working'), item('loose', 'failed'), item('other', 'waiting')]
    expect(unsettledUploads(items, placeOf, home, ['loose', 'b', 'not-in-the-list'])).toEqual({ adding: 1, failed: 1, ids: ['b', 'loose'] })
  })
  it('for "on nothing" only the pictures named count: everything headed for "Not attached yet" is not one record’s', () => {
    const items = [item('loose', 'working'), item('b', 'working')]
    expect(unsettledUploads(items, placeOf, NOT_ATTACHED)).toEqual({ adding: 0, failed: 0, ids: [] })
    expect(unsettledUploads(items, placeOf, NOT_ATTACHED, ['loose'])).toEqual({ adding: 1, failed: 0, ids: ['loose'] })
  })

  it('the "Receipts" row says nothing extra while no picture is unfinished', () => {
    expect(uploadsLine([])).toBeNull()
    expect(uploadsLine([{ state: 'done' }, { state: 'done' }])).toBeNull()
  })
  it('the "Receipts" row says that pictures are being added, and to keep the app open', () => {
    expect(uploadsLine([{ state: 'working' }, { state: 'done' }])).toEqual({ text: 'Adding 1 receipt picture: keep the app open', failed: false })
    expect(uploadsLine([{ state: 'working' }, { state: 'waiting' }, { state: 'waiting' }])).toEqual({ text: 'Adding 3 receipt pictures: keep the app open', failed: false })
  })
  it('the "Receipts" row says when one could not be added, first, and where to try again', () => {
    expect(uploadsLine([{ state: 'failed' }, { state: 'done' }])).toEqual({ text: '1 receipt picture could not be added: open Receipts to try again', failed: true })
    expect(uploadsLine([{ state: 'failed' }, { state: 'failed' }, { state: 'waiting' }])).toEqual({
      text: '2 receipt pictures could not be added: open Receipts to try again · Adding 1 receipt picture: keep the app open',
      failed: true,
    })
  })
})
