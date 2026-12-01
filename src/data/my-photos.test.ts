import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'
import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it } from 'vitest'
import { myPhotoPaths } from '../lib/photos/mine'
import {
  applyMyPhotoChange,
  checkMyPhotoPlace,
  DataError,
  downloadMyPhoto,
  fileAlreadyThere,
  loadAll,
  MY_PHOTO_COLUMNS,
  MY_PHOTO_COPY_NEEDS_FIGURE,
  MY_PHOTO_COPY_OF_ANOTHER,
  MY_PHOTO_FILE_MISSING,
  MY_PHOTO_MOVED,
  MY_PHOTO_NOT_FETCHED,
  MY_PHOTO_NOT_STORED,
  MY_PHOTO_PLACE_GONE,
  MY_PHOTO_TOO_LARGE,
  myPhotoCall,
  myPhotoChangeDone,
  myPhotoFromRow,
  myPhotosWithoutCopy,
  myPhotosWithoutFigure,
  saveMyPhoto,
  sendMyPhotoChange,
  settleMyPhotos,
  withMyPhoto,
  type MyPhotoChange,
  type ReadyPicture,
} from './inventory'
import type { Copy, Db, MyPhoto } from './types'

/**
 * His own photos, as the data layer handles them: reading them, the rules memory follows
 * after a change (checked against the real database functions on a throwaway in-memory
 * database), adding one so that it is never added twice, and fetching one. Greg's real
 * database and storage are never touched.
 */

const photo = (id: string, more: Partial<MyPhoto> = {}): MyPhoto => ({
  id,
  figure_id: null,
  copy_id: null,
  path: `u-1/mine/${id}.jpg`,
  thumb_path: `u-1/mine/${id}_t.jpg`,
  width: 1600,
  height: 1200,
  bytes: 400000,
  is_main: false,
  sort_order: 1,
  created_at: '2026-11-30T12:00:00Z',
  ...more,
})

/** What matters about each photo after a change, by id. */
const places = (photos: MyPhoto[]) =>
  Object.fromEntries([...photos].sort((a, b) => a.id.localeCompare(b.id)).map((item) => [item.id, [item.figure_id, item.copy_id, item.is_main ? 'main' : '', item.sort_order]]))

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

describe('loadAll: his own photos', () => {
  it('names exactly the columns the app holds, and reads them in a fixed order', async () => {
    expect(MY_PHOTO_COLUMNS).toBe('id, figure_id, copy_id, path, thumb_path, width, height, bytes, is_main, sort_order, created_at')
    const { client, asked } = fakeReads({})
    await loadAll(client)
    expect(asked.find((item) => item.table === 'my_photos')).toEqual({ table: 'my_photos', columns: MY_PHOTO_COLUMNS, order: ['id'] })
    // The reference pictures are read exactly as before.
    expect(asked.find((item) => item.table === 'photos')).toMatchObject({ order: ['figure_id', 'sort_order', 'id'] })
  })

  it('puts the rows in memory, with sizes and the place in the order as numbers even when the database sends text', async () => {
    const sent = { ...photo('p-1', { figure_id: 'f-1', copy_id: 'c-1', is_main: true }), width: '1600', height: '1067', bytes: '412345', sort_order: '3' }
    const { client } = fakeReads({ figures: { data: [{ id: 'f-1' }] }, copies: { data: [{ id: 'c-1' }] }, my_photos: { data: [sent, photo('p-2', { width: null, height: null })] } })
    const db = await loadAll(client)
    expect(db.myPhotos).toEqual([photo('p-1', { figure_id: 'f-1', copy_id: 'c-1', is_main: true, width: 1600, height: 1067, bytes: 412345, sort_order: 3 }), photo('p-2', { width: null, height: null })])
    // A pixel size that was never recorded stays "not recorded", never 0.
    expect(myPhotoFromRow(photo('p-3', { width: null, height: null }))).toMatchObject({ width: null, height: null, bytes: 400000, sort_order: 1 })
  })

  it('still opens when the app is published a moment before the table exists', async () => {
    for (const missing of [
      { code: 'PGRST205', message: "Could not find the table 'public.my_photos' in the schema cache" },
      { code: '42P01', message: 'relation "public.my_photos" does not exist' },
    ]) {
      const { client } = fakeReads({ my_photos: { error: missing } })
      expect((await loadAll(client)).myPhotos).toEqual([])
    }
  })

  it('does not hide any other problem reading them', async () => {
    const { client } = fakeReads({ my_photos: { error: { code: '42501', message: 'permission denied for table my_photos' } } })
    await expect(loadAll(client)).rejects.toBeInstanceOf(DataError)
  })

  it('a photo whose figure or copy is not in memory is held the way the database leaves it when one is removed', async () => {
    const fine = photo('p-1', { figure_id: 'f-1', copy_id: 'c-1', is_main: true })
    const figureGone = photo('p-2', { figure_id: 'f-gone', copy_id: 'c-1', is_main: true, sort_order: 4 })
    const copyGone = photo('p-3', { figure_id: 'f-1', copy_id: 'c-gone', sort_order: 2 })
    const unsorted = photo('p-4')
    const { client } = fakeReads({ figures: { data: [{ id: 'f-1' }] }, copies: { data: [{ id: 'c-1' }] }, my_photos: { data: [fine, figureGone, copyGone, unsorted] } })
    expect((await loadAll(client)).myPhotos).toEqual([
      fine,
      // Back in Unsorted, where he can see it: not a main photo, of no copy. Its place in the order is kept.
      { ...figureGone, figure_id: null, copy_id: null, is_main: false },
      { ...copyGone, copy_id: null },
      unsorted,
    ])
    // Photos that are fine are not copied, and nothing given is changed.
    const out = settleMyPhotos([fine, figureGone, unsorted], [{ id: 'f-1' }], [{ id: 'c-1' }])
    expect(out[0]).toBe(fine)
    expect(out[2]).toBe(unsorted)
    expect(figureGone.figure_id).toBe('f-gone')
    expect(settleMyPhotos([], [], [])).toEqual([])
  })
})

// ---------------------------------------------------------------------------------------
// Memory after a figure or a copy is removed, and after a photo is saved
// ---------------------------------------------------------------------------------------

describe('memory follows the database when a figure or a copy is removed', () => {
  const photos = [
    photo('p-1', { figure_id: 'f-1', copy_id: 'c-1', is_main: true }),
    photo('p-2', { figure_id: 'f-1', copy_id: 'c-2', sort_order: 2 }),
    photo('p-3', { figure_id: 'f-2', copy_id: 'c-3', is_main: true }),
    photo('p-4'),
  ]

  it('a copy removed: its photos stay on the figure, of no particular copy, and stay main', () => {
    expect(places(myPhotosWithoutCopy(photos, 'c-1'))).toEqual({
      'p-1': ['f-1', null, 'main', 1],
      'p-2': ['f-1', 'c-2', '', 2],
      'p-3': ['f-2', 'c-3', 'main', 1],
      'p-4': [null, null, '', 1],
    })
    // The others are the same objects, and nothing given is changed.
    expect(myPhotosWithoutCopy(photos, 'c-1')[1]).toBe(photos[1])
    expect(photos[0].copy_id).toBe('c-1')
  })

  it('a figure removed: its photos go back to Unsorted, not main and of no copy', () => {
    expect(places(myPhotosWithoutFigure(photos, 'f-1'))).toEqual({
      'p-1': [null, null, '', 1],
      'p-2': [null, null, '', 2],
      'p-3': ['f-2', 'c-3', 'main', 1],
      'p-4': [null, null, '', 1],
    })
    expect(myPhotosWithoutFigure(photos, 'f-1')[2]).toBe(photos[2])
  })

  it('a photo just saved joins the end; saved again (a retry) it takes its own place, never a second one', () => {
    const added = photo('p-5', { figure_id: 'f-2', sort_order: 2 })
    const once = withMyPhoto(photos, added)
    expect(once.map((item) => item.id)).toEqual(['p-1', 'p-2', 'p-3', 'p-4', 'p-5'])
    const twice = withMyPhoto(once, { ...added, bytes: 1 })
    expect(twice.map((item) => item.id)).toEqual(['p-1', 'p-2', 'p-3', 'p-4', 'p-5'])
    expect(twice[4].bytes).toBe(1)
    // An ordinary photo leaves the figure's main photo alone.
    expect(once[2]).toBe(photos[2])
  })

  it('a photo saved as the main one is the only main photo of its figure in memory', () => {
    // This device thought p-3 was main; the database has just made the new one main.
    const out = withMyPhoto(photos, photo('p-6', { figure_id: 'f-2', is_main: true, sort_order: 2 }))
    expect(out.filter((item) => item.figure_id === 'f-2' && item.is_main).map((item) => item.id)).toEqual(['p-6'])
    // Another figure's main photo is not touched.
    expect(out[0]).toBe(photos[0])
  })
})

