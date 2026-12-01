import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'
import { describe, expect, it } from 'vitest'
import { effectiveText } from '../lib/listing-text/effective'
import { buildPatch, choosePackage, PACKAGE_CUSTOM, PACKAGE_NONE, startState, withPrice, type TextFormState } from '../lib/listing-text/form'
import type { Target } from '../lib/listing-text/targets'
import { presetBoxes, readPreset } from '../lib/settings-lists'
import {
  FIGURE_COLUMNS,
  LISTING_TEMPLATE_COLUMNS,
  LISTING_TEXT_COLUMNS,
  LISTING_TEXT_PRICE_COLUMNS,
  listingTextFromRow,
  listingTextPayload,
  PACKAGE_PRESET_COLUMNS,
  packagePresetFromRow,
  PLATFORM_COLUMNS,
  RELEASE_COLUMNS,
} from './inventory'
import { EMPTY_DB, type Db } from './types'

/**
 * The whole way round for saved listing text, on a throwaway in-memory database: what is
 * typed in the form -> what the form says changed (buildPatch) -> what the app sends
 * (listingTextPayload) -> the database function save_listing_text -> read back with the
 * app's own column lists and converters -> the form opened again. Each piece has its own
 * tests; this one proves they fit together. Greg's real database is never touched.
 */
const MIGRATIONS = fileURLToPath(new URL('../../supabase/migrations/', import.meta.url))
const U1 = '11111111-1111-1111-1111-111111111111'

type Row = Record<string, any> // oxlint-disable-line typescript/no-explicit-any -- rows straight from a test database

