import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it } from 'vitest'
import { filterFor, fromQuery, toggle, toQuery } from '../lib/catalogue/filter'
import { renameInSavedQuery, repairSavedQuery, rewriteSavedFilters } from './saved-filters'
import type { SavedFilter } from './types'

describe('a saved filter after a storage place or a selling site is renamed', () => {
  it('swaps the old name for the new one, and keeps everything else in the filter', () => {
    const before = toQuery({ ...toggle(toggle(filterFor('storage', 'Shelf'), 'bucket', 'for_sale'), 'variant', 'Chase'), q: 'draco', includeUnowned: true, sort: 'most' })
    const after = renameInSavedQuery(before, 'storage', 'Shelf', 'Top shelf')
    expect(after).not.toBeNull()
    const filter = fromQuery(after!)
    expect(filter.chosen.storage).toEqual(['Top shelf'])
    expect(filter.chosen.bucket).toEqual(['for_sale'])
    expect(filter.chosen.variant).toEqual(['Chase'])
    expect(filter.q).toBe('draco')
    expect(filter.includeUnowned).toBe(true)
    expect(filter.sort).toBe('most')
  })

  it('writes a name with spaces, an ampersand or a colon so that it reads back exactly', () => {
    const before = toQuery(filterFor('storage', 'Bag 01'))
    const after = renameInSavedQuery(before, 'storage', 'Bag 01', 'Blue tub: toys & games')!
    expect(fromQuery(after).chosen.storage).toEqual(['Blue tub: toys & games'])
  })

  it('leaves a filter alone when it does not choose the old name', () => {
    expect(renameInSavedQuery(toQuery(filterFor('storage', 'Closet')), 'storage', 'Shelf', 'Top shelf')).toBeNull()
    expect(renameInSavedQuery('', 'storage', 'Shelf', 'Top shelf')).toBeNull()
    // The same word in another group, or only in the search box, is not this place.
    expect(renameInSavedQuery(toQuery(filterFor('platform', 'Shelf')), 'storage', 'Shelf', 'Top shelf')).toBeNull()
    expect(renameInSavedQuery('q=Shelf', 'storage', 'Shelf', 'Top shelf')).toBeNull()
    // Names are matched exactly, the way the catalogue matches them.
    expect(renameInSavedQuery(toQuery(filterFor('storage', 'shelf')), 'storage', 'Shelf', 'Top shelf')).toBeNull()
  })

  it('follows a change of capitals only', () => {
    expect(fromQuery(renameInSavedQuery(toQuery(filterFor('storage', 'shelf')), 'storage', 'shelf', 'Shelf')!).chosen.storage).toEqual(['Shelf'])
    expect(renameInSavedQuery(toQuery(filterFor('storage', 'Shelf')), 'storage', 'Shelf', 'Shelf')).toBeNull()
  })

  it('keeps the other places chosen, in order, and the new name only once', () => {
    const three = toQuery(toggle(toggle(filterFor('storage', 'Closet'), 'storage', 'Shelf'), 'storage', 'Garage'))
    expect(fromQuery(renameInSavedQuery(three, 'storage', 'Shelf', 'Top shelf')!).chosen.storage).toEqual(['Closet', 'Top shelf', 'Garage'])
    expect(fromQuery(renameInSavedQuery(three, 'storage', 'Shelf', 'Garage')!).chosen.storage).toEqual(['Closet', 'Garage'])
  })

  it('never touches "No storage set", and never turns a place into it', () => {
    const none = toQuery(filterFor('storage', 'none'))
    expect(renameInSavedQuery(none, 'storage', 'none', 'Shelf')).toBeNull()
    expect(renameInSavedQuery(toQuery(filterFor('storage', 'Shelf')), 'storage', 'Shelf', 'none')).toBeNull()
  })

  it('does the same for a selling site', () => {
    const before = toQuery(toggle(filterFor('platform', 'Mercari'), 'listed', 'yes'))
    const filter = fromQuery(renameInSavedQuery(before, 'platform', 'Mercari', 'Mercari US')!)
    expect(filter.chosen.platform).toEqual(['Mercari US'])
    expect(filter.chosen.listed).toEqual(['yes'])
    // A storage place of the same name is a different thing.
    expect(renameInSavedQuery(toQuery(filterFor('storage', 'Mercari')), 'platform', 'Mercari', 'Mercari US')).toBeNull()
  })
})

