import { PGlite } from '@electric-sql/pglite'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import readXlsxFile from 'read-excel-file/node'
import { describe, expect, it } from 'vitest'
import { dbFromImport } from '../lib/catalogue/from-import'
import { compareWithApp, readFileChecks } from '../lib/import/file-checks'
import type { ImportData, SheetRows } from '../lib/import/model'
import { parseWorkbook } from '../lib/import/parse'
import { buildSync } from '../lib/import/sync'
import {
  COPY_COLUMNS,
  FIGURE_COLUMNS,
  LISTING_COLUMNS,
  LISTING_TEMPLATE_COLUMNS,
  LISTING_TEXT_COLUMNS,
  LISTING_TEXT_PRICE_COLUMNS,
  PACKAGE_PRESET_COLUMNS,
  packagePresetFromRow,
  PLATFORM_COLUMNS,
  RELEASE_COLUMNS,
  SALE_COLUMNS,
  STORAGE_ALIAS_COLUMNS,
  VARIANT_COLUMNS,
} from './inventory'
import { EMPTY_DB, type Db } from './types'

/**
 * The whole sync, rehearsed on a throwaway in-memory database with Greg's two real files.
 *
 * It first rebuilds the app as it stood before the Nov 28 files (the Nov 26 import: 226
 * copies, the old bag names, the listings that have since sold), then syncs the new
 * Thrilljoy file and the Funko file exactly as the app does, and checks that every number
 * in each file's own "Check: counts" table comes out of the database. Then it syncs both
 * again to prove nothing is ever added twice. Last, it renames a storage place the way the
 * app does and syncs the same file again: the copies must stay in the renamed place and the
 * old place must not come back, even when the sync was worked out on a device that had not
 * heard of the rename (the database refuses that one). Greg's real database is never touched.
 */
const path = (name: string) => fileURLToPath(new URL(`../../${name}`, import.meta.url))
const THRILLJOY = path('Thrilljoy Starting Data for Claude Code - Greg.xlsx')
const FUNKO = path('Funko Starting Data for Claude Code - Greg.xlsx')
const MIGRATIONS = path('supabase/migrations/')
const FILES = ['0001_core.sql', '0002_import_batch.sql', '0003_tags_and_saved_filters.sql', '0004_listing_saving.sql', '0005_sales_and_tasks.sql', '0006_brands_and_sync.sql', '0007_sync_fixes.sql', '0008_photos.sql', '0009_purchases_and_expenses.sql', '0010_sale_split.sql', '0011_listing_text.sql']
const present = existsSync(THRILLJOY) && existsSync(FUNKO)
const U1 = '11111111-1111-1111-1111-111111111111'

type Row = Record<string, any> // oxlint-disable-line typescript/no-explicit-any -- rows straight from a test database

async function load(file: string, fileName: string) {
  const sheets: Record<string, SheetRows> = {}
  for (const sheet of await readXlsxFile(file)) sheets[sheet.sheet] = sheet.data as SheetRows
  const result = parseWorkbook(sheets, { fileName })
  if (!result.ok) throw new Error(`${fileName} did not parse`)
  return { sheets, data: result.data }
}

