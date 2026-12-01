import { PGlite } from '@electric-sql/pglite'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import readXlsxFile from 'read-excel-file/node'
import { describe, expect, it } from 'vitest'
import { dbFromImport } from '../lib/catalogue/from-import'
import { nextCodes } from '../lib/codes'
import { buildStandalone, emptyStandaloneForm } from '../lib/figures/standalone'
import { compareWithApp, readFileChecks } from '../lib/import/file-checks'
import { applyLinks, linksFor, suggestLinks, type Links } from '../lib/import/links'
import type { ImportData, SheetRows } from '../lib/import/model'
import { parseWorkbook } from '../lib/import/parse'
import { buildSync } from '../lib/import/sync'
import {
  COPY_COLUMNS,
  COPY_SIGNATURE_COLUMNS,
  FIGURE_COLUMNS,
  HUNT_COLUMNS,
  linksInPlace,
  LISTING_COLUMNS,
  LISTING_TEMPLATE_COLUMNS,
  LISTING_TEXT_COLUMNS,
  LISTING_TEXT_PRICE_COLUMNS,
  MY_PHOTO_COLUMNS,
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
 * heard of the rename (the database refuses that one).
 *
 * A second rehearsal covers records added by hand that later turn up in a file: a Thrilljoy
 * release and a Pop are added the way the app saves them (with the app's own IDs), then the
 * file that contains them is synced with the links the sync screen would offer. Nothing is
 * added twice, the hand-made records keep their own identity and what was typed on them,
 * and the numbers are the ones the preview showed. Greg's real database is never touched.
 */
const path = (name: string) => fileURLToPath(new URL(`../../${name}`, import.meta.url))
const THRILLJOY = path('Thrilljoy Starting Data for Claude Code - Greg.xlsx')
const FUNKO = path('Funko Starting Data for Claude Code - Greg.xlsx')
const MIGRATIONS = path('supabase/migrations/')
const FILES = ['0001_core.sql', '0002_import_batch.sql', '0003_tags_and_saved_filters.sql', '0004_listing_saving.sql', '0005_sales_and_tasks.sql', '0006_brands_and_sync.sql', '0007_sync_fixes.sql', '0008_photos.sql', '0009_purchases_and_expenses.sql', '0010_sale_split.sql', '0011_listing_text.sql', '0012_hunt_signed_links.sql', '0013_sync_refunded_copies.sql', '0014_my_photos.sql']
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

/**
 * A throwaway database as the real one stood after the Nov 26 import, with every migration
 * applied in the order the real database saw them, signed in as the owner.
 */
async function rehearsalDatabase(before: ImportData) {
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
  // 0001 to 0004, then the Nov 26 import as the real app did it, THEN 0005 onwards: the order the real database sees.
  for (const file of FILES.slice(0, 4)) await db.exec(readFileSync(MIGRATIONS + file, 'utf8'))
  await db.exec(`select set_config('request.jwt.claim.sub', '${U1}', false); set role authenticated;`)
  await db.query('select public.import_batch($1::jsonb)', [JSON.stringify(before)])
  await db.exec('reset role')
  for (const file of FILES.slice(4)) await db.exec(readFileSync(MIGRATIONS + file, 'utf8'))
  await db.exec(`select set_config('request.jwt.claim.sub', '${U1}', false); set role authenticated;`)

  const q = async (sql: string, params?: unknown[]): Promise<Row[]> => (await db.query(sql, params)).rows as Row[]
  const n = async (sql: string): Promise<number> => Number((await q(sql))[0].n)
  /** A stored moment as the app receives it: text, not a date object. */
  const stamp = (value: unknown) => (value instanceof Date ? value.toISOString() : value)
  /** Everything in the database, in the shape the app holds it. */
  const read = async (): Promise<Db> => ({
    ...EMPTY_DB,
    brands: (await q('select id, name, sort_order from public.brands')) as Db['brands'],
    storageLocations: (await q('select id, name, sort_order from public.storage_locations')) as Db['storageLocations'],
    platforms: (await q(`select ${PLATFORM_COLUMNS} from public.platforms`)) as Db['platforms'],
    releases: (await q(`select ${RELEASE_COLUMNS} from public.releases`)) as Db['releases'],
    figures: (await q(`select ${FIGURE_COLUMNS} from public.figures`)) as Db['figures'],
    copies: (await q(`select ${COPY_COLUMNS} from public.copies`)).map((copy) => ({ ...copy, created_at: stamp(copy.created_at) })) as Db['copies'],
    listings: (await q(`select ${LISTING_COLUMNS} from public.listings`)) as Db['listings'],
    listingFigures: (await q('select listing_id, figure_id, position from public.listing_figures')) as Db['listingFigures'],
    listingCopies: (await q('select listing_id, copy_id from public.listing_copies')) as Db['listingCopies'],
    sales: (await q(`select ${SALE_COLUMNS} from public.sales`)) as Db['sales'],
    saleCopies: (await q('select sale_id, copy_id from public.sale_copies')) as Db['saleCopies'],
    storageAliases: (await q(`select ${STORAGE_ALIAS_COLUMNS} from public.storage_aliases`)) as Db['storageAliases'],
    huntItems: (await q(`select ${HUNT_COLUMNS} from public.hunt_items`)).map((item) => ({ ...item, created_at: stamp(item.created_at) })) as Db['huntItems'],
    copySignatures: (await q(`select ${COPY_SIGNATURE_COLUMNS} from public.copy_signatures`)) as Db['copySignatures'],
  })
  // As the app sends it: sync_file, which is sync_batch behind the check for a renamed storage place.
  const send = async (payload: unknown) => (await q('select public.sync_file($1::jsonb) as counts', [JSON.stringify(payload)]))[0].counts as Record<string, number>
  // As the app sends it when records added by hand are to take the file's IDs first: the IDs and the sync in one step.
  const sendLinked = async (links: Links, payload: unknown) =>
    (await q('select public.sync_file_linked($1::jsonb, $2::jsonb) as counts', [JSON.stringify(links), JSON.stringify(payload)]))[0].counts as Record<string, number>
  /** Adds one row the way the app does (as the signed-in owner) and hands it back as the database stored it. */
  const insert = async (table: string, row: Record<string, unknown>): Promise<Row> => {
    const keys = Object.keys(row)
    return (await q(`insert into public.${table} (${keys.join(', ')}) values (${keys.map((_, i) => `$${i + 1}`).join(', ')}) returning *`, keys.map((key) => row[key])))[0]
  }
  const mismatches = async (file: { sheets: Record<string, SheetRows>; data: ImportData }) =>
    compareWithApp(readFileChecks(file.sheets), await read(), file.data)
      .filter((r) => !r.ok)
      .map((r) => `${r.label}: file ${r.expected}, app ${r.actual}`)
  return { db, q, n, read, send, sendLinked, insert, mismatches }
}

describe.skipIf(!present)("syncing Greg's two real files, rehearsed on a throwaway database", () => {
  it('brings the Nov 26 database up to the new files, matches every check count, and never adds anything twice', async () => {
    const thrilljoy = await load(THRILLJOY, 'Thrilljoy.xlsx')
    const funko = await load(FUNKO, 'Funko.xlsx')
    const { db, q, n, read, send, mismatches } = await rehearsalDatabase(asOfNov26(thrilljoy.data))
    expect(await n(`select count(*) n from public.copies where status = 'in_hand'`)).toBe(226)

    // The app's reads of the newest tables (migrations 0011, 0012 and 0014) name columns that really exist, and a
    // size that the database hands over as text ("9.00") is a number once the app holds it.
    for (const [table, columns] of [
      ['listing_texts', LISTING_TEXT_COLUMNS],
      ['listing_text_prices', LISTING_TEXT_PRICE_COLUMNS],
      ['listing_templates', LISTING_TEMPLATE_COLUMNS],
      ['variants', VARIANT_COLUMNS],
      ['storage_aliases', STORAGE_ALIAS_COLUMNS],
      ['hunt_items', HUNT_COLUMNS],
      ['copy_signatures', COPY_SIGNATURE_COLUMNS],
      ['my_photos', MY_PHOTO_COLUMNS],
    ]) {
      await q(`select ${columns} from public.${table}`)
    }
    const presets = ((await q(`select ${PACKAGE_PRESET_COLUMNS} from public.package_presets order by sort_order`)) as Db['packagePresets']).map(packagePresetFromRow)
    expect(presets.map(({ id: _id, ...preset }) => preset)).toEqual([
      { name: 'Single Hero', weight_oz: 14, length_in: 9, width_in: 6, height_in: 6, sort_order: 1 },
      { name: 'Single Chase in a protector', weight_oz: 24, length_in: 10, width_in: 8, height_in: 6, sort_order: 2 },
      { name: 'Two-figure set', weight_oz: 40, length_in: 12, width_in: 10, height_in: 6, sort_order: 3 },
    ])

    const sync = async (data: ImportData) => {
      const plan = buildSync(data, await read(), '2026-11-29')
      return { plan, counts: await send(plan.payload) }
    }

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
    // The plan said so before anything was sent: one copy comes back into stock, so this is not "nothing new".
    expect(revived.plan.summary.returning).toEqual([expect.stringMatching(/^C-0013 \S/)])
    expect([revived.plan.summary.copies.add, revived.plan.summary.nothingNew]).toEqual([0, false])
    expect(await n(`select count(*) n from public.copies where code = 'C-0013' and status = 'in_hand'`)).toBe(1)
    expect(revived.counts.copies_added).toBe(0)
    expect(await n(`select count(*) n from public.copies where status = 'in_hand'`)).toBe(246 + 371 + 1)
    expect((await q(`select condition_note, flaw from public.copies where code = 'C-0234'`))[0]).toEqual({ condition_note: 'small crease on lid', flaw: true })
    expect(await n(`select edition_size n from public.releases where code = 'R-010'`)).toBe(4321)
    // The copies sold through real sales stay sold, and the file without C-0013 retires it again.
    expect(await n(`select count(*) n from public.copies where code like 'SOLD-%' and status = 'sold'`)).toBe(18)
    await sync(thrilljoy.data)
    expect(await n(`select count(*) n from public.copies where code = 'C-0013' and status = 'sold'`)).toBe(1)
    // With a real sale behind it, the same copy is history: the plan does not say it comes back, and the database leaves it sold.
    await db.exec('begin')
    await q(`insert into public.sale_copies (sale_id, copy_id) select (select id from public.sales order by code limit 1), id from public.copies where code = 'C-0013'`)
    const keptSold = await sync(withMillie)
    expect([keptSold.plan.summary.returning, keptSold.plan.summary.nothingNew]).toEqual([[], true])
    expect(await n(`select count(*) n from public.copies where code = 'C-0013' and status = 'sold'`)).toBe(1)
    await db.exec('rollback')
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
    await expect(db.query(`select public.sync_file_linked('{}'::jsonb, '{}'::jsonb)`)).rejects.toThrow(/permission denied/)
    await db.exec('reset role')
    await db.close()
    // The in-memory picture of the file agrees with what came out of the database.
    expect(dbFromImport(funko.data).copies).toHaveLength(371)
  }, 180_000)

  it('links what was added by hand to the same things in a file, so a sync never adds them twice', async () => {
    const thrilljoy = await load(THRILLJOY, 'Thrilljoy.xlsx')
    const funko = await load(FUNKO, 'Funko.xlsx')
    const { db, q, n, read, send, sendLinked, insert, mismatches } = await rehearsalDatabase(asOfNov26(thrilljoy.data))
    const TODAY = '2026-11-30'
    const one = async (sql: string, params?: unknown[]): Promise<Row> => (await q(sql, params))[0]
    const brandId = async (name: string) => (await one('select id from public.brands where lower(name) = lower($1)', [name])).id as string
    const placeId = async (name: string) => (await one('select id from public.storage_locations where lower(name) = lower($1)', [name])).id as string
    /** The next ID the app would make up, as the store does (lib/codes.ts). */
    const nextCode = async (prefix: 'AR' | 'AF' | 'AC', width: number, table: string) => nextCodes(prefix, width, (await q(`select code from public.${table}`)).map((row) => row.code as string | null), 1)[0]
    /** How many releases, figures and copies still carry an ID the app made up. */
    const handMade = async () => n(`select (select count(*) from public.releases where code like 'A%') + (select count(*) from public.figures where code like 'A%') + (select count(*) from public.copies where code like 'A%') as n`)

    // ================================================================================================
    // A Thrilljoy release added by hand, the way the Add screen saves it: "PIX! Man at Arms" with its
    // Hero and Chase, one Hero copy with a cost, and the Chase on the hunt list. The new Thrilljoy
    // file has the same release as R-091 (F-112 the Chase, F-113 the Hero with two copies).
    // ================================================================================================
    expect(thrilljoy.data.releases.find((release) => release.code === 'R-091')).toMatchObject({ name: 'PIX! Man at Arms', edition_size: 5000, barcode: null })
    expect(thrilljoy.data.figures.filter((figure) => figure.release_code === 'R-091').map((figure) => [figure.code, figure.name, figure.variant])).toEqual([
      ['F-112', 'Snake Man-At-Arms', 'Chase'],
      ['F-113', 'Man-At-Arms', 'Hero'],
    ])
    expect(thrilljoy.data.copies.filter((copy) => copy.release_code === 'R-091').map((copy) => [copy.code, copy.figure_code])).toEqual([
      ['C-0231', 'F-112'],
      ['C-0239', 'F-113'],
      ['C-0240', 'F-113'],
    ])
    expect(await n(`select count(*) n from public.releases where code = 'R-091'`)).toBe(0)

    const thrilljoyBrand = await brandId('Thrilljoy PIX!')
    // Typed by hand, so not letter for letter what the file says. The barcode and the target price are his own.
    const handRelease = await insert('releases', { brand_id: thrilljoyBrand, code: await nextCode('AR', 3, 'releases'), name: 'Pix! Man At Arms', license: null, edition_size: null, exclusive: null, barcode: '0850055555001', box_number: null, url: null })
    const handHero = await insert('figures', { release_id: handRelease.id, code: await nextCode('AF', 3, 'figures'), name: 'Man at Arms', variant: 'Hero' })
    const handChase = await insert('figures', { release_id: handRelease.id, code: await nextCode('AF', 3, 'figures'), name: 'Snake Man-at-Arms', variant: 'Chase' })
    await q('update public.figures set target_price_cents = 3000 where id = $1', [handHero.id])
    const handCopy = await insert('copies', {
      release_id: handRelease.id,
      figure_id: handHero.id,
      code: await nextCode('AC', 4, 'copies'),
      bucket: 'for_sale',
      storage_location_id: await placeId('Bag 06'),
      boxed: true,
      has_sleeve: true,
      has_coa: null,
      in_protector: null,
      flaw: false,
      condition_note: null,
      cost_cents: 1234,
      status: 'in_hand',
      source_note: 'Added in the app',
    })
    const hunt = await insert('hunt_items', { name: 'Snake Man-At-Arms (Chase)', brand_id: thrilljoyBrand, figure_id: handChase.id, target_price_cents: 4000, max_price_cents: null, notes: null, found_on: null })
    expect([handRelease.code, handHero.code, handChase.code, handCopy.code]).toEqual(['AR-001', 'AF-001', 'AF-002', 'AC-0001'])
    expect(handRelease.standalone).toBe(false)

    // ---- What the sync screen works out: the two figures look the same, the release goes with them, one copy is matched.
    const before = await read()
    const found = suggestLinks(thrilljoy.data, before)
    expect(found.ambiguous).toEqual([])
    expect(found.contested).toEqual([])
    expect(found.suggestions).toEqual([
      {
        fileFigureCode: 'F-112',
        fileLabel: 'Snake Man-At-Arms (Chase)',
        appFigureId: handChase.id,
        appLabel: 'Snake Man-at-Arms (Chase)',
        release: { appReleaseId: handRelease.id, fileReleaseCode: 'R-091', withFigureIds: [handHero.id] },
        copies: [],
        fileCopiesToAdd: 1,
        appCopiesLeft: 0,
      },
      {
        fileFigureCode: 'F-113',
        fileLabel: 'Man-At-Arms (Hero)',
        appFigureId: handHero.id,
        appLabel: 'Man at Arms (Hero)',
        release: { appReleaseId: handRelease.id, fileReleaseCode: 'R-091', withFigureIds: [handChase.id] },
        // The first of the file's two Hero copies; the other one will be added.
        copies: [{ appCopyId: handCopy.id, fileCopyCode: 'C-0239' }],
        fileCopiesToAdd: 1,
        appCopiesLeft: 0,
      },
    ])
    const links = linksFor(found.suggestions)
    expect(links).toEqual({
      releases: [{ id: handRelease.id, code: 'R-091' }],
      figures: [
        { id: handChase.id, code: 'F-112' },
        { id: handHero.id, code: 'F-113' },
      ],
      copies: [{ id: handCopy.id, code: 'C-0239' }],
    })
    expect(linksInPlace(before, links)).toBe(false)

    // The preview: with nothing ticked the file's release, both figures and all three copies count as new;
    // with the links, one release, two figures and one copy fewer. What leaves stock is the same either way.
    const plain = buildSync(thrilljoy.data, before, TODAY)
    const linked = buildSync(thrilljoy.data, applyLinks(before, links), TODAY)
    expect([plain.summary.releases.add, plain.summary.figures.add, plain.summary.copies.add]).toEqual([8, 14, 25])
    expect([linked.summary.releases.add, linked.summary.figures.add, linked.summary.copies.add]).toEqual([7, 12, 24])
    expect(linked.summary.retiring).toEqual(plain.summary.retiring)
    expect(linked.summary.ending).toEqual(plain.summary.ending)
    // Working the preview out changed nothing he holds in memory.
    expect(before.figures.find((figure) => figure.id === handHero.id)?.code).toBe('AF-001')

    // ---- Without the links (every box unticked) the sync adds twins. Tried, then undone.
    await db.exec('begin')
    expect(await send(plain.payload)).toMatchObject({ releases_added: 8, figures_added: 14, copies_added: 25 })
    expect(await n(`select count(*) n from public.releases where lower(name) = 'pix! man at arms'`)).toBe(2)
    expect(await n(`select count(*) n from public.figures f join public.releases r on r.id = f.release_id where lower(r.name) = 'pix! man at arms'`)).toBe(4)
    expect(await n(`select count(*) n from public.figures`)).toBe(124 + 2)
    expect(await n(`select count(*) n from public.copies where status = 'in_hand'`)).toBe(246 + 1)
    await db.exec('rollback')
    expect(await n(`select count(*) n from public.figures`)).toBe(110 + 2)

    // ---- Only the Hero ticked: the release is left alone, the Hero moves into the file's release with its copy,
    // and the file's Chase is added as a second one next to the Chase he made. Tried, then undone.
    const heroOnly = linksFor(found.suggestions.filter((suggestion) => suggestion.fileFigureCode === 'F-113'))
    expect(heroOnly).toEqual({ releases: [], figures: [{ id: handHero.id, code: 'F-113' }], copies: [{ id: handCopy.id, code: 'C-0239' }] })
    const partPlan = buildSync(thrilljoy.data, applyLinks(before, heroOnly), TODAY)
    expect([partPlan.summary.releases.add, partPlan.summary.figures.add, partPlan.summary.copies.add]).toEqual([8, 13, 24])
    await db.exec('begin')
    expect(await sendLinked(heroOnly, partPlan.payload)).toMatchObject({ releases_added: 8, figures_added: 13, copies_added: 24 })
    const fileRelease = await one(`select id from public.releases where code = 'R-091'`)
    expect(fileRelease.id).not.toBe(handRelease.id)
    expect(await one('select code, release_id from public.figures where id = $1', [handHero.id])).toEqual({ code: 'F-113', release_id: fileRelease.id })
    expect(await one('select code, release_id, cost_cents from public.copies where id = $1', [handCopy.id])).toEqual({ code: 'C-0239', release_id: fileRelease.id, cost_cents: 1234 })
    expect((await q('select code from public.figures where release_id = $1', [handRelease.id])).map((row) => row.code)).toEqual(['AF-002'])
    expect(await one('select code from public.releases where id = $1', [handRelease.id])).toEqual({ code: 'AR-001' })
    await db.exec('rollback')
    expect(await one('select code from public.figures where id = $1', [handHero.id])).toEqual({ code: 'AF-001' })

    // ---- Both ticked, as the screen starts: the IDs and the sync in one step. The counts are the preview's.
    const runsBefore = await n('select count(*) n from public.import_runs')
    const first = await sendLinked(links, linked.payload)
    expect(first).toMatchObject({
      releases_added: linked.summary.releases.add,
      figures_added: linked.summary.figures.add,
      copies_added: linked.summary.copies.add,
      copies_retired: 5,
      listings_added: 1,
      listings_ended: 3,
    })
    expect(await n('select count(*) n from public.import_runs')).toBe(runsBefore + 1)
    // No twin: one release of that name, with its two figures, and exactly the file's numbers of everything.
    expect(await n(`select count(*) n from public.releases where lower(name) = 'pix! man at arms'`)).toBe(1)
    expect(await n(`select count(*) n from public.releases`)).toBe(97)
    expect(await n(`select count(*) n from public.figures`)).toBe(124)
    expect(await n(`select count(*) n from public.copies where status = 'in_hand'`)).toBe(246)
    expect(await handMade()).toBe(0)
    expect(await mismatches(thrilljoy)).toEqual([])
    // The records he made are the same records (same ids), now under the file's IDs and with the file's wording...
    expect(await one('select code, name, edition_size, barcode, standalone from public.releases where id = $1', [handRelease.id])).toEqual({
      code: 'R-091',
      name: 'PIX! Man at Arms',
      edition_size: 5000,
      // ...and what he typed where the file is blank is kept.
      barcode: '0850055555001',
      standalone: false,
    })
    expect(await one('select code, name, variant, release_id, target_price_cents from public.figures where id = $1', [handHero.id])).toEqual({ code: 'F-113', name: 'Man-At-Arms', variant: 'Hero', release_id: handRelease.id, target_price_cents: 3000 })
    expect(await one('select code, name, variant, release_id from public.figures where id = $1', [handChase.id])).toEqual({ code: 'F-112', name: 'Snake Man-At-Arms', variant: 'Chase', release_id: handRelease.id })
    // The copy he added keeps its id and its cost, takes the file's ID, and is in the bag the file says (renamed in place by this sync).
    expect(await one('select c.code, c.cost_cents, c.status, c.bucket, c.figure_id, c.release_id, s.name as stored_in from public.copies c join public.storage_locations s on s.id = c.storage_location_id where c.id = $1', [handCopy.id])).toEqual({
      code: 'C-0239',
      cost_cents: 1234,
      status: 'in_hand',
      bucket: 'for_sale',
      figure_id: handHero.id,
      release_id: handRelease.id,
      stored_in: 'Thrilljoy Selling Bag 06',
    })
    // The file's other copies of the two figures were added, each once.
    expect((await q(`select c.code from public.copies c where c.figure_id in ($1, $2) order by c.code`, [handHero.id, handChase.id])).map((row) => row.code)).toEqual(['C-0231', 'C-0239', 'C-0240'])
    expect(await n(`select count(*) n from (select code from public.copies group by owner_id, code having count(*) > 1) d`)).toBe(0)
    // The hunt list entry still points at the very figure it was made for.
    expect(await one('select figure_id, name from public.hunt_items where id = $1', [hunt.id])).toEqual({ figure_id: handChase.id, name: 'Snake Man-At-Arms (Chase)' })

    // ---- The same file again: nothing looks hand-made any more, nothing is new, nothing changes.
    const after = await read()
    expect(suggestLinks(thrilljoy.data, after)).toEqual({ suggestions: [], ambiguous: [], contested: [] })
    expect(linksInPlace(after, links)).toBe(true)
    const again = buildSync(thrilljoy.data, after, TODAY)
    expect(again.summary.nothingNew).toBe(true)
    expect(await send(again.payload)).toMatchObject({ copies_added: 0, copies_retired: 0, figures_added: 0, releases_added: 0, listings_added: 0, listings_ended: 0 })
    // A second try of the very same links (the first answer was lost on a weak signal) is refused and changes nothing...
    const snapshot = async () => JSON.stringify(await q(`select id, code, name from public.releases union all select id, code, name from public.figures union all select id, code, status from public.copies order by 1`))
    const held = await snapshot()
    await expect(sendLinked(links, linked.payload)).rejects.toThrow(/^The record with the ID R-091 is already linked to a data file\.$/)
    expect(await snapshot()).toBe(held)
    // ...and since every link is in place, the app sends the same sync as a plain one, which adds nothing either.
    expect(await send(linked.payload)).toMatchObject({ copies_added: 0, copies_retired: 0, figures_added: 0, releases_added: 0, listings_added: 0, listings_ended: 0 })
    expect(await snapshot()).toBe(held)
    expect(await mismatches(thrilljoy)).toEqual([])

    // ================================================================================================
    // A Pop added by hand with the new "A figure on its own" form, with one copy that is signed. An
    // earlier Funko file did not have it; the next one does, as FK-136 "Sirius Black #222" with
    // three copies in Kaitlyn's bag.
    // ================================================================================================
    expect(funko.data.figures.find((figure) => figure.code === 'FK-136')).toMatchObject({ name: 'Sirius Black', label: 'Sirius Black #222', box_number: '222', variant: 'Standard' })
    expect(funko.data.copies.filter((copy) => copy.figure_code === 'FK-136').map((copy) => [copy.code, copy.bucket, copy.storage, copy.condition_note, copy.cost_cents])).toEqual([
      ['FKC-0137', 'kaitlyn', 'Kaitlyn PC Bag 01', null, null],
      ['FKC-0138', 'kaitlyn', 'Kaitlyn PC Bag 01', 'Second copy. Kaitlyn will pick the one she likes best.', null],
      ['FKC-0161', 'kaitlyn', 'Kaitlyn PC Bag 01', 'Third copy.', null],
    ])
    const earlier: ImportData = {
      ...funko.data,
      releases: funko.data.releases.filter((release) => release.code !== 'FK-136'),
      figures: funko.data.figures.filter((figure) => figure.code !== 'FK-136'),
      copies: funko.data.copies.filter((copy) => copy.figure_code !== 'FK-136'),
    }
    expect(funko.data.listing_figures.some((row) => row.figure_code === 'FK-136')).toBe(false)
    expect(await send(buildSync(earlier, await read(), TODAY).payload)).toMatchObject({ figures_added: 361, copies_added: 368, listings_added: 15 })

    // What the form hands the store (lib/figures/standalone.ts), saved the way the store saves it.
    const built = buildStandalone({ ...emptyStandaloneForm(await brandId('Funko Pop')), name: '  sirius black ', box_number: '#222', pop_line: 'Pop! Harry Potter', license: 'Harry Potter', barcode: '889698149372' })
    if (!built.ok) throw new Error(built.message)
    const { figures: popFigures, ...popRelease } = built.input
    expect(popRelease).toMatchObject({ name: 'sirius black #222', box_number: '222', standalone: true })
    expect(popFigures).toHaveLength(1)
    expect(popFigures[0]).toMatchObject({ name: 'sirius black', variant: 'Standard', label: 'sirius black #222', box_number: '222' })
    const pop = await insert('releases', { ...popRelease, code: await nextCode('AR', 3, 'releases') })
    const popFigure = await insert('figures', { release_id: pop.id, code: await nextCode('AF', 3, 'figures'), ...popFigures[0] })
    const popCopy = await insert('copies', {
      release_id: pop.id,
      figure_id: popFigure.id,
      code: await nextCode('AC', 4, 'copies'),
      bucket: 'kaitlyn',
      storage_location_id: await placeId('Kaitlyn PC Bag 01'),
      boxed: true,
      has_sleeve: null,
      has_coa: null,
      in_protector: null,
      flaw: false,
      condition_note: 'Small dent on the back',
      cost_cents: 2500,
      status: 'in_hand',
      source_note: 'Added in the app',
    })
    await insert('copy_signatures', { copy_id: popCopy.id, signed_by: 'Gary Oldman', authenticated_by: 'JSA', signed_count: 250 })
    // The answers the app's saves rely on. A second record for the same copy, or the same hunt list item again
    // (a retry whose first answer was lost), is "already there" (23505): the app then changes that one instead.
    // A figure or a brand that is no longer there is "missing" (23503): the app reads again and says so. A signature
    // for a copy that is no longer there is turned away by the rule that the copy must be his own (42501, row-level
    // security), which is asked before the database looks for the copy: the app reads again and says so too.
    const refusedWith = async (attempt: Promise<unknown>): Promise<string> => attempt.then(() => 'saved', (problem: { code?: string }) => problem.code ?? 'no code')
    const nobody = '99999999-9999-4999-8999-999999999999'
    expect(await refusedWith(insert('copy_signatures', { copy_id: popCopy.id, signed_by: 'Somebody else' }))).toBe('23505')
    expect(await refusedWith(insert('copy_signatures', { copy_id: nobody, signed_by: 'Gary Oldman' }))).toBe('42501')
    await expect(insert('copy_signatures', { copy_id: nobody, signed_by: 'Gary Oldman' })).rejects.toThrow(/row-level security policy for table "copy_signatures"/)
    expect(await refusedWith(insert('hunt_items', { id: hunt.id, name: 'The same one again' }))).toBe('23505')
    expect(await refusedWith(insert('hunt_items', { name: 'Batman', figure_id: nobody }))).toBe('23503')
    expect(await refusedWith(insert('hunt_items', { name: 'Batman', brand_id: nobody }))).toBe('23503')
    expect(await refusedWith(q('update public.hunt_items set figure_id = $1 where id = $2', [nobody, hunt.id]))).toBe('23503')
    // ...and changing the one that is there, found by its copy, stores what is on the form now.
    expect((await q(`update public.copy_signatures set signed_by = 'Gary Oldman', authenticated_by = 'JSA', signed_count = 250 where copy_id = $1 returning ${COPY_SIGNATURE_COLUMNS}`, [popCopy.id]))).toEqual([
      { copy_id: popCopy.id, signed_by: 'Gary Oldman', authenticated_by: 'JSA', signed_count: 250 },
    ])
    expect(await n('select count(*) n from public.copy_signatures')).toBe(1)
    expect(await n('select count(*) n from public.hunt_items')).toBe(1)
    // The IDs freed by the links above are the next ones the app makes up.
    expect([pop.code, popFigure.code, popCopy.code]).toEqual(['AR-001', 'AF-001', 'AC-0001'])
    expect(pop.standalone).toBe(true)

    const funkoBefore = await read()
    expect(funkoBefore.copySignatures).toEqual([{ copy_id: popCopy.id, signed_by: 'Gary Oldman', authenticated_by: 'JSA', signed_count: 250 }])
    const popFound = suggestLinks(funko.data, funkoBefore)
    expect(popFound).toEqual({
      suggestions: [
        {
          fileFigureCode: 'FK-136',
          fileLabel: 'Sirius Black #222',
          appFigureId: popFigure.id,
          appLabel: 'sirius black #222',
          // A Pop's release and figure share the file's ID.
          release: { appReleaseId: pop.id, fileReleaseCode: 'FK-136' },
          copies: [{ appCopyId: popCopy.id, fileCopyCode: 'FKC-0137' }],
          fileCopiesToAdd: 2,
          appCopiesLeft: 0,
        },
      ],
      ambiguous: [],
      contested: [],
    })
    // The Thrilljoy file has nothing to say about a Pop.
    expect(suggestLinks(thrilljoy.data, funkoBefore).suggestions).toEqual([])
    const popLinks = linksFor(popFound.suggestions)
    expect(popLinks).toEqual({ releases: [{ id: pop.id, code: 'FK-136' }], figures: [{ id: popFigure.id, code: 'FK-136' }], copies: [{ id: popCopy.id, code: 'FKC-0137' }] })
    const popPlain = buildSync(funko.data, funkoBefore, TODAY)
    const popLinked = buildSync(funko.data, applyLinks(funkoBefore, popLinks), TODAY)
    expect([popPlain.summary.releases.add, popPlain.summary.figures.add, popPlain.summary.copies.add]).toEqual([1, 1, 3])
    expect([popLinked.summary.releases.add, popLinked.summary.figures.add, popLinked.summary.copies.add]).toEqual([0, 0, 2])
    expect(popLinked.summary.retiring).toEqual([])
    expect(popLinked.summary.nothingNew).toBe(false)

    const second = await sendLinked(popLinks, popLinked.payload)
    expect(second).toMatchObject({ releases_added: 0, figures_added: 0, copies_added: 2, copies_retired: 0, listings_added: 0, listings_ended: 0 })
    // One Sirius Black, not two; the file's numbers of everything; every check count of both files.
    expect(await n(`select count(*) n from public.figures where lower(name) = 'sirius black'`)).toBe(1)
    expect(await n(`select count(*) n from public.figures`)).toBe(124 + 362)
    expect(await n(`select count(*) n from public.releases`)).toBe(97 + 362)
    expect(await n(`select count(*) n from public.copies where status = 'in_hand'`)).toBe(246 + 371)
    expect(await handMade()).toBe(0)
    expect(await mismatches(funko)).toEqual([])
    expect(await mismatches(thrilljoy)).toEqual([])
    // The same records, under the file's ID and with the file's spelling; his barcode kept (the file has none).
    expect(await one('select code, name, standalone, box_number, barcode from public.releases where id = $1', [pop.id])).toEqual({ code: 'FK-136', name: 'Sirius Black #222', standalone: true, box_number: '222', barcode: '889698149372' })
    expect(await one('select code, name, variant, label, box_number, release_id from public.figures where id = $1', [popFigure.id])).toEqual({ code: 'FK-136', name: 'Sirius Black', variant: 'Standard', label: 'Sirius Black #222', box_number: '222', release_id: pop.id })
    // His copy: same id, his cost and his condition note kept (the file's cells are blank), the file's ID and box condition taken.
    expect(await one('select code, cost_cents, condition_note, box_condition, bucket, status, figure_id from public.copies where id = $1', [popCopy.id])).toEqual({
      code: 'FKC-0137',
      cost_cents: 2500,
      condition_note: 'Small dent on the back',
      box_condition: 'Very good',
      bucket: 'kaitlyn',
      status: 'in_hand',
      figure_id: popFigure.id,
    })
    expect((await q('select code from public.copies where figure_id = $1 order by code', [popFigure.id])).map((row) => row.code)).toEqual(['FKC-0137', 'FKC-0138', 'FKC-0161'])
    // It is still the signed one.
    expect((await read()).copySignatures).toEqual([{ copy_id: popCopy.id, signed_by: 'Gary Oldman', authenticated_by: 'JSA', signed_count: 250 }])

    // ---- Both files again: nothing to link, nothing new, nothing changed.
    for (const file of [thrilljoy, funko]) {
      const now = await read()
      expect(suggestLinks(file.data, now)).toEqual({ suggestions: [], ambiguous: [], contested: [] })
      const plan = buildSync(file.data, now, TODAY)
      expect(plan.summary.nothingNew).toBe(true)
      expect(await send(plan.payload)).toMatchObject({ copies_added: 0, copies_retired: 0, figures_added: 0, releases_added: 0, listings_added: 0, listings_ended: 0 })
    }
    expect(await n(`select count(*) n from public.copies where status = 'in_hand'`)).toBe(246 + 371)
    expect(await n(`select count(*) n from (select code from public.copies group by owner_id, code having count(*) > 1) d`)).toBe(0)
    expect(await mismatches(thrilljoy)).toEqual([])
    expect(await mismatches(funko)).toEqual([])

    // ================================================================================================
    // A copy added by hand to a figure that is ALREADY in the app from the file (Quick, Add copies:
    // the commonest thing he adds by hand), flawed and with a cost. The next version of the file has
    // two more copies of that Pop: a clean one, then the flawed one. Tried, then undone.
    // ================================================================================================
    const sirius = funko.data.copies.find((copy) => copy.code === 'FKC-0137')!
    const nextFunko: ImportData = {
      ...funko.data,
      copies: [...funko.data.copies, { ...sirius, code: 'FKC-0900', condition_note: null, flaw: false }, { ...sirius, code: 'FKC-0901', condition_note: 'Crushed corner', flaw: true }],
    }
    const extraCopy = await insert('copies', {
      release_id: pop.id,
      figure_id: popFigure.id,
      code: await nextCode('AC', 4, 'copies'),
      bucket: 'kaitlyn',
      storage_location_id: await placeId('Kaitlyn PC Bag 01'),
      boxed: sirius.boxed,
      has_sleeve: null,
      has_coa: null,
      in_protector: null,
      flaw: true,
      condition_note: 'Corner crushed in the post',
      cost_cents: 2500,
      status: 'in_hand',
      source_note: 'Added in the app',
    })
    expect(extraCopy.code).toBe('AC-0001')
    const flawedOf = async () => Number((await one('select count(*) n from public.copies where figure_id = $1 and flaw', [popFigure.id])).n)
    const copiesOf = async () => Number((await one(`select count(*) n from public.copies where figure_id = $1 and status = 'in_hand'`, [popFigure.id])).n)
    const withExtra = await read()
    const extraFound = suggestLinks(nextFunko, withExtra)
    // Not a new figure, so no figure row: its own row, the hand-made flawed copy against the file's flawed copy.
    expect(extraFound.suggestions).toEqual([])
    expect(extraFound.copyLinks).toEqual([
      { key: 'copies:FK-136', label: 'Sirius Black #222', sealed: false, copies: [{ appCopyId: extraCopy.id, fileCopyCode: 'FKC-0901' }], fileCopiesToAdd: 1, appCopiesLeft: 0 },
    ])
    const extraLinks = linksFor([], extraFound.copyLinks)
    expect(extraLinks).toEqual({ releases: [], figures: [], copies: [{ id: extraCopy.id, code: 'FKC-0901' }] })
    const extraPlain = buildSync(nextFunko, withExtra, TODAY)
    const extraLinked = buildSync(nextFunko, applyLinks(withExtra, extraLinks), TODAY)
    expect([extraPlain.summary.copies.add, extraLinked.summary.copies.add]).toEqual([2, 1])
    // Unticked, the sync adds both of the file's copies next to his: five where there are four, two of them flawed where one is.
    await db.exec('begin')
    expect(await send(extraPlain.payload)).toMatchObject({ copies_added: 2 })
    expect([await copiesOf(), await flawedOf()]).toEqual([6, 2])
    await db.exec('rollback')
    // Ticked: his copy takes the file's ID, keeps its id, its cost and its own note, and only the clean copy is added.
    await db.exec('begin')
    expect(await sendLinked(extraLinks, extraLinked.payload)).toMatchObject({ copies_added: 1, figures_added: 0, releases_added: 0, copies_retired: 0 })
    expect([await copiesOf(), await flawedOf()]).toEqual([5, 1])
    expect(await one('select code, cost_cents, flaw, condition_note, figure_id from public.copies where id = $1', [extraCopy.id])).toEqual({
      code: 'FKC-0901',
      cost_cents: 2500,
      flaw: true,
      condition_note: 'Crushed corner',
      figure_id: popFigure.id,
    })
    expect(await one(`select flaw, cost_cents from public.copies where code = 'FKC-0900'`)).toEqual({ flaw: false, cost_cents: null })
    expect(await handMade()).toBe(0)
    // The same file again: nothing to link, nothing to add.
    const extraAfter = await read()
    expect(suggestLinks(nextFunko, extraAfter)).toEqual({ suggestions: [], ambiguous: [], contested: [] })
    expect(buildSync(nextFunko, extraAfter, TODAY).summary.nothingNew).toBe(true)
    expect(await send(buildSync(nextFunko, extraAfter, TODAY).payload)).toMatchObject({ copies_added: 0, copies_retired: 0 })
    expect(await copiesOf()).toBe(5)
    await db.exec('rollback')
    // A copy that was sold on his other device after this one worked the links out is refused, and nothing is changed.
    await db.exec('begin')
    await q(`update public.copies set status = 'sold' where id = $1`, [extraCopy.id])
    await expect(sendLinked(extraLinks, extraLinked.payload)).rejects.toThrow(/^A copy chosen to be linked has been sold since\. Look at the list again, then sync\.$/)
    await db.exec('rollback')
    expect(await one('select code, status from public.copies where id = $1', [extraCopy.id])).toEqual({ code: 'AC-0001', status: 'in_hand' })
    await q('delete from public.copies where id = $1', [extraCopy.id])

    // ================================================================================================
    // A release added by hand with its Hero and its Chase and one sealed blind box, when the file
    // lists only the Hero (as 70 of its 97 releases do) and the sealed box. The release is still
    // the file's release: it takes the file's ID, and the Chase stays in it. Tried, then undone.
    // ================================================================================================
    const sample = thrilljoy.data.copies.find((copy) => copy.code === 'C-0239')!
    const nextThrilljoy: ImportData = {
      ...thrilljoy.data,
      releases: [...thrilljoy.data.releases, { ...thrilljoy.data.releases.find((release) => release.code === 'R-091')!, code: 'R-900', name: 'PIX! Nobody Yet', barcode: null, edition_size: 3000 }],
      figures: [...thrilljoy.data.figures, { ...thrilljoy.data.figures.find((figure) => figure.code === 'F-113')!, code: 'F-900', release_code: 'R-900', name: 'Nobody Yet', variant: 'Hero' }],
      copies: [...thrilljoy.data.copies, { ...sample, code: 'C-0900', release_code: 'R-900', figure_code: 'F-900' }, { ...sample, code: 'C-0901', release_code: 'R-900', figure_code: null }],
    }
    expect(await n(`select count(*) n from public.releases where lower(name) = 'pix! nobody yet'`)).toBe(0)
    const aang = await insert('releases', { brand_id: thrilljoyBrand, code: await nextCode('AR', 3, 'releases'), name: 'PIX! Nobody Yet', license: null, edition_size: null, exclusive: null, barcode: '0850055555002', box_number: null, url: null })
    const aangHero = await insert('figures', { release_id: aang.id, code: await nextCode('AF', 3, 'figures'), name: 'Nobody Yet', variant: 'Hero' })
    const aangChase = await insert('figures', { release_id: aang.id, code: await nextCode('AF', 3, 'figures'), name: 'Nobody Yet', variant: 'Chase' })
    const aangCopies: Row[] = []
    for (const figure_id of [aangHero.id, null]) {
      aangCopies.push(await insert('copies', {
        release_id: aang.id, figure_id, code: await nextCode('AC', 4, 'copies'), bucket: sample.bucket, storage_location_id: null, boxed: sample.boxed, has_sleeve: null, has_coa: null, in_protector: null,
        flaw: false, condition_note: null, cost_cents: 1800, status: 'in_hand', source_note: 'Added in the app',
      }))
    }
    const aangBefore = await read()
    const aangFound = suggestLinks(nextThrilljoy, aangBefore)
    expect(aangFound).toEqual({
      suggestions: [
        {
          fileFigureCode: 'F-900',
          fileLabel: 'Nobody Yet (Hero)',
          appFigureId: aangHero.id,
          appLabel: 'Nobody Yet (Hero)',
          // The Chase is not in the file, so it is not waited for; the sealed box goes with the release.
          release: { appReleaseId: aang.id, fileReleaseCode: 'R-900', sealedCopies: [{ appCopyId: aangCopies[1].id, fileCopyCode: 'C-0901' }] },
          copies: [{ appCopyId: aangCopies[0].id, fileCopyCode: 'C-0900' }],
          fileCopiesToAdd: 0,
          appCopiesLeft: 0,
        },
      ],
      ambiguous: [],
      contested: [],
    })
    const aangLinks = linksFor(aangFound.suggestions)
    expect(aangLinks).toEqual({
      releases: [{ id: aang.id, code: 'R-900' }],
      figures: [{ id: aangHero.id, code: 'F-900' }],
      copies: [
        { id: aangCopies[0].id, code: 'C-0900' },
        { id: aangCopies[1].id, code: 'C-0901' },
      ],
    })
    const aangPlan = buildSync(nextThrilljoy, applyLinks(aangBefore, aangLinks), TODAY)
    expect([aangPlan.summary.releases.add, aangPlan.summary.figures.add, aangPlan.summary.copies.add]).toEqual([0, 0, 0])
    const releasesBefore = await n('select count(*) n from public.releases')
    const copiesBefore = await n('select count(*) n from public.copies')
    await db.exec('begin')
    expect(await sendLinked(aangLinks, aangPlan.payload)).toMatchObject({ releases_added: 0, figures_added: 0, copies_added: 0, copies_retired: 0 })
    // One release of that name, not two: the one he made, under the file's ID, with the file's edition size and his own barcode.
    expect(await n(`select count(*) n from public.releases where lower(name) = 'pix! nobody yet'`)).toBe(1)
    expect(await n('select count(*) n from public.releases')).toBe(releasesBefore)
    expect(await n('select count(*) n from public.copies')).toBe(copiesBefore)
    expect(await one('select code, edition_size, barcode from public.releases where id = $1', [aang.id])).toEqual({ code: 'R-900', edition_size: 3000, barcode: '0850055555002' })
    // The Hero and its Chase are still together; the Chase keeps the ID the app gave it.
    expect((await q('select code, variant from public.figures where release_id = $1 order by variant', [aang.id])).map((row) => [row.code, row.variant])).toEqual([
      [aangChase.code, 'Chase'],
      ['F-900', 'Hero'],
    ])
    // Both copies are the ones he made, costs kept: the Hero's, and the sealed box (still sealed).
    expect((await q('select id, code, figure_id, cost_cents from public.copies where release_id = $1 order by code', [aang.id])).map((row) => [row.id, row.code, row.figure_id, row.cost_cents])).toEqual([
      [aangCopies[0].id, 'C-0900', aangHero.id, 1800],
      [aangCopies[1].id, 'C-0901', null, 1800],
    ])
    const aangAfter = await read()
    expect(suggestLinks(nextThrilljoy, aangAfter)).toEqual({ suggestions: [], ambiguous: [], contested: [] })
    expect(buildSync(nextThrilljoy, aangAfter, TODAY).summary.nothingNew).toBe(true)
    await db.exec('rollback')
    expect(await one('select code from public.releases where id = $1', [aang.id])).toEqual({ code: aang.code })

    // ================================================================================================
    // A Chase added by hand to a release that is already in the app from the file ("A figure of this
    // release that isn't listed here"), typed under ANOTHER name than the file later uses, with one
    // copy marked as on its way. The next file lists that Chase, and the copy in a bag. Tried both
    // ways, then undone.
    // ================================================================================================
    const solo = thrilljoy.data.releases.find((release) => {
      const figures = thrilljoy.data.figures.filter((figure) => figure.release_code === release.code)
      return figures.length === 1 && figures[0].variant === 'Hero'
    })!
    const soloHero = thrilljoy.data.figures.find((figure) => figure.release_code === solo.code)!
    const soloRelease = await one('select id from public.releases where code = $1', [solo.code])
    const withChase: ImportData = {
      ...thrilljoy.data,
      figures: [...thrilljoy.data.figures, { ...soloHero, code: 'F-950', name: 'The Shadow Version', variant: 'Chase', how_to_tell: null, other_names: null }],
      copies: [...thrilljoy.data.copies, { ...sample, code: 'C-0950', release_code: solo.code, figure_code: 'F-950', cost_cents: null, condition_note: null, flaw: false }],
    }
    const typedChase = await insert('figures', { release_id: soloRelease.id, code: await nextCode('AF', 3, 'figures'), name: 'Shadow', variant: 'Chase' })
    const onItsWay = await insert('copies', {
      release_id: soloRelease.id, figure_id: typedChase.id, code: await nextCode('AC', 4, 'copies'), bucket: sample.bucket, storage_location_id: null, boxed: sample.boxed, has_sleeve: null, has_coa: null,
      in_protector: null, flaw: false, condition_note: null, cost_cents: 2100, status: 'incoming', source_note: 'Added in the app',
    })
    const chaseBefore = await read()
    const chaseFound = suggestLinks(withChase, chaseBefore)
    // Offered, as a guess: the same variant of the very same release, under another name. Before, nothing was offered
    // at all and the sync silently added a second Chase and a second copy.
    expect(chaseFound).toEqual({
      suggestions: [
        {
          fileFigureCode: 'F-950',
          fileLabel: 'The Shadow Version (Chase)',
          appFigureId: typedChase.id,
          appLabel: 'Shadow (Chase)',
          release: null,
          copies: [{ appCopyId: onItsWay.id, fileCopyCode: 'C-0950' }],
          fileCopiesToAdd: 0,
          appCopiesLeft: 0,
          nameDiffers: { releaseName: solo.name, variant: 'Chase' },
        },
      ],
      ambiguous: [],
      contested: [],
    })
    const chasesOf = async () => n(`select count(*) n from public.figures where release_id = '${soloRelease.id}' and variant = 'Chase'`)
    const copiesOfChases = async () => n(`select count(*) n from public.copies c join public.figures f on f.id = c.figure_id where f.release_id = '${soloRelease.id}' and f.variant = 'Chase' and c.status in ('in_hand', 'incoming')`)
    // Left unticked (as the row starts): the file's Chase and its copy are added as more, and his stay as they are.
    const chasePlain = buildSync(withChase, chaseBefore, TODAY)
    expect([chasePlain.summary.figures.add, chasePlain.summary.copies.add]).toEqual([1, 1])
    await db.exec('begin')
    expect(await send(chasePlain.payload)).toMatchObject({ figures_added: 1, copies_added: 1 })
    expect([await chasesOf(), await copiesOfChases()]).toEqual([2, 2])
    expect(await one('select f.name, c.status from public.figures f join public.copies c on c.figure_id = f.id where c.id = $1', [onItsWay.id])).toEqual({ name: 'Shadow', status: 'incoming' })
    await db.exec('rollback')
    // Ticked by him: one Chase and one copy. The figure takes the file's ID and name; the copy takes the file's ID,
    // keeps its cost, is in the bag the file says, and is no longer "on its way".
    const chaseLinks = linksFor(chaseFound.suggestions)
    expect(chaseLinks).toEqual({ releases: [], figures: [{ id: typedChase.id, code: 'F-950' }], copies: [{ id: onItsWay.id, code: 'C-0950' }] })
    const chaseLinkedDb = applyLinks(chaseBefore, chaseLinks)
    expect(chaseLinkedDb.copies.find((copy) => copy.id === onItsWay.id)).toMatchObject({ code: 'C-0950', status: 'in_hand' })
    const chaseLinked = buildSync(withChase, chaseLinkedDb, TODAY)
    expect([chaseLinked.summary.figures.add, chaseLinked.summary.copies.add]).toEqual([0, 0])
    await db.exec('begin')
    expect(await sendLinked(chaseLinks, chaseLinked.payload)).toMatchObject({ figures_added: 0, copies_added: 0, releases_added: 0, copies_retired: 0 })
    expect([await chasesOf(), await copiesOfChases()]).toEqual([1, 1])
    expect(await one('select code, name, variant, release_id from public.figures where id = $1', [typedChase.id])).toEqual({ code: 'F-950', name: 'The Shadow Version', variant: 'Chase', release_id: soloRelease.id })
    expect(await one('select c.code, c.status, c.cost_cents, s.name as stored_in from public.copies c left join public.storage_locations s on s.id = c.storage_location_id where c.id = $1', [onItsWay.id])).toEqual({
      code: 'C-0950',
      status: 'in_hand',
      cost_cents: 2100,
      stored_in: sample.storage,
    })
    const chaseAfter = await read()
    expect(suggestLinks(withChase, chaseAfter)).toEqual({ suggestions: [], ambiguous: [], contested: [] })
    expect(buildSync(withChase, chaseAfter, TODAY).summary.nothingNew).toBe(true)
    await db.exec('rollback')
    expect(await one('select code, status from public.copies where id = $1', [onItsWay.id])).toEqual({ code: onItsWay.code, status: 'incoming' })

    await db.exec('reset role')
    await db.close()
  }, 180_000)
})