// ---------------------------------------------------------------------------------------
// A change to stored photos: what is sent, and what memory does
// ---------------------------------------------------------------------------------------

type Problem = { code?: string; message: string }

function fakeFunctions(answers: Record<string, { error?: Problem }>) {
  const called: Array<{ name: string; args: unknown }> = []
  const client = {
    rpc: async (name: string, args: unknown) => {
      called.push({ name, args })
      const answer = answers[name] ?? {}
      return answer.error ? { data: null, error: answer.error } : { data: null, error: null }
    },
  }
  return { client: client as unknown as SupabaseClient, called }
}

describe('a change to stored photos, as it is sent', () => {
  it('goes to its database function under that function’s own argument names, every one always sent', () => {
    expect(myPhotoCall({ kind: 'assign', ids: ['a', 'b'], figureId: 'f-1', copyId: 'c-1' })).toEqual({ fn: 'assign_my_photos', args: { photo_ids: ['a', 'b'], figure: 'f-1', copy: 'c-1' } })
    // Back to Unsorted: the figure and the copy are sent as null, not left out.
    expect(myPhotoCall({ kind: 'assign', ids: ['a'], figureId: null, copyId: null })).toEqual({ fn: 'assign_my_photos', args: { photo_ids: ['a'], figure: null, copy: null } })
    // "Make main" and "Which copy is this?" say where this device believes the photo is, so the database can refuse a moved one.
    expect(myPhotoCall({ kind: 'main', id: 'a', figureId: 'f-1' })).toEqual({ fn: 'set_main_my_photo', args: { photo: 'a', figure: 'f-1' } })
    expect(myPhotoCall({ kind: 'copy', id: 'a', figureId: 'f-1', copyId: 'c-1' })).toEqual({ fn: 'set_my_photo_copy', args: { photo: 'a', figure: 'f-1', copy: 'c-1' } })
    // "None": the copy is sent as null, not left out, and it is never sent as a move.
    expect(myPhotoCall({ kind: 'copy', id: 'a', figureId: 'f-1', copyId: null })).toEqual({ fn: 'set_my_photo_copy', args: { photo: 'a', figure: 'f-1', copy: null } })
    expect(myPhotoCall({ kind: 'order', ids: ['b', 'a', 'c'] })).toEqual({ fn: 'order_my_photos', args: { photo_ids: ['b', 'a', 'c'] } })
  })

  it('names a photo once, at its first place, and sends nothing for an empty list', async () => {
    expect(myPhotoCall({ kind: 'order', ids: ['b', 'a', 'b', 'c', 'a'] })?.args).toEqual({ photo_ids: ['b', 'a', 'c'] })
    expect(myPhotoCall({ kind: 'assign', ids: [], figureId: 'f-1', copyId: null })).toBeNull()
    expect(myPhotoCall({ kind: 'order', ids: [] })).toBeNull()
    const { client, called } = fakeFunctions({})
    expect(await sendMyPhotoChange(client, { kind: 'order', ids: [] }, async () => {})).toBe(false)
    expect(called).toEqual([])
  })

  it('sends it once and reads nothing again when it works', async () => {
    const { client, called } = fakeFunctions({})
    let reread = 0
    expect(await sendMyPhotoChange(client, { kind: 'assign', ids: ['a'], figureId: 'f-1', copyId: null }, async () => void reread++)).toBe(true)
    expect(called).toEqual([{ name: 'assign_my_photos', args: { photo_ids: ['a'], figure: 'f-1', copy: null } }])
    expect(reread).toBe(0)
  })

  it('when the database refuses, reads the latest first and then says why in the database’s own words', async () => {
    const { client } = fakeFunctions({ assign_my_photos: { error: { code: 'P0001', message: 'That figure no longer exists.' } } })
    const order: string[] = []
    const problem = await sendMyPhotoChange(client, { kind: 'assign', ids: ['a'], figureId: 'f-gone', copyId: null }, async () => void order.push('read again')).catch((thrown: unknown) => {
      order.push('refused')
      return thrown
    })
    expect(order).toEqual(['read again', 'refused'])
    expect(problem).toBeInstanceOf(DataError)
    expect((problem as DataError).message).toBe('That figure no longer exists. Nothing was changed.')
  })

  it('with no answer at all it reads again too (the change may have been made), and still fails so he can try again', async () => {
    const { client, called } = fakeFunctions({ set_main_my_photo: { error: { message: 'TypeError: Load failed' } } })
    let reread = 0
    await expect(sendMyPhotoChange(client, { kind: 'main', id: 'a', figureId: 'f-1' }, async () => void reread++)).rejects.toThrow(/Can’t reach the database/)
    expect(reread).toBe(1)
    // Not sent a second time on its own.
    expect(called).toHaveLength(1)
    // A failed read does not hide the reason.
    await expect(sendMyPhotoChange(client, { kind: 'main', id: 'a', figureId: 'f-1' }, () => Promise.reject(new Error('offline')))).rejects.toThrow(/Can’t reach the database/)
  })

  it('no answer, but the read that follows shows the photos where he asked: it was saved, and nothing says "try again"', async () => {
    const lost = { error: { message: 'TypeError: Load failed' } }
    // "Send back to Unsorted" reached the database; only its answer was lost.
    const { client, called } = fakeFunctions({ assign_my_photos: lost })
    let held = [photo('a', { figure_id: 'f-1', is_main: true }), photo('b', { figure_id: 'f-1', sort_order: 2 })]
    const arrives = async () => {
      held = [photo('a'), photo('b', { figure_id: 'f-1', is_main: true, sort_order: 2 })]
    }
    expect(await sendMyPhotoChange(client, { kind: 'assign', ids: ['a'], figureId: null, copyId: null }, arrives, () => ({ myPhotos: held }))).toBe(true)
    // Sent once: finding it done is not a second try.
    expect(called).toHaveLength(1)

    // "Put 2 photos on F", on a copy: the same.
    held = [photo('a'), photo('b', { sort_order: 2 })]
    const filed = async () => {
      held = [photo('a', { figure_id: 'f-1', copy_id: 'c-1', is_main: true }), photo('b', { figure_id: 'f-1', copy_id: 'c-1', sort_order: 2 })]
    }
    expect(await sendMyPhotoChange(client, { kind: 'assign', ids: ['a', 'b'], figureId: 'f-1', copyId: 'c-1' }, filed, () => ({ myPhotos: held }))).toBe(true)
  })

  it('no answer, and the read that follows shows it was not made (or only partly): it fails, so he can try again', async () => {
    const { client } = fakeFunctions({ assign_my_photos: { error: { message: 'TypeError: Load failed' } } })
    const still = [photo('a', { figure_id: 'f-1', is_main: true }), photo('b', { figure_id: 'f-1', sort_order: 2 })]
    let reread = 0
    await expect(sendMyPhotoChange(client, { kind: 'assign', ids: ['a'], figureId: null, copyId: null }, async () => void reread++, () => ({ myPhotos: still }))).rejects.toThrow(/Can’t reach the database/)
    expect(reread).toBe(1)
    // One of two is where he asked, the other is not (moved on the other device): not "saved".
    const partly = [photo('a', { figure_id: 'f-2', is_main: true }), photo('b', { figure_id: 'f-1', is_main: true })]
    await expect(sendMyPhotoChange(client, { kind: 'assign', ids: ['a', 'b'], figureId: 'f-2', copyId: null }, async () => {}, () => ({ myPhotos: partly }))).rejects.toThrow(/Can’t reach the database/)
  })

  it('no answer, and the app could not read again either: what it holds proves nothing, so it fails', async () => {
    const { client } = fakeFunctions({ assign_my_photos: { error: { message: 'TypeError: Load failed' } } })
    // Memory already shows the photo in Unsorted, but it was not read just now.
    const held = [photo('a')]
    await expect(sendMyPhotoChange(client, { kind: 'assign', ids: ['a'], figureId: null, copyId: null }, () => Promise.reject(new Error('offline')), () => ({ myPhotos: held }))).rejects.toThrow(/Can’t reach the database/)
  })

  it('a deliberate "no" is never turned into "saved", whatever the read that follows shows', async () => {
    const { client } = fakeFunctions({ assign_my_photos: { error: { code: 'P0001', message: 'That photo has been moved to another place.' } } })
    const held = [photo('a')]
    await expect(sendMyPhotoChange(client, { kind: 'assign', ids: ['a'], figureId: null, copyId: null }, async () => {}, () => ({ myPhotos: held }))).rejects.toThrow(/moved to another place/)
  })

  it('knows when what a change asks for is already so, for each kind of change', () => {
    const photos = [
      photo('a', { figure_id: 'f-1', copy_id: 'c-1', is_main: true, sort_order: 1 }),
      photo('b', { figure_id: 'f-1', sort_order: 2 }),
      photo('c', { figure_id: 'f-1', sort_order: 3 }),
      photo('u', { sort_order: 1 }),
    ]
    // Put on a figure: every photo named is on it, of exactly the copy asked for ("None" means of no copy).
    expect(myPhotoChangeDone(photos, { kind: 'assign', ids: ['b', 'c'], figureId: 'f-1', copyId: null })).toBe(true)
    expect(myPhotoChangeDone(photos, { kind: 'assign', ids: ['a', 'b'], figureId: 'f-1', copyId: null })).toBe(false)
    expect(myPhotoChangeDone(photos, { kind: 'assign', ids: ['a'], figureId: 'f-1', copyId: 'c-1' })).toBe(true)
    expect(myPhotoChangeDone(photos, { kind: 'assign', ids: ['b'], figureId: 'f-2', copyId: null })).toBe(false)
    // Back to Unsorted.
    expect(myPhotoChangeDone(photos, { kind: 'assign', ids: ['u', 'u'], figureId: null, copyId: null })).toBe(true)
    expect(myPhotoChangeDone(photos, { kind: 'assign', ids: ['u', 'b'], figureId: null, copyId: null })).toBe(false)
    // A photo this device does not hold, or no photo at all, is never "done".
    expect(myPhotoChangeDone(photos, { kind: 'assign', ids: ['x'], figureId: null, copyId: null })).toBe(false)
    expect(myPhotoChangeDone(photos, { kind: 'assign', ids: [], figureId: null, copyId: null })).toBe(false)
    // Make main: main, on the figure the change names.
    expect(myPhotoChangeDone(photos, { kind: 'main', id: 'a', figureId: 'f-1' })).toBe(true)
    expect(myPhotoChangeDone(photos, { kind: 'main', id: 'b', figureId: 'f-1' })).toBe(false)
    expect(myPhotoChangeDone(photos, { kind: 'main', id: 'a', figureId: 'f-2' })).toBe(false)
    expect(myPhotoChangeDone(photos, { kind: 'main', id: 'u', figureId: null })).toBe(false)
    // Which copy: that copy (or none), on the figure the change names.
    expect(myPhotoChangeDone(photos, { kind: 'copy', id: 'a', figureId: 'f-1', copyId: 'c-1' })).toBe(true)
    expect(myPhotoChangeDone(photos, { kind: 'copy', id: 'a', figureId: 'f-1', copyId: null })).toBe(false)
    expect(myPhotoChangeDone(photos, { kind: 'copy', id: 'b', figureId: 'f-1', copyId: null })).toBe(true)
    expect(myPhotoChangeDone(photos, { kind: 'copy', id: 'b', figureId: 'f-2', copyId: null })).toBe(false)
    // A new order: numbered 1, 2, 3 as given, all in one place.
    expect(myPhotoChangeDone(photos, { kind: 'order', ids: ['a', 'b', 'c'] })).toBe(true)
    expect(myPhotoChangeDone(photos, { kind: 'order', ids: ['b', 'a', 'c'] })).toBe(false)
    expect(myPhotoChangeDone(photos, { kind: 'order', ids: ['u', 'b'] })).toBe(false)
    expect(myPhotoChangeDone(photos, { kind: 'order', ids: ['a', 'x'] })).toBe(false)
  })

  it('does not read again for any other problem, and says when the database is not ready for photos', async () => {
    const { client } = fakeFunctions({ order_my_photos: { error: { code: 'PGRST202', message: 'Could not find the function public.order_my_photos' } } })
    let reread = 0
    await expect(sendMyPhotoChange(client, { kind: 'order', ids: ['a'] }, async () => void reread++)).rejects.toThrow(/has not been set up for this yet/)
    expect(reread).toBe(0)
  })

  it('refuses a copy with no figure, or a copy of another figure, before anything is sent', () => {
    const copies = [{ id: 'c-1', figure_id: 'f-1' }] as Copy[]
    expect(() => checkMyPhotoPlace({ copies }, null, 'c-1')).toThrow(MY_PHOTO_COPY_NEEDS_FIGURE)
    expect(() => checkMyPhotoPlace({ copies }, 'f-2', 'c-1')).toThrow(MY_PHOTO_COPY_OF_ANOTHER)
    expect(() => checkMyPhotoPlace({ copies }, 'f-1', 'c-1')).not.toThrow()
    expect(() => checkMyPhotoPlace({ copies }, 'f-1', null)).not.toThrow()
    expect(() => checkMyPhotoPlace({ copies }, null, null)).not.toThrow()
    // A copy this device has not heard of yet is left for the database to judge.
    expect(() => checkMyPhotoPlace({ copies }, 'f-1', 'c-new')).not.toThrow()
    // The same words the database uses.
    expect(MY_PHOTO_COPY_NEEDS_FIGURE).toBe('Choose the figure before saying which copy a photo shows.')
    expect(MY_PHOTO_COPY_OF_ANOTHER).toBe('That copy is not a copy of this figure.')
    expect(MY_PHOTO_MOVED).toBe('That photo has been moved to another place.')
  })
})

