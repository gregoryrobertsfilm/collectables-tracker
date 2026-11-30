import { describe, expect, it } from 'vitest'
import { EMPTY_DB, type Copy, type Db } from '../../data/types'
import type { ImportCopy, ImportData } from './model'
import { buildSync, storageNameMap } from './sync'

/**
 * A storage place renamed in the app must survive the next sync of a data file that still
 * uses the old name. These are small made-up files; the whole thing is rehearsed against a
 * real database in src/data/sync.test.ts.
 */

const fileCopy = (code: string, storage: string | null): ImportCopy => ({
  code,
  release_code: 'R-001',
  figure_code: 'F-001',
  bucket: 'for_sale',
  storage,
  boxed: null,
  has_sleeve: null,
  has_coa: null,
  in_protector: null,
  flaw: false,
  condition_note: null,
  cost_cents: null,
  status: 'in_hand',
  source_note: null,
  box_condition: null,
  protector_note: null,
  check_note: null,
})

/** A file with copies in the places named, written the way the importer hands a file over. */
function file(storages: Array<string | null>, renames: ImportData['storage_renames'] = []): ImportData {
  const names = [...new Set(storages.filter((name): name is string => name !== null))]
  return {
    file_name: 'Test.xlsx',
    brands: [{ name: 'Thrilljoy' }],
    storage_locations: names.map((name, i) => ({ name, sort_order: i + 1 })),
    storage_renames: renames,
    platforms: [],
    releases: [],
    figures: [],
    copies: storages.map((storage, i) => fileCopy(`C-000${i + 1}`, storage)),
    listings: [],
    listing_figures: [],
    listing_copies: [],
    sales: [],
    sale_copies: [],
  }
}

const appCopy = (code: string, storage_location_id: string | null): Copy => ({
  id: code,
  code,
  release_id: 'R-001',
  figure_id: null,
  bucket: 'for_sale',
  storage_location_id,
  boxed: null,
  has_sleeve: null,
  has_coa: null,
  in_protector: null,
  flaw: false,
  condition_note: null,
  cost_cents: null,
  status: 'in_hand',
  source_note: null,
  created_at: '2026-11-30T12:00:00Z',
  box_condition: null,
  protector_note: null,
  check_note: null,
})

const app = (places: Array<[id: string, name: string]>, aliases: Array<[place: string, name: string]> = []): Db => ({
  ...EMPTY_DB,
  storageLocations: places.map(([id, name], i) => ({ id, name, sort_order: i + 1 })),
  storageAliases: aliases.map(([storage_location_id, name], i) => ({ id: `alias-${i + 1}`, storage_location_id, name })),
  copies: [appCopy('C-0001', places[0]?.[0] ?? null)],
})

describe('a storage place renamed in the app, then a data file that still uses the old name', () => {
  it('sends the copies to the renamed place and makes no new place', () => {
    const data = file(['Shelf', 'Shelf', 'Closet'])
    const db = app(
      [
        ['s1', 'Top shelf'],
        ['s2', 'Closet'],
      ],
      [['s1', 'Shelf']],
    )
    const { payload, summary } = buildSync(data, db, '2026-11-30')
    expect(payload.storage_locations.map((place) => place.name)).toEqual(['Top shelf', 'Closet'])
    expect(payload.copies.map((copy) => copy.storage)).toEqual(['Top shelf', 'Top shelf', 'Closet'])
    expect(summary.storageMatched).toEqual([{ earlier_name: 'Shelf', name: 'Top shelf' }])
    expect(summary.renames).toEqual([])
    // The file itself is left as it was read.
    expect(data.copies.map((copy) => copy.storage)).toEqual(['Shelf', 'Shelf', 'Closet'])
    expect(data.storage_locations.map((place) => place.name)).toEqual(['Shelf', 'Closet'])
  })

  it('matches whatever the capitals, and follows a place renamed more than once', () => {
    const db = app([['s1', 'Blue tub']], [
      ['s1', 'Shelf'],
      ['s1', 'Top shelf'],
    ])
    const { payload } = buildSync(file(['SHELF', 'top Shelf']), db, '2026-11-30')
    expect(payload.copies.map((copy) => copy.storage)).toEqual(['Blue tub', 'Blue tub'])
    // Two names in the file are now one place: it is listed once.
    expect(payload.storage_locations).toEqual([{ name: 'Blue tub', sort_order: 1 }])
  })

  it('leaves a name alone when a place has it today, even if it is also somebody’s earlier name', () => {
    const db = app(
      [
        ['s1', 'Top shelf'],
        ['s2', 'Shelf'],
      ],
      [['s1', 'Shelf']],
    )
    const { payload, summary } = buildSync(file(['Shelf']), db, '2026-11-30')
    expect(payload.copies[0].storage).toBe('Shelf')
    expect(payload.storage_locations.map((place) => place.name)).toEqual(['Shelf'])
    expect(summary.storageMatched).toEqual([])
  })

  it('ignores an earlier name whose place is gone, and a name nobody ever had', () => {
    const db = app([['s1', 'Closet']], [['gone', 'Shelf']])
    const { payload, summary } = buildSync(file(['Shelf', 'Garage', null]), db, '2026-11-30')
    expect(payload.copies.map((copy) => copy.storage)).toEqual(['Shelf', 'Garage', null])
    expect(payload.storage_locations.map((place) => place.name)).toEqual(['Shelf', 'Garage'])
    expect(summary.storageMatched).toEqual([])
  })

  it('changes nothing at all when no place has ever been renamed', () => {
    const data = file(['Thrilljoy Selling Bag 01', 'Shelf'], [{ old_name: 'Bag 01', new_name: 'Thrilljoy Selling Bag 01' }])
    const { payload, summary } = buildSync(data, app([['s1', 'Bag 01']]), '2026-11-30')
    expect(payload.storage_locations).toEqual(data.storage_locations)
    expect(payload.storage_renames).toEqual(data.storage_renames)
    expect(payload.copies).toEqual(data.copies)
    // The file's own rename of the bag still happens in place, as before.
    expect(summary.renames).toEqual([{ old_name: 'Bag 01', new_name: 'Thrilljoy Selling Bag 01' }])
    expect(summary.storageMatched).toEqual([])
  })
})

