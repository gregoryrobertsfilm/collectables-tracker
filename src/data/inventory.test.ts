import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it } from 'vitest'
import {
  DataError,
  earlierNameOf,
  earlierNameTaken,
  forgetStorageAlias,
  friendlyDataError,
  isNamed,
  LISTING_TEMPLATE_COLUMNS,
  LISTING_TEXT_COLUMNS,
  LISTING_TEXT_PRICE_COLUMNS,
  listingTextFromRow,
  loadAll,
  PACKAGE_PRESET_COLUMNS,
  packagePresetFromRow,
  sendSync,
  STORAGE_ALIAS_COLUMNS,
  VARIANT_COLUMNS,
} from './inventory'
import type { ListingText, PackagePreset } from './types'

describe('friendlyDataError: database errors in plain language', () => {
  it('explains a repeat import', () => {
    expect(friendlyDataError({ code: '23505', message: 'duplicate key value violates unique constraint "copies_owner_id_code_key"' })).toMatch(
      /already in your database/,
    )
  })
  it('explains missing tables or a missing import function', () => {
    for (const code of ['PGRST202', 'PGRST205', '42P01', '42883']) {
      expect(friendlyDataError({ code, message: 'x' })).toMatch(/has not been set up/)
    }
  })
  it('explains a refusal', () => {
    expect(friendlyDataError({ code: '42501', message: 'permission denied for table copies' })).toMatch(/refused/)
    expect(friendlyDataError({ message: 'new row violates row-level security policy' })).toMatch(/refused/)
  })
  it('passes on the plain-language message from our own database function', () => {
    expect(friendlyDataError({ code: 'P0001', message: 'Copies: 2 name a figure or storage location that does not exist.' })).toBe(
      'Copies: 2 name a figure or storage location that does not exist. Nothing was changed.',
    )
  })
  it('explains being offline or signed out', () => {
    expect(friendlyDataError({ message: 'TypeError: Failed to fetch' })).toMatch(/internet connection/)
    expect(friendlyDataError({ code: 'PGRST301', message: 'JWT expired' })).toMatch(/sign-in has expired/)
  })
  it('says that retrying will not help when the database refuses a value', () => {
    expect(friendlyDataError({ code: '23514', message: 'violates check constraint "releases_edition_size_check"' })).toMatch(
      /Trying again will not help.*code 23514/,
    )
    expect(friendlyDataError({ code: '22003', message: 'integer out of range' })).toMatch(/code 22003/)
  })
  it('does not claim "nothing was changed" when the outcome is unknown', () => {
    const message = friendlyDataError({ message: '<html>502 Bad Gateway</html>' })
    expect(message).toMatch(/could not confirm the result/)
    expect(message).not.toMatch(/Nothing was changed/)
    expect(friendlyDataError(null)).toMatch(/could not confirm/)
  })
  it('never shows raw technical text for anything else', () => {
    expect(friendlyDataError({ code: 'XX000', message: 'internal error at line 42' })).toBe(
      'Something went wrong talking to the database. Nothing was changed. Please try again.',
    )
  })
})

// ---------------------------------------------------------------------------------------
// Loading: the tables of migration 0011 (saved listing text, templates, presets, variants,
// earlier names of storage places)
// ---------------------------------------------------------------------------------------

type Answer = { data?: unknown[]; error?: { code: string; message: string } }