describe('memory after a change to stored photos', () => {
  const start = [
    photo('a', { figure_id: 'f-1', is_main: true, sort_order: 1 }),
    photo('b', { figure_id: 'f-1', sort_order: 2, copy_id: 'c-1' }),
    photo('c', { figure_id: 'f-1', sort_order: 3 }),
    photo('d', { figure_id: 'f-2', is_main: true, sort_order: 1 }),
    photo('u1', { sort_order: 1 }),
    photo('u2', { sort_order: 2 }),
  ]
  const after = (change: MyPhotoChange, from: MyPhoto[] = start) => places(applyMyPhotoChange(from, change))

  it('out of Unsorted onto a figure with photos: they join the end in the order given, and its main photo stays', () => {
    expect(after({ kind: 'assign', ids: ['u2', 'u1'], figureId: 'f-1', copyId: null })).toMatchObject({
      a: ['f-1', null, 'main', 1],
      u2: ['f-1', null, '', 4],
      u1: ['f-1', null, '', 5],
    })
  })

  it('onto a figure with no photos: the first to arrive becomes its main photo', () => {
    expect(after({ kind: 'assign', ids: ['u2', 'u1'], figureId: 'f-3', copyId: 'c-9' })).toMatchObject({
      u2: ['f-3', 'c-9', 'main', 1],
      u1: ['f-3', 'c-9', '', 2],
    })
  })

  it('the main photo leaves: the first remaining photo of the figure it left becomes main', () => {
    expect(after({ kind: 'assign', ids: ['a'], figureId: 'f-2', copyId: null })).toEqual({
      a: ['f-2', null, '', 2],
      b: ['f-1', 'c-1', 'main', 2],
      c: ['f-1', null, '', 3],
      d: ['f-2', null, 'main', 1],
      u1: [null, null, '', 1],
      u2: [null, null, '', 2],
    })
  })

  it('back to Unsorted: not main, of no copy, at the end of the Unsorted ones', () => {
    expect(after({ kind: 'assign', ids: ['b', 'd'], figureId: null, copyId: null })).toMatchObject({
      b: [null, null, '', 3],
      d: [null, null, '', 4],
      a: ['f-1', null, 'main', 1],
    })
  })

  it('"Which copy is this?": the photo keeps its place and stays main; only its copy changes', () => {
    expect(after({ kind: 'copy', id: 'a', figureId: 'f-1', copyId: 'c-2' })).toEqual({ ...places(start), a: ['f-1', 'c-2', 'main', 1] })
    expect(after({ kind: 'copy', id: 'b', figureId: 'f-1', copyId: null })).toEqual({ ...places(start), b: ['f-1', null, '', 2] })
    // Nothing to change, a photo this device does not hold, an Unsorted photo: the very same list comes back.
    expect(applyMyPhotoChange(start, { kind: 'copy', id: 'b', figureId: 'f-1', copyId: 'c-1' })).toBe(start)
    expect(applyMyPhotoChange(start, { kind: 'copy', id: 'nope', figureId: 'f-1', copyId: 'c-1' })).toBe(start)
    expect(applyMyPhotoChange(start, { kind: 'copy', id: 'u1', figureId: null, copyId: null })).toBe(start)
  })

  it('"Which copy is this?" and "Make main" never touch a photo that is not on the figure the change names', () => {
    // Memory holds photo a on f-1. A change that says it is on f-2 is one the database refuses, so memory stays as it is:
    // the photo is not moved, f-2's main photo is not replaced, and a is not marked as showing a copy of another figure.
    expect(applyMyPhotoChange(start, { kind: 'copy', id: 'a', figureId: 'f-2', copyId: 'c-9' })).toBe(start)
    expect(applyMyPhotoChange(start, { kind: 'copy', id: 'a', figureId: null, copyId: null })).toBe(start)
    expect(applyMyPhotoChange(start, { kind: 'main', id: 'c', figureId: 'f-2' })).toBe(start)
    expect(applyMyPhotoChange(start, { kind: 'main', id: 'c', figureId: null })).toBe(start)
  })

  it('several photos put on a figure and a copy at once: one already there keeps its place and stays main; only its copy changes', () => {
    expect(after({ kind: 'assign', ids: ['a', 'b'], figureId: 'f-1', copyId: 'c-2' })).toMatchObject({ a: ['f-1', 'c-2', 'main', 1], b: ['f-1', 'c-2', '', 2], c: ['f-1', null, '', 3] })
    expect(after({ kind: 'assign', ids: ['b'], figureId: 'f-1', copyId: null })).toMatchObject({ b: ['f-1', null, '', 2] })
    // Nothing to change: the very same objects come back.
    const same = applyMyPhotoChange(start, { kind: 'assign', ids: ['b'], figureId: 'f-1', copyId: 'c-1' })
    expect(same.every((item, index) => item === start[index])).toBe(true)
  })

  it('a new main photo: the figure’s other photos stop being main, other figures are left alone', () => {
    const out = applyMyPhotoChange(start, { kind: 'main', id: 'c', figureId: 'f-1' })
    expect(places(out)).toMatchObject({ a: ['f-1', null, '', 1], c: ['f-1', null, 'main', 3], d: ['f-2', null, 'main', 1] })
    expect(out[3]).toBe(start[3])
    // An Unsorted photo cannot be a main photo, and a photo this device does not hold changes nothing.
    expect(applyMyPhotoChange(start, { kind: 'main', id: 'u1', figureId: null })).toBe(start)
    expect(applyMyPhotoChange(start, { kind: 'main', id: 'nope', figureId: 'f-1' })).toBe(start)
  })

  it('a new order: 1, 2, 3 as given; a photo not named (added on the other device) follows, never lands in the middle', () => {
    expect(after({ kind: 'order', ids: ['c', 'a', 'b'] })).toMatchObject({ c: ['f-1', null, '', 1], a: ['f-1', null, 'main', 2], b: ['f-1', 'c-1', '', 3] })
    expect(after({ kind: 'order', ids: ['c', 'a'] })).toMatchObject({ c: ['f-1', null, '', 1], a: ['f-1', null, 'main', 2], b: ['f-1', 'c-1', '', 3] })
    expect(after({ kind: 'order', ids: ['u2', 'u1'] })).toMatchObject({ u2: [null, null, '', 1], u1: [null, null, '', 2], a: ['f-1', null, 'main', 1] })
    // Photos that are not all in one place: the database refuses, and memory is left as it is.
    expect(applyMyPhotoChange(start, { kind: 'order', ids: ['a', 'd'] })).toBe(start)
  })

  it('never changes the list it was given', () => {
    const before = structuredClone(start)
    applyMyPhotoChange(start, { kind: 'assign', ids: ['a', 'u1'], figureId: 'f-2', copyId: null })
    applyMyPhotoChange(start, { kind: 'order', ids: ['c', 'b', 'a'] })
    applyMyPhotoChange(start, { kind: 'main', id: 'b', figureId: 'f-1' })
    applyMyPhotoChange(start, { kind: 'copy', id: 'b', figureId: 'f-1', copyId: 'c-2' })
    expect(start).toEqual(before)
  })
})