/** The Thrilljoy data wound back to roughly how it stood on Nov 26: what the real database holds today. */
function asOfNov26(now: ImportData): ImportData {
  const number = (code: string) => Number(code.replace(/\D/g, ''))
  const sample = now.copies.find((c) => c.code === 'C-0001')!
  const copies = [
    ...now.copies.filter((c) => c.status === 'sold' || number(c.code) <= 226),
    // The five that have since sold were in stock then.
    ...['C-0013', 'C-0028', 'C-0053', 'C-0075', 'C-0118'].map((code) => ({ ...sample, code })),
  ].map((c) => ({
    ...c,
    // The for-sale bags had their short names, and the collections had no storage location.
    storage: c.storage === null ? null : c.storage.startsWith('Thrilljoy Selling ') ? c.storage.replace('Thrilljoy Selling ', '') : null,
  }))
  const figureCodes = new Set(now.figures.filter((f) => number(f.code) <= 110).map((f) => f.code))
  const listing = now.listings.find((l) => l.code === 'L-006')!
  const listings = [
    ...now.listings.filter((l) => l.code !== 'L-027').map((l) => (l.code === 'L-005' ? { ...l, quantity: 4 } : l)),
    ...['L-011', 'L-018', 'L-025'].map((code) => ({ ...listing, code, external_id: null })),
  ]
  return {
    ...now,
    storage_locations: ['Bag 01', 'Bag 02', 'Bag 03', 'Bag 04', 'Bag 05', 'Bag 06'].map((name, i) => ({ name, sort_order: i + 1 })),
    storage_renames: [],
    releases: now.releases.filter((r) => number(r.code) <= 89),
    figures: now.figures.filter((f) => figureCodes.has(f.code)),
    copies: copies.filter((c) => c.figure_code === null || figureCodes.has(c.figure_code)),
    listings,
    listing_figures: [
      ...now.listing_figures.filter((lf) => lf.listing_code !== 'L-027'),
      ...['L-011', 'L-018', 'L-025'].map((code) => ({ listing_code: code, figure_code: 'F-069', position: 1 })),
    ],
  }
}