/** A stand-in for the database connection: answers each table's read from the list given, and notes what was asked. */
function fakeClient(tables: Record<string, Answer>) {
  const asked: Array<{ table: string; columns: string; order: string[]; from: number; to: number }> = []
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
            asked.push({ table, columns, order, from, to })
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

const NEW_TABLES = ['listing_texts', 'listing_text_prices', 'listing_templates', 'package_presets', 'variants', 'storage_aliases']

describe('loadAll: saved listing text, templates, package presets, variants and earlier names', () => {
  it('reads each of the six tables with its own columns, in a fixed order', async () => {
    const { client, asked } = fakeClient({})
    await loadAll(client)
    const read = (table: string) => asked.find((item) => item.table === table)
    expect(read('listing_texts')).toMatchObject({ columns: LISTING_TEXT_COLUMNS, order: ['id'] })
    expect(read('listing_text_prices')).toMatchObject({ columns: LISTING_TEXT_PRICE_COLUMNS, order: ['listing_text_id', 'platform_id'] })
    expect(read('listing_templates')).toMatchObject({ columns: LISTING_TEMPLATE_COLUMNS, order: ['id'] })
    expect(read('package_presets')).toMatchObject({ columns: PACKAGE_PRESET_COLUMNS, order: ['sort_order', 'id'] })
    expect(read('variants')).toMatchObject({ columns: VARIANT_COLUMNS, order: ['sort_order', 'id'] })
    expect(read('storage_aliases')).toMatchObject({ columns: STORAGE_ALIAS_COLUMNS, order: ['id'] })
  })

  it('names exactly the columns the app holds', () => {
    expect(LISTING_TEXT_COLUMNS).toBe('id, figure_id, release_id, ebay_title, ebay_description, vinted_title, vinted_description, package_preset_id, weight_oz, length_in, width_in, height_in')
    expect(LISTING_TEXT_PRICE_COLUMNS).toBe('listing_text_id, platform_id, price_cents, floor_cents')
    expect(LISTING_TEMPLATE_COLUMNS).toBe('id, brand_id, kind, ebay_title, ebay_description, vinted_title, vinted_description')
    expect(PACKAGE_PRESET_COLUMNS).toBe('id, name, weight_oz, length_in, width_in, height_in, sort_order')
    expect(VARIANT_COLUMNS).toBe('id, name, sort_order')
    expect(STORAGE_ALIAS_COLUMNS).toBe('id, storage_location_id, name')
  })

  it('puts the rows in memory, with weights and sizes as numbers even when the database sends text', async () => {
    const text = { id: 'tx-1', figure_id: 'f-1', release_id: null, ebay_title: 'A title', ebay_description: null, vinted_title: null, vinted_description: null, package_preset_id: null, weight_oz: 24, length_in: '10.00', width_in: '9.50', height_in: null }
    const { client } = fakeClient({
      listing_texts: { data: [text] },
      listing_text_prices: { data: [{ listing_text_id: 'tx-1', platform_id: 'p-1', price_cents: 2499, floor_cents: null }] },
      listing_templates: { data: [{ id: 'lt-1', brand_id: 'b-1', kind: 'figure', ebay_title: '{name}', ebay_description: null, vinted_title: null, vinted_description: null }] },
      package_presets: { data: [{ id: 'pp-1', name: 'Single Hero', weight_oz: 14, length_in: '9.00', width_in: '6.00', height_in: '6.25', sort_order: 1 }] },
      variants: { data: [{ id: 'v-1', name: 'Hero', sort_order: 1 }] },
      storage_aliases: { data: [{ id: 'sa-1', storage_location_id: 's-1', name: 'Shelf' }] },
    })
    const db = await loadAll(client)
    expect(db.listingTexts).toEqual([{ ...text, weight_oz: 24, length_in: 10, width_in: 9.5, height_in: null }])
    expect(db.listingTextPrices).toEqual([{ listing_text_id: 'tx-1', platform_id: 'p-1', price_cents: 2499, floor_cents: null }])
    expect(db.listingTemplates).toHaveLength(1)
    expect(db.packagePresets).toEqual([{ id: 'pp-1', name: 'Single Hero', weight_oz: 14, length_in: 9, width_in: 6, height_in: 6.25, sort_order: 1 }])
    expect(db.variants).toEqual([{ id: 'v-1', name: 'Hero', sort_order: 1 }])
    expect(db.storageAliases).toEqual([{ id: 'sa-1', storage_location_id: 's-1', name: 'Shelf' }])
  })

  it('still opens when the app is published a moment before those tables exist', async () => {
    for (const missing of [
      { code: 'PGRST205', message: "Could not find the table 'public.listing_texts' in the schema cache" },
      { code: '42P01', message: 'relation "public.listing_texts" does not exist' },
    ]) {
      const { client } = fakeClient(Object.fromEntries(NEW_TABLES.map((table) => [table, { error: missing }])))
      const db = await loadAll(client)
      expect([db.listingTexts, db.listingTextPrices, db.listingTemplates, db.packagePresets, db.variants, db.storageAliases]).toEqual([[], [], [], [], [], []])
    }
  })

  it('does not hide any other problem reading them', async () => {
    const { client } = fakeClient({ package_presets: { error: { code: '42501', message: 'permission denied for table package_presets' } } })
    await expect(loadAll(client)).rejects.toBeInstanceOf(DataError)
  })
})

describe('weights and sizes read from the database', () => {
  const text: ListingText = { id: 'tx-1', figure_id: 'f-1', release_id: null, ebay_title: null, ebay_description: null, vinted_title: null, vinted_description: null, package_preset_id: null, weight_oz: null, length_in: null, width_in: null, height_in: null }

  it('keeps "not set" as not set, never 0', () => {
    expect(listingTextFromRow(text)).toEqual(text)
    expect(listingTextFromRow({ ...text, weight_oz: '' as unknown as number, length_in: undefined as unknown as number })).toMatchObject({ weight_oz: null, length_in: null })
  })

  it('turns text into numbers and leaves numbers alone', () => {
    expect(listingTextFromRow({ ...text, weight_oz: '40' as unknown as number, length_in: '12.00' as unknown as number, width_in: 9.5, height_in: '0.25' as unknown as number })).toMatchObject({
      weight_oz: 40,
      length_in: 12,
      width_in: 9.5,
      height_in: 0.25,
    })
    const preset = { id: 'pp-1', name: 'Two-figure set', weight_oz: '40', length_in: '12.00', width_in: 10, height_in: '6.50', sort_order: 3 } as unknown as PackagePreset
    expect(packagePresetFromRow(preset)).toEqual({ id: 'pp-1', name: 'Two-figure set', weight_oz: 40, length_in: 12, width_in: 10, height_in: 6.5, sort_order: 3 })
  })

  it('leaves the text fields exactly as they are', () => {
    const typed = { ...text, ebay_title: '  Draco  ', ebay_description: '<p>one</p>\n<p>two</p>' }
    expect(listingTextFromRow(typed)).toEqual(typed)
  })
})

// ---------------------------------------------------------------------------------------
// Syncing a data file, and renamed storage places
// ---------------------------------------------------------------------------------------

type Problem = { code?: string; message: string }

/** A stand-in for the database connection that answers each database function from the list given, and notes what was called. */
function fakeFunctions(answers: Record<string, { data?: unknown; error?: Problem }>) {
  const called: Array<{ name: string; args: unknown }> = []
  const client = {
    rpc: async (name: string, args: unknown) => {
      called.push({ name, args })
      const answer = answers[name] ?? { data: {} }
      return answer.error ? { data: null, error: answer.error } : { data: answer.data ?? null, error: null }
    },
  }
  return { client: client as unknown as SupabaseClient, called }
}

describe('sendSync: a data-file sync goes through the check for a renamed storage place', () => {
  const payload = { file_name: 'Thrilljoy.xlsx', storage_locations: [{ name: 'Thrilljoy Selling Bag 02', sort_order: 2 }] }
  const STOPPED = 'This sync was stopped: the storage place Thrilljoy Selling Bag 02 is now called Blue tub, and this device had not caught up yet. Look at the list again, then sync.'

  it('calls sync_file (never sync_batch directly) and gives its counts back', async () => {
    const { client, called } = fakeFunctions({ sync_file: { data: { copies_added: 3, copies_retired: 1 } } })
    let reread = 0
    expect(await sendSync(client, payload, async () => void reread++)).toEqual({ copies_added: 3, copies_retired: 1 })
    expect(called).toEqual([{ name: 'sync_file', args: { payload } }])
    expect(reread).toBe(0)
  })

  it('when the database stops the sync, reads the latest data first and then says why, in its own words', async () => {
    const { client, called } = fakeFunctions({ sync_file: { error: { code: 'P0001', message: STOPPED } } })
    const order: string[] = []
    const sent = sendSync(client, payload, async () => void order.push('read again')).catch((problem: unknown) => {
      order.push('refused')
      return problem
    })
    const problem = await sent
    expect(order).toEqual(['read again', 'refused'])
    expect(problem).toBeInstanceOf(DataError)
    expect((problem as DataError).message).toBe(`${STOPPED} Nothing was changed.`)
    // It is not sent a second time, and never to the older function, which would undo the rename.
    expect(called.map((call) => call.name)).toEqual(['sync_file'])
  })

  it('still says why when the latest data could not be read', async () => {
    const { client } = fakeFunctions({ sync_file: { error: { code: 'P0001', message: STOPPED } } })
    await expect(sendSync(client, payload, () => Promise.reject(new Error('offline')))).rejects.toThrow(`${STOPPED} Nothing was changed.`)
  })

  it('uses the older function only when the new one does not exist yet (the app published a moment before its migration)', async () => {
    const missing = { code: 'PGRST202', message: 'Could not find the function public.sync_file(payload) in the schema cache' }
    const { client, called } = fakeFunctions({ sync_file: { error: missing }, sync_batch: { data: { copies_added: 0 } } })
    expect(await sendSync(client, payload, async () => {})).toEqual({ copies_added: 0 })
    expect(called).toEqual([
      { name: 'sync_file', args: { payload } },
      { name: 'sync_batch', args: { payload } },
    ])
  })

  it('does not fall back, or read again, for any other problem', async () => {
    for (const error of [{ code: '42501', message: 'permission denied for function sync_file' }, { message: 'TypeError: Failed to fetch' }]) {
      const { client, called } = fakeFunctions({ sync_file: { error } })
      let reread = 0
      await expect(sendSync(client, payload, async () => void reread++)).rejects.toBeInstanceOf(DataError)
      expect(called.map((call) => call.name)).toEqual(['sync_file'])
      expect(reread).toBe(0)
    }
  })

  it('gives empty counts, not nothing, when the database sends none', async () => {
    const { client } = fakeFunctions({ sync_file: {} })
    expect(await sendSync(client, payload, async () => {})).toEqual({})
  })
})

describe('isNamed: after a rename that got no answer, was it saved all the same?', () => {
  /** Answers the one-row read of a record's name, and notes what was asked. */
  function fakeRow(answer: { data?: unknown; error?: Problem } | 'offline') {
    const asked: string[] = []
    const client = {
      from: (table: string) => ({
        select: (columns: string) => ({
          eq: (column: string, value: string) => ({
            maybeSingle: async () => {
              asked.push(`${table} ${columns} ${column}=${value}`)
              if (answer === 'offline') throw new TypeError('Failed to fetch')
              return answer.error ? { data: null, error: answer.error } : { data: answer.data ?? null, error: null }
            },
          }),
        }),
      }),
    }
    return { client: client as unknown as SupabaseClient, asked }
  }

  it('is true only when the record has exactly the new name', async () => {
    const { client, asked } = fakeRow({ data: { name: 'Closet' } })
    expect(await isNamed(client, 'storage_locations', 's-1', 'Closet')).toBe(true)
    expect(asked).toEqual(['storage_locations name id=s-1'])
    expect(await isNamed(client, 'storage_locations', 's-1', 'closet')).toBe(false)
    expect(await isNamed(fakeRow({ data: { name: 'Shelf' } }).client, 'storage_locations', 's-1', 'Closet')).toBe(false)
    expect(await isNamed(fakeRow({ data: { name: 'Mercari US' } }).client, 'platforms', 'p-1', 'Mercari US')).toBe(true)
  })

  it('is false when the record is gone or cannot be read (it never throws)', async () => {
    expect(await isNamed(fakeRow({ data: null }).client, 'storage_locations', 's-1', 'Closet')).toBe(false)
    expect(await isNamed(fakeRow({ error: { code: '42501', message: 'permission denied' } }).client, 'storage_locations', 's-1', 'Closet')).toBe(false)
    expect(await isNamed(fakeRow('offline').client, 'platforms', 'p-1', 'Closet')).toBe(false)
  })
})

describe('forgetStorageAlias: letting go of one earlier name', () => {
  /** Answers the removal of rows from a table, and notes what was asked. */
  function fakeDelete(answer: { error?: Problem }) {
    const asked: string[] = []
    const client = {
      from: (table: string) => ({
        delete: () => ({
          eq: async (column: string, value: string) => {
            asked.push(`delete from ${table} where ${column}=${value}`)
            return answer.error ? { data: null, error: answer.error } : { data: null, error: null }
          },
        }),
      }),
    }
    return { client: client as unknown as SupabaseClient, asked }
  }

  it('removes that one row, by its id', async () => {
    const { client, asked } = fakeDelete({})
    await forgetStorageAlias(client, 'a-1')
    expect(asked).toEqual(['delete from storage_aliases where id=a-1'])
  })

  it('a row that is already gone is not an error (the database removes nothing and says nothing)', async () => {
    const { client } = fakeDelete({})
    await expect(forgetStorageAlias(client, 'gone')).resolves.toBeUndefined()
  })

  it('says so in plain words when it could not be removed', async () => {
    await expect(forgetStorageAlias(fakeDelete({ error: { message: 'TypeError: Failed to fetch' } }).client, 'a-1')).rejects.toThrow(/internet connection/)
    const refused = forgetStorageAlias(fakeDelete({ error: { code: '42501', message: 'permission denied for table storage_aliases' } }).client, 'a-1')
    await expect(refused).rejects.toBeInstanceOf(DataError)
  })
})

describe('a new storage place cannot take another place’s earlier name', () => {
  const db = {
    storageLocations: [
      { id: 's-1', name: 'Blue tub', sort_order: 1 },
      { id: 's-2', name: 'Thrilljoy Selling Bag 03', sort_order: 2 },
    ],
    storageAliases: [
      { id: 'a-1', storage_location_id: 's-1', name: 'Thrilljoy Selling Bag 02' },
      { id: 'a-2', storage_location_id: 'gone', name: 'Old shelf' },
    ],
  }

  it('finds the place that used to have the name, whatever the capitals', () => {
    expect(earlierNameOf(db, 'thrilljoy selling BAG 02')).toEqual({ place: 'Blue tub', earlier: 'Thrilljoy Selling Bag 02' })
  })

  it('finds nothing for a name nobody has had, a name in use today, or an earlier name whose place is gone', () => {
    expect(earlierNameOf(db, 'Garage')).toBeUndefined()
    expect(earlierNameOf(db, 'Blue tub')).toBeUndefined()
    expect(earlierNameOf(db, 'Old shelf')).toBeUndefined()
    expect(earlierNameOf({ storageLocations: db.storageLocations, storageAliases: [] }, 'Thrilljoy Selling Bag 02')).toBeUndefined()
  })

  it('says why in plain words, the same words the database uses for a rename', () => {
    expect(earlierNameTaken({ place: 'Blue tub', earlier: 'Thrilljoy Selling Bag 02' })).toBe(
      'Blue tub used to be called Thrilljoy Selling Bag 02, and a data file may still use that name for it. Choose another name.',
    )
  })
})