// ---------------------------------------------------------------------------------------
// Memory and the real database functions agree (a throwaway in-memory database)
// ---------------------------------------------------------------------------------------

const MIGRATIONS = fileURLToPath(new URL('../../supabase/migrations/', import.meta.url))
const U1 = '11111111-1111-1111-1111-111111111111'
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

/** A repeatable stream of numbers from 0 up to (not including) 1, so a failure can be run again exactly. */
function numbers(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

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
  expect(files).toContain('0014_my_photos.sql')
  for (const file of files) await pg.exec(readFileSync(MIGRATIONS + file, 'utf8'))
  // Everything from here on is done as the signed-in owner, as the app does it.
  await pg.exec(`select set_config('request.jwt.claim.sub', '${U1}', false); set role authenticated;`)
  return pg
}

type Row = Record<string, unknown>

/** His photos read back with the app's own column list and converter, as loadAll would hold them. */
async function readPhotos(pg: PGlite): Promise<MyPhoto[]> {
  const { rows } = await pg.query(`select ${MY_PHOTO_COLUMNS} from public.my_photos order by id`)
  return (rows as Row[]).map((row) => myPhotoFromRow({ ...row, created_at: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at) } as unknown as MyPhoto))
}

/** Sends a change to the real database function, by the argument names the app uses. Gives the refusal's words, or null when it worked. */
async function sendToDatabase(pg: PGlite, change: MyPhotoChange): Promise<string | null> {
  const call = myPhotoCall(change)
  if (call === null) return null
  const names = Object.keys(call.args)
  const values = names.map((name) => {
    const value = call.args[name]
    return Array.isArray(value) ? `{${value.join(',')}}` : (value as string | null)
  })
  const list = names.map((name, index) => `${name} => $${index + 1}::text::${Array.isArray(call.args[name]) ? 'uuid[]' : 'uuid'}`).join(', ')
  try {
    await pg.query(`select public.${call.fn}(${list})`, values)
    return null
  } catch (problem) {
    return problem instanceof Error ? problem.message : String(problem)
  }
}

