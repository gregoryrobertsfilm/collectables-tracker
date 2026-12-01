import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it } from 'vitest'
import { buildStandalone, emptyStandaloneForm } from '../lib/figures/standalone'
import {
  COPY_SIGNATURE_COLUMNS,
  countLinks,
  BARCODE_CHANGED_ELSEWHERE,
  BARCODE_NOT_SAVED,
  DataError,
  earlierNameOf,
  earlierNameTaken,
  figureChange,
  forgetStorageAlias,
  friendlyDataError,
  GONE,
  HUNT_COLUMNS,
  huntRow,
  isNamed,
  LINKING_NOT_READY,
  linksInPlace,
  LISTING_TEMPLATE_COLUMNS,
  LISTING_TEXT_COLUMNS,
  LISTING_TEXT_PRICE_COLUMNS,
  listingTextFromRow,
  loadAll,
  newFigureRows,
  PACKAGE_PRESET_COLUMNS,
  packagePresetFromRow,
  saveNewRelease,
  saveReleaseBarcode,
  saveSignature,
  sendLinkedSync,
  sendSync,
  signatureChange,
  SIGNED_COPY_GONE,
  signatureRow,
  signedCopyMissing,
  standaloneFigureFields,
  STORAGE_ALIAS_COLUMNS,
  unlinkMissingFigures,
  VARIANT_COLUMNS,
} from './inventory'
// Types only: nothing of the store is loaded here.
import type { NewRelease } from './store'
import type { Figure, HuntItem, ListingText, PackagePreset, Release } from './types'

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

// ---------------------------------------------------------------------------------------
// Loading: the tables of migration 0012 (the hunt list, signed copies)
// ---------------------------------------------------------------------------------------

describe('loadAll: the hunt list and signed copies', () => {
  const hunt = (id: string, more: Partial<HuntItem> = {}): HuntItem => ({
    id,
    name: 'Lin-Manuel Miranda as Hamilton',
    brand_id: null,
    figure_id: null,
    target_price_cents: null,
    max_price_cents: null,
    notes: null,
    found_on: null,
    created_at: '2026-11-30T12:00:00Z',
    ...more,
  })

  it('reads both tables with their own columns, in a fixed order', async () => {
    const { client, asked } = fakeClient({})
    await loadAll(client)
    const read = (table: string) => asked.find((item) => item.table === table)
    expect(read('hunt_items')).toMatchObject({ columns: HUNT_COLUMNS, order: ['id'] })
    expect(read('copy_signatures')).toMatchObject({ columns: COPY_SIGNATURE_COLUMNS, order: ['copy_id'] })
  })

  it('names exactly the columns the app holds', () => {
    expect(HUNT_COLUMNS).toBe('id, name, brand_id, figure_id, target_price_cents, max_price_cents, notes, found_on, created_at')
    expect(COPY_SIGNATURE_COLUMNS).toBe('copy_id, signed_by, authenticated_by, signed_count')
  })

  it('puts the rows in memory as they are: a blank price stays blank, never 0', async () => {
    const wanted = hunt('h-1', { brand_id: 'b-1', figure_id: 'f-1', target_price_cents: 2000, notes: 'Any condition' })
    const signature = { copy_id: 'c-1', signed_by: 'David Howard Thornton', authenticated_by: 'JSA', signed_count: 70 }
    const { client } = fakeClient({ figures: { data: [{ id: 'f-1' }] }, hunt_items: { data: [wanted] }, copy_signatures: { data: [signature, { ...signature, copy_id: 'c-2', authenticated_by: null, signed_count: null }] } })
    const db = await loadAll(client)
    expect(db.huntItems).toEqual([wanted])
    expect(db.huntItems[0].max_price_cents).toBeNull()
    expect(db.copySignatures).toEqual([signature, { copy_id: 'c-2', signed_by: 'David Howard Thornton', authenticated_by: null, signed_count: null }])
  })

  it('still opens when the app is published a moment before those tables exist', async () => {
    for (const missing of [
      { code: 'PGRST205', message: "Could not find the table 'public.hunt_items' in the schema cache" },
      { code: '42P01', message: 'relation "public.copy_signatures" does not exist' },
    ]) {
      const { client } = fakeClient({ hunt_items: { error: missing }, copy_signatures: { error: missing } })
      const db = await loadAll(client)
      expect([db.huntItems, db.copySignatures]).toEqual([[], []])
    }
  })

  it('does not hide any other problem reading them', async () => {
    for (const table of ['hunt_items', 'copy_signatures']) {
      const { client } = fakeClient({ [table]: { error: { code: '42501', message: `permission denied for table ${table}` } } })
      await expect(loadAll(client)).rejects.toBeInstanceOf(DataError)
    }
  })

  it('an item whose figure is not in memory no longer points at it (the database does the same when a figure is removed)', async () => {
    const kept = hunt('h-1', { figure_id: 'f-1' })
    const dangling = hunt('h-2', { figure_id: 'f-gone', name: 'Batman', target_price_cents: 1500 })
    const plain = hunt('h-3')
    const { client } = fakeClient({ figures: { data: [{ id: 'f-1' }] }, hunt_items: { data: [kept, dangling, plain] } })
    const db = await loadAll(client)
    expect(db.huntItems).toEqual([kept, { ...dangling, figure_id: null }, plain])
    // Nothing else about the item changes, and items that are fine are not copied.
    const out = unlinkMissingFigures([kept, dangling, plain], [{ id: 'f-1' }])
    expect(out[0]).toBe(kept)
    expect(out[2]).toBe(plain)
    expect(dangling.figure_id).toBe('f-gone')
    expect(unlinkMissingFigures([], [])).toEqual([])
  })
})

// ---------------------------------------------------------------------------------------
// What is checked and tidied before a figure, a signature or a hunt list item is saved
// ---------------------------------------------------------------------------------------

/** The plain-language message a save is refused with. */
function refusal(run: () => unknown): string {
  try {
    run()
  } catch (problem) {
    expect(problem).toBeInstanceOf(DataError)
    return (problem as DataError).message
  }
  throw new Error('it was not refused')
}