describe.skipIf(!present)("syncing Greg's two real files, rehearsed on a throwaway database", () => {
  it('brings the Nov 26 database up to the new files, matches every check count, and never adds anything twice', async () => {
    const db = new PGlite()
    await db.exec(`
      create role anon nologin; create role authenticated nologin; create role service_role nologin;
      create schema auth;
      create table auth.users (id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      grant usage on schema auth to anon, authenticated;
      grant usage on schema public to anon, authenticated;
      -- A stand-in for Supabase's file storage, enough for the migrations' bucket and policy statements.
      create schema storage;
      create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
      create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner_id text);
      alter table storage.objects enable row level security;
      create function storage.foldername(name text) returns text[] language sql immutable as $f$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $f$;
      grant usage on schema storage to authenticated;
      grant select, insert, update, delete on storage.objects to authenticated;
      insert into auth.users values ('${U1}');
    `)
    const thrilljoy = await load(THRILLJOY, 'Thrilljoy.xlsx')
    const funko = await load(FUNKO, 'Funko.xlsx')
    const before = asOfNov26(thrilljoy.data)

    // 0001 to 0004, then the Nov 26 import as the real app did it, THEN 0005 and 0006: the order the real database sees.
    for (const file of FILES.slice(0, 4)) await db.exec(readFileSync(MIGRATIONS + file, 'utf8'))
    await db.exec(`select set_config('request.jwt.claim.sub', '${U1}', false); set role authenticated;`)
    await db.query('select public.import_batch($1::jsonb)', [JSON.stringify(before)])
    await db.exec('reset role')
    for (const file of FILES.slice(4)) await db.exec(readFileSync(MIGRATIONS + file, 'utf8'))
    await db.exec(`select set_config('request.jwt.claim.sub', '${U1}', false); set role authenticated;`)

    const q = async (sql: string, params?: unknown[]): Promise<Row[]> => (await db.query(sql, params)).rows as Row[]
    const n = async (sql: string): Promise<number> => Number((await q(sql))[0].n)
    expect(await n(`select count(*) n from public.copies where status = 'in_hand'`)).toBe(226)

    // The app's reads of the newest tables (migration 0011) name columns that really exist, and a
    // size that the database hands over as text ("9.00") is a number once the app holds it.
    for (const [table, columns] of [
      ['listing_texts', LISTING_TEXT_COLUMNS],
      ['listing_text_prices', LISTING_TEXT_PRICE_COLUMNS],
      ['listing_templates', LISTING_TEMPLATE_COLUMNS],
      ['variants', VARIANT_COLUMNS],
      ['storage_aliases', STORAGE_ALIAS_COLUMNS],
    ]) {
      await q(`select ${columns} from public.${table}`)
    }
    const presets = ((await q(`select ${PACKAGE_PRESET_COLUMNS} from public.package_presets order by sort_order`)) as Db['packagePresets']).map(packagePresetFromRow)
    expect(presets.map(({ id: _id, ...preset }) => preset)).toEqual([
      { name: 'Single Hero', weight_oz: 14, length_in: 9, width_in: 6, height_in: 6, sort_order: 1 },
      { name: 'Single Chase in a protector', weight_oz: 24, length_in: 10, width_in: 8, height_in: 6, sort_order: 2 },
      { name: 'Two-figure set', weight_oz: 40, length_in: 12, width_in: 10, height_in: 6, sort_order: 3 },
    ])

    /** Everything in the database, in the shape the app holds it. */
    const read = async (): Promise<Db> => ({
      ...EMPTY_DB,
      brands: (await q('select id, name, sort_order from public.brands')) as Db['brands'],
      storageLocations: (await q('select id, name, sort_order from public.storage_locations')) as Db['storageLocations'],
      platforms: (await q(`select ${PLATFORM_COLUMNS} from public.platforms`)) as Db['platforms'],
      releases: (await q(`select ${RELEASE_COLUMNS} from public.releases`)) as Db['releases'],
      figures: (await q(`select ${FIGURE_COLUMNS} from public.figures`)) as Db['figures'],
      copies: (await q(`select ${COPY_COLUMNS} from public.copies`)) as Db['copies'],
      listings: (await q(`select ${LISTING_COLUMNS} from public.listings`)) as Db['listings'],
      listingFigures: (await q('select listing_id, figure_id, position from public.listing_figures')) as Db['listingFigures'],
      listingCopies: (await q('select listing_id, copy_id from public.listing_copies')) as Db['listingCopies'],
      sales: (await q(`select ${SALE_COLUMNS} from public.sales`)) as Db['sales'],
      saleCopies: (await q('select sale_id, copy_id from public.sale_copies')) as Db['saleCopies'],
      storageAliases: (await q(`select ${STORAGE_ALIAS_COLUMNS} from public.storage_aliases`)) as Db['storageAliases'],
    })
    // As the app sends it: sync_file, which is sync_batch behind the check for a renamed storage place.
    const send = async (payload: unknown) => (await q('select public.sync_file($1::jsonb) as counts', [JSON.stringify(payload)]))[0].counts as Record<string, number>
    const sync = async (data: ImportData) => {
      const plan = buildSync(data, await read(), '2026-11-29')
      return { plan, counts: await send(plan.payload) }
    }
    const mismatches = async (file: { sheets: Record<string, SheetRows>; data: ImportData }) =>
      compareWithApp(readFileChecks(file.sheets), await read(), file.data)
        .filter((r) => !r.ok)
        .map((r) => `${r.label}: file ${r.expected}, app ${r.actual}`)

    // A cost typed in the app on a copy that stays, and the app's own change to a listing: both must survive.
    await q(`update public.copies set cost_cents = 1234 where code = 'C-0044'`)
    // (The row's "last changed" stamp is set by the database itself, so the test moves the earlier stamps back an hour instead.)
    await db.exec(`reset role; update public.listings set created_at = created_at - interval '1 hour' where code = 'L-002';`)
    await db.exec(`select set_config('request.jwt.claim.sub', '${U1}', false); set role authenticated;`)
    await q(`update public.listings set note = 'my own note' where code = 'L-002'`)

    // ---- The Thrilljoy file
    const first = await sync(thrilljoy.data)
    expect(first.plan.summary.retiring.map((line) => line.split(' ')[0])).toEqual(['C-0013', 'C-0028', 'C-0053', 'C-0075', 'C-0118'])
    expect(first.plan.summary.ending.map((line) => line.split(' ')[0])).toEqual(['L-011', 'L-018', 'L-025'])
    expect(first.plan.summary.renames).toHaveLength(6)
    expect(first.plan.summary.salesNotInApp).toEqual([])
    expect(first.counts).toMatchObject({ copies_added: 25, copies_retired: 5, listings_added: 1, listings_ended: 3, listings_left_as_edited: 1 })
    expect(await mismatches(thrilljoy)).toEqual([])
    // History is kept: the five that left the file are out of stock, not deleted; the three listings are ended.
    expect(await n(`select count(*) n from public.copies where code in ('C-0013','C-0028','C-0053','C-0075','C-0118') and status = 'sold'`)).toBe(5)
    expect(await n(`select count(*) n from public.listings where code in ('L-011','L-018','L-025') and status = 'ended' and ended_on = '2026-11-29'`)).toBe(3)
    // The bags were renamed in place; no "Bag 01" is left behind.
    expect((await q(`select name from public.storage_locations where name like '%Bag 0%' order by name`)).map((r) => r.name)).toEqual([
      'Thrilljoy Selling Bag 01', 'Thrilljoy Selling Bag 02', 'Thrilljoy Selling Bag 03', 'Thrilljoy Selling Bag 04', 'Thrilljoy Selling Bag 05', 'Thrilljoy Selling Bag 06',
    ])
    // What was typed in the app is still there.
    expect(await n(`select cost_cents n from public.copies where code = 'C-0044'`)).toBe(1234)
    expect((await q(`select note from public.listings where code = 'L-002'`))[0].note).toBe('my own note')
    // Sales are untouched.
    expect(await n('select count(*) n from public.sales')).toBe(17)
    expect(await n(`select quantity n from public.listings where code = 'L-005'`)).toBe(3)

    // ---- The Funko file
    const second = await sync(funko.data)
    expect(second.plan.summary.retiring).toEqual([])
    expect(second.counts).toMatchObject({ copies_added: 371, figures_added: 362, listings_added: 15, copies_retired: 0, listings_ended: 0 })
    expect(await mismatches(funko)).toEqual([])
    expect(await mismatches(thrilljoy)).toEqual([])
    expect(await n(`select count(*) n from public.copies where status = 'in_hand'`)).toBe(246 + 371)
    // The one physical copy on two sites is named on both listings.
    expect(await n(`select count(*) n from public.listing_copies lc join public.listings l on l.id = lc.listing_id where l.code in ('FKL-001','FKL-007')`)).toBe(2)

    // ---- Both again: nothing new, nothing retired, nothing ended, every number still matches.
    for (const file of [thrilljoy, funko]) {
      const again = await sync(file.data)
      expect(again.plan.summary.nothingNew).toBe(true)
      expect(again.counts).toMatchObject({ copies_added: 0, copies_retired: 0, figures_added: 0, releases_added: 0, listings_added: 0, listings_ended: 0 })
    }
    expect(await mismatches(thrilljoy)).toEqual([])
    expect(await mismatches(funko)).toEqual([])
    expect(await n(`select count(*) n from public.copies`)).toBe(226 + 18 + 5 - 5 + 25 + 371)
    expect(await n(`select count(*) n from (select code from public.copies group by owner_id, code having count(*) > 1) d`)).toBe(0)

    // What is typed in the app survives a later sync when the file's cell is blank: a condition note, a flaw, an edition size.
    await q(`update public.copies set condition_note = 'small crease on lid', flaw = true where code = 'C-0234'`)
    await q(`update public.releases set edition_size = 4321 where code = 'R-010'`)
    // A copy the sync retired comes back when a later file lists it again (the Millie Greg is unsure about).
    const sample = thrilljoy.data.copies.find((c) => c.code === 'C-0014')!
    const withMillie = { ...thrilljoy.data, copies: [...thrilljoy.data.copies, { ...sample, code: 'C-0013' }] }
    const revived = await sync(withMillie)
    expect(await n(`select count(*) n from public.copies where code = 'C-0013' and status = 'in_hand'`)).toBe(1)
    expect(revived.counts.copies_added).toBe(0)
    expect(await n(`select count(*) n from public.copies where status = 'in_hand'`)).toBe(246 + 371 + 1)
    expect((await q(`select condition_note, flaw from public.copies where code = 'C-0234'`))[0]).toEqual({ condition_note: 'small crease on lid', flaw: true })
    expect(await n(`select edition_size n from public.releases where code = 'R-010'`)).toBe(4321)
    // The copies sold through real sales stay sold, and the file without C-0013 retires it again.
    expect(await n(`select count(*) n from public.copies where code like 'SOLD-%' and status = 'sold'`)).toBe(18)
    await sync(thrilljoy.data)
    expect(await n(`select count(*) n from public.copies where code = 'C-0013' and status = 'sold'`)).toBe(1)
    await q(`update public.copies set condition_note = null, flaw = false where code = 'C-0234'`)
    expect(await mismatches(thrilljoy)).toEqual([])

    // A listing confirmed in the app straight after a sync (seconds later, not an hour) is respected by the next one.
    await q(`update public.listings set needs_review = false where code = 'FKL-009'`)
    await sync(funko.data)
    expect((await q(`select needs_review from public.listings where code = 'FKL-009'`))[0].needs_review).toBe(false)

    // A listing changed in the app after a sync is left alone by the next one.
    await db.exec(`reset role; update public.listings set synced_at = synced_at - interval '1 hour', created_at = created_at - interval '1 hour' where code = 'FKL-002';`)
    await db.exec(`select set_config('request.jwt.claim.sub', '${U1}', false); set role authenticated;`)
    await q(`update public.listings set price_cents = 9999 where code = 'FKL-002'`)
    const third = await sync(funko.data)
    expect(third.counts.listings_left_as_edited).toBe(2)
    expect(await n(`select price_cents n from public.listings where code = 'FKL-002'`)).toBe(9999)

    // ---- A storage place renamed in the app. The file still calls it by its old name ("Bag 02", which the
    // app knew as "Thrilljoy Selling Bag 02"); the next sync must leave the copies in the renamed place.
    const places = async () => (await q('select name from public.storage_locations')).map((r) => r.name as string).sort()
    const bag = (await q(`select id from public.storage_locations where name = 'Thrilljoy Selling Bag 02'`))[0].id as string
    const inBag = async () => n(`select count(*) n from public.copies where storage_location_id = '${bag}' and status = 'in_hand'`)
    const placesBefore = await places()
    const inBagBefore = await inBag()
    expect(inBagBefore).toBeGreaterThan(0)
    await q('select public.rename_storage_location($1, $2)', [bag, '  Blue   tub '])
    expect((await q('select name from public.storage_locations where id = $1', [bag]))[0].name).toBe('Blue tub')
    expect((await q('select storage_location_id, name from public.storage_aliases')).map((r) => [r.storage_location_id, r.name])).toEqual([[bag, 'Thrilljoy Selling Bag 02']])
    // A device that has not heard of the rename yet (it loaded its data before it) still has the old name and no
    // earlier names, so the plan it works out names the old place again.
    const fresh = await read()
    const stale: Db = { ...fresh, storageLocations: fresh.storageLocations.map((place) => (place.id === bag ? { ...place, name: 'Thrilljoy Selling Bag 02' } : place)), storageAliases: [] }
    const blind = buildSync(thrilljoy.data, stale, '2026-11-29')
    expect(blind.summary.storageMatched).toEqual([])
    expect(blind.payload.storage_locations.map((place) => place.name)).toContain('Thrilljoy Selling Bag 02')
    expect(blind.payload.copies.filter((copy) => copy.storage === 'Thrilljoy Selling Bag 02')).toHaveLength(inBagBefore)
    // The older function on its own would make the old place again and move every copy back into it (tried, then undone).
    await db.exec('begin')
    await q('select public.sync_batch_unchecked($1::jsonb)', [JSON.stringify(blind.payload)])
    expect(await places()).toContain('Thrilljoy Selling Bag 02')
    expect(await inBag()).toBe(0)
    await db.exec('rollback')
    // The name an older copy of the app still calls is checked in the same way.
    await expect(q('select public.sync_batch($1::jsonb)', [JSON.stringify(blind.payload)])).rejects.toThrow(/^This sync was stopped: the storage place Thrilljoy Selling Bag 02 is now called Blue tub/)
    // What the app calls refuses that sync in plain words, and nothing at all is changed.
    const runsBefore = await n('select count(*) n from public.import_runs')
    await expect(send(blind.payload)).rejects.toThrow(/^This sync was stopped: the storage place Thrilljoy Selling Bag 02 is now called Blue tub, and this device had not caught up yet\. Look at the list again, then sync\.$/)
    expect(await places()).toEqual(placesBefore.map((name) => (name === 'Thrilljoy Selling Bag 02' ? 'Blue tub' : name)).sort())
    expect(await inBag()).toBe(inBagBefore)
    expect(await n('select count(*) n from public.import_runs')).toBe(runsBefore)
    // The same goes for a device that never knew the bag by its long name: its plan still asks for "Bag 02" to become it.
    const older: Db = { ...stale, storageLocations: stale.storageLocations.map((place) => (place.id === bag ? { ...place, name: 'Bag 02' } : place)) }
    await q('select public.rename_storage_location($1, $2)', [bag, 'Thrilljoy Selling Bag 02'])
    await q(`update public.storage_locations set name = 'Bag 02' where id = $1`, [bag])
    await q(`delete from public.storage_aliases`)
    await q('select public.rename_storage_location($1, $2)', [bag, 'Blue tub'])
    expect((await q('select name from public.storage_aliases')).map((r) => r.name)).toEqual(['Bag 02'])
    const olderPlan = buildSync(thrilljoy.data, older, '2026-11-29')
    expect(olderPlan.payload.storage_renames).toContainEqual({ old_name: 'Bag 02', new_name: 'Thrilljoy Selling Bag 02' })
    await expect(send(olderPlan.payload)).rejects.toThrow(/the storage place Bag 02 is now called Blue tub/)
    // ...while a plan worked out from today's data reads the file's long name as the renamed bag, and is let through.
    const short = await sync(thrilljoy.data)
    expect(short.plan.summary.storageMatched).toEqual([{ earlier_name: 'Thrilljoy Selling Bag 02', name: 'Blue tub' }])
    expect(await places()).toEqual(placesBefore.map((name) => (name === 'Thrilljoy Selling Bag 02' ? 'Blue tub' : name)).sort())
    expect(await inBag()).toBe(inBagBefore)
    // (Back to how the app would have left it: the bag's earlier name is its long one.)
    await q(`update public.storage_aliases set name = 'Thrilljoy Selling Bag 02'`)
    // Another bag cannot take the name the file still uses for this one: the next sync would put both bags' copies in it.
    const bag3 = (await q(`select id from public.storage_locations where name = 'Thrilljoy Selling Bag 03'`))[0].id as string
    await expect(q('select public.rename_storage_location($1, $2)', [bag3, 'Thrilljoy Selling Bag 02'])).rejects.toThrow(
      /^Blue tub used to be called Thrilljoy Selling Bag 02, and a data file may still use that name for it\. Choose another name\.$/,
    )
    expect(await places()).toEqual(placesBefore.map((name) => (name === 'Thrilljoy Selling Bag 02' ? 'Blue tub' : name)).sort())
    expect((await q('select storage_location_id, name from public.storage_aliases')).map((r) => [r.storage_location_id, r.name])).toEqual([[bag, 'Thrilljoy Selling Bag 02']])
    // With them, the file's name is read as the renamed place.
    const renamed = await sync(thrilljoy.data)
    expect(renamed.plan.summary.storageMatched).toEqual([{ earlier_name: 'Thrilljoy Selling Bag 02', name: 'Blue tub' }])
    expect(renamed.plan.summary.renames).toEqual([])
    expect(renamed.plan.summary.nothingNew).toBe(true)
    expect(renamed.plan.payload.storage_locations.map((place) => place.name)).not.toContain('Thrilljoy Selling Bag 02')
    expect(renamed.plan.payload.copies.filter((copy) => copy.storage === 'Blue tub')).toHaveLength(inBagBefore)
    expect(renamed.counts).toMatchObject({ copies_added: 0, copies_retired: 0, figures_added: 0, releases_added: 0, listings_added: 0, listings_ended: 0 })
    // No new storage place, the old names have not come back, and the copies are where they were.
    expect(await places()).toEqual(placesBefore.map((name) => (name === 'Thrilljoy Selling Bag 02' ? 'Blue tub' : name)).sort())
    expect(await n(`select count(*) n from public.storage_locations where lower(name) in ('thrilljoy selling bag 02', 'bag 02')`)).toBe(0)
    expect(await inBag()).toBe(inBagBefore)
    expect(await n(`select count(*) n from public.copies where status = 'in_hand'`)).toBe(246 + 371)
    // The file's own check table still counts that bag ("Bag 02"), now under its new name: every number matches.
    const bagCheck = compareWithApp(readFileChecks(thrilljoy.sheets), await read(), thrilljoy.data).find((r) => r.label.trim().toLowerCase() === 'bag 02')
    expect(bagCheck).toMatchObject({ actual: inBagBefore, ok: true })
    expect(await mismatches(thrilljoy)).toEqual([])
    // (Without the earlier names the app would not know how to count that line.)
    expect(compareWithApp(readFileChecks(thrilljoy.sheets), { ...(await read()), storageAliases: [] }, thrilljoy.data).filter((r) => !r.ok).map((r) => r.label.trim().toLowerCase())).toEqual(['bag 02'])
    // The other file does not use that place: syncing it changes nothing about it either.
    await sync(funko.data)
    expect(await places()).toEqual(placesBefore.map((name) => (name === 'Thrilljoy Selling Bag 02' ? 'Blue tub' : name)).sort())
    expect(await inBag()).toBe(inBagBefore)
    // Renamed back to what the file expects: the name is a current name again (no longer an earlier one), and everything matches.
    await q('select public.rename_storage_location($1, $2)', [bag, 'Thrilljoy Selling Bag 02'])
    expect((await q('select name from public.storage_aliases')).map((r) => r.name)).toEqual(['Blue tub'])
    const back = await sync(thrilljoy.data)
    expect(back.plan.summary.storageMatched).toEqual([])
    expect(back.plan.summary.nothingNew).toBe(true)
    expect(await places()).toEqual(placesBefore)
    expect(await inBag()).toBe(inBagBefore)
    expect(await mismatches(thrilljoy)).toEqual([])
    expect(await mismatches(funko)).toEqual([])

    // Someone who is not signed in cannot call it.
    await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false); set role anon;`)
    await expect(db.query(`select public.sync_batch('{}'::jsonb)`)).rejects.toThrow(/permission denied/)
    await expect(db.query(`select public.sync_file('{}'::jsonb)`)).rejects.toThrow(/permission denied/)
    await expect(db.query(`select public.sync_batch_unchecked('{}'::jsonb)`)).rejects.toThrow(/permission denied/)
    await db.exec('reset role')
    await db.close()
    // The in-memory picture of the file agrees with what came out of the database.
    expect(dbFromImport(funko.data).copies).toHaveLength(371)
  }, 180_000)
})