describe('memory and the database functions of migration 0014 follow the same rules', () => {
  it('after every change, what memory holds is what the database holds', async () => {
    const pg = await throwawayDatabase()
    const one = async (sql: string, params?: unknown[]) => ((await pg.query(sql, params)).rows as Row[])[0].id as string
    const brand = await one(`insert into public.brands (name) values ('Thrilljoy') returning id`)
    const release = await one(`insert into public.releases (brand_id, name) values ($1, 'PIX! Harry Potter') returning id`, [brand])
    const figures: string[] = []
    const copiesOf = new Map<string, string[]>()
    for (const [index, name] of ['Bellatrix', 'Draco Malfoy', 'Dobby'].entries()) {
      const figure = await one(`insert into public.figures (release_id, name, variant) values ($1, $2, $3) returning id`, [release, name, index === 1 ? 'Chase' : `Hero ${index}`])
      figures.push(figure)
      const copies: string[] = []
      for (let n = 0; n < 2; n += 1) copies.push(await one(`insert into public.copies (release_id, figure_id, bucket, status) values ($1, $2, 'for_sale', 'in_hand') returning id`, [release, figure]))
      copiesOf.set(figure, copies)
    }

    // Twelve photos: some on figures (each such figure with one main photo), some Unsorted.
    // Several were added at the very same moment, so the order falls back on the id.
    const ids = Array.from({ length: 12 }, (_, index) => uuid(index + 1))
    for (const [index, id] of ids.entries()) {
      const figure = index < 4 ? figures[0] : index < 6 ? figures[1] : null
      const created = index % 3 === 0 ? '2026-11-30T12:00:00Z' : `2026-11-${String(10 + index).padStart(2, '0')}T12:00:00Z`
      const paths = myPhotoPaths(U1, id)
      await pg.query(
        `insert into public.my_photos (id, figure_id, path, thumb_path, width, height, bytes, is_main, sort_order, created_at) values ($1, $2, $3, $4, 1600, 1200, 400000, $5, $6, $7)`,
        [id, figure, paths.path, paths.thumb_path, index === 1 || index === 4, (index % 4) + 1, created],
      )
    }

    let memory = await readPhotos(pg)
    expect(memory).toHaveLength(12)
    const next = numbers(20261130)
    const pick = <T>(list: T[]): T => list[Math.floor(next() * list.length)]
    const some = (list: string[], most: number) => {
      const count = 1 + Math.floor(next() * most)
      return Array.from({ length: count }, () => pick(list))
    }

    let worked = 0
    let refused = 0
    const kinds = { assign: 0, main: 0, copy: 0, order: 0 }
    // Where this device holds a photo: what its screen shows, and so what "Make main" and "Which copy is this?" send.
    const heldOn = (id: string) => memory.find((item) => item.id === id)?.figure_id ?? null
    for (let step = 0; step < 260; step += 1) {
      if (step % 13 === 12) {
        // Two devices adding at once can leave photos with the same number (and a plain record starts at 0).
        // Give every photo the same one now and then, so "which comes first" falls back on age, then on the id.
        const same = step % 2 === 0 ? 1 : -3
        await pg.query(`update public.my_photos set sort_order = $1`, [same])
        memory = memory.map((item) => ({ ...item, sort_order: same }))
      }
      const roll = next()
      let change: MyPhotoChange
      if (roll < 0.55) {
        // Put a few photos (sometimes the same one twice) on a figure or back to Unsorted, sometimes naming a copy.
        const figureId = next() < 0.25 ? null : pick(figures)
        const copyId = figureId !== null && next() < 0.4 ? pick(copiesOf.get(next() < 0.9 ? figureId : pick(figures))!) : null
        change = { kind: 'assign', ids: some(ids, 4), figureId, copyId }
      } else if (roll < 0.68) {
        const id = pick(ids)
        change = { kind: 'main', id, figureId: heldOn(id) }
      } else if (roll < 0.8) {
        // "Which copy is this?": mostly a copy of the photo's own figure or "none", sometimes a copy of another figure.
        const id = pick(ids)
        const figureId = heldOn(id)
        const copyId = next() < 0.3 ? null : pick(copiesOf.get(figureId !== null && next() < 0.85 ? figureId : pick(figures))!)
        change = { kind: 'copy', id, figureId, copyId }
      } else {
        // Mostly the photos of one place in a shuffled order, sometimes with one left out, sometimes a mix that must be refused.
        const place = next() < 0.25 ? null : pick(figures)
        const there = memory.filter((item) => item.figure_id === place).map((item) => item.id)
        const shuffled = [...there].sort(() => next() - 0.5)
        // Photos this device had not heard of: one or more left out.
        while (shuffled.length > 1 && next() < 0.45) shuffled.pop()
        change = { kind: 'order', ids: next() < 0.1 ? some(ids, 3) : shuffled }
      }

      const before = memory
      const why = await sendToDatabase(pg, change)
      if (why === null) {
        // The app applies the change to memory only once the database has made it.
        memory = applyMyPhotoChange(memory, change)
        if (myPhotoCall(change) !== null) {
          worked += 1
          kinds[change.kind] += 1
        }
      } else {
        refused += 1
        expect(why, `step ${step}`).toMatch(/That copy is not a copy of this figure\.|Put this photo on a figure first\.|Those photos are not all on the same figure\.|Choose the figure before saying which copy a photo shows\./)
      }
      const held = await readPhotos(pg)
      expect(places(memory), `step ${step}: ${JSON.stringify(change)}`).toEqual(places(held))
      // A refusal changes nothing in the database either.
      if (why !== null) expect(places(held)).toEqual(places(before))
      // The rules that must always hold: one main photo per figure at most, none in Unsorted, a copy only on a figure.
      for (const figure of figures) expect(held.filter((item) => item.figure_id === figure && item.is_main).length).toBeLessThanOrEqual(1)
      expect(held.some((item) => item.figure_id === null && (item.is_main || item.copy_id !== null))).toBe(false)
    }
    // The walk really did exercise all four functions, and their refusals.
    expect(kinds.assign).toBeGreaterThan(60)
    expect(kinds.main).toBeGreaterThan(10)
    expect(kinds.copy).toBeGreaterThan(10)
    expect(kinds.order).toBeGreaterThan(25)
    expect(refused).toBeGreaterThan(10)
    expect(worked + refused).toBeGreaterThan(200)

    // Removing a copy, then a figure: memory's two rules against what the database does on its own.
    const withCopy = memory.find((item) => item.copy_id !== null)
    expect(withCopy).toBeDefined()
    await pg.query(`delete from public.copies where id = $1`, [withCopy!.copy_id])
    memory = myPhotosWithoutCopy(memory, withCopy!.copy_id!)
    expect(places(memory)).toEqual(places(await readPhotos(pg)))

    const busiest = figures.map((figure) => ({ figure, count: memory.filter((item) => item.figure_id === figure).length })).sort((a, b) => b.count - a.count)[0]
    expect(busiest.count).toBeGreaterThan(0)
    await pg.query(`delete from public.copies where figure_id = $1`, [busiest.figure])
    await pg.query(`delete from public.figures where id = $1`, [busiest.figure])
    memory = myPhotosWithoutFigure(memory, busiest.figure)
    const held = await readPhotos(pg)
    expect(places(memory)).toEqual(places(held))
    // And a fresh read settles to the very same thing.
    expect(settleMyPhotos(held, figures.filter((figure) => figure !== busiest.figure).map((id) => ({ id })), [])).toEqual(held.map((item) => ({ ...item, copy_id: null })))
    await pg.close()
  }, 60_000)

  it('a device with old data cannot move a photo back or change another figure’s main photo: it is refused, nothing changes, and it reads again', async () => {
    const pg = await throwawayDatabase()
    const one = async (sql: string, params?: unknown[]) => ((await pg.query(sql, params)).rows as Row[])[0].id as string
    const brand = await one(`insert into public.brands (name) values ('Thrilljoy') returning id`)
    const release = await one(`insert into public.releases (brand_id, name) values ($1, 'PIX! Batman') returning id`, [brand])
    const figureF = await one(`insert into public.figures (release_id, name, variant) values ($1, 'The Flash', 'Hero') returning id`, [release])
    const figureG = await one(`insert into public.figures (release_id, name, variant) values ($1, 'The Flash', 'Chase') returning id`, [release])
    const copyOfF = await one(`insert into public.copies (release_id, figure_id, bucket, status) values ($1, $2, 'for_sale', 'in_hand') returning id`, [release, figureF])
    const copyOfG = await one(`insert into public.copies (release_id, figure_id, bucket, status) values ($1, $2, 'for_sale', 'in_hand') returning id`, [release, figureG])
    // X is the main photo of F and Y and W are its other photos; Z is the main photo of G.
    const [X, Y, W, Z] = [uuid(1), uuid(2), uuid(3), uuid(4)]
    for (const [id, figure, main, sort] of [[X, figureF, true, 1], [Y, figureF, false, 2], [W, figureF, false, 3], [Z, figureG, true, 1]] as const) {
      const paths = myPhotoPaths(U1, id)
      await pg.query(`insert into public.my_photos (id, figure_id, path, thumb_path, bytes, is_main, sort_order) values ($1, $2, $3, $4, 400000, $5, $6)`, [id, figure, paths.path, paths.thumb_path, main, sort])
    }

    // The phone reads everything, and is then left open on F's page.
    let phone = await readPhotos(pg)
    // On the Mac he moves X and W to G (X showing G's copy). F's main photo is now Y.
    expect(await sendToDatabase(pg, { kind: 'assign', ids: [X, W], figureId: figureG, copyId: copyOfG })).toBeNull()
    const onTheMac = places(await readPhotos(pg))
    expect(onTheMac).toMatchObject({ [X]: [figureG, copyOfG, '', 2], [W]: [figureG, copyOfG, '', 3], [Y]: [figureF, null, 'main', 2], [Z]: [figureG, null, 'main', 1] })

    // The phone's way to the database: the real functions, answering the way the app's connection does.
    let reads = 0
    const client = {
      rpc: async (name: string, args: Record<string, unknown>) => {
        expect(myPhotoCall(change)).toEqual({ fn: name, args })
        const why = await sendToDatabase(pg, change)
        return why === null ? { data: null, error: null } : { data: null, error: { code: 'P0001', message: why } }
      },
    } as unknown as SupabaseClient
    let change: MyPhotoChange
    const fromThePhone = async (sent: MyPhotoChange) => {
      change = sent
      // As the app does it: send; when it worked, the same change in memory; a refusal reads everything again first.
      await sendMyPhotoChange(client, sent, async () => {
        reads += 1
        phone = await readPhotos(pg)
      })
      phone = applyMyPhotoChange(phone, sent)
    }

    // What the phone's screen still shows: X, W and Y on F.
    const tries: MyPhotoChange[] = [
      // "Which copy is this?" on X, as F's page offers it: one of F's copies, and "None".
      { kind: 'copy', id: X, figureId: figureF, copyId: copyOfF },
      { kind: 'copy', id: X, figureId: figureF, copyId: null },
      // "Make main" on W, which the phone holds as an ordinary photo of F.
      { kind: 'main', id: W, figureId: figureF },
    ]
    for (const [index, sent] of tries.entries()) {
      // Each try starts from the old memory again (the phone had not caught up).
      phone = phone.map((item) => (item.id === X ? { ...item, figure_id: figureF, copy_id: null, is_main: true, sort_order: 1 } : item.id === W ? { ...item, figure_id: figureF, copy_id: null, sort_order: 3 } : item.id === Y ? { ...item, is_main: false } : item))
      const problem = await fromThePhone(sent).catch((thrown: unknown) => thrown)
      expect(problem, JSON.stringify(sent)).toBeInstanceOf(DataError)
      expect((problem as DataError).message).toBe(`${MY_PHOTO_MOVED} Nothing was changed.`)
      // Nothing the Mac did was undone: X is not back on F, its copy is still on it, and G's main photo is still Z.
      expect(places(await readPhotos(pg)), JSON.stringify(sent)).toEqual(onTheMac)
      // And the phone has read again, so it now shows what is true.
      expect(reads).toBe(index + 1)
      expect(places(phone)).toEqual(onTheMac)
    }

    // Once it has caught up, the same taps on G's page work, and memory follows the database.
    await fromThePhone({ kind: 'main', id: W, figureId: figureG })
    await fromThePhone({ kind: 'copy', id: X, figureId: figureG, copyId: null })
    const held = places(await readPhotos(pg))
    expect(held).toMatchObject({ [X]: [figureG, null, '', 2], [W]: [figureG, copyOfG, 'main', 3], [Z]: [figureG, null, '', 1], [Y]: [figureF, null, 'main', 2] })
    expect(places(phone)).toEqual(held)
    expect(reads).toBe(tries.length)
    await pg.close()
  }, 60_000)

  it('the record the app adds for a new photo is one the real table takes, once', async () => {
    const pg = await throwawayDatabase()
    const one = async (sql: string, params?: unknown[]) => ((await pg.query(sql, params)).rows as Row[])[0].id as string
    const brand = await one(`insert into public.brands (name) values ('Funko') returning id`)
    const release = await one(`insert into public.releases (brand_id, name, standalone) values ($1, 'Aaron Burr #02', true) returning id`, [brand])
    const figure = await one(`insert into public.figures (release_id, name, variant) values ($1, 'Aaron Burr', 'Standard') returning id`, [release])
    const copy = await one(`insert into public.copies (release_id, figure_id, bucket, status) values ($1, $2, 'greg', 'in_hand') returning id`, [release, figure])

    // What saveMyPhoto sends is caught by a stand-in, then given to the real table as it is.
    const insertInto = async (values: Row) => {
      const columns = Object.keys(values)
      await pg.query(`insert into public.my_photos (${columns.join(', ')}) select ${columns.join(', ')} from json_populate_record(null::public.my_photos, $1::text::json)`, [JSON.stringify(values)])
    }
    let memory: MyPhoto[] = []
    const add = async (id: string, where: { figureId?: string | null; copyId?: string | null }) => {
      const backend = fakeBackend()
      await saveMyPhoto(backend.client, 'photos', U1, picture(300000, 20000), { new_id: id, ...where }, () => ({ myPhotos: memory, copies: [{ id: copy, figure_id: figure }] as Copy[] }), async () => {})
      await insertInto(backend.rows[0])
      memory = await readPhotos(pg)
    }

    await add(uuid(1), { figureId: figure, copyId: copy })
    await add(uuid(2), { figureId: figure })
    await add(uuid(3), {})
    expect(places(memory)).toEqual({
      [uuid(1)]: [figure, copy, 'main', 1],
      [uuid(2)]: [figure, null, '', 2],
      [uuid(3)]: [null, null, '', 1],
    })
    expect(memory[0]).toMatchObject({ ...myPhotoPaths(U1, uuid(1)), width: 1600, height: 1200, bytes: 320000 })
    expect(typeof memory[0].created_at).toBe('string')

    // The same photo a second time is refused by the table (the app then reads the first one back).
    const backend = fakeBackend()
    await saveMyPhoto(backend.client, 'photos', U1, picture(300000, 20000), { new_id: uuid(1), figureId: figure }, () => ({ myPhotos: [], copies: [] }), async () => {})
    await expect(insertInto(backend.rows[0])).rejects.toThrow(/my_photos_pkey/)
    // And a second main photo for the figure is refused by the rule the app looks for.
    await expect(insertInto({ ...backend.rows[0], id: uuid(9), path: 'x/mine/9.jpg', thumb_path: 'x/mine/9_t.jpg' })).rejects.toThrow(/my_photos_one_main_per_figure/)
    expect(await readPhotos(pg)).toHaveLength(3)
    await pg.close()
  }, 60_000)
})