describe('changing a figure: only what is given, a name or a variant never blank', () => {
  it('sends only the fields given, tidied', () => {
    expect(figureChange({ notes: 'Mine' })).toEqual({ notes: 'Mine' })
    expect(figureChange({ name: '  Sirius Black ', variant: ' Chase ' })).toEqual({ name: 'Sirius Black', variant: 'Chase' })
    expect(figureChange({ est_value_cents: null, target_price_cents: 0 })).toEqual({ est_value_cents: null, target_price_cents: 0 })
    expect(figureChange({})).toEqual({})
  })

  it('refuses a blank name and a blank variant, in plain words', () => {
    expect(refusal(() => figureChange({ name: '   ' }))).toBe('A figure needs a name.')
    expect(refusal(() => figureChange({ name: '' }))).toBe('A figure needs a name.')
    expect(refusal(() => figureChange({ variant: ' ' }))).toBe('A figure needs a variant, such as Hero, Chase or Standard.')
  })

  it('a cleared label, box number or sticker field is "not written", never an empty text', () => {
    expect(figureChange({ label: '  ', box_number: '', pop_line: ' Pop! Broadway ', stickers: null })).toEqual({ label: null, box_number: null, pop_line: 'Pop! Broadway', stickers: null })
    expect(standaloneFigureFields({ sticker_info: ' Stated in recording\n' })).toEqual({ sticker_info: 'Stated in recording' })
    // A field that was not given is not sent at all.
    expect(Object.keys(figureChange({ label: 'Aaron Burr #02' }))).toEqual(['label'])
  })
})

describe('the figures of a new release, as they are saved', () => {
  it('a Hero and Chase release: a name and a variant per figure, nothing more (as before)', () => {
    expect(
      newFigureRows({
        figures: [
          { name: ' Draco Malfoy ', variant: 'Hero' },
          { name: 'Draco Malfoy', variant: ' Chase ' },
        ],
      }),
    ).toEqual([
      { name: 'Draco Malfoy', variant: 'Hero' },
      { name: 'Draco Malfoy', variant: 'Chase' },
    ])
    // A figure left without a name is simply not made.
    expect(newFigureRows({ figures: [{ name: 'Wakko', variant: 'Hero' }, { name: '  ', variant: 'Chase' }] })).toEqual([{ name: 'Wakko', variant: 'Hero' }])
    expect(refusal(() => newFigureRows({ figures: [{ name: '', variant: 'Hero' }, { name: '', variant: 'Chase' }] }))).toBe('Add at least one figure (a Hero or a Chase) to the release.')
    expect(refusal(() => newFigureRows({ standalone: false, figures: [] }))).toBe('Add at least one figure (a Hero or a Chase) to the release.')
  })

  it('a figure on its own: the one figure with its label, box number and the rest, a blank one as null', () => {
    const pop = { name: ' Aaron Burr', variant: 'Standard', label: 'Aaron Burr #02', box_number: '02', pop_line: 'Pop! Broadway', product_type: null, special_feature: '  ', stickers: null, sticker_info: 'Greg said no stickers' }
    expect(newFigureRows({ standalone: true, figures: [pop] })).toEqual([
      { name: 'Aaron Burr', variant: 'Standard', label: 'Aaron Burr #02', box_number: '02', pop_line: 'Pop! Broadway', product_type: null, special_feature: null, stickers: null, sticker_info: 'Greg said no stickers' },
    ])
    expect(refusal(() => newFigureRows({ standalone: true, figures: [{ ...pop, name: ' ' }] }))).toBe('The figure needs a name.')
    expect(refusal(() => newFigureRows({ standalone: true, figures: [pop, { name: 'Alexander Hamilton', variant: 'Standard' }] }))).toBe('A figure on its own cannot hold a second figure. Add the other one as its own figure.')
  })

  it('takes what the "figure on its own" form builds, as it is', () => {
    const built = buildStandalone({ ...emptyStandaloneForm('b-fk'), name: ' Sirius Black ', box_number: '#222', pop_line: 'Pop! Harry Potter', chase: true, edition_size: '5,000' })
    if (!built.ok) throw new Error(built.message)
    // The form's result is exactly what the store's addRelease accepts.
    const input: NewRelease = built.input
    // (A Chase says so in its label, as his Funko file writes it.)
    expect(input).toMatchObject({ brand_id: 'b-fk', name: 'Sirius Black (Chase) #222', box_number: '222', edition_size: 5000, standalone: true })
    expect(newFigureRows(input)).toEqual([
      { name: 'Sirius Black', variant: 'Chase', label: 'Sirius Black (Chase) #222', box_number: '222', pop_line: 'Pop! Harry Potter', product_type: null, special_feature: null, stickers: null, sticker_info: null },
    ])
  })

  it('rows saved together always name the same fields', () => {
    const rows = newFigureRows({
      figures: [
        { name: 'Bloo', variant: 'Hero', box_number: '7' },
        { name: 'Bloo', variant: 'Chase', label: 'Bloo (glow)' },
      ],
    })
    expect(rows).toEqual([
      { name: 'Bloo', variant: 'Hero', label: null, box_number: '7' },
      { name: 'Bloo', variant: 'Chase', label: 'Bloo (glow)', box_number: null },
    ])
    expect(Object.keys(rows[0]).sort()).toEqual(Object.keys(rows[1]).sort())
  })
})

describe('a signed copy, as it is saved', () => {
  it('tidies the names and keeps a blank as "not recorded", never 0', () => {
    expect(signatureRow({ signed_by: '  Lin-Manuel   Miranda ', authenticated_by: ' JSA ', signed_count: 250 })).toEqual({ signed_by: 'Lin-Manuel Miranda', authenticated_by: 'JSA', signed_count: 250 })
    expect(signatureRow({ signed_by: 'Gary Oldman', authenticated_by: '  ', signed_count: null })).toEqual({ signed_by: 'Gary Oldman', authenticated_by: null, signed_count: null })
    expect(signatureRow({ signed_by: 'Gary Oldman', authenticated_by: null, signed_count: 1 })).toEqual({ signed_by: 'Gary Oldman', authenticated_by: null, signed_count: 1 })
  })

  it('needs who signed it, and a whole number above 0 for how many were signed', () => {
    expect(refusal(() => signatureRow({ signed_by: '  ', authenticated_by: 'JSA', signed_count: null }))).toBe('Type who signed it.')
    for (const count of [0, -1, 2.5, Number.NaN]) {
      expect(refusal(() => signatureRow({ signed_by: 'Gary Oldman', authenticated_by: null, signed_count: count }))).toBe('How many were signed should be a whole number above 0, or left blank.')
    }
  })
})