describe('a saved filter that still uses a name from before a rename (the rewrite at the time was missed)', () => {
  const db = {
    storageLocations: [
      { id: 's-1', name: 'Closet', sort_order: 1 },
      { id: 's-2', name: 'Garage', sort_order: 2 },
    ],
    storageAliases: [
      { id: 'a-1', storage_location_id: 's-1', name: 'Shelf' },
      { id: 'a-2', storage_location_id: 's-1', name: 'Top shelf' },
      { id: 'a-3', storage_location_id: 'gone', name: 'Attic' },
    ],
    platforms: [
      { id: 'p-1', name: 'eBay', sort_order: 1, fee_bp: 0, fee_fixed_cents: 0, fee_on_tax: false },
      { id: 'p-2', name: 'Mercari US', sort_order: 2, fee_bp: 0, fee_fixed_cents: 0, fee_on_tax: false },
    ],
  }
  const storageOf = (query: string | null) => (query === null ? null : fromQuery(query).chosen.storage)

  it('turns a storage place’s earlier name into its name today, and keeps the rest of the filter', () => {
    const before = toQuery({ ...toggle(toggle(filterFor('storage', 'Shelf'), 'bucket', 'for_sale'), 'platform', 'eBay'), q: 'draco', sort: 'most' })
    const filter = fromQuery(repairSavedQuery(before, db)!)
    expect(filter.chosen.storage).toEqual(['Closet'])
    expect(filter.chosen.bucket).toEqual(['for_sale'])
    expect(filter.chosen.platform).toEqual(['eBay'])
    expect(filter.q).toBe('draco')
    expect(filter.sort).toBe('most')
  })

  it('follows a place renamed more than once, whatever the capitals, and keeps it once', () => {
    expect(storageOf(repairSavedQuery(toQuery(toggle(toggle(filterFor('storage', 'top SHELF'), 'storage', 'Garage'), 'storage', 'Shelf')), db))).toEqual(['Closet', 'Garage'])
    expect(storageOf(repairSavedQuery(toQuery(toggle(filterFor('storage', 'Closet'), 'storage', 'Shelf')), db))).toEqual(['Closet'])
  })

  it('puts right a name that differs from today’s only in its capitals', () => {
    expect(storageOf(repairSavedQuery(toQuery(filterFor('storage', 'closet')), db))).toEqual(['Closet'])
    expect(fromQuery(repairSavedQuery(toQuery(filterFor('platform', 'mercari us')), db)!).chosen.platform).toEqual(['Mercari US'])
  })

  it('says there is nothing to save when every name is one in use today', () => {
    expect(repairSavedQuery(toQuery(toggle(toggle(filterFor('storage', 'Closet'), 'storage', 'Garage'), 'platform', 'Mercari US')), db)).toBeNull()
    expect(repairSavedQuery('', db)).toBeNull()
    expect(repairSavedQuery('q=Shelf', db)).toBeNull()
  })

  it('leaves alone a name nobody knows, an earlier name whose place is gone, and "No storage set"', () => {
    expect(repairSavedQuery(toQuery(filterFor('storage', 'Basement')), db)).toBeNull()
    expect(repairSavedQuery(toQuery(filterFor('storage', 'Attic')), db)).toBeNull()
    expect(repairSavedQuery(toQuery(filterFor('storage', 'none')), db)).toBeNull()
    // A place that happens to be called "none" never swallows the fixed choice, and a name is never turned into it.
    const odd = { ...db, storageLocations: [...db.storageLocations, { id: 's-9', name: 'None', sort_order: 9 }], storageAliases: [{ id: 'a-9', storage_location_id: 's-9', name: 'Nowhere' }] }
    expect(repairSavedQuery(toQuery(filterFor('storage', 'none')), odd)).toBeNull()
    expect(storageOf(repairSavedQuery(toQuery(filterFor('storage', 'Nowhere')), odd))).toEqual(['None'])
  })

  it('never reads a storage place’s earlier name as a selling site, or the other way round', () => {
    expect(repairSavedQuery(toQuery(filterFor('platform', 'Shelf')), db)).toBeNull()
    expect(repairSavedQuery(toQuery(filterFor('storage', 'ebay')), db)).toBeNull()
  })

  it('a name in use today wins over the same name as somebody’s earlier name', () => {
    const both = { ...db, storageLocations: [...db.storageLocations, { id: 's-3', name: 'Shelf', sort_order: 3 }] }
    expect(repairSavedQuery(toQuery(filterFor('storage', 'Shelf')), both)).toBeNull()
  })
})