// ---------------------------------------------------------------------------------------
// Adding a photo: the two files, then its record, once however often it is tried
// ---------------------------------------------------------------------------------------

const picture = (full: number, thumb: number): ReadyPicture => ({ full: new Blob([new Uint8Array(full)], { type: 'image/jpeg' }), thumb: new Blob([new Uint8Array(thumb)], { type: 'image/jpeg' }), width: 1600, height: 1200 })

const LOST: Problem = { message: 'TypeError: Load failed' }
const DUPLICATE_FILE = { statusCode: '409', error: 'Duplicate', message: 'The resource already exists', status: 400 }

/**
 * A stand-in for the database and the private file storage. It keeps the photo records and
 * the files, refuses a record whose id is taken and a second main photo for a figure, and
 * can be out of reach (nothing lands), lose an answer (the save lands, the reply does not),
 * or turn a request away.
 */
function fakeBackend(start: { rows?: Row[]; files?: string[] } = {}) {
  const rows: Row[] = structuredClone(start.rows ?? [])
  const files = new Map<string, Blob>((start.files ?? []).map((path) => [path, new Blob(['x'])]))
  /** Every request sent, in order: "upload <path>", "insert", "read", "remove <paths>". */
  const sent: string[] = []
  const uploads: Array<{ path: string; options: unknown }> = []
  const lose: string[] = []
  const refuse: Array<{ call: string; problem: Problem & { status?: number; statusCode?: string } }> = []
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
        download: async (path: string) => {
          sent.push(`download ${path}`)
          if (offline) return { data: null, error: LOST }
          const file = files.get(path)
          return file ? { data: file, error: null } : { data: null, error: { message: 'Object not found', status: 400, statusCode: '404' } }
        },
      }),
    },
    from: (table: string) => {
      expect(table).toBe('my_photos')
      return {
        insert: (values: Row) => ({
          select: (columns: string) => ({
            single: async () => {
              sent.push('insert')
              expect(columns).toBe(MY_PHOTO_COLUMNS)
              if (offline) return { data: null, error: LOST }
              const problem = turnedAway('insert')
              if (problem) return { data: null, error: problem }
              if (rows.some((row) => row.id === values.id)) return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "my_photos_pkey"' } }
              if (values.is_main && rows.some((row) => row.figure_id === values.figure_id && row.is_main)) {
                return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "my_photos_one_main_per_figure"' } }
              }
              const row = { ...values, created_at: '2026-11-30T12:00:00+00:00' }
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
              expect(columns).toBe(MY_PHOTO_COLUMNS)
              if (offline) return { data: null, error: LOST }
              const problem = turnedAway('read')
              if (problem) return { data: null, error: problem }
              return { data: structuredClone(rows.find((row) => row[column] === value) ?? null), error: null }
            },
          }),
        }),
      }
    },
  }
  return { client: client as unknown as SupabaseClient, rows, files, sent, uploads, lose, refuse, setOffline: (value: boolean) => void (offline = value) }
}

