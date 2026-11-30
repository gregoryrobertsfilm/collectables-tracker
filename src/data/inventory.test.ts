import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it } from 'vitest'
import {
  DataError,
  friendlyDataError,
  LISTING_TEMPLATE_COLUMNS,
  LISTING_TEXT_COLUMNS,
  LISTING_TEXT_PRICE_COLUMNS,
  listingTextFromRow,
  loadAll,
  PACKAGE_PRESET_COLUMNS,
  packagePresetFromRow,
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