describe('a Thrilljoy selling bag (which the file calls "Bag 01") renamed in the app', () => {
  const rename = [{ old_name: 'Bag 01', new_name: 'Thrilljoy Selling Bag 01' }]

  it('keeps the new name: no "Thrilljoy Selling Bag 01" comes back', () => {
    const db = app([['s1', 'Blue tub']], [['s1', 'Thrilljoy Selling Bag 01']])
    const { payload, summary } = buildSync(file(['Thrilljoy Selling Bag 01'], rename), db, '2026-11-30')
    expect(payload.copies[0].storage).toBe('Blue tub')
    expect(payload.storage_locations.map((place) => place.name)).toEqual(['Blue tub'])
    expect(payload.storage_renames).toEqual([])
    expect(summary.storageMatched).toEqual([{ earlier_name: 'Thrilljoy Selling Bag 01', name: 'Blue tub' }])
    expect(summary.nothingNew).toBe(true)
  })

  it('keeps the new name even when he called it by the file’s own short name', () => {
    // Renamed in the app from "Thrilljoy Selling Bag 01" back to "Bag 01": the file's rename must not undo that.
    const db = app([['s1', 'Bag 01']], [['s1', 'Thrilljoy Selling Bag 01']])
    const { payload, summary } = buildSync(file(['Thrilljoy Selling Bag 01'], rename), db, '2026-11-30')
    expect(payload.copies[0].storage).toBe('Bag 01')
    expect(payload.storage_renames).toEqual([])
    expect(summary.renames).toEqual([])
    expect(summary.nothingNew).toBe(true)
  })

  it('finds the place when its earlier name is the file’s short spelling', () => {
    // A bag renamed in the app before the file's longer name was ever used.
    const db = app([['s1', 'Blue tub']], [['s1', 'Bag 01']])
    expect([...storageNameMap(file(['Thrilljoy Selling Bag 01'], rename), db)]).toEqual([['thrilljoy selling bag 01', 'Blue tub']])
    const { payload } = buildSync(file(['Thrilljoy Selling Bag 01'], rename), db, '2026-11-30')
    expect(payload.copies[0].storage).toBe('Blue tub')
    expect(payload.storage_renames).toEqual([])
  })

  it('still renames "Bag 01" in place when a place of that name exists', () => {
    const db = app(
      [
        ['s1', 'Bag 01'],
        ['s2', 'Blue tub'],
      ],
      [['s2', 'Bag 01']],
    )
    const { payload, summary } = buildSync(file(['Thrilljoy Selling Bag 01'], rename), db, '2026-11-30')
    expect(payload.copies[0].storage).toBe('Thrilljoy Selling Bag 01')
    expect(payload.storage_renames).toEqual(rename)
    expect(summary.renames).toEqual(rename)
  })
})