describe('saveMyPhoto: a photo is added once, however often it is tried', () => {
  const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  const ID = '33333333-3333-4333-8333-333333333333'
  const OTHER = '44444444-4444-4444-8444-444444444444'
  const FULL = `${USER}/mine/${ID}.jpg`
  const THUMB = `${USER}/mine/${ID}_t.jpg`
  const shot = picture(412000, 18500)

  /** This device's memory, and a re-read that fills it from the stand-in database (unless it is out of reach). */
  function device(backend: ReturnType<typeof fakeBackend>, held: MyPhoto[] = [], copies: Array<Pick<Copy, 'id' | 'figure_id'>> = []) {
    const memory: Pick<Db, 'myPhotos' | 'copies'> = { myPhotos: held, copies: copies as Copy[] }
    let reads = 0
    let online = true
    return {
      memory: () => memory,
      reread: async () => {
        reads += 1
        if (!online) throw new Error('offline')
        memory.myPhotos = backend.rows.map((row) => myPhotoFromRow(row as unknown as MyPhoto))
      },
      reads: () => reads,
      setOnline: (value: boolean) => void (online = value),
      save: (id: string, where: { figureId?: string | null; copyId?: string | null } = {}, from: ReadyPicture = shot) =>
        saveMyPhoto(backend.client, 'photos', USER, from, { new_id: id, ...where }, () => memory, async () => {
          reads += 1
          if (!online) throw new Error('offline')
          memory.myPhotos = backend.rows.map((row) => myPhotoFromRow(row as unknown as MyPhoto))
        }),
    }
  }

  it('stores the two files in his own folder, then the record under the id made up for it', async () => {
    const backend = fakeBackend()
    const on = device(backend)
    const saved = await on.save(ID, { figureId: 'f-1' })
    expect(backend.uploads).toEqual([
      { path: FULL, options: { contentType: 'image/jpeg', cacheControl: '31536000', upsert: false } },
      { path: THUMB, options: { contentType: 'image/jpeg', cacheControl: '31536000', upsert: false } },
    ])
    expect(backend.rows).toEqual([
      { id: ID, figure_id: 'f-1', copy_id: null, path: FULL, thumb_path: THUMB, width: 1600, height: 1200, bytes: 430500, is_main: true, sort_order: 1, created_at: '2026-11-30T12:00:00+00:00' },
    ])
    expect(saved).toEqual(backend.rows[0])
    expect(backend.sent).toEqual([`upload ${FULL}`, `upload ${THUMB}`, 'insert'])
    expect(on.reads()).toBe(0)
  })

  it('the first photo of his own on a figure is its main photo; later ones join the end and are not', async () => {
    const backend = fakeBackend()
    const held = [photo('p-1', { figure_id: 'f-1', is_main: true, sort_order: 4 }), photo('p-2', { figure_id: 'f-2', sort_order: 9 }), photo('p-3', { sort_order: 6 })]
    const on = device(backend, held, [{ id: 'c-1', figure_id: 'f-1' }])
    // A figure that has a main photo: an ordinary photo, after its last one. He said which copy it shows.
    expect(await on.save(ID, { figureId: 'f-1', copyId: 'c-1' })).toMatchObject({ figure_id: 'f-1', copy_id: 'c-1', is_main: false, sort_order: 5 })
    // A figure whose photos include no main one (it was removed): this one becomes it.
    expect(await on.save(OTHER, { figureId: 'f-2' })).toMatchObject({ figure_id: 'f-2', is_main: true, sort_order: 10 })
    // Into Unsorted: never a main photo, after the last Unsorted one.
    expect(await on.save('55555555-5555-4555-8555-555555555555')).toMatchObject({ figure_id: null, copy_id: null, is_main: false, sort_order: 7 })
  })

  it('a photo this device already holds was saved by an earlier try: it is handed back and nothing is sent', async () => {
    const backend = fakeBackend()
    const held = photo(ID, { figure_id: 'f-1', is_main: true })
    const on = device(backend, [held])
    expect(await on.save(ID, { figureId: 'f-1' })).toBe(held)
    expect(backend.sent).toEqual([])
  })

  it('the record was saved but its answer was lost: the app reads again, finds it, and does not add it twice', async () => {
    const backend = fakeBackend()
    backend.lose.push('insert')
    const on = device(backend)
    const saved = await on.save(ID, { figureId: 'f-1' })
    expect(saved).toMatchObject({ id: ID, figure_id: 'f-1', is_main: true })
    expect(on.reads()).toBe(1)
    expect(backend.rows).toHaveLength(1)
    // The files are kept: the record uses them.
    expect([...backend.files.keys()]).toEqual([FULL, THUMB])
    expect(backend.sent.filter((call) => call.startsWith('remove'))).toEqual([])
  })

  it('the same, when the app could not even read again: it says to try again, and the next try adds nothing more', async () => {
    const backend = fakeBackend()
    backend.lose.push('insert')
    const on = device(backend)
    on.setOnline(false)
    await expect(on.save(ID, { figureId: 'f-1' })).rejects.toThrow(/Can’t reach the database/)
    expect(backend.rows).toHaveLength(1)
    expect(backend.files.size).toBe(2)
    // "Try again": the same picture, the same id. Both files are already there, and so is the record.
    on.setOnline(true)
    const again = await on.save(ID, { figureId: 'f-1' })
    expect(again).toEqual(backend.rows[0])
    expect(backend.rows).toHaveLength(1)
    expect(backend.files.size).toBe(2)
    expect(backend.sent.slice(3)).toEqual([`upload ${FULL}`, `upload ${THUMB}`, 'insert', 'read'])
    expect(backend.sent.filter((call) => call.startsWith('remove'))).toEqual([])
  })

  it('nothing reached the storage at all: it says so, removes nothing, and the next try saves it once', async () => {
    const backend = fakeBackend()
    const on = device(backend)
    backend.setOffline(true)
    await expect(on.save(ID)).rejects.toThrow(MY_PHOTO_NOT_STORED)
    expect(backend.sent).toEqual([`upload ${FULL}`, `upload ${THUMB}`])
    backend.setOffline(false)
    await on.save(ID)
    expect(backend.rows).toHaveLength(1)
    expect(backend.files.size).toBe(2)
  })

  it('one file got there and the other did not: the next try carries on from the one that is there', async () => {
    const backend = fakeBackend()
    backend.refuse.push({ call: `upload ${THUMB}`, problem: LOST })
    const on = device(backend)
    await expect(on.save(ID)).rejects.toThrow(MY_PHOTO_NOT_STORED)
    expect([...backend.files.keys()]).toEqual([FULL])
    expect(backend.rows).toEqual([])
    // The file that is there is not removed (an earlier try's record might be using it) and is not a reason to stop.
    await on.save(ID)
    expect([...backend.files.keys()]).toEqual([FULL, THUMB])
    expect(backend.rows).toHaveLength(1)
    expect(backend.sent.filter((call) => call.startsWith('remove'))).toEqual([])
  })

  it('knows "that file is already there" however the storage puts it, and nothing else as that', () => {
    expect(fileAlreadyThere(DUPLICATE_FILE)).toBe(true)
    expect(fileAlreadyThere({ status: 409, message: 'Conflict' })).toBe(true)
    expect(fileAlreadyThere({ code: 'ResourceAlreadyExists', message: 'x' })).toBe(true)
    expect(fileAlreadyThere({ message: 'The resource already exists' })).toBe(true)
    expect(fileAlreadyThere({ message: 'TypeError: Load failed' })).toBe(false)
    expect(fileAlreadyThere({ status: 403, statusCode: '403', message: 'new row violates row-level security policy' })).toBe(false)
    expect(fileAlreadyThere(null)).toBe(false)
  })

  it('a photo too large for the storage says so, not "check your connection"', async () => {
    const backend = fakeBackend()
    backend.refuse.push({ call: 'upload', problem: { message: 'The object exceeded the maximum allowed size', status: 400, statusCode: '413' } })
    await expect(device(backend).save(ID)).rejects.toThrow(MY_PHOTO_TOO_LARGE)
    expect(backend.rows).toEqual([])
  })

  it('the figure was removed on the other device: the two files are taken away again, the app reads again and says so', async () => {
    const backend = fakeBackend()
    backend.refuse.push({ call: 'insert', problem: { code: '23503', message: 'insert or update on table "my_photos" violates foreign key constraint "my_photos_figure_id_fkey"' } })
    const on = device(backend)
    await expect(on.save(ID, { figureId: 'f-gone' })).rejects.toThrow(MY_PHOTO_PLACE_GONE)
    expect(backend.sent).toEqual([`upload ${FULL}`, `upload ${THUMB}`, 'insert', 'read', `remove ${FULL} ${THUMB}`])
    expect(backend.files.size).toBe(0)
    expect(backend.rows).toEqual([])
    expect(on.reads()).toBe(1)
  })

  it('any other definite "no": the files are taken away again and the reason is in plain words', async () => {
    const backend = fakeBackend()
    backend.refuse.push({ call: 'insert', problem: { code: '42501', message: 'permission denied for table my_photos' } })
    const on = device(backend)
    await expect(on.save(ID)).rejects.toThrow(/^The database refused this\./)
    expect(backend.files.size).toBe(0)
    expect(on.reads()).toBe(0)
  })

  it('a "no" for a photo whose record is there after all (an earlier try saved it): handed back, its files kept', async () => {
    const backend = fakeBackend()
    const on = device(backend)
    await on.save(ID, { figureId: 'f-1' })
    // Another device, or this one after a restart: memory is empty, and this time the database turns the insert away.
    const fresh = device(backend)
    backend.refuse.push({ call: 'insert', problem: { code: '42501', message: 'new row violates row-level security policy for table "my_photos"' } })
    expect(await fresh.save(ID, { figureId: 'f-1' })).toEqual(backend.rows[0])
    expect(backend.files.size).toBe(2)
    expect(backend.sent.filter((call) => call.startsWith('remove'))).toEqual([])
  })

  it('a "no" when the app cannot even look the record up: the files are left alone (a record may be using them)', async () => {
    const backend = fakeBackend()
    backend.refuse.push({ call: 'insert', problem: { code: 'PGRST301', message: 'JWT expired' } }, { call: 'read', problem: { code: 'PGRST301', message: 'JWT expired' } })
    await expect(device(backend).save(ID)).rejects.toThrow(/Your sign-in has expired/)
    expect(backend.files.size).toBe(2)
    expect(backend.sent.filter((call) => call.startsWith('remove'))).toEqual([])
  })

  it('the other device gave the figure its first photo at the same moment: this one is added as an ordinary photo', async () => {
    const theirs = { id: OTHER, figure_id: 'f-1', copy_id: null, path: 'x', thumb_path: 'x_t', width: 1, height: 1, bytes: 1, is_main: true, sort_order: 1, created_at: '2026-11-30T11:59:59+00:00' }
    const backend = fakeBackend({ rows: [theirs] })
    // This device has not heard of the other photo yet, so it sends its own as the main one.
    const on = device(backend)
    const saved = await on.save(ID, { figureId: 'f-1' })
    expect(backend.sent).toEqual([`upload ${FULL}`, `upload ${THUMB}`, 'insert', 'read', 'insert'])
    expect(on.reads()).toBe(1)
    expect(saved).toMatchObject({ id: ID, is_main: false, sort_order: 2 })
    expect(backend.rows.filter((row) => row.is_main).map((row) => row.id)).toEqual([OTHER])
    expect(backend.files.size).toBe(2)
  })

  it('the same, when the app could not read again in between: still an ordinary photo, never a second main one', async () => {
    const theirs = { id: OTHER, figure_id: 'f-1', copy_id: null, path: 'x', thumb_path: 'x_t', width: 1, height: 1, bytes: 1, is_main: true, sort_order: 1, created_at: '2026-11-30T11:59:59+00:00' }
    const backend = fakeBackend({ rows: [theirs] })
    const on = device(backend)
    on.setOnline(false)
    expect(await on.save(ID, { figureId: 'f-1' })).toMatchObject({ id: ID, is_main: false })
    expect(backend.rows.filter((row) => row.is_main).map((row) => row.id)).toEqual([OTHER])
  })

  it('"already there" but it cannot be looked up: the app reads everything again and hands back what it finds', async () => {
    const backend = fakeBackend()
    await device(backend).save(ID)
    const on = device(backend)
    backend.refuse.push({ call: 'read', problem: LOST })
    expect(await on.save(ID)).toMatchObject({ id: ID })
    expect(on.reads()).toBe(1)
    expect(backend.rows).toHaveLength(1)
    // And when that read fails too, it says so; nothing is removed.
    const off = device(backend)
    off.setOnline(false)
    backend.refuse.push({ call: 'read', problem: LOST })
    await expect(off.save(ID)).rejects.toThrow(/Can’t reach the database/)
    expect(backend.files.size).toBe(2)
  })

  it('refuses a copy with no figure, a copy of another figure, and an id that could leave his folder, before anything is sent', async () => {
    const backend = fakeBackend()
    const on = device(backend, [], [{ id: 'c-1', figure_id: 'f-1' }])
    await expect(on.save(ID, { copyId: 'c-1' })).rejects.toThrow(MY_PHOTO_COPY_NEEDS_FIGURE)
    await expect(on.save(ID, { figureId: 'f-2', copyId: 'c-1' })).rejects.toThrow(MY_PHOTO_COPY_OF_ANOTHER)
    await expect(on.save('../someone-else/x')).rejects.toBeInstanceOf(DataError)
    await expect(saveMyPhoto(backend.client, 'photos', '', shot, { new_id: ID }, on.memory, on.reread)).rejects.toBeInstanceOf(DataError)
    expect(backend.sent).toEqual([])
  })
})