describe('rewriteSavedFilters: saving the new filter text', () => {
  const COLUMNS = 'id, name, query, sort_order'
  const shelf = toQuery(filterFor('storage', 'Shelf'))
  const closet = toQuery(filterFor('storage', 'Closet'))
  const change = (query: string) => renameInSavedQuery(query, 'storage', 'Shelf', 'Closet')

  /** A stand-in for the saved_filters table. `fail` makes the full read, or the update of one filter, go wrong. */
  function fakeFilters(rows: SavedFilter[], fail: { read?: 'refused' | 'offline'; update?: Record<string, 'refused' | 'offline'> } = {}) {
    const table = rows.map((row) => ({ ...row }))
    const log: string[] = []
    const client = {
      from: (name: string) => ({
        select: (columns: string) => {
          const read = {
            order: () => read,
            then: (done: (answer: unknown) => unknown, failed: (problem: unknown) => unknown) => {
              log.push(`read ${name} ${columns}`)
              if (fail.read === 'offline') return Promise.reject(new TypeError('Failed to fetch')).then(done, failed)
              const answer = fail.read === 'refused' ? { data: null, error: { code: '42501', message: 'permission denied' } } : { data: table.map((row) => ({ ...row })), error: null }
              return Promise.resolve(answer).then(done, failed)
            },
          }
          return read
        },
        update: (patch: { query: string }) => {
          const where: Record<string, string> = {}
          const builder = {
            eq: (column: string, value: string) => {
              where[column] = value
              return builder
            },
            select: () => builder,
            maybeSingle: async () => {
              log.push(`update ${where.id}`)
              const trouble = fail.update?.[where.id]
              if (trouble === 'offline') throw new TypeError('Failed to fetch')
              if (trouble === 'refused') return { data: null, error: { code: '42501', message: 'permission denied' } }
              const row = table.find((item) => item.id === where.id && item.query === where.query)
              if (!row) return { data: null, error: null }
              row.query = patch.query
              return { data: { ...row }, error: null }
            },
          }
          return builder
        },
      }),
    }
    return { client: client as unknown as SupabaseClient, table, log }
  }

  const mine: SavedFilter = { id: 'f-1', name: 'On the shelf', query: shelf, sort_order: 1 }
  const other: SavedFilter = { id: 'f-2', name: 'Garage', query: toQuery(filterFor('storage', 'Garage')), sort_order: 2 }
  const elsewhere: SavedFilter = { id: 'f-3', name: 'Saved on the Mac', query: toQuery(toggle(filterFor('storage', 'Shelf'), 'bucket', 'for_sale')), sort_order: 3 }

  it('rewrites the filters that need it, gives them back as saved, and asks nothing for the rest', async () => {
    const { client, table, log } = fakeFilters([mine, other])
    expect(await rewriteSavedFilters(client, [mine, other], change)).toEqual([{ ...mine, query: closet }])
    expect(table.map((row) => row.query)).toEqual([closet, other.query])
    expect(log).toEqual(['update f-1'])
  })

  it('reads the filters fresh first when asked, so one saved on the other device a moment ago is rewritten too', async () => {
    const { client, table, log } = fakeFilters([mine, other, elsewhere])
    // This device only knows of the first two.
    const saved = await rewriteSavedFilters(client, [mine, other], change, { readFirst: true })
    expect(saved.map((row) => row.id)).toEqual(['f-1', 'f-3'])
    expect(fromQuery(table[2].query).chosen).toMatchObject({ storage: ['Closet'], bucket: ['for_sale'] })
    expect(log).toEqual([`read saved_filters ${COLUMNS}`, 'update f-1', 'update f-3'])
  })

  it('works from what this device holds when that fresh read fails', async () => {
    for (const read of ['refused', 'offline'] as const) {
      const { client, table } = fakeFilters([mine, other, elsewhere], { read })
      expect((await rewriteSavedFilters(client, [mine, other], change, { readFirst: true })).map((row) => row.id)).toEqual(['f-1'])
      expect(table[0].query).toBe(closet)
    }
  })

  it('never undoes a change made to the filter on the other device in the meantime', async () => {
    // The database holds newer text than this device does.
    const newer = { ...mine, query: toQuery(filterFor('storage', 'Garage')) }
    const { client, table } = fakeFilters([newer])
    expect(await rewriteSavedFilters(client, [mine], change)).toEqual([])
    expect(table[0].query).toBe(newer.query)
  })

  it('never throws: a filter that cannot be saved is left, and the others are still done', async () => {
    const second = { ...elsewhere }
    for (const trouble of ['refused', 'offline'] as const) {
      const { client, table } = fakeFilters([mine, second], { update: { 'f-1': trouble } })
      expect((await rewriteSavedFilters(client, [mine, second], change)).map((row) => row.id)).toEqual(['f-3'])
      expect(table[0].query).toBe(shelf)
    }
    // Working the new text out goes wrong for one filter: the same.
    const { client } = fakeFilters([mine, second])
    const picky = (query: string) => {
      if (query === shelf) throw new Error('unreadable')
      return change(query)
    }
    expect((await rewriteSavedFilters(client, [mine, second], picky)).map((row) => row.id)).toEqual(['f-3'])
  })

  it('does not save text longer than a saved filter can hold', async () => {
    const { client, log } = fakeFilters([mine])
    expect(await rewriteSavedFilters(client, [mine], () => `f=storage:${'x'.repeat(2000)}`)).toEqual([])
    expect(log).toEqual([])
  })

  it('puts right a filter left behind by a rename, from the names the database holds today', async () => {
    const db = {
      storageLocations: [{ id: 's-1', name: 'Closet', sort_order: 1 }],
      storageAliases: [{ id: 'a-1', storage_location_id: 's-1', name: 'Shelf' }],
      platforms: [],
    }
    const { client, table, log } = fakeFilters([mine, other])
    expect(await rewriteSavedFilters(client, [mine, other], (query) => repairSavedQuery(query, db))).toEqual([{ ...mine, query: closet }])
    // Done once: the next look finds nothing to put right and asks the database nothing.
    expect(await rewriteSavedFilters(client, table, (query) => repairSavedQuery(query, db))).toEqual([])
    expect(log).toEqual(['update f-1'])
  })
})