describe('a copy an earlier sync took out of stock that the file lists again', () => {
  const data = file(['Shelf'])
  const withCopy = (over: Partial<Copy>, more: Partial<Db> = {}): Db => ({ ...app([['s1', 'Shelf']]), copies: [{ ...appCopy('C-0001', 's1'), ...over }], ...more })

  it('is listed as coming back into stock, so the plan is not "nothing new"', () => {
    const { summary, payload } = buildSync(data, withCopy({ status: 'sold' }), '2026-11-30')
    expect(summary.copies).toEqual({ add: 0, existing: 1 })
    expect(summary.returning).toEqual(['C-0001 Sealed blind box, Shelf'])
    expect(summary.nothingNew).toBe(false)
    // What is sent is the same as ever: the database brings the copy back by its ID.
    expect(payload.copies.map((copy) => copy.code)).toEqual(['C-0001'])
    expect(payload.retire_copy_codes).toEqual([])
  })

  it('is not listed when it is in stock, shipped, or was sold through a real sale: the sync leaves those as they are', () => {
    expect(buildSync(data, withCopy({ status: 'in_hand' }), '2026-11-30').summary).toMatchObject({ returning: [], nothingNew: true })
    expect(buildSync(data, withCopy({ status: 'shipped' }), '2026-11-30').summary).toMatchObject({ returning: [], nothingNew: true })
    expect(buildSync(data, withCopy({ status: 'sold' }, { saleCopies: [{ sale_id: 'sale-1', copy_id: 'C-0001' }] }), '2026-11-30').summary).toMatchObject({ returning: [], nothingNew: true })
  })
})

describe('a copy that was sold in the app and then refunded', () => {
  // A refund puts the copy back in stock and keeps the sale, marked refunded: the copy still has its row on that sale.
  const sale = (id: string, status: Db['sales'][number]['status']) => ({ id, status }) as Db['sales'][number]
  const refunded: Partial<Db> = { sales: [sale('sale-1', 'refunded')], saleCopies: [{ sale_id: 'sale-1', copy_id: 'C-0002' }] }
  const stands: Partial<Db> = { sales: [sale('sale-1', 'complete')], saleCopies: [{ sale_id: 'sale-1', copy_id: 'C-0002' }] }
  // The file lists C-0001 only; the app also holds C-0002.
  const data = file(['Shelf'])
  const withSecond = (over: Partial<Copy>, more: Partial<Db>): Db => ({ ...app([['s1', 'Shelf']]), copies: [appCopy('C-0001', 's1'), { ...appCopy('C-0002', 's1'), ...over }], ...more })

  it('leaves stock like any other copy when it has left the file: the plan lists it, as the database carries it out', () => {
    const { summary, payload } = buildSync(data, withSecond({ status: 'in_hand' }, refunded), '2026-11-30')
    expect(summary.retiring).toEqual(['C-0002 Sealed blind box, Shelf'])
    expect(payload.retire_copy_codes).toEqual(['C-0002'])
    expect(summary.nothingNew).toBe(false)
  })

  it('is never listed as leaving while it is on a sale that still stands (the database never touches such a copy)', () => {
    const { summary, payload } = buildSync(data, withSecond({ status: 'in_hand' }, stands), '2026-11-30')
    expect(summary.retiring).toEqual([])
    expect(payload.retire_copy_codes).toEqual([])
    // Refunded once and sold again: the second sale stands.
    const twice: Partial<Db> = { sales: [sale('sale-1', 'refunded'), sale('sale-2', 'to_ship')], saleCopies: [{ sale_id: 'sale-1', copy_id: 'C-0002' }, { sale_id: 'sale-2', copy_id: 'C-0002' }] }
    expect(buildSync(data, withSecond({ status: 'in_hand' }, twice), '2026-11-30').payload.retire_copy_codes).toEqual([])
  })

  it('comes back into stock when a later file lists it again, once a sync has taken it out', () => {
    const both = file(['Shelf', 'Shelf'])
    const { summary } = buildSync(both, withSecond({ status: 'sold' }, refunded), '2026-11-30')
    expect(summary.returning).toEqual(['C-0002 Sealed blind box, Shelf'])
    expect(summary.nothingNew).toBe(false)
    // Sold through a sale that stands: history, left exactly as it is.
    expect(buildSync(both, withSecond({ status: 'sold' }, stands), '2026-11-30').summary).toMatchObject({ returning: [], nothingNew: true })
  })
})