describe('a hunt list item, as it is saved', () => {
  it('sends only the fields given: "Got it" sends the day and nothing else', () => {
    expect(huntRow({ found_on: '2026-11-30' })).toEqual({ found_on: '2026-11-30' })
    // Put back on the list.
    expect(huntRow({ found_on: null })).toEqual({ found_on: null })
    expect(huntRow({})).toEqual({})
  })

  it('tidies the name and the notes, and keeps a blank price blank (0 stays 0)', () => {
    expect(huntRow({ name: '  Sirius   Black #222 ', brand_id: '', figure_id: null, target_price_cents: null, max_price_cents: 0, notes: '  ', found_on: null })).toEqual({
      name: 'Sirius Black #222',
      brand_id: null,
      figure_id: null,
      target_price_cents: null,
      max_price_cents: 0,
      notes: null,
      found_on: null,
    })
    expect(huntRow({ notes: ' Any condition\nboxed ', target_price_cents: 2000, brand_id: 'b-1', figure_id: 'f-1' })).toEqual({ notes: 'Any condition\nboxed', target_price_cents: 2000, brand_id: 'b-1', figure_id: 'f-1' })
    // A maximum below the target is his call: it is saved as typed.
    expect(huntRow({ target_price_cents: 3500, max_price_cents: 2000 })).toEqual({ target_price_cents: 3500, max_price_cents: 2000 })
  })

  it('refuses a blank name, a price that is not an amount, and a day that is not a real date', () => {
    expect(refusal(() => huntRow({ name: '   ' }))).toBe('Type the name of the figure you are looking for.')
    expect(refusal(() => huntRow({ target_price_cents: -1 }))).toBe('The target price must be an amount of zero or more, or left blank.')
    expect(refusal(() => huntRow({ max_price_cents: 19.99 }))).toBe('The most you would pay must be an amount of zero or more, or left blank.')
    // A two-digit year typed on a computer becomes the year 0026; the database refuses it too.
    for (const day of ['0026-11-30', '11/30/2026', '', '20261-01-01']) {
      expect(refusal(() => huntRow({ found_on: day }))).toBe('Check the date it was found.')
    }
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

describe('sendLinkedSync: a sync that first gives records added by hand the file’s IDs', () => {
  const payload = { file_name: 'Funko.xlsx', figures: [{ code: 'FK-002' }] }
  const F1 = 'aaaaaaaa-0000-4000-8000-000000000001'
  const C1 = 'aaaaaaaa-0000-4000-8000-000000000002'
  const R1 = 'aaaaaaaa-0000-4000-8000-000000000003'
  const links = { releases: [{ id: R1, code: 'FK-002' }], figures: [{ id: F1, code: 'FK-002' }], copies: [{ id: C1, code: 'FKC-0002' }] }
  const none = { releases: [], figures: [], copies: [] }
  const ALREADY = 'The record with the ID FK-002 is already linked to a data file.'
  const never = () => {
    throw new Error('should not be asked')
  }

  it('counts the links', () => {
    expect(countLinks(links)).toBe(3)
    expect(countLinks(none)).toBe(0)
    expect(countLinks({ copies: [{ id: C1, code: 'FKC-0002' }] })).toBe(1)
    expect(countLinks(null)).toBe(0)
    expect(countLinks(undefined)).toBe(0)
  })

  it('with no links it is the plain sync, exactly as before', async () => {
    for (const nothing of [undefined, null, none, {}]) {
      const { client, called } = fakeFunctions({ sync_file: { data: { copies_added: 3 } } })
      expect(await sendLinkedSync(client, nothing, payload, async () => {}, never)).toEqual({ copies_added: 3 })
      expect(called).toEqual([{ name: 'sync_file', args: { payload } }])
    }
  })

  it('with links it calls sync_file_linked once, with the links and the payload, and gives its counts back', async () => {
    const { client, called } = fakeFunctions({ sync_file_linked: { data: { figures_added: 0, copies_added: 1 } } })
    let reread = 0
    expect(await sendLinkedSync(client, links, payload, async () => void reread++, never)).toEqual({ figures_added: 0, copies_added: 1 })
    expect(called).toEqual([{ name: 'sync_file_linked', args: { links, payload } }])
    expect(reread).toBe(0)
  })

  it('always sends all three lists, an empty one for a kind with nothing to link', async () => {
    const { client, called } = fakeFunctions({ sync_file_linked: { data: {} } })
    expect(await sendLinkedSync(client, { figures: links.figures }, payload, async () => {})).toEqual({})
    expect(called).toEqual([{ name: 'sync_file_linked', args: { links: { releases: [], figures: links.figures, copies: [] }, payload } }])
  })

  it('when the database cannot link yet it says so, and never syncs without the links', async () => {
    const missing = { code: 'PGRST202', message: 'Could not find the function public.sync_file_linked(links, payload) in the schema cache' }
    const { client, called } = fakeFunctions({ sync_file_linked: { error: missing }, sync_file: { data: { figures_added: 1 } }, sync_batch: { data: { figures_added: 1 } } })
    let reread = 0
    const problem = await sendLinkedSync(client, links, payload, async () => void reread++, never).catch((error: unknown) => error)
    expect(problem).toBeInstanceOf(DataError)
    expect((problem as DataError).message).toBe('Linking needs a database update that has not been applied yet. Untick the links, or tell Claude.')
    expect((problem as DataError).message).toBe(LINKING_NOT_READY)
    // A plain sync here would add every linked record a second time.
    expect(called.map((call) => call.name)).toEqual(['sync_file_linked'])
    expect(reread).toBe(0)
  })

  it('when the database refuses, reads the latest data first and then says why, in its own words', async () => {
    for (const message of [
      'A record chosen to be linked no longer exists. Look at the list again, then sync.',
      'The ID FK-002 is already used by another record.',
      'This sync was stopped: the storage place Thrilljoy Selling Bag 02 is now called Blue tub, and this device had not caught up yet. Look at the list again, then sync.',
    ]) {
      const { client, called } = fakeFunctions({ sync_file_linked: { error: { code: 'P0001', message } } })
      const order: string[] = []
      const problem = await sendLinkedSync(client, links, payload, async () => void order.push('read again'), never).catch((error: unknown) => {
        order.push('refused')
        return error
      })
      expect(order).toEqual(['read again', 'refused'])
      expect(problem).toBeInstanceOf(DataError)
      expect((problem as DataError).message).toBe(`${message} Nothing was changed.`)
      // Not sent a second time, and never as a plain sync.
      expect(called.map((call) => call.name)).toEqual(['sync_file_linked'])
    }
  })

  it('still says why when the latest data could not be read', async () => {
    const { client, called } = fakeFunctions({ sync_file_linked: { error: { code: 'P0001', message: ALREADY } } })
    await expect(sendLinkedSync(client, links, payload, () => Promise.reject(new Error('offline')), never)).rejects.toThrow(`${ALREADY} Nothing was changed.`)
    expect(called.map((call) => call.name)).toEqual(['sync_file_linked'])
  })

  it('a second try after a lost answer: the links are already in place, so the same sync is sent as a plain one', async () => {
    const { client, called } = fakeFunctions({ sync_file_linked: { error: { code: 'P0001', message: ALREADY } }, sync_file: { data: { figures_added: 0, copies_added: 0 } } })
    const order: string[] = []
    const counts = await sendLinkedSync(
      client,
      links,
      payload,
      async () => void order.push('read again'),
      (sent) => {
        order.push('looked')
        expect(sent).toEqual(links)
        return true
      },
    )
    expect(counts).toEqual({ figures_added: 0, copies_added: 0 })
    // The data is read again BEFORE it is asked whether the links are in place.
    expect(order).toEqual(['read again', 'looked'])
    expect(called).toEqual([
      { name: 'sync_file_linked', args: { links, payload } },
      { name: 'sync_file', args: { payload } },
    ])
  })

  it('"already linked" when the links are NOT all in place stays a refusal (the record was linked to something else)', async () => {
    const { client, called } = fakeFunctions({ sync_file_linked: { error: { code: 'P0001', message: ALREADY } }, sync_file: { data: {} } })
    await expect(sendLinkedSync(client, links, payload, async () => {}, () => false)).rejects.toThrow(`${ALREADY} Nothing was changed.`)
    expect(called.map((call) => call.name)).toEqual(['sync_file_linked'])
    // And with nobody to ask, it is never assumed.
    const again = fakeFunctions({ sync_file_linked: { error: { code: 'P0001', message: ALREADY } }, sync_file: { data: {} } })
    await expect(sendLinkedSync(again.client, links, payload, async () => {})).rejects.toBeInstanceOf(DataError)
    expect(again.called.map((call) => call.name)).toEqual(['sync_file_linked'])
  })

  it('does not fall back, or read again, for any other problem', async () => {
    for (const error of [{ code: '42501', message: 'permission denied for function sync_file_linked' }, { message: 'TypeError: Failed to fetch' }]) {
      const { client, called } = fakeFunctions({ sync_file_linked: { error } })
      let reread = 0
      await expect(sendLinkedSync(client, links, payload, async () => void reread++, never)).rejects.toBeInstanceOf(DataError)
      expect(called.map((call) => call.name)).toEqual(['sync_file_linked'])
      expect(reread).toBe(0)
    }
  })

  it('knows when every link is in place: each record carries the ID it was to take', () => {
    const row = (id: string, code: string | null) => ({ id, code })
    const before = { releases: [row(R1, 'AR-001')], figures: [row(F1, 'AF-001'), row('other', 'F-001')], copies: [row(C1, null)] }
    const after = { releases: [row(R1, 'FK-002')], figures: [row(F1, 'FK-002'), row('other', 'F-001')], copies: [row(C1, 'FKC-0002')] }
    expect(linksInPlace(before, links)).toBe(false)
    expect(linksInPlace(after, links)).toBe(true)
    // One still to do, one linked to a different ID, one that is gone: not in place.
    expect(linksInPlace({ ...after, copies: [row(C1, 'AC-0001')] }, links)).toBe(false)
    expect(linksInPlace({ ...after, figures: [row(F1, 'FK-003')] }, links)).toBe(false)
    expect(linksInPlace({ ...after, releases: [] }, links)).toBe(false)
    // The database compares ids ignoring capitals, and so does this.
    expect(linksInPlace(after, { ...links, figures: [{ id: F1.toUpperCase(), code: 'FK-002' }] })).toBe(true)
    expect(linksInPlace(before, none)).toBe(true)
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

// ---------------------------------------------------------------------------------------
// Saves that go table by table: a small stand-in database that keeps rows, refuses an id or
// an ID that is taken, and can lose an answer (the save lands, the reply never arrives) or
// be out of reach (nothing lands).
// ---------------------------------------------------------------------------------------

type Stored = Record<string, unknown>
const LOST = { code: '', message: 'TypeError: Load failed' }

function fakeDatabase(start: Record<string, Stored[]> = {}) {
  const tables: Record<string, Stored[]> = structuredClone(start)
  const keyOf = (table: string) => (table === 'copy_signatures' ? 'copy_id' : 'id')
  /** Every request sent, in order: "insert figures", "update releases", ... */
  const sent: Array<{ call: string; values?: unknown }> = []
  /** The next answers to lose, by call: the save lands, the reply does not. */
  const lose: string[] = []
  /** The next requests that are turned away with this problem, by call: nothing lands. */
  const refuse: Array<{ call: string; problem: { code: string; message: string } }> = []
  let offline = false
  let made = 0

  function run(table: string, op: 'insert' | 'update' | 'delete', values: unknown, where: Array<[string, unknown]>): { rows: Stored[]; error: { code: string; message: string } | null } {
    const call = `${op} ${table}`
    sent.push(values === undefined ? { call } : { call, values })
    if (offline) return { rows: [], error: LOST }
    const refused = refuse.findIndex((item) => item.call === call)
    if (refused >= 0) return { rows: [], error: refuse.splice(refused, 1)[0].problem }
    const rows = (tables[table] ??= [])
    const key = keyOf(table)
    let out: Stored[] = []
    if (op === 'insert') {
      const adding = (Array.isArray(values) ? values : [values]).map((row) => ({ [key]: `made-${++made}`, ...(row as Stored) }))
      for (const row of adding) {
        if (rows.some((item) => item[key] === row[key])) return { rows: [], error: { code: '23505', message: `duplicate key value violates unique constraint "${table}_pkey"` } }
        if (row.code != null && rows.some((item) => item.code === row.code)) return { rows: [], error: { code: '23505', message: `duplicate key value violates unique constraint "${table}_owner_id_code_key"` } }
      }
      rows.push(...adding)
      out = adding
    } else {
      // Every condition must hold; a null compares as "is null" (a column never written counts as null).
      const matching = rows.filter((row) => where.length > 0 && where.every(([column, value]) => (row[column] ?? null) === value))
      if (op === 'update') for (const row of matching) Object.assign(row, values)
      else {
        if (table === 'releases' && matching.some((release) => (tables.figures ?? []).some((figure) => figure.release_id === release.id))) {
          return { rows: [], error: { code: '23503', message: 'update or delete on table "releases" violates foreign key constraint' } }
        }
        tables[table] = rows.filter((row) => !matching.includes(row))
      }
      out = matching
    }
    const lost = lose.indexOf(call)
    if (lost >= 0) {
      lose.splice(lost, 1)
      return { rows: [], error: LOST }
    }
    return { rows: structuredClone(out), error: null }
  }

  function request(table: string, op: 'insert' | 'update' | 'delete', values?: unknown) {
    const where: Array<[string, unknown]> = []
    let shape: 'many' | 'single' | 'maybe' = 'many'
    const query = {
      eq(column: string, value: unknown) {
        where.push([column, value])
        return query
      },
      is(column: string, value: null) {
        where.push([column, value])
        return query
      },
      select: () => query,
      single() {
        shape = 'single'
        return query
      },
      maybeSingle() {
        shape = 'maybe'
        return query
      },
      then<T>(resolve: (answer: { data: unknown; error: { code: string; message: string } | null }) => T) {
        return Promise.resolve().then(() => {
          const { rows, error } = run(table, op, values, where)
          if (error) return resolve({ data: null, error })
          if (shape === 'many') return resolve({ data: rows, error: null })
          if (rows.length === 0 && shape === 'single') return resolve({ data: null, error: { code: 'PGRST116', message: 'Cannot coerce the result to a single JSON object' } })
          return resolve({ data: rows[0] ?? null, error: null })
        })
      },
    }
    return query
  }

  const client = {
    from: (table: string) => ({
      insert: (values: unknown) => request(table, 'insert', values),
      update: (values: unknown) => request(table, 'update', values),
      delete: () => request(table, 'delete'),
    }),
  }
  return {
    client: client as unknown as SupabaseClient,
    tables,
    sent,
    lose,
    refuse,
    setOffline: (value: boolean) => void (offline = value),
    calls: () => sent.map((item) => item.call),
  }
}

describe('saveNewRelease: a release or a Pop added by hand is saved once, however often the button is tapped', () => {
  const RELEASE = '11111111-1111-4111-8111-111111111111'
  const FIGURE = '22222222-2222-4222-8222-222222222222'
  const CHASE = '33333333-3333-4333-8333-333333333333'
  const pop = (over: Partial<NewRelease> = {}): NewRelease => ({
    brand_id: 'b-fk',
    name: 'Aaron Burr #02',
    license: null,
    edition_size: null,
    exclusive: null,
    barcode: null,
    box_number: '02',
    url: null,
    standalone: true,
    new_id: RELEASE,
    figures: [{ name: 'Aaron Burr', variant: 'Standard', label: 'Aaron Burr #02', box_number: '02', new_id: FIGURE }],
    ...over,
  })

  /** The app's memory and its "read again", as the store hands them over. */
  function device(database: ReturnType<typeof fakeDatabase>, start: { releases?: Release[]; figures?: Figure[] } = {}) {
    let memory = { releases: start.releases ?? [], figures: start.figures ?? [] }
    let reads = 0
    let canRead = true
    return {
      memory: () => memory,
      reread: async () => {
        if (!canRead) throw new Error('offline')
        reads += 1
        memory = { releases: structuredClone(database.tables.releases ?? []) as unknown as Release[], figures: structuredClone(database.tables.figures ?? []) as unknown as Figure[] }
      },
      reads: () => reads,
      setCanRead: (value: boolean) => void (canRead = value),
    }
  }
  const save = (database: ReturnType<typeof fakeDatabase>, on: ReturnType<typeof device>, input: NewRelease = pop()) => saveNewRelease(database.client, input, on.memory, on.reread)
  const said = async (attempt: Promise<unknown>): Promise<string> => attempt.then(() => 'saved', (problem: unknown) => (problem instanceof DataError ? problem.message : `not a DataError: ${String(problem)}`))
  const codes = (database: ReturnType<typeof fakeDatabase>, table: string) => (database.tables[table] ?? []).map((row) => row.code)

  it('saves the release and its figure under the ids the form made up, with the next IDs', async () => {
    const database = fakeDatabase({ releases: [{ id: 'r-old', code: 'AR-004', name: 'Earlier' }], figures: [{ id: 'f-old', release_id: 'r-old', code: 'AF-009', name: 'Earlier' }] })
    const on = device(database)
    await on.reread()
    const { release, figures } = await save(database, on)
    expect(release).toMatchObject({ id: RELEASE, code: 'AR-005', name: 'Aaron Burr #02', standalone: true, box_number: '02' })
    expect(figures).toMatchObject([{ id: FIGURE, release_id: RELEASE, code: 'AF-010', name: 'Aaron Burr', variant: 'Standard', label: 'Aaron Burr #02' }])
    expect(database.calls()).toEqual(['insert releases', 'insert figures'])
    // Nothing the database does not store is sent.
    expect(Object.keys(database.tables.releases[1])).not.toContain('new_id')
    expect(Object.keys(database.tables.releases[1])).not.toContain('figures')
    expect(Object.keys(database.tables.figures[1])).not.toContain('new_id')
  })

  it('the figure was saved but its answer was lost: tapping again adds nothing', async () => {
    const database = fakeDatabase()
    const on = device(database)
    database.lose.push('insert figures')
    expect(await said(save(database, on))).toBe('Can’t reach the database. Check your internet connection and try again.')
    // It did land: one release, one figure. The app read again, so it knows.
    expect([database.tables.releases.length, database.tables.figures.length]).toEqual([1, 1])
    expect(on.memory().figures.map((figure) => figure.id)).toEqual([FIGURE])
    // (The release is not taken away again: its figure is there.)
    expect(database.calls()).toEqual(['insert releases', 'insert figures'])

    const { release, figures } = await save(database, on)
    expect([release.id, figures.map((figure) => figure.id)]).toEqual([RELEASE, [FIGURE]])
    expect([database.tables.releases.length, database.tables.figures.length]).toEqual([1, 1])
    expect([codes(database, 'releases'), codes(database, 'figures')]).toEqual([['AR-001'], ['AF-001']])
    // The second tap added nothing: it only stored what is on the form.
    expect(database.calls().slice(2)).toEqual(['update releases', 'update figures'])
  })

  it('the same, when the app could not even read again (still no signal): the next tap finds what was saved', async () => {
    const database = fakeDatabase()
    const on = device(database)
    database.lose.push('insert figures')
    on.setCanRead(false)
    expect(await said(save(database, on))).toBe('Can’t reach the database. Check your internet connection and try again.')
    expect(on.memory()).toEqual({ releases: [], figures: [] })
    // The signal is back. Memory still knows nothing of the first try.
    on.setCanRead(true)
    const { release, figures } = await save(database, on)
    expect([release.id, release.code, figures.map((figure) => [figure.id, figure.code])]).toEqual([RELEASE, 'AR-001', [[FIGURE, 'AF-001']]])
    expect([database.tables.releases.length, database.tables.figures.length]).toEqual([1, 1])
    // The id was taken, so it read again and found its own earlier save.
    expect(database.calls().slice(2)).toEqual(['insert releases', 'update releases', 'update figures'])
  })

  it('the release was saved but its answer was lost: tapping again leaves one release, with its figure', async () => {
    const database = fakeDatabase()
    const on = device(database)
    database.lose.push('insert releases')
    expect(await said(save(database, on))).toBe('Can’t reach the database. Check your internet connection and try again.')
    expect([database.tables.releases.length, (database.tables.figures ?? []).length]).toEqual([1, 0])
    await save(database, on)
    expect([database.tables.releases.length, database.tables.figures.length]).toEqual([1, 1])
    expect(database.tables.figures[0]).toMatchObject({ id: FIGURE, release_id: RELEASE, code: 'AF-001' })
  })

  it('nothing reached the database at all: tapping again saves it, once', async () => {
    const database = fakeDatabase()
    const on = device(database)
    database.setOffline(true)
    on.setCanRead(false)
    expect(await said(save(database, on))).toBe('Can’t reach the database. Check your internet connection and try again.')
    database.setOffline(false)
    on.setCanRead(true)
    await save(database, on)
    expect([database.tables.releases.length, database.tables.figures.length]).toEqual([1, 1])
  })

  it('what he corrected on the form between the two taps is what ends up saved', async () => {
    const database = fakeDatabase()
    const on = device(database)
    database.lose.push('insert figures')
    await said(save(database, on))
    const corrected = pop({ name: 'Aaron Burr #2', box_number: '2', figures: [{ name: 'Aaron Burr', variant: 'Standard', label: 'Aaron Burr #2', box_number: '2', pop_line: 'Pop! Broadway', new_id: FIGURE }] })
    const { release, figures } = await save(database, on, corrected)
    expect(release).toMatchObject({ id: RELEASE, code: 'AR-001', name: 'Aaron Burr #2', box_number: '2' })
    expect(figures).toMatchObject([{ id: FIGURE, code: 'AF-001', label: 'Aaron Burr #2', box_number: '2', pop_line: 'Pop! Broadway' }])
    expect([database.tables.releases.length, database.tables.figures.length]).toEqual([1, 1])
  })

  it('a Hero and a Chase are saved together, and once', async () => {
    const database = fakeDatabase()
    const on = device(database)
    const both = pop({ name: 'PIX! Draco Malfoy', standalone: undefined, box_number: null, figures: [{ name: 'Draco Malfoy', variant: 'Hero', new_id: FIGURE }, { name: 'Draco Malfoy', variant: 'Chase', new_id: CHASE }] })
    database.lose.push('insert figures')
    await said(save(database, on, both))
    const { figures } = await save(database, on, both)
    expect(figures.map((figure) => [figure.id, figure.code, figure.variant])).toEqual([
      [FIGURE, 'AF-001', 'Hero'],
      [CHASE, 'AF-002', 'Chase'],
    ])
    expect(database.tables.figures).toHaveLength(2)
    // A Chase typed in only for the second tap is added then, next to the Hero that was already saved.
    const later = fakeDatabase()
    const phone = device(later)
    later.lose.push('insert figures')
    await said(save(later, phone, { ...both, figures: [both.figures[0], { name: '', variant: 'Chase', new_id: CHASE }] }))
    expect(later.tables.figures).toHaveLength(1)
    const second = await save(later, phone, both)
    expect(second.figures.map((figure) => [figure.id, figure.code])).toEqual([
      [FIGURE, 'AF-001'],
      [CHASE, 'AF-002'],
    ])
    expect(later.tables.figures).toHaveLength(2)
  })

  it('an ID another device took a moment ago: it reads again and uses the next one, still once', async () => {
    const database = fakeDatabase({ releases: [{ id: 'r-theirs', code: 'AR-001', name: 'Made on the phone' }], figures: [{ id: 'f-theirs', release_id: 'r-theirs', code: 'AF-001', name: 'Made on the phone' }] })
    const on = device(database)
    const { release, figures } = await save(database, on)
    expect([release.code, figures[0].code]).toEqual(['AR-002', 'AF-002'])
    expect([database.tables.releases.length, database.tables.figures.length]).toEqual([2, 2])
    // One read was enough: it showed both IDs that were taken.
    expect(on.reads()).toBe(1)
    expect(database.calls()).toEqual(['insert releases', 'insert releases', 'insert figures'])
  })

  it('a figure the database refuses: the release is not left behind', async () => {
    const database = fakeDatabase()
    const on = device(database)
    database.refuse.push({ call: 'insert figures', problem: { code: '23514', message: 'new row violates check constraint' } })
    expect(await said(save(database, on))).toMatch(/^The database refused one of the rows/)
    expect(database.tables.releases).toEqual([])
    expect(database.calls()).toEqual(['insert releases', 'insert figures', 'delete releases'])
  })

  it('a release this device still remembers but the database no longer holds is added afresh, not reported as a failure', async () => {
    // An earlier try's release was removed again (its figure was refused) after this device had read it.
    const database = fakeDatabase()
    const on = device(database, { releases: [{ id: RELEASE, code: 'AR-001', name: 'Aaron Burr #02' } as Release] })
    const { release, figures } = await save(database, on)
    expect(release.id).toBe(RELEASE)
    expect(figures.map((figure) => [figure.id, figure.release_id])).toEqual([[FIGURE, RELEASE]])
    expect([database.tables.releases.length, database.tables.figures.length]).toEqual([1, 1])
    expect(database.calls()).toEqual(['update releases', 'insert releases', 'insert figures'])
  })

  it('still needs a name and a figure, before anything is sent', async () => {

    const database = fakeDatabase()
    const on = device(database)
    expect(await said(save(database, on, pop({ name: '  ' })))).toBe('The figure needs a name.')
    expect(await said(save(database, on, pop({ name: ' ', standalone: false })))).toBe('The release needs a name.')
    expect(await said(save(database, on, pop({ standalone: false, figures: [] })))).toBe('Add at least one figure (a Hero or a Chase) to the release.')
    expect(database.sent).toEqual([])
  })

  it('without ids from the form (an older screen) it saves as it always did', async () => {
    const database = fakeDatabase()
    const on = device(database)
    const { new_id: _release, figures: withIds, ...rest } = pop()
    const { release, figures } = await save(database, on, { ...rest, figures: withIds.map(({ new_id: _figure, ...figure }) => figure) })
    expect([release.code, figures.map((figure) => figure.code)]).toEqual(['AR-001', ['AF-001']])
    expect(figures[0].release_id).toBe(release.id)
    expect(release.id).not.toBe(RELEASE)
  })

  it('the ids reach the rows only when every figure has one', () => {
    expect(newFigureRows({ figures: [{ name: 'Bloo', variant: 'Hero', new_id: FIGURE }, { name: 'Bloo', variant: 'Chase', new_id: CHASE }] })).toEqual([
      { id: FIGURE, name: 'Bloo', variant: 'Hero' },
      { id: CHASE, name: 'Bloo', variant: 'Chase' },
    ])
    expect(newFigureRows({ figures: [{ name: 'Bloo', variant: 'Hero', new_id: FIGURE }, { name: 'Bloo', variant: 'Chase' }] })).toEqual([
      { name: 'Bloo', variant: 'Hero' },
      { name: 'Bloo', variant: 'Chase' },
    ])
    // A figure left without a name is not made, and does not need an id.
    expect(newFigureRows({ figures: [{ name: 'Bloo', variant: 'Hero', new_id: FIGURE }, { name: ' ', variant: 'Chase' }] })).toEqual([{ id: FIGURE, name: 'Bloo', variant: 'Hero' }])
  })
})

describe('saveSignature: only the boxes he changed are written to a signature that is already there', () => {
  const COPY = 'c-1'
  const onComputer = { copy_id: COPY, signed_by: 'Gary Oldman', authenticated_by: 'JSA', signed_count: null }
  const reader = () => {
    let reads = 0
    return { reread: async () => void reads++, reads: () => reads }
  }

  it('names only the boxes he changed, tidied; with none named, the whole form', () => {
    const form = { signed_by: ' Gary  Oldman ', authenticated_by: ' ', signed_count: 250 }
    expect(signatureChange(form, ['signed_count'])).toEqual({ signed_count: 250 })
    expect(signatureChange(form, ['authenticated_by', 'signed_by'])).toEqual({ signed_by: 'Gary Oldman', authenticated_by: null })
    expect(signatureChange(form, [])).toEqual({})
    expect(signatureChange(form)).toEqual({ signed_by: 'Gary Oldman', authenticated_by: null, signed_count: 250 })
    // What is on the form is still checked, whichever boxes changed.
    expect(refusal(() => signatureChange({ ...form, signed_by: ' ' }, ['signed_count']))).toBe('Type who signed it.')
  })

  it('a phone that has not caught up does not undo "Authenticated by" typed on the computer', async () => {
    // The computer filled in JSA. The phone still shows that box blank; he types 250 in "How many were signed".
    const database = fakeDatabase({ copy_signatures: [onComputer] })
    const { reread } = reader()
    const saved = await saveSignature(database.client, COPY, { signed_by: 'Gary Oldman', authenticated_by: null, signed_count: 250 }, { changed: ['signed_count'], known: true, reread })
    expect(database.sent).toEqual([{ call: 'update copy_signatures', values: { signed_count: 250 } }])
    expect(database.tables.copy_signatures).toEqual([{ copy_id: COPY, signed_by: 'Gary Oldman', authenticated_by: 'JSA', signed_count: 250 }])
    // What comes back is the record as the database holds it, JSA included, so memory catches up.
    expect(saved).toEqual({ copy_id: COPY, signed_by: 'Gary Oldman', authenticated_by: 'JSA', signed_count: 250 })
  })

  it('with nothing changed, nothing is sent', async () => {
    const database = fakeDatabase({ copy_signatures: [onComputer] })
    expect(await saveSignature(database.client, COPY, { signed_by: 'Gary Oldman', authenticated_by: null, signed_count: null }, { changed: [], known: true, reread: reader().reread })).toBeNull()
    expect(database.sent).toEqual([])
  })

  it('a copy marked as signed for the first time takes the whole form', async () => {
    const database = fakeDatabase()
    const saved = await saveSignature(database.client, COPY, { signed_by: ' Gary Oldman ', authenticated_by: 'JSA', signed_count: null }, { known: false, reread: reader().reread })
    expect(database.sent).toEqual([{ call: 'insert copy_signatures', values: { copy_id: COPY, signed_by: 'Gary Oldman', authenticated_by: 'JSA', signed_count: null } }])
    expect(saved).toEqual({ copy_id: COPY, signed_by: 'Gary Oldman', authenticated_by: 'JSA', signed_count: null })
  })

  it('a record that turns out to be there already (the other device, or a retry) is changed, not added twice', async () => {
    const database = fakeDatabase({ copy_signatures: [{ ...onComputer, signed_by: 'Somebody' }] })
    const saved = await saveSignature(database.client, COPY, { signed_by: 'Gary Oldman', authenticated_by: null, signed_count: 100 }, { known: false, reread: reader().reread })
    expect(database.calls()).toEqual(['insert copy_signatures', 'update copy_signatures'])
    expect(saved).toEqual({ copy_id: COPY, signed_by: 'Gary Oldman', authenticated_by: null, signed_count: 100 })
    expect(database.tables.copy_signatures).toHaveLength(1)
  })

  it('a record taken off on the other device since is put back as the form has it', async () => {
    const database = fakeDatabase({ copy_signatures: [] })
    const saved = await saveSignature(database.client, COPY, { signed_by: 'Gary Oldman', authenticated_by: 'JSA', signed_count: 250 }, { changed: ['signed_count'], known: true, reread: reader().reread })
    expect(database.calls()).toEqual(['update copy_signatures', 'insert copy_signatures'])
    expect(saved).toEqual({ copy_id: COPY, signed_by: 'Gary Oldman', authenticated_by: 'JSA', signed_count: 250 })
  })

  it('a copy that is no longer there: the app reads again and says so, however the database put it', async () => {
    const missing = { code: '23503', message: 'insert or update on table "copy_signatures" violates foreign key constraint' }
    // The rule that a signature's copy must be his own is asked before the database looks for the copy.
    const notHis = { code: '42501', message: 'new row violates row-level security policy for table "copy_signatures"' }
    for (const problem of [missing, notHis]) {
      expect(signedCopyMissing(problem)).toBe(true)
      const database = fakeDatabase()
      database.refuse.push({ call: 'insert copy_signatures', problem })
      const on = reader()
      await expect(saveSignature(database.client, COPY, { signed_by: 'Gary Oldman', authenticated_by: null, signed_count: null }, { known: false, reread: on.reread })).rejects.toThrow(SIGNED_COPY_GONE)
      expect(on.reads()).toBe(1)
    }
    expect(SIGNED_COPY_GONE).toBe('That copy is no longer in the app. The app has refreshed; please look again.')
    // Not being allowed to use the table at all is another matter, and is not passed off as a missing copy.
    const denied = { code: '42501', message: 'permission denied for table copy_signatures' }
    expect(signedCopyMissing(denied)).toBe(false)
    const database = fakeDatabase()
    database.refuse.push({ call: 'insert copy_signatures', problem: denied })
    await expect(saveSignature(database.client, COPY, { signed_by: 'Gary Oldman', authenticated_by: null, signed_count: null }, { known: false, reread: reader().reread })).rejects.toThrow(/^The database refused this\./)
  })

  it('a record that vanishes between the two tries: the app reads again and says it has changed', async () => {
    const database = fakeDatabase()
    database.refuse.push({ call: 'insert copy_signatures', problem: { code: '23505', message: 'duplicate key value violates unique constraint "copy_signatures_pkey"' } })
    const on = reader()
    await expect(saveSignature(database.client, COPY, { signed_by: 'Gary Oldman', authenticated_by: null, signed_count: null }, { known: false, reread: on.reread })).rejects.toThrow(GONE)
    expect(on.reads()).toBe(1)
  })
})

describe('saveReleaseBarcode: the Scan screen never replaces a barcode it was not shown', () => {
  const RELEASE = 'r-lucky'
  const SCANNED = '036000291452'
  const ON_MAC = '111111111117'
  const release = (barcode: string | null) => ({ id: RELEASE, code: 'R-090', name: 'PIX! Lucky Cat', barcode })
  /** The phone: what it remembers, its "read again", and the app's rule for "holds this code" (spaces and dashes aside). */
  function phone(database: ReturnType<typeof fakeDatabase>, remembered: Array<{ id: string; barcode: string | null }>) {
    let memory = { releases: remembered as unknown as Release[] }
    let reads = 0
    let canRead = true
    return {
      memory: () => memory,
      reread: async () => {
        if (!canRead) throw new Error('offline')
        reads += 1
        memory = { releases: structuredClone(database.tables.releases ?? []) as unknown as Release[] }
      },
      hasCode: (item: Release, code: string) => (item.barcode ?? '').replace(/[\s-]/g, '') === code,
      reads: () => reads,
      setCanRead: (value: boolean) => void (canRead = value),
    }
  }
  const said = async (attempt: Promise<unknown>): Promise<string> => attempt.then(() => 'saved', (problem: unknown) => (problem instanceof DataError ? problem.message : `not a DataError: ${String(problem)}`))
  const stored = (database: ReturnType<typeof fakeDatabase>) => database.tables.releases.find((row) => row.id === RELEASE)?.barcode

  it('a release with no barcode takes it: the barcode alone is sent, and nothing is read again', async () => {
    const database = fakeDatabase({ releases: [release(null), { id: 'r-other', code: 'R-001', name: 'Other', barcode: null }] })
    const on = phone(database, [release(null)])
    const saved = await saveReleaseBarcode(database.client, RELEASE, SCANNED, null, on)
    expect(saved).toMatchObject({ id: RELEASE, barcode: SCANNED })
    expect(database.sent).toEqual([{ call: 'update releases', values: { barcode: SCANNED } }])
    // Only that release, although the other one has no barcode either.
    expect(database.tables.releases.find((row) => row.id === 'r-other')?.barcode).toBeNull()
    expect(on.reads()).toBe(0)
  })

  it('"Replace it" replaces the barcode he was shown, matched letter for letter as stored', async () => {
    const database = fakeDatabase({ releases: [release(' 1 11111 11111 7 ')] })
    const on = phone(database, [release(' 1 11111 11111 7 ')])
    expect(await saveReleaseBarcode(database.client, RELEASE, SCANNED, ' 1 11111 11111 7 ', on)).toMatchObject({ barcode: SCANNED })
    expect(stored(database)).toBe(SCANNED)
    expect(on.reads()).toBe(0)
  })

  it('a phone that has not caught up replaces nothing: the barcode typed on the Mac stays, the app reads again and says so', async () => {
    // The Mac has just typed a barcode on the release. The phone still remembers it with none, so it asked nothing.
    const database = fakeDatabase({ releases: [release(ON_MAC)] })
    const on = phone(database, [release(null)])
    expect(await said(saveReleaseBarcode(database.client, RELEASE, SCANNED, null, on))).toBe(BARCODE_CHANGED_ELSEWHERE)
    expect(stored(database)).toBe(ON_MAC)
    expect(on.reads()).toBe(1)
    // The phone now knows what is really there, so the picker shows it and the next tap asks.
    expect(on.memory().releases[0].barcode).toBe(ON_MAC)
    // His answer "Replace it" names the barcode he was shown, and that is saved.
    expect(await saveReleaseBarcode(database.client, RELEASE, SCANNED, ON_MAC, on)).toMatchObject({ barcode: SCANNED })
    expect(stored(database)).toBe(SCANNED)
  })

  it('"Replace it" on a question about a barcode that has changed since replaces nothing either', async () => {
    const database = fakeDatabase({ releases: [release(ON_MAC)] })
    const on = phone(database, [release('222222222224')])
    expect(await said(saveReleaseBarcode(database.client, RELEASE, SCANNED, '222222222224', on))).toBe(BARCODE_CHANGED_ELSEWHERE)
    expect(stored(database)).toBe(ON_MAC)
    // Nor when the Mac took the barcode off altogether.
    const cleared = fakeDatabase({ releases: [release(null)] })
    const other = phone(cleared, [release(ON_MAC)])
    expect(await said(saveReleaseBarcode(cleared.client, RELEASE, SCANNED, ON_MAC, other))).toBe(BARCODE_CHANGED_ELSEWHERE)
    expect(stored(cleared)).toBeNull()
  })

  it('the save landed but its answer was lost: tapping again counts as saved and writes nothing more', async () => {
    const database = fakeDatabase({ releases: [release(null)] })
    const on = phone(database, [release(null)])
    database.lose.push('update releases')
    expect(await said(saveReleaseBarcode(database.client, RELEASE, SCANNED, null, on))).toBe('Can’t reach the database. Check your internet connection and try again.')
    expect(stored(database)).toBe(SCANNED)
    // The phone still remembers no barcode there, and sends the same thing again.
    const again = await saveReleaseBarcode(database.client, RELEASE, SCANNED, null, on)
    expect(again).toMatchObject({ id: RELEASE, barcode: SCANNED })
    expect(stored(database)).toBe(SCANNED)
    expect(on.reads()).toBe(1)
  })

  it('the same barcode saved on the other device meanwhile, written with spaces, also counts as saved', async () => {
    const database = fakeDatabase({ releases: [release('0 36000 29145 2')] })
    const on = phone(database, [release(null)])
    expect(await saveReleaseBarcode(database.client, RELEASE, SCANNED, null, on)).toMatchObject({ barcode: '0 36000 29145 2' })
    expect(stored(database)).toBe('0 36000 29145 2')
  })

  it('a release removed on the other device: the app reads again and says it has gone', async () => {
    const database = fakeDatabase({ releases: [] })
    const on = phone(database, [release(null)])
    expect(await said(saveReleaseBarcode(database.client, RELEASE, SCANNED, null, on))).toBe(GONE)
    expect(on.reads()).toBe(1)
  })

  it('when the app cannot read again it does not guess why: it only says the barcode was not saved', async () => {
    const database = fakeDatabase({ releases: [release(ON_MAC)] })
    const on = phone(database, [release(null)])
    on.setCanRead(false)
    expect(await said(saveReleaseBarcode(database.client, RELEASE, SCANNED, null, on))).toBe(BARCODE_NOT_SAVED)
    expect(stored(database)).toBe(ON_MAC)
  })

  it('out of reach, or refused by the database: its plain words, and nothing is written', async () => {
    const database = fakeDatabase({ releases: [release(null)] })
    const on = phone(database, [release(null)])
    database.setOffline(true)
    expect(await said(saveReleaseBarcode(database.client, RELEASE, SCANNED, null, on))).toBe('Can’t reach the database. Check your internet connection and try again.')
    expect(stored(database)).toBeNull()
  })
})