describe('saved listing text, from the form to the database and back', () => {
  it('saves only what changed and reads back exactly what was typed', async () => {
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
    expect(files.at(-1)! >= '0011_listing_text.sql').toBe(true)
    for (const file of files) await pg.exec(readFileSync(MIGRATIONS + file, 'utf8'))
    // Everything from here on is done as the signed-in owner, as the app does it.
    await pg.exec(`select set_config('request.jwt.claim.sub', '${U1}', false); set role authenticated;`)

    const q = async (sql: string, params?: unknown[]): Promise<Row[]> => (await pg.query(sql, params)).rows as Row[]
    const one = async (sql: string, params?: unknown[]): Promise<string> => (await q(sql, params))[0].id as string

    const brand = await one(`insert into public.brands (name) values ('Thrilljoy') returning id`)
    const ebay = await one(`insert into public.platforms (name, sort_order) values ('eBay', 1) returning id`)
    const vinted = await one(`insert into public.platforms (name, sort_order) values ('Vinted', 2) returning id`)
    const rel = await one(`insert into public.releases (brand_id, name) values ($1, 'PIX! Harry Potter') returning id`, [brand])
    await one(`insert into public.figures (release_id, name, variant) values ($1, 'Bellatrix', 'Hero') returning id`, [rel])
    const chase = await one(`insert into public.figures (release_id, name, variant, target_price_cents) values ($1, 'Draco Malfoy', 'Chase', 2499) returning id`, [rel])

    /** The database, in the shape the app holds it (the same column lists and converters as the loader). */
    const read = async (): Promise<Db> => ({
      ...EMPTY_DB,
      brands: (await q('select id, name, sort_order from public.brands')) as Db['brands'],
      platforms: (await q(`select ${PLATFORM_COLUMNS} from public.platforms`)) as Db['platforms'],
      releases: (await q(`select ${RELEASE_COLUMNS} from public.releases`)) as Db['releases'],
      figures: (await q(`select ${FIGURE_COLUMNS} from public.figures`)) as Db['figures'],
      packagePresets: ((await q(`select ${PACKAGE_PRESET_COLUMNS} from public.package_presets`)) as Db['packagePresets']).map(packagePresetFromRow),
      listingTexts: ((await q(`select ${LISTING_TEXT_COLUMNS} from public.listing_texts`)) as Db['listingTexts']).map(listingTextFromRow),
      listingTextPrices: (await q(`select ${LISTING_TEXT_PRICE_COLUMNS} from public.listing_text_prices`)) as Db['listingTextPrices'],
      listingTemplates: (await q(`select ${LISTING_TEMPLATE_COLUMNS} from public.listing_templates`)) as Db['listingTemplates'],
    })

    /** Saves what the form holds, the way the screen and the store do. Returns what was sent (null = nothing to save). */
    const save = async (target: Target, opened: TextFormState, now: TextFormState) => {
      const built = buildPatch(await read(), target, opened, now)
      if (!built.ok) throw new Error(built.message)
      const payload = listingTextPayload(target, built.patch)
      expect(payload === null).toBe(!built.changed)
      if (payload !== null) await q('select public.save_listing_text($1::jsonb)', [JSON.stringify(payload)])
      return payload
    }

    const figure: Target = { kind: 'figure', figureId: chase }

    // ---- The first save: everything typed at once, with a package typed by hand.
    const blank = startState(await read(), figure)
    expect(blank).toMatchObject({ ebay_title: '', preset: PACKAGE_NONE, pounds: '', ounces: '', length: '' })
    const description = '<p>Brand new in box.</p>\n\n<ul>\n  <li>Edition of 3,000</li>\n</ul>\n'
    let typed: TextFormState = { ...blank, ebay_title: '  Thrilljoy PIX! Draco Malfoy Chase  ', ebay_description: description, vinted_description: 'New.\n- Chase\n- Boxed' }
    typed = withPrice(typed, ebay, 'price', '24.99')
    typed = withPrice(typed, ebay, 'floor', '18')
    typed = withPrice(typed, vinted, 'price', '0')
    typed = { ...choosePackage(await read(), typed, PACKAGE_CUSTOM), pounds: '1', ounces: '8', length: '10', width: '8.5', height: '6.25' }
    const first = await save(figure, blank, typed)
    expect(first).toMatchObject({ figure_id: chase, ebay_title: 'Thrilljoy PIX! Draco Malfoy Chase', weight_oz: 24, length_in: 10, width_in: 8.5, height_in: 6.25 })
    // Nothing he did not touch is sent.
    expect(first).not.toHaveProperty('vinted_title')
    // The package is one choice, so a changed package goes whole: a package typed by hand says "no preset" with it.
    expect(first).toMatchObject({ package_preset_id: null })

    let db = await read()
    expect(db.listingTexts).toHaveLength(1)
    const row = db.listingTexts[0]
    // The sizes are numbers in memory, whatever the database handed over.
    expect([typeof row.weight_oz, typeof row.length_in, typeof row.width_in, typeof row.height_in]).toEqual(['number', 'number', 'number', 'number'])
    expect(row).toMatchObject({ figure_id: chase, release_id: null, ebay_description: description, vinted_title: null, weight_oz: 24, length_in: 10, width_in: 8.5, height_in: 6.25 })
    const reopened = startState(db, figure)
    expect(reopened).toEqual({
      ...typed,
      ebay_title: 'Thrilljoy PIX! Draco Malfoy Chase',
      prices: { [ebay]: { price: '24.99', floor: '18.00' }, [vinted]: { price: '0.00', floor: '' } },
    })
    // A zero price is a price, not a blank; the usual price fills in only where nothing is saved.
    const effective = effectiveText(db, figure)!
    expect(effective.package?.text).toBe('1 lb 8 oz, 10 x 8.5 x 6.25 in')
    expect(effective.prices.map((site) => [site.platform, site.price, site.floor])).toEqual([
      ['eBay', { cents: 2499, source: 'saved' }, { cents: 1800, source: 'saved' }],
      ['Vinted', { cents: 0, source: 'saved' }, { cents: null, source: 'none' }],
    ])
    // Opened and saved again with nothing changed: nothing is sent.
    expect(await save(figure, reopened, reopened)).toBeNull()

    // ---- Choosing a preset: the hand-typed weight and sizes are cleared, the texts are not touched.
    const preset = db.packagePresets.find((item) => item.name === 'Single Hero')!
    const withPreset = choosePackage(db, reopened, preset.id)
    const second = await save(figure, reopened, withPreset)
    expect(second).toEqual({ figure_id: chase, package_preset_id: preset.id, weight_oz: null, length_in: null, width_in: null, height_in: null })
    db = await read()
    expect(db.listingTexts[0]).toMatchObject({ package_preset_id: preset.id, weight_oz: null, length_in: null, width_in: null, height_in: null, ebay_description: description })
    expect(effectiveText(db, figure)!.package).toMatchObject({ presetName: 'Single Hero', text: '14 oz, 9 x 6 x 6 in' })
    const onPreset = startState(db, figure)
    expect(onPreset.preset).toBe(preset.id)

    // ---- From the preset to one typed by hand: the boxes start from the preset, and the preset is let go in the same save.
    const custom = { ...choosePackage(db, onPreset, PACKAGE_CUSTOM), ounces: '15' }
    expect(custom).toMatchObject({ preset: PACKAGE_CUSTOM, pounds: '', ounces: '15', length: '9', width: '6', height: '6' })
    const third = await save(figure, onPreset, custom)
    expect(third).toEqual({ figure_id: chase, package_preset_id: null, weight_oz: 15, length_in: 9, width_in: 6, height_in: 6 })
    db = await read()
    expect(effectiveText(db, figure)!.package).toMatchObject({ presetId: null, text: '15 oz, 9 x 6 x 6 in' })

    // ---- Clearing: a title and both eBay amounts wiped, the package set to none.
    const before = startState(db, figure)
    let cleared: TextFormState = { ...choosePackage(db, before, PACKAGE_NONE), ebay_title: '   ' }
    cleared = withPrice(withPrice(cleared, ebay, 'price', ''), ebay, 'floor', '')
    const fourth = await save(figure, before, cleared)
    expect(fourth).toEqual({
      figure_id: chase,
      ebay_title: null,
      // The package goes whole ("no preset" was already so, and is sent all the same).
      package_preset_id: null,
      weight_oz: null,
      length_in: null,
      width_in: null,
      height_in: null,
      prices: [{ platform_id: ebay, price_cents: null, floor_cents: null }],
    })
    db = await read()
    expect(db.listingTexts).toHaveLength(1)
    expect(db.listingTexts[0]).toMatchObject({ ebay_title: null, ebay_description: description, package_preset_id: null, weight_oz: null })
    // The eBay row is gone (both amounts blank), so eBay falls back to the figure's usual price; Vinted keeps its zero.
    expect(db.listingTextPrices).toEqual([{ listing_text_id: db.listingTexts[0].id, platform_id: vinted, price_cents: 0, floor_cents: null }])
    const after = effectiveText(db, figure)!
    expect(after.package).toBeNull()
    expect(after.prices[0].price).toEqual({ cents: 2499, source: 'figure' })
    expect(after.fields.ebay_title.source).toBe('none')

    // ---- The release's set has a text of its own, beside the figure's.
    const set: Target = { kind: 'set', releaseId: rel }
    const setBlank = startState(db, set)
    const setTyped = withPrice({ ...setBlank, vinted_title: 'Bellatrix + Draco set' }, vinted, 'price', '45')
    expect(await save(set, setBlank, setTyped)).toEqual({ release_id: rel, vinted_title: 'Bellatrix + Draco set', prices: [{ platform_id: vinted, price_cents: 4500 }] })
    db = await read()
    expect(db.listingTexts).toHaveLength(2)
    expect(startState(db, set)).toEqual({ ...setTyped, prices: { [ebay]: { price: '', floor: '' }, [vinted]: { price: '45.00', floor: '' } } })
    // A set has no usual price of its own.
    expect(effectiveText(db, set)!.prices[0].price).toEqual({ cents: null, source: 'none' })
    expect(startState(db, figure).vinted_title).toBe('')

    // ---- A package preset typed on its own screen reads back as the same boxes.
    const boxes = { name: 'Padded mailer', pounds: '', ounces: '9', length: '10.5', width: '7.25', height: '2' }
    const made = readPreset(boxes)
    if (!made.ok) throw new Error(made.message)
    await q('insert into public.package_presets (name, weight_oz, length_in, width_in, height_in, sort_order) values ($1, $2, $3, $4, $5, 4)', [
      made.fields.name,
      made.fields.weight_oz,
      made.fields.length_in,
      made.fields.width_in,
      made.fields.height_in,
    ])
    db = await read()
    const mailer = db.packagePresets.find((item) => item.name === 'Padded mailer')!
    expect(mailer).toMatchObject({ weight_oz: 9, length_in: 10.5, width_in: 7.25, height_in: 2 })
    expect(presetBoxes(mailer)).toEqual(boxes)

    await pg.close()
    // A whole throwaway database is started here: allow for a busy computer, as the other database tests do.
  }, 60_000)
})