// ---------------------------------------------------------------------------------------
// Fetching a photo's bytes
// ---------------------------------------------------------------------------------------

describe('downloadMyPhoto: the full picture’s bytes, straight from the private storage', () => {
  it('asks the storage for that one file and hands its bytes back', async () => {
    const backend = fakeBackend()
    backend.files.set('u-1/mine/p-1.jpg', new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])]))
    const bytes = await downloadMyPhoto(backend.client, 'photos', 'u-1/mine/p-1.jpg')
    expect(bytes).toBeInstanceOf(Uint8Array)
    expect([...bytes]).toEqual([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])
    expect(backend.sent).toEqual(['download u-1/mine/p-1.jpg'])
  })

  it('says so in plain words when the file is gone, the signal is, or the file came back empty', async () => {
    const backend = fakeBackend()
    await expect(downloadMyPhoto(backend.client, 'photos', 'u-1/mine/gone.jpg')).rejects.toThrow(MY_PHOTO_FILE_MISSING)
    backend.files.set('u-1/mine/empty.jpg', new Blob([]))
    await expect(downloadMyPhoto(backend.client, 'photos', 'u-1/mine/empty.jpg')).rejects.toThrow(MY_PHOTO_FILE_MISSING)
    backend.setOffline(true)
    const problem = await downloadMyPhoto(backend.client, 'photos', 'u-1/mine/p-1.jpg').catch((thrown: unknown) => thrown)
    expect(problem).toBeInstanceOf(DataError)
    expect((problem as DataError).message).toBe(MY_PHOTO_NOT_FETCHED)
    // A storage call that throws instead of answering is the same thing to him.
    const throwing = { storage: { from: () => ({ download: () => Promise.reject(new Error('boom')) }) } } as unknown as SupabaseClient
    await expect(downloadMyPhoto(throwing, 'photos', 'x')).rejects.toThrow(MY_PHOTO_NOT_FETCHED)
  })
})
