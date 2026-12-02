import { PGlite } from '@electric-sql/pglite'
import { pageinspect } from '@electric-sql/pglite/contrib/pageinspect'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { ImportData } from '../lib/import/model'
import { buildSync } from '../lib/import/sync'
import { EMPTY_DB, type Db } from './types'

/**
 * A rehearsal of the database changes on a throwaway database that lives only in memory
 * for the length of this test (PGlite: real Postgres, nothing to install, nothing online).
 *
 * It applies every file in supabase/migrations in order, exactly as written, then
 * exercises the listing functions the way the app calls them: as the signed-in user, as a
 * different signed-in user, and as someone not signed in. Greg's real database is never
 * touched. Add to this whenever a migration adds a function.
 */
const MIGRATIONS = fileURLToPath(new URL('../../supabase/migrations/', import.meta.url))
const FILES = ['0001_core.sql', '0002_import_batch.sql', '0003_tags_and_saved_filters.sql', '0004_listing_saving.sql', '0005_sales_and_tasks.sql', '0006_brands_and_sync.sql', '0007_sync_fixes.sql', '0008_photos.sql', '0009_purchases_and_expenses.sql', '0010_sale_split.sql', '0011_listing_text.sql', '0012_hunt_signed_links.sql', '0013_sync_refunded_copies.sql', '0014_my_photos.sql', '0015_receipts.sql']
const U1 = '11111111-1111-1111-1111-111111111111'
const U2 = '22222222-2222-2222-2222-222222222222'

type Row = Record<string, any> // oxlint-disable-line typescript/no-explicit-any -- rows straight from a test database

describe('the database changes, rehearsed on a throwaway database', () => {
  it('apply cleanly, and saving listings behaves', async () => {
    // (pageinspect comes with Postgres. It is here only so a test can read which lock a function left on a row.)
    const db = new PGlite({ extensions: { pageinspect } })
    // What Supabase provides and the migrations rely on.
    await db.exec(`
      create schema inspect; create extension pageinspect schema inspect;
      create role anon nologin; create role authenticated nologin; create role service_role nologin;
      create schema auth;
      create table auth.users (id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      grant usage on schema auth to anon, authenticated;
      grant usage on schema public to anon, authenticated;
      -- As in the real project, a new table starts with these three rights for both roles: every migration must take them away.
      alter default privileges in schema public grant truncate, references, trigger on tables to anon, authenticated;
      -- A stand-in for Supabase's file storage, enough for the migrations' bucket and policy statements.
      create schema storage;
      create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
      create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner_id text);
      alter table storage.objects enable row level security;
      create function storage.foldername(name text) returns text[] language sql immutable as $f$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $f$;
      grant usage on schema storage to authenticated;
      grant select, insert, update, delete on storage.objects to authenticated;
      insert into auth.users values ('${U1}'), ('${U2}');
    `)
    // Every column, rule and function that exists, as one piece of text, leaving out what 0012 itself adds.
    // Taken just before 0012 and again at the end: 0012 must not change anything that was already there.
    const hlExisting = async (): Promise<string> => ((await db.query(`
      select (select string_agg(c.table_name || '.' || c.column_name || ' ' || c.data_type || ' ' || c.is_nullable || ' ' || coalesce(c.column_default, '-'), E'\n' order by c.table_name, c.ordinal_position)
              from information_schema.columns c where c.table_schema = 'public' and c.table_name not in ('hunt_items', 'copy_signatures'))
          || E'\n' ||
             (select string_agg(t.relname || ' ' || k.conname || ' ' || pg_get_constraintdef(k.oid), E'\n' order by t.relname, k.conname)
              from pg_constraint k join pg_class t on t.oid = k.conrelid
              where k.connamespace = 'public'::regnamespace and t.relname not in ('hunt_items', 'copy_signatures'))
          || E'\n' ||
             (select string_agg(p.proname || ' ' || md5(pg_get_functiondef(p.oid)) || ' ' || coalesce(p.proacl::text, '-'), E'\n' order by p.proname, p.oid)
              from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.proname <> 'sync_file_linked') as shape`)).rows as Row[])[0].shape
    let hlExistingBefore = ''
    // ...and again just after 0012 (0013, which follows it, re-makes one existing function on purpose).
    let hlExistingAfter = ''
    // 0013 re-makes sync_batch_unchecked and must touch nothing else. Everything there is (every column, rule and
    // function, with who may run it, whose rights it runs with and its settings), with that one function's text
    // kept apart so it can be compared word for word.
    const rfEverything = async (): Promise<{ shape: string; sync: string }> => ((await db.query(`
      select (select string_agg(c.table_name || '.' || c.column_name || ' ' || c.data_type || ' ' || c.is_nullable || ' ' || coalesce(c.column_default, '-'), E'\n' order by c.table_name, c.ordinal_position)
              from information_schema.columns c where c.table_schema = 'public')
          || E'\n' ||
             (select string_agg(t.relname || ' ' || k.conname || ' ' || pg_get_constraintdef(k.oid), E'\n' order by t.relname, k.conname)
              from pg_constraint k join pg_class t on t.oid = k.conrelid where k.connamespace = 'public'::regnamespace)
          || E'\n' ||
             (select string_agg(p.proname || ' ' || pg_get_function_identity_arguments(p.oid) || ' ' || case when p.proname = 'sync_batch_unchecked' then 'compared apart' else md5(pg_get_functiondef(p.oid)) end
                                || ' ' || coalesce(p.proacl::text, '-') || ' ' || p.prosecdef::text || ' ' || coalesce(p.proconfig::text, '-') || ' ' || p.proowner::regrole::text || ' ' || p.prorettype::regtype::text,
                                E'\n' order by p.proname, p.oid)
              from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f') as shape,
             (select pg_get_functiondef(p.oid) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'sync_batch_unchecked') as sync`)).rows as Row[])[0] as { shape: string; sync: string }
    let rfBefore = { shape: '', sync: '' }
    // ...taken again just after 0013 (0014, which follows it, adds a table and functions of its own).
    let rfAfter = { shape: '', sync: '' }
    // 0014 adds one table, four functions and a trigger, and must change nothing that was there. Everything there
    // is in the app's tables AND in the file storage (columns, rules, functions with who may run them, policies,
    // indexes, triggers, each table's lock and rights, the buckets), leaving out what 0014 itself adds.
    // (One picture of everything, used for 0014 and again for 0015: `table`, `functions` and `version` are what the
    // migration under test adds itself, and are left out.)
    const everythingBut = async (table: string, functions: string[], version: string): Promise<string> => ((await db.query(`
      select (select string_agg(c.table_schema || '.' || c.table_name || '.' || c.column_name || ' ' || c.data_type || ' ' || c.is_nullable || ' ' || coalesce(c.column_default, '-'), E'\n' order by c.table_schema, c.table_name, c.ordinal_position)
              from information_schema.columns c where c.table_schema in ('public', 'storage') and c.table_name <> $1)
          || E'\n' ||
             (select string_agg(t.relname || ' ' || k.conname || ' ' || pg_get_constraintdef(k.oid), E'\n' order by t.relname, k.conname)
              from pg_constraint k join pg_class t on t.oid = k.conrelid where k.connamespace in ('public'::regnamespace, 'storage'::regnamespace) and t.relname <> $1)
          || E'\n' ||
             (select string_agg(p.pronamespace::regnamespace::text || '.' || p.proname || ' ' || pg_get_function_identity_arguments(p.oid) || ' ' || md5(pg_get_functiondef(p.oid)) || ' ' || coalesce(p.proacl::text, '-')
                                || ' ' || p.prosecdef::text || ' ' || coalesce(p.proconfig::text, '-') || ' ' || p.proowner::regrole::text || ' ' || p.prorettype::regtype::text, E'\n' order by p.proname, p.oid)
              from pg_proc p where p.pronamespace in ('public'::regnamespace, 'storage'::regnamespace) and p.prokind = 'f'
                and p.proname <> all ($2::text[]))
          || E'\n' ||
             (select string_agg(o.schemaname || '.' || o.tablename || ' ' || o.policyname || ' ' || o.permissive || ' ' || o.cmd || ' ' || o.roles::text || ' ' || coalesce(o.qual, '-') || ' ' || coalesce(o.with_check, '-'),
                                E'\n' order by o.schemaname, o.tablename, o.policyname)
              from pg_policies o where o.schemaname in ('public', 'storage') and o.tablename <> $1)
          || E'\n' ||
             (select string_agg(i.indexdef, E'\n' order by i.schemaname, i.indexname) from pg_indexes i where i.schemaname in ('public', 'storage') and i.tablename <> $1)
          || E'\n' ||
             (select string_agg(c.relname || ' ' || pg_get_triggerdef(t.oid) || ' ' || t.tgenabled::text, E'\n' order by c.relname, t.tgname)
              from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
              where not t.tgisinternal and n.nspname in ('public', 'storage') and c.relname <> $1)
          || E'\n' ||
             (select string_agg(n.nspname || '.' || c.relname || ' ' || c.relkind::text || ' ' || c.relrowsecurity::text || ' ' || c.relforcerowsecurity::text || ' ' || c.relowner::regrole::text || ' ' || coalesce(c.relacl::text, '-'),
                                E'\n' order by n.nspname, c.relname)
              from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public', 'storage') and c.relkind in ('r', 'v', 'S') and c.relname <> $1)
          || E'\n' ||
             (select coalesce(string_agg(b.id || ' ' || coalesce(b.name, '-') || ' ' || b.public::text || ' ' || b.file_size_limit::text || ' ' || b.allowed_mime_types::text, E'\n' order by b.id), 'no buckets') from storage.buckets b)
          || E'\n' ||
             (select string_agg(m.version, ' ' order by m.version) from public.schema_migrations m where m.version <> $3) as shape`, [table, functions, version])).rows as Row[])[0].shape
    const mpExisting = (): Promise<string> => everythingBut('my_photos', ['assign_my_photos', 'set_main_my_photo', 'set_my_photo_copy', 'order_my_photos', 'my_photos_left_figure'], '0014_my_photos')
    // 0015 adds one table and NO function, and must change nothing that was there: the same picture of everything
    // (the app's tables and the file storage: columns, rules, every function, policies, indexes, triggers, each
    // table's lock and rights, the buckets), leaving out only the receipts table itself.
    const rcExisting = (): Promise<string> => everythingBut('receipts', [], '0015_receipts')
    let mpExistingBefore = ''
    // ...taken again just after 0014 (0015, which follows it, adds a table of its own).
    let mpExistingAfter = ''
    let rcExistingBefore = ''
    for (const file of FILES) {
      // Sites that already exist when 0005 runs (as in the real database) must get their fee presets.
      if (file.startsWith('0005')) await db.exec(`insert into public.platforms (owner_id, name) values ('${U2}', 'eBay'), ('${U2}', 'Vinted')`)
      if (file.startsWith('0012')) hlExistingBefore = await hlExisting()
      if (file.startsWith('0013')) {
        hlExistingAfter = await hlExisting()
        rfBefore = await rfEverything()
      }
      if (file.startsWith('0014')) {
        rfAfter = await rfEverything()
        mpExistingBefore = await mpExisting()
      }
      if (file.startsWith('0015')) {
        mpExistingAfter = await mpExisting()
        rcExistingBefore = await rcExisting()
      }
      await db.exec(readFileSync(MIGRATIONS + file, 'utf8'))
    }
    const rcExistingAfter = await rcExisting()
    const presets = (await db.query(`select name, fee_bp, fee_fixed_cents, fee_on_tax from public.platforms order by name`)).rows as Row[]

    const failures: string[] = []
    const ok = (name: string, cond: boolean, extra = '') => {
      if (!cond) failures.push(`${name} ${extra}`.trim())
    }
    const as = async (uid: string, role = 'authenticated') => {
      await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${uid}', false); set role ${role};`)
    }
    const q = async (sql: string, params?: unknown[]): Promise<Row[]> => (await db.query(sql, params)).rows as Row[]
    const save = async (payload: Row): Promise<string> => (await q('select public.save_listing($1::jsonb) as id', [JSON.stringify(payload)]))[0].id
    const raises = async (name: string, fn: () => Promise<unknown>, pattern: RegExp) => {
      try {
        await fn()
        ok(name, false, '(no error raised)')
      } catch (e) {
        ok(name, pattern.test((e as Error).message), `got: ${(e as Error).message}`)
      }
    }
    const listing = async (id: string): Promise<Row> => (await q('select * from public.listings where id = $1', [id]))[0]
    const figs = async (id: string) => (await q('select figure_id, position from public.listing_figures where listing_id = $1 order by position', [id])).map((r) => r.figure_id)
    const cps = async (id: string) => (await q('select copy_id from public.listing_copies where listing_id = $1 order by copy_id', [id])).map((r) => r.copy_id).sort()

    // --- data as user 1
    await as(U1)
    const one = async (sql: string, p?: unknown[]): Promise<string> => (await q(sql, p))[0].id
    const brand = await one(`insert into public.brands (name) values ('Thrilljoy') returning id`)
    const ebay = await one(`insert into public.platforms (name) values ('eBay') returning id`)
    const vinted = await one(`insert into public.platforms (name) values ('Vinted') returning id`)
    const rel = await one(`insert into public.releases (brand_id, name) values ($1, 'Harry Potter') returning id`, [brand])
    const hero = await one(`insert into public.figures (release_id, name, variant) values ($1, 'Bellatrix', 'Hero') returning id`, [rel])
    const chase = await one(`insert into public.figures (release_id, name, variant) values ($1, 'Draco', 'Chase') returning id`, [rel])
    const copy = async (fig: string) => one(`insert into public.copies (release_id, figure_id, bucket, status) values ($1, $2, 'for_sale', 'in_hand') returning id`, [rel, fig])
    const h1 = await copy(hero), h2 = await copy(hero), c1 = await copy(chase), c2 = await copy(chase)
    const sealed = await one(`insert into public.copies (release_id, figure_id, bucket, status) values ($1, null, 'for_sale', 'in_hand') returning id`, [rel])

    const NEW = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    const base = { new_id: NEW, code: 'L-001', platform_id: ebay, status: 'live', title: 'Draco', price_cents: 2500, floor_cents: null, quantity: 1,
      external_id: '123', url: null, listed_on: '2026-11-08', ended_on: null, reminder_on: null, reminder_note: null, note: null, needs_review: true,
      figure_ids: [chase], copy_ids: [] }

    // 1. create
    const id = await save(base)
    ok('create returns the new id', id === NEW, id)
    let l = await listing(id)
    ok('create stores fields', l.price_cents === 2500 && l.status === 'live' && l.needs_review === true && l.code === 'L-001' && l.owner_id === U1 && l.floor_cents === null)
    ok('create stores figures', JSON.stringify(await figs(id)) === JSON.stringify([chase]))

    // 2. a retry with the same new_id makes no second listing, and a correction made before the retry is kept
    const again = await save({ ...base, code: 'L-002', price_cents: 9999, copy_ids: [c1] })
    ok('retry returns same id', again === NEW)
    ok('retry made no second listing', (await q('select count(*)::int n from public.listings'))[0].n === 1)
    ok('retry stores what was sent, keeps the code', (await listing(id)).price_cents === 9999 && (await listing(id)).code === 'L-001')
    ok('retry stores the copies sent', JSON.stringify(await cps(id)) === JSON.stringify([c1]))
    await raises('retry cannot turn a saved live listing into a draft', () => save({ ...base, status: 'draft' }), /cannot go back to a draft/)
    await save({ ...base })
    ok('identical retry leaves it as first saved', (await listing(id)).price_cents === 2500 && (await cps(id)).length === 0)

    // 3. partial update leaves everything else alone
    const before = await listing(id)
    await save({ id, price_cents: 2000 })
    l = await listing(id)
    ok('partial: price changed', l.price_cents === 2000)
    ok('partial: other fields untouched', l.title === 'Draco' && l.external_id === '123' && l.needs_review === true && String(l.listed_on) === String(before.listed_on) && l.status === 'live' && l.quantity === 1 && l.platform_id === ebay)
    ok('partial: figures untouched', JSON.stringify(await figs(id)) === JSON.stringify([chase]))
    ok('partial: updated_at bumped', new Date(l.updated_at) >= new Date(before.updated_at))

    await save({ id, needs_review: false })
    ok('needs_review only', (await listing(id)).needs_review === false && (await listing(id)).price_cents === 2000)
    await save({ id, title: null, note: '' , price_cents: null })
    l = await listing(id)
    ok('clearing fields gives null, never zero', l.title === null && l.note === null && l.price_cents === null)
    await save({ id, price_cents: 0 })
    ok('zero price stays zero', (await listing(id)).price_cents === 0)
    await save({ id, price_cents: 2500, title: 'Draco' })

    // 4. copies: replace, add, duplicates
    await save({ id, copy_ids: [c1, c1] })
    ok('copy_ids replace (dupes ok)', JSON.stringify(await cps(id)) === JSON.stringify([c1]))
    await save({ id, add_copy_ids: [c1] })
    ok('add_copy_ids is idempotent', JSON.stringify(await cps(id)) === JSON.stringify([c1]))
    await raises('more copies than quantity (add)', () => save({ id, add_copy_ids: [c2] }), /More copies are chosen/)
    ok('failed save changed nothing', JSON.stringify(await cps(id)) === JSON.stringify([c1]))
    await raises('more copies than quantity (replace)', () => save({ id, copy_ids: [c1, c2] }), /More copies are chosen/)
    await save({ id, quantity: 2, copy_ids: [c1, c2] })
    ok('two copies at quantity 2', JSON.stringify(await cps(id)) === JSON.stringify([c1, c2].sort()))
    await raises('lowering quantity below attached copies', () => save({ id, quantity: 1 }), /More copies are chosen/)
    ok('quantity unchanged after refusal', (await listing(id)).quantity === 2)
    await raises('copy of another figure', () => save({ id, add_copy_ids: [h1] }), /not a copy of a figure on this listing/)
    await raises('sealed box (no figure)', () => save({ id, add_copy_ids: [sealed] }), /not a copy of a figure on this listing/)
    await raises('copy that does not exist', () => save({ id, add_copy_ids: ['99999999-9999-4999-8999-999999999999'] }), /not a copy of a figure on this listing/)
    await save({ id, copy_ids: [] })
    ok('copy_ids [] clears', (await cps(id)).length === 0)
    await save({ id, quantity: 1 })

    // 5. figures: set, order, pruning copies of a removed figure
    await save({ id, figure_ids: [hero, chase, hero], copy_ids: [h1, c1] })
    ok('set of two figures in order, dupes ignored', JSON.stringify(await figs(id)) === JSON.stringify([hero, chase]))
    ok('one copy per figure allowed at quantity 1', (await cps(id)).length === 2)
    await save({ id, figure_ids: [chase] })
    ok('removing a figure takes its attached copy off', JSON.stringify(await cps(id)) === JSON.stringify([c1]))
    await raises('no figures', () => save({ id, figure_ids: [] }), /at least one figure/)
    await raises('unknown figure', () => save({ id, figure_ids: ['99999999-9999-4999-8999-999999999999'] }), /no longer exists/)
    ok('figures intact after refusals', JSON.stringify(await figs(id)) === JSON.stringify([chase]))
    await raises('quantity 0', () => save({ id, quantity: 0 }), /quantity of 1 or more/)
    await raises('bad status', () => save({ id, status: 'paused' }), /unknown status/)
    await raises('null platform', () => save({ id, platform_id: null }), /which site/)
    await raises('unknown listing', () => save({ id: '99999999-9999-4999-8999-999999999999', price_cents: 1 }), /no longer exists/)
    await raises('negative price refused by the table rule', () => save({ id, price_cents: -5 }), /price_cents|check/)

    // 6. status rules, ending, drafts
    await raises('live cannot go back to draft', () => save({ id, status: 'draft' }), /cannot go back to a draft/)
    await save({ id, status: 'ended', ended_on: '2026-11-27' })
    l = await listing(id)
    ok('ended with date', l.status === 'ended' && l.ended_on !== null)
    await raises('ended cannot become draft', () => save({ id, status: 'draft' }), /cannot go back to a draft/)
    await save({ id, status: 'live', ended_on: null })
    ok('live again', (await listing(id)).status === 'live' && (await listing(id)).ended_on === null)
    await raises('live listing cannot be deleted', () => q('select public.delete_draft_listing($1)', [id]), /Only a draft can be removed/)

    const D = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
    await save({ ...base, new_id: D, code: 'L-002', status: 'draft', listed_on: null, figure_ids: [hero, chase], copy_ids: [h2] })
    ok('draft created with copy', (await cps(D)).length === 1 && (await listing(D)).listed_on === null)
    await save({ id: D, status: 'draft', note: 'still a draft' })
    ok('draft can stay a draft', (await listing(D)).status === 'draft')
    await q('select public.delete_draft_listing($1)', [D])
    ok('draft deleted with its rows', (await listing(D)) === undefined && (await figs(D)).length === 0 && (await cps(D)).length === 0)
    await q('select public.delete_draft_listing($1)', [D])
    ok('removing a draft that is already gone is not an error', true)
    await raises('new listing needs figures', () => save({ ...base, new_id: D, code: 'L-003', figure_ids: [] }), /at least one figure/)
    await raises('new listing needs a site', () => save({ ...base, new_id: D, code: 'L-003', platform_id: '' }), /which site/)
    await raises('new listing needs a status', () => save({ ...base, new_id: D, code: 'L-003', status: undefined }), /unknown status/)
    ok('refused creates left nothing', (await q('select count(*)::int n from public.listings'))[0].n === 1)
    await raises('duplicate code is refused as 23505', () => save({ ...base, new_id: D, code: 'L-001' }), /duplicate key|unique/)
    const noId = await save({ ...base, new_id: undefined, code: 'L-004' })
    ok('create without new_id still works', typeof noId === 'string' && noId.length === 36)

    // 7. the same copy on two listings is allowed
    await save({ id, copy_ids: [c1] })
    await save({ id: noId, platform_id: vinted, add_copy_ids: [c1] })
    ok('same copy on two listings', (await cps(noId)).includes(c1) && (await cps(id)).includes(c1))

    // 8. another signed-in user sees and changes nothing
    await as(U2)
    ok('other user sees no listings', (await q('select count(*)::int n from public.listings'))[0].n === 0)
    await raises('other user cannot update', () => save({ id, price_cents: 1 }), /no longer exists/)
    await q('select public.delete_draft_listing($1)', [id])
    await raises('other user cannot use my figures', () => save({ ...base, new_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', code: 'L-900' }), /no longer exists|violates|row-level|foreign key/)
    await raises('other user retrying my new_id cannot adopt my listing', () => save({ ...base }), /no longer exists|duplicate|violates|row-level/)

    // 9. not signed in
    await as('', 'anon')
    await raises('anon cannot call save_listing', () => save({ id, price_cents: 1 }), /permission denied/)
    await raises('anon cannot call delete_draft_listing', () => q('select public.delete_draft_listing($1)', [id]), /permission denied/)
    await raises('anon cannot read listings', () => q('select * from public.listings'), /permission denied/)
    await as('', 'authenticated')
    await raises('signed-in role with no user id', () => save({ id, price_cents: 1 }), /Not signed in/)

    await as(U1)
    ok('my listing unharmed at the end (another user\'s delete did nothing)', (await listing(id)).price_cents === 2500 && (await figs(id)).length === 1)
    await db.exec('reset role')
    const mig = await q(`select version from public.schema_migrations order by version`)
    ok('migration recorded', mig.some((r) => r.version === '0004_listing_saving'))
    const acl = await q(`select p.proname, has_function_privilege('anon', p.oid, 'execute') anon, has_function_privilege('authenticated', p.oid, 'execute') auth, p.prosecdef from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('save_listing','delete_draft_listing')`)
    ok('function grants', acl.length === 2 && acl.every((r) => r.anon === false && r.auth === true && r.prosecdef === false), JSON.stringify(acl))

    // ===================================================================================
    // Stage 6: sales, refunds, take-down tasks (0005)
    // ===================================================================================
    await as(U1)
    const sell = async (payload: Row): Promise<string> => (await q('select public.record_sale($1::jsonb) as id', [JSON.stringify(payload)]))[0].id
    const change = async (payload: Row): Promise<string> => (await q('select public.update_sale($1::jsonb) as id', [JSON.stringify(payload)]))[0].id
    const sale = async (sid: string): Promise<Row> => (await q('select * from public.sales where id = $1', [sid]))[0]
    const copyStatus = async (cid: string): Promise<string> => (await q('select status from public.copies where id = $1', [cid]))[0].status
    const openTasks = async () => q('select * from public.tasks where done_at is null order by created_at, id')

    const presetOf = (name: string) => presets.find((row) => row.name === name)!
    ok('eBay got its fee preset', presetOf('eBay').fee_bp === 1360 && presetOf('eBay').fee_fixed_cents === 40 && presetOf('eBay').fee_on_tax === true, JSON.stringify(presets))
    ok('Vinted has no fee', presetOf('Vinted').fee_bp === 0 && presetOf('Vinted').fee_fixed_cents === 0 && presetOf('Vinted').fee_on_tax === false)
    ok('a site added later starts with no fee', (await q(`select fee_bp from public.platforms where id = $1`, [ebay]))[0].fee_bp === 0)
    await q(`insert into public.settings (tax_rate_bp) values (750)`)
    ok('settings row', (await q('select * from public.settings'))[0].stale_listing_days === 30)
    await q(`update public.settings set stale_listing_days = 45`)
    await raises('settings cannot be deleted', () => q('delete from public.settings'), /permission denied/)

    // A fresh figure with four copies; an eBay listing for 3 and a Vinted listing sharing one exact copy.
    const fig = await one(`insert into public.figures (release_id, name, variant) values ($1, 'Kubo', 'Hero') returning id`, [rel])
    const k1 = await copy(fig), k2 = await copy(fig), k3 = await copy(fig), k4 = await copy(fig)
    const LE = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
    const LV = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
    const LO = 'ffffffff-ffff-4fff-8fff-ffffffffffff'
    await save({ ...base, new_id: LE, code: 'L-100', platform_id: ebay, quantity: 3, figure_ids: [fig], copy_ids: [k1], external_id: '999', needs_review: false })
    await save({ ...base, new_id: LV, code: 'L-101', platform_id: vinted, quantity: 1, figure_ids: [fig], copy_ids: [k1], needs_review: false })
    await save({ ...base, new_id: LO, code: 'L-102', platform_id: vinted, quantity: 1, figure_ids: [fig], copy_ids: [], needs_review: false })

    const S1 = '10000000-0000-4000-8000-000000000001'
    const sale1 = { new_id: S1, code: 'S-018', platform_id: ebay, listing_id: LE, sold_on: '2026-11-27', today: '2026-11-27', sale_price_cents: 2500, shipping_charged_cents: 600,
      platform_fee_cents: 494, label_cost_cents: 600, other_cost_cents: null, buyer: 'someone', order_number: '12-345', status: 'to_ship', note: null, copy_ids: [k1], take_down_listing_ids: [LO] }
    ok('record_sale returns the id', (await sell(sale1)) === S1)
    let s1 = await sale(S1)
    ok('sale stored', s1.sale_price_cents === 2500 && s1.platform_fee_cents === 494 && s1.status === 'to_ship' && s1.listing_id === LE && s1.code === 'S-018' && s1.other_cost_cents === null)
    ok('sale takes the listing number from the listing', s1.external_id === '999')
    ok('copy marked sold', (await copyStatus(k1)) === 'sold')
    ok('listing quantity reduced by one', (await listing(LE)).quantity === 2 && (await listing(LE)).status === 'live')
    ok('sold copy came off the listing it sold from', (await cps(LE)).length === 0)
    let tasks = await openTasks()
    ok('take-down task for the listing sharing the exact copy', tasks.some((t) => t.listing_id === LV && t.copy_id === k1 && t.sale_id === S1))
    ok('take-down task for the listing the app named', tasks.some((t) => t.listing_id === LO && t.copy_id === null))
    ok('exactly two tasks', tasks.length === 2, String(tasks.length))

    // A retry with the same new_id records nothing twice, and keeps a correction.
    ok('retry returns the same sale', (await sell({ ...sale1, sale_price_cents: 2600, code: 'S-019' })) === S1)
    s1 = await sale(S1)
    ok('retry kept the correction, no second sale', s1.sale_price_cents === 2600 && s1.code === 'S-018' && (await q('select count(*)::int n from public.sales'))[0].n === 1)
    ok('retry did not reduce the listing again', (await listing(LE)).quantity === 2)
    ok('retry made no more tasks', (await openTasks()).length === 2)
    await raises('retry with other copies is refused', () => sell({ ...sale1, copy_ids: [k2] }), /already saved with different copies/)

    await raises('a sold copy cannot be sold again', () => sell({ ...sale1, new_id: '10000000-0000-4000-8000-000000000002', code: 'S-019' }), /no longer in stock/)
    await raises('a sale needs a copy', () => sell({ ...sale1, new_id: '10000000-0000-4000-8000-000000000002', code: 'S-019', copy_ids: [] }), /Choose the copy/)
    await raises('a sale needs a price', () => sell({ ...sale1, new_id: '10000000-0000-4000-8000-000000000002', code: 'S-019', copy_ids: [k2], sale_price_cents: null }), /needs a sale price/)
    await raises('a sale needs a site', () => sell({ ...sale1, new_id: '10000000-0000-4000-8000-000000000002', code: 'S-019', copy_ids: [k2], platform_id: null }), /which site/)
    await raises('copy must belong to the listing', () => sell({ ...sale1, new_id: '10000000-0000-4000-8000-000000000002', code: 'S-019', copy_ids: [h1] }), /not a copy of a figure on that listing/)
    await raises('cannot record a refunded sale directly', () => sell({ ...sale1, new_id: '10000000-0000-4000-8000-000000000002', code: 'S-019', copy_ids: [k2], status: 'refunded' }), /unknown status/)
    ok('refused sales changed nothing', (await copyStatus(k2)) === 'in_hand' && (await listing(LE)).quantity === 2 && (await q('select count(*)::int n from public.sales'))[0].n === 1)

    // Editing: only what is sent changes; shipping it moves the copy on.
    await change({ id: S1, label_cost_cents: 650 })
    s1 = await sale(S1)
    ok('update_sale changes one field only', s1.label_cost_cents === 650 && s1.sale_price_cents === 2600 && s1.buyer === 'someone')
    await change({ id: S1, status: 'shipped' })
    ok('shipped sale, shipped copy', (await sale(S1)).status === 'shipped' && (await copyStatus(k1)) === 'shipped')
    await change({ id: S1, status: 'to_ship' })
    ok('back to waiting to ship', (await copyStatus(k1)) === 'sold')
    await raises('refund is not a plain status change', () => change({ id: S1, status: 'refunded' }), /Refund button/)
    await raises('a sale keeps a price', () => change({ id: S1, sale_price_cents: null }), /needs a sale price/)
    await raises('negative fee refused', () => change({ id: S1, platform_fee_cents: -1 }), /check|platform_fee/)
    await change({ id: S1, platform_fee_cents: null })
    ok('a fee can be cleared to unknown', (await sale(S1)).platform_fee_cents === null)

    // Tasks: "I took it down" ends the listing; "it stays up for another copy" removes the sold copy.
    tasks = await openTasks()
    const tv = tasks.find((t) => t.listing_id === LV)!
    const to = tasks.find((t) => t.listing_id === LO)!
    await q('select public.finish_task($1, $2, $3)', [tv.id, 'kept', '2026-11-28'])
    ok('kept: listing still live, sold copy off it', (await listing(LV)).status === 'live' && (await cps(LV)).length === 0)
    await q('select public.finish_task($1, $2, $3)', [to.id, 'ended', '2026-11-28'])
    ok('ended: listing ended with the date', (await listing(LO)).status === 'ended' && String((await listing(LO)).ended_on).includes('2026') )
    await q('select public.finish_task($1, $2, $3)', [to.id, 'kept', '2026-11-29'])
    ok('finishing twice changes nothing', (await q('select done_how from public.tasks where id = $1', [to.id]))[0].done_how === 'ended')
    ok('no open tasks left', (await openTasks()).length === 0)
    await raises('unknown way to finish', () => q('select public.finish_task($1, $2, $3)', [tv.id, 'deleted', null]), /expected shape/)
    await raises('tasks cannot be deleted', () => q('delete from public.tasks'), /permission denied/)

    // Selling the rest closes the listing; a sale with no listing works too.
    const S2 = '10000000-0000-4000-8000-000000000002'
    await sell({ ...sale1, new_id: S2, code: 'S-019', copy_ids: [k2, k3], take_down_listing_ids: [], status: 'shipped', sold_on: null })
    ok('two units sold at once close a quantity-2 listing', (await listing(LE)).status === 'sold' && (await listing(LE)).quantity === 2)
    ok('closed listing dated from "today" when the sale has no date', String((await listing(LE)).ended_on).includes('2026'))
    ok('copies sold as shipped', (await copyStatus(k2)) === 'shipped' && (await copyStatus(k3)) === 'shipped')
    ok('still one open task at most per listing: LV not asked again without reason', (await openTasks()).length === 0)
    const S3 = '10000000-0000-4000-8000-000000000003'
    await sell({ new_id: S3, code: 'S-020', platform_id: vinted, listing_id: null, sold_on: '2026-11-27', sale_price_cents: 1000, status: 'complete', copy_ids: [k4] })
    ok('sale without a listing', (await sale(S3)).listing_id === null && (await copyStatus(k4)) === 'shipped' && (await sale(S3)).platform_fee_cents === null)

    // A listing that names its exact copies: pulling a different copy is refused, nothing changes.
    const n1 = await copy(fig), n2 = await copy(fig), n3 = await copy(fig)
    const LN = 'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd'
    await save({ ...base, new_id: LN, code: 'L-104', platform_id: ebay, quantity: 2, figure_ids: [fig], copy_ids: [n1, n2], needs_review: false })
    await raises('pulling an un-named copy from a listing that names all its copies', () => sell({ ...sale1, new_id: '10000000-0000-4000-8000-00000000000a', code: 'S-030', listing_id: LN, copy_ids: [n3], take_down_listing_ids: [] }), /names its exact copies/)
    ok('refused sale left the copy, listing and its copies alone', (await copyStatus(n3)) === 'in_hand' && (await listing(LN)).quantity === 2 && (await cps(LN)).length === 2)
    const SN = '10000000-0000-4000-8000-00000000000b'
    await sell({ ...sale1, new_id: SN, code: 'S-030', listing_id: LN, copy_ids: [n1], take_down_listing_ids: [LV] })
    ok('selling a named copy is fine', (await listing(LN)).quantity === 1 && JSON.stringify(await cps(LN)) === JSON.stringify([n2]))
    ok('it made a take-down task for the listing the app named', (await openTasks()).some((t) => t.listing_id === LV && t.sale_id === SN))
    // Refunding that sale ticks its task off: the copy is back, so nothing needs to come down.
    await q('select public.refund_sale($1)', [SN])
    ok('refund closes the tasks the sale caused', (await openTasks()).length === 0 && (await listing(LV)).status === 'live')
    ok('refund does not reopen the listing it sold from', (await listing(LN)).quantity === 1 && (await copyStatus(n1)) === 'in_hand')

    // "It stays up" on a task whose listing has since closed leaves that listing's copies as history.
    await save({ id: LV, copy_ids: [n2] })
    const SK = '10000000-0000-4000-8000-00000000000c'
    await sell({ ...sale1, new_id: SK, code: 'S-031', listing_id: LN, copy_ids: [n2], take_down_listing_ids: [] })
    const tk = (await openTasks()).find((t) => t.listing_id === LV)!
    ok('same copy on another listing made a task', tk !== undefined && tk.copy_id === n2)
    await save({ id: LV, status: 'ended', ended_on: '2026-11-28' })
    await q('select public.finish_task($1, $2, $3)', [tk.id, 'kept', '2026-11-28'])
    ok('kept on a closed listing keeps its copy as history', JSON.stringify(await cps(LV)) === JSON.stringify([n2]) && (await openTasks()).length === 0)

    // A named copy that was sold some other way does not block a sale from that listing.
    const m1 = await copy(fig), m2 = await copy(fig), m3 = await copy(fig), m4 = await copy(fig)
    const LM = 'efefefef-efef-4fef-8fef-efefefefefef'
    await save({ ...base, new_id: LM, code: 'L-105', platform_id: ebay, quantity: 2, figure_ids: [fig], copy_ids: [m1, m2], needs_review: false })
    await sell({ new_id: '10000000-0000-4000-8000-00000000000d', code: 'S-032', platform_id: vinted, listing_id: null, sale_price_cents: 1000, copy_ids: [m1, m2] })
    await sell({ ...sale1, new_id: '10000000-0000-4000-8000-00000000000e', code: 'S-033', listing_id: LM, copy_ids: [m3], take_down_listing_ids: [] })
    ok('sale from a listing whose named copies were sold elsewhere goes through', (await copyStatus(m3)) === 'sold' && (await listing(LM)).quantity === 1 && (await cps(LM)).length === 0)
    for (const t of await openTasks()) await q('select public.finish_task($1, $2, $3)', [t.id, 'done', null])

    // Two sales need the same listing down; refunding the first must not lose the reminder.
    const LT = 'fafafafa-fafa-4afa-8afa-fafafafafafa'
    await save({ ...base, new_id: LT, code: 'L-106', platform_id: vinted, quantity: 1, figure_ids: [fig], copy_ids: [], needs_review: false })
    const SX = '10000000-0000-4000-8000-0000000000a1'
    const SY = '10000000-0000-4000-8000-0000000000a2'
    await sell({ new_id: SX, code: 'S-034', platform_id: ebay, listing_id: null, sale_price_cents: 1000, copy_ids: [m4], take_down_listing_ids: [LT] })
    await sell({ new_id: SY, code: 'S-035', platform_id: ebay, listing_id: null, sale_price_cents: 1000, copy_ids: [n3], take_down_listing_ids: [LT] })
    ok('one open task for the listing, from the first sale', (await openTasks()).filter((t) => t.listing_id === LT).length === 1 && (await openTasks())[0].sale_id === SX)
    await q('select public.refund_sale($1)', [SX])
    ok('refunding the first sale hands the task to the second', (await openTasks()).filter((t) => t.listing_id === LT && t.sale_id === SY).length === 1)
    await q('select public.refund_sale($1)', [SY])
    ok('refunding the second sale then closes it', (await openTasks()).length === 0)
    await save({ id: LT, status: 'ended', ended_on: '2026-11-28' })

    // Refund: the copy comes back, the sale stays as history, and the copy can be sold again.
    await q('select public.refund_sale($1)', [S3])
    ok('refund puts the copy back', (await sale(S3)).status === 'refunded' && (await copyStatus(k4)) === 'in_hand')
    await q('select public.refund_sale($1)', [S3])
    ok('refunding twice is harmless', (await sale(S3)).status === 'refunded')
    await raises('a refunded sale stays refunded', () => change({ id: S3, status: 'complete' }), /stays refunded/)
    await change({ id: S3, note: 'buyer changed their mind' })
    ok('a refunded sale can still take a note', (await sale(S3)).note === 'buyer changed their mind')
    const S4 = '10000000-0000-4000-8000-000000000004'
    await sell({ new_id: S4, code: 'S-021', platform_id: vinted, listing_id: null, sale_price_cents: 1200, copy_ids: [k4] })
    ok('a refunded copy can be sold again', (await copyStatus(k4)) === 'sold')
    await q('select public.refund_sale($1)', [S3])
    ok('the old refund does not pull back a copy sold again', (await copyStatus(k4)) === 'sold')
    await raises('sales cannot be deleted', () => q('delete from public.sales where id = $1', [S4]), /permission denied/)

    // A set: one sale of one copy of each figure takes one unit off the set listing.
    const LS = 'abababab-abab-4bab-8bab-abababababab'
    await save({ ...base, new_id: LS, code: 'L-103', platform_id: ebay, quantity: 2, figure_ids: [hero, chase], copy_ids: [], needs_review: false })
    const S5 = '10000000-0000-4000-8000-000000000005'
    await sell({ new_id: S5, code: 'S-022', platform_id: ebay, listing_id: LS, sale_price_cents: 9000, copy_ids: [h1, c2] })
    ok('a set sale takes one unit', (await listing(LS)).quantity === 1 && (await listing(LS)).status === 'live')

    // Another signed-in user, and a visitor.
    await as(U2)
    ok('other user sees no sales, tasks or settings', (await q('select (select count(*) from public.sales) + (select count(*) from public.tasks) + (select count(*) from public.settings) as n'))[0].n == 0)
    await raises('other user cannot change my sale', () => change({ id: S1, sale_price_cents: 1 }), /no longer exists/)
    await raises('other user cannot refund my sale', () => q('select public.refund_sale($1)', [S1]), /no longer exists/)
    await raises('other user cannot sell my copy', () => sell({ new_id: '10000000-0000-4000-8000-000000000009', code: 'S-900', platform_id: ebay, sale_price_cents: 1, copy_ids: [h2] }), /no longer in stock/)
    await raises('other user cannot finish my task', () => q('select public.finish_task($1, $2, $3)', [tv.id, 'done', null]), /no longer exists/)
    await as('', 'anon')
    for (const [name, call] of [
      ['record_sale', `select public.record_sale('{}'::jsonb)`],
      ['update_sale', `select public.update_sale('{}'::jsonb)`],
      ['refund_sale', `select public.refund_sale('${S1}')`],
      ['finish_task', `select public.finish_task('${tv.id}', 'done', null)`],
      ['tasks', 'select * from public.tasks'],
      ['settings', 'select * from public.settings'],
    ]) {
      await raises(`anon cannot use ${name}`, () => q(call), /permission denied/)
    }
    await as(U1)
    ok('my first sale is as I left it', (await sale(S1)).sale_price_cents === 2600 && (await sale(S1)).status === 'to_ship')
    await db.exec('reset role')
    const locks = await q(`select c.relname, c.relrowsecurity as rls, (select count(*)::int from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) as policies,
      has_table_privilege('anon', c.oid, 'select') as anon_read, has_table_privilege('authenticated', c.oid, 'delete') as auth_delete, has_table_privilege('authenticated', c.oid, 'truncate') as auth_truncate
      from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname in ('tasks', 'settings')`)
    ok('new tables are locked', locks.length === 2 && locks.every((r) => r.rls === true && r.policies === 1 && r.anon_read === false && r.auth_delete === false && r.auth_truncate === false), JSON.stringify(locks))
    const acl5 = await q(`select p.proname, has_function_privilege('anon', p.oid, 'execute') anon, has_function_privilege('authenticated', p.oid, 'execute') auth, p.prosecdef from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('record_sale','update_sale','refund_sale','finish_task')`)
    ok('new function grants', acl5.length === 4 && acl5.every((r) => r.anon === false && r.auth === true && r.prosecdef === false), JSON.stringify(acl5))

    // ===================================================================================
    // Pictures (0008): rows are the owner's only, one main picture per figure, files only in the owner's folder
    // ===================================================================================
    await as(U1)
    const pic = async (figure: string, name: string, main = false): Promise<string> =>
      (await q(`insert into public.photos (figure_id, path, thumb_path, is_main) values ($1, $2, $3, $4) returning id`, [figure, `${U1}/${figure}/${name}.jpg`, `${U1}/${figure}/${name}_t.jpg`, main]))[0].id
    const p1 = await pic(fig, 'a', true)
    const p2 = await pic(fig, 'b')
    await raises('only one main picture per figure', () => q(`update public.photos set is_main = true where id = $1`, [p2]), /photos_one_main_per_figure|duplicate key/)
    await q('select public.set_main_photo($1)', [p2])
    ok('set_main_photo moves the main mark', (await q(`select id from public.photos where is_main`)).map((r) => r.id).join() === p2)
    await q('select public.set_main_photo($1)', [p2])
    ok('setting the same main twice is harmless', (await q(`select count(*)::int n from public.photos where is_main`))[0].n === 1)
    await q(`insert into storage.objects (bucket_id, name) values ('photos', $1)`, [`${U1}/${fig}/a.jpg`])
    await raises('cannot put a file in someone else\'s folder', () => q(`insert into storage.objects (bucket_id, name) values ('photos', $1)`, [`${U2}/${fig}/a.jpg`]), /row-level security/)
    await raises('cannot put a file at the top of the bucket', () => q(`insert into storage.objects (bucket_id, name) values ('photos', 'loose.jpg')`), /row-level security/)
    await as(U2)
    ok('another user sees no pictures and no files', (await q(`select (select count(*) from public.photos) + (select count(*) from storage.objects) as n`))[0].n == 0)
    await raises('another user cannot set my main picture', () => q('select public.set_main_photo($1)', [p1]), /no longer exists/)
    await as('', 'anon')
    await raises('anon cannot read pictures', () => q('select * from public.photos'), /permission denied/)
    await raises('anon cannot call set_main_photo', () => q(`select public.set_main_photo('${p1}')`), /permission denied/)
    await as(U1)
    await q(`delete from public.photos where id = $1`, [p1])
    ok('a picture row can be removed', (await q(`select count(*)::int n from public.photos`))[0].n === 1)
    await db.exec('reset role')
    ok('the bucket is private and takes JPEG only', (await q(`select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'photos'`))[0].public === false)

    // ===================================================================================
    // Purchases and expenses (0009)
    // ===================================================================================
    await as(U1)
    const buy = async (payload: Row): Promise<string> => (await q('select public.save_purchase($1::jsonb) as id', [JSON.stringify(payload)]))[0].id
    const costOf = async (id: string): Promise<number | null> => (await q('select cost_cents from public.copies where id = $1', [id]))[0].cost_cents
    const onPurchase = async (id: string): Promise<string[]> => (await q('select copy_id from public.purchase_copies where purchase_id = $1 order by copy_id', [id])).map((r) => r.copy_id)
    const b1 = await copy(hero), b2 = await copy(hero), b3 = await copy(chase)
    await q('update public.copies set cost_cents = 111 where id = $1', [b3])
    const P1 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1'
    const N1 = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1', N2 = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc2'
    const newCopy = (id: string, cost: number, extra: Row = {}) => ({ id, code: null, release_id: rel, figure_id: hero, bucket: 'for_sale', storage_location_id: null, status: 'in_hand', boxed: true, has_sleeve: null, has_coa: null, in_protector: null, cost_cents: cost, ...extra })
    const first = { new_id: P1, code: 'AP-001', bought_on: '2026-11-20', source: ' Target ', total_cents: 3000, note: '', copies: [{ id: b1, cost_cents: 1000 }, { id: b2, cost_cents: 1000 }], new_copies: [newCopy(N1, 1000, { figure_id: null })] }
    ok('a purchase is created with its id', (await buy(first)) === P1)
    let pr = (await q('select * from public.purchases where id = $1', [P1]))[0]
    ok('purchase fields are stored and trimmed', pr.total_cents === 3000 && pr.source === 'Target' && pr.note === null && pr.code === 'AP-001' && pr.owner_id === U1)
    ok('existing copies join the purchase with their costs', (await costOf(b1)) === 1000 && (await costOf(b2)) === 1000)
    ok('a new copy is created on the purchase (a sealed box here)', (await q('select figure_id, status, bucket, cost_cents, source_note from public.copies where id = $1', [N1]))[0].cost_cents === 1000 && (await onPurchase(P1)).length === 3)

    // A retry of the same save makes nothing twice, and stores what was sent.
    await buy({ ...first, code: 'AP-002', total_cents: 3300, new_copies: [newCopy(N1, 1300, { figure_id: null })] })
    pr = (await q('select * from public.purchases where id = $1', [P1]))[0]
    ok('retry: one purchase, code kept, new values stored', (await q('select count(*)::int n from public.purchases'))[0].n === 1 && pr.code === 'AP-001' && pr.total_cents === 3300)
    ok('retry: the new copy is not made twice and takes the cost sent', (await q('select count(*)::int n from public.copies where id = $1', [N1]))[0].n === 1 && (await costOf(N1)) === 1300 && (await onPurchase(P1)).length === 3)

    // Only what is sent is written.
    await buy({ id: P1, note: 'receipt in the drawer' })
    pr = (await q('select * from public.purchases where id = $1', [P1]))[0]
    ok('partial: note only', pr.note === 'receipt in the drawer' && pr.total_cents === 3300 && pr.source === 'Target' && String(pr.bought_on).includes('2026') && (await onPurchase(P1)).length === 3 && (await costOf(b1)) === 1000)
    await buy({ id: P1, bought_on: null, source: '' })
    pr = (await q('select * from public.purchases where id = $1', [P1]))[0]
    ok('a date and a place can be cleared', pr.bought_on === null && pr.source === null)

    // The copies may add up to less than the total, never more.
    await raises('copies cannot add up to more than the total', () => buy({ id: P1, copies: [{ id: b1, cost_cents: 2000 }, { id: b2, cost_cents: 1000 }, { id: N1, cost_cents: 1300 }] }), /more than the total paid/)
    ok('a refused save changes nothing', (await costOf(b1)) === 1000)
    await raises('the total cannot drop below what the copies add up to', () => buy({ id: P1, total_cents: 3299 }), /more than the total paid/)
    await buy({ id: P1, total_cents: 5000 })
    ok('a total above the copies is allowed (something on the receipt is not a copy)', (await q('select total_cents from public.purchases where id = $1', [P1]))[0].total_cents === 5000)

    // Taking a copy off: its cost goes back to unknown. Adding another: it takes the cost given.
    await buy({ id: P1, remove_copy_ids: [b2], copies: [{ id: b1, cost_cents: 1500 }, { id: b3, cost_cents: 700 }] })
    ok('a copy taken off the purchase has cost unknown again', (await costOf(b2)) === null)
    ok('the copies named take the costs sent; one not named is left alone', (await costOf(b1)) === 1500 && (await costOf(b3)) === 700 && (await costOf(N1)) === 1300 && (await onPurchase(P1)).length === 3)

    // A device with older data names only what it changed: nothing else comes off or changes.
    await buy({ id: P1, copies: [{ id: b3, cost_cents: 800 }] })
    ok('changing one cost leaves the other copies on the purchase', (await onPurchase(P1)).length === 3 && (await costOf(b1)) === 1500 && (await costOf(b3)) === 800)
    await buy({ id: P1, remove_copy_ids: [b2, 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'] })
    ok('taking off a copy that is not on it changes nothing', (await onPurchase(P1)).length === 3 && (await costOf(b2)) === null)
    await raises('taking a copy off cannot be used to break the total', () => buy({ id: P1, remove_copy_ids: [b3], copies: [{ id: b1, cost_cents: 999999 }] }), /more than the total paid/)
    ok('and the refused save took nothing off', (await onPurchase(P1)).length === 3 && (await costOf(b3)) === 800)
    await buy({ id: P1, copies: [{ id: b3, cost_cents: 700 }] })

    // A retry of the first save (same new_id) may change amounts, but may not drop a copy the first save put on it.
    await raises('a retry cannot leave out a copy that was saved', () => buy({ ...first, total_cents: 5000, copies: [{ id: b1, cost_cents: 1500 }], new_copies: [] }), /already saved a moment ago/)
    ok('the refused retry changed nothing', (await onPurchase(P1)).length === 3 && (await costOf(N1)) === 1300)

    // One purchase per copy.
    const P2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2'
    await raises('a copy cannot be on two purchases', () => buy({ new_id: P2, code: 'AP-002', total_cents: 500, copies: [{ id: b1, cost_cents: 500 }] }), /already on another purchase/)
    ok('the refused purchase was not created', (await q('select count(*)::int n from public.purchases'))[0].n === 1)
    await raises('a cost is needed for every copy', () => buy({ new_id: P2, code: 'AP-002', total_cents: 500, copies: [{ id: b2, cost_cents: null }] }), /needs a cost/)
    await raises('a cost cannot be negative', () => buy({ new_id: P2, code: 'AP-002', total_cents: 500, copies: [{ id: b2, cost_cents: -1 }] }), /needs a cost/)
    await raises('a copy cannot be listed twice', () => buy({ new_id: P2, code: 'AP-002', total_cents: 500, copies: [{ id: b2, cost_cents: 1 }, { id: b2, cost_cents: 2 }] }), /twice/)
    await raises('a new purchase needs a total', () => buy({ new_id: P2, code: 'AP-002', copies: [] }), /total paid/)
    await raises('a total must be a whole number of cents', () => buy({ new_id: P2, code: 'AP-002', total_cents: 10.5 }), /total paid/)
    await raises('a missing copy is refused', () => buy({ new_id: P2, code: 'AP-002', total_cents: 500, copies: [{ id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', cost_cents: 1 }] }), /no longer exists/)
    await raises('a new copy must belong to a release', () => buy({ new_id: P2, code: 'AP-002', total_cents: 500, new_copies: [newCopy(N2, 100, { release_id: null })] }), /missing its figure/)
    await raises('a new copy cannot arrive already sold', () => buy({ new_id: P2, code: 'AP-002', total_cents: 500, new_copies: [newCopy(N2, 100, { status: 'sold' })] }), /missing its figure/)
    ok('nothing was left behind by the refused saves', (await q('select count(*)::int n from public.purchases'))[0].n === 1 && (await q('select count(*)::int n from public.copies where id = $1', [N2]))[0].n === 0)

    // A purchase with nothing attached yet, then a zero-cost freebie.
    await buy({ new_id: P2, code: 'AP-002', bought_on: null, source: null, total_cents: 0, note: null, copies: [], new_copies: [] })
    await buy({ id: P2, copies: [{ id: b2, cost_cents: 0 }] })
    ok('a cost of zero is zero, not unknown', (await costOf(b2)) === 0)

    // Removing a copy that is on a purchase takes it off the purchase.
    await buy({ id: P2, new_copies: [newCopy(N2, 0)] })
    await q('delete from public.copies where id = $1', [N2])
    ok('removing a copy takes it off its purchase', (await onPurchase(P2)).join() === b2)

    // Another signed-in user, and a visitor.
    // A copy that cannot join (a link this account cannot see) is refused; it gets no cost and no silent "saved".
    const hidden = await copy(hero)
    await as(U2)
    const theirs = await one(`insert into public.purchases (total_cents) values (5) returning id`)
    await q(`insert into public.purchase_copies (copy_id, purchase_id) values ($1, $2)`, [hidden, theirs])
    await as(U1)
    await raises('a copy that cannot join is refused', () => buy({ id: P2, copies: [{ id: hidden, cost_cents: 0 }] }), /already on another purchase/)
    ok('and its cost is not written', (await costOf(hidden)) === null)
    await raises('a date with a two-digit year is refused', () => buy({ id: P2, bought_on: '0026-11-29' }), /check/)

    await as(U2)
    ok('another user sees only their own purchase', (await q('select count(*)::int n from public.purchases'))[0].n === 1 && (await q('select count(*)::int n from public.expenses'))[0].n === 0)
    await q('delete from public.purchases where id = $1', [theirs])
    ok('another user sees no purchases', (await q('select (select count(*) from public.purchases) + (select count(*) from public.purchase_copies) + (select count(*) from public.expenses) as n'))[0].n == 0)
    await raises('another user cannot change my purchase', () => buy({ id: P1, total_cents: 1 }), /no longer exists/)
    await raises('another user cannot reuse my purchase id', () => buy({ new_id: P1, total_cents: 1 }), /no longer exists|row-level security/)
    await raises('another user cannot put my copy on their purchase', () => buy({ new_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb9', total_cents: 5, copies: [{ id: b1, cost_cents: 5 }] }), /no longer exists/)
    await q('select public.delete_purchase($1)', [P1])
    await as(U1)
    ok('another user removing my purchase does nothing', (await q('select count(*)::int n from public.purchases where id = $1', [P1]))[0].n === 1 && (await costOf(b1)) === 1500)
    await as('', 'anon')
    for (const [name, call] of [
      ['save_purchase', `select public.save_purchase('{}'::jsonb)`],
      ['delete_purchase', `select public.delete_purchase('${P1}')`],
      ['purchases', 'select * from public.purchases'],
      ['purchase_copies', 'select * from public.purchase_copies'],
      ['expenses', 'select * from public.expenses'],
    ]) {
      await raises(`anon cannot use ${name}`, () => q(call), /permission denied/)
    }

    // Removing a purchase: the copies stay, their costs go back to unknown.
    await as(U1)
    await q('select public.delete_purchase($1)', [P1])
    ok('removing a purchase keeps the copies and clears their costs', (await q('select count(*)::int n from public.purchases where id = $1', [P1]))[0].n === 0 && (await costOf(b1)) === null && (await costOf(N1)) === null && (await costOf(b3)) === null && (await q('select count(*)::int n from public.copies where id = any($1::uuid[])', [[b1, N1, b3]]))[0].n === 3)
    ok('the other purchase is untouched', (await costOf(b2)) === 0 && (await onPurchase(P2)).join() === b2)
    await q('select public.delete_purchase($1)', [P1])

    // Expenses are plain rows.
    const e1 = await one(`insert into public.expenses (spent_on, description, amount_cents) values ('2026-11-21', 'Pop protectors x20', 1899) returning id`)
    await q(`update public.expenses set amount_cents = 1999 where id = $1`, [e1])
    await raises('an expense needs a description', () => q(`insert into public.expenses (spent_on, description, amount_cents) values ('2026-11-21', '  ', 5)`), /check/)
    await q(`delete from public.expenses where id = $1`, [e1])
    ok('an expense can be added, changed and removed', (await q('select count(*)::int n from public.expenses'))[0].n === 0)

    await db.exec('reset role')
    const locks9 = await q(`select c.relname, c.relrowsecurity as rls, (select count(*)::int from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) as policies,
      has_table_privilege('anon', c.oid, 'select') as anon_read, has_table_privilege('authenticated', c.oid, 'truncate') as auth_truncate
      from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname in ('purchases', 'purchase_copies', 'expenses')`)
    ok('purchase tables are locked', locks9.length === 3 && locks9.every((r) => r.rls === true && r.policies === 1 && r.anon_read === false && r.auth_truncate === false), JSON.stringify(locks9))
    const acl9 = await q(`select p.proname, has_function_privilege('anon', p.oid, 'execute') anon, has_function_privilege('authenticated', p.oid, 'execute') auth, p.prosecdef from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('save_purchase','delete_purchase')`)
    ok('purchase function grants', acl9.length === 2 && acl9.every((r) => r.anon === false && r.auth === true && r.prosecdef === false), JSON.stringify(acl9))

    // ===================================================================================
    // A sale's price split across its copies by hand (0010)
    // ===================================================================================
    await as(U1)
    const split = async (sid: string, shares: unknown) => q('select public.set_sale_split($1, $2::jsonb)', [sid, JSON.stringify(shares)])
    const sellSplit = async (payload: Row, shares: unknown): Promise<string> =>
      (await q('select public.record_sale_split($1::jsonb, $2::jsonb) as id', [JSON.stringify(payload), JSON.stringify(shares)]))[0].id
    const shareOf = async (sid: string, cid: string): Promise<number | null> => (await q('select price_cents from public.sale_copies where sale_id = $1 and copy_id = $2', [sid, cid]))[0].price_cents
    ok('copies sold before this change have no share (an even split)', (await q('select count(*)::int n from public.sale_copies where price_cents is not null'))[0].n === 0 && (await q('select count(*)::int n from public.sale_copies'))[0].n > 0)
    const salesBefore = (await q('select count(*)::int n from public.sales'))[0].n
    const z1 = await copy(fig), z2 = await copy(fig), z3 = await copy(fig)
    const SB = '10000000-0000-4000-8000-0000000000b1'
    const bundle = { new_id: SB, code: 'AS-050', platform_id: ebay, listing_id: null, sold_on: '2026-11-30', today: '2026-11-30', sale_price_cents: 5000, status: 'to_ship', copy_ids: [z1, z2], take_down_listing_ids: [] }
    await raises('a split that does not add up refuses the whole sale', () => sellSplit(bundle, [{ copy_id: z1, price_cents: 3000 }, { copy_id: z2, price_cents: 1000 }]), /add up to the sale price/)
    ok('the refused sale left nothing behind', (await q('select count(*)::int n from public.sales'))[0].n === salesBefore && (await copyStatus(z1)) === 'in_hand' && (await copyStatus(z2)) === 'in_hand')
    await raises('the split must be a list', () => sellSplit(bundle, null), /expected shape/)
    ok('the refused sale left nothing behind (again)', (await q('select count(*)::int n from public.sales'))[0].n === salesBefore)
    ok('a sale is recorded with its split in one step', (await sellSplit(bundle, [{ copy_id: z1, price_cents: 3500 }, { copy_id: z2, price_cents: 1500 }])) === SB)
    ok('each copy has its share, and is sold', (await shareOf(SB, z1)) === 3500 && (await shareOf(SB, z2)) === 1500 && (await copyStatus(z1)) === 'sold' && (await copyStatus(z2)) === 'sold')
    ok('a retry changes the price and the split together, with no second sale', (await sellSplit({ ...bundle, sale_price_cents: 6000 }, [{ copy_id: z2, price_cents: 2000 }, { copy_id: z1, price_cents: 4000 }])) === SB
      && (await sale(SB)).sale_price_cents === 6000 && (await shareOf(SB, z1)) === 4000 && (await shareOf(SB, z2)) === 2000 && (await q('select count(*)::int n from public.sales'))[0].n === salesBefore + 1)

    // Changing the split of a saved sale.
    await split(SB, [{ copy_id: z1, price_cents: 6000 }, { copy_id: z2, price_cents: 0 }])
    ok('a share of zero is allowed (a freebie in the bundle)', (await shareOf(SB, z1)) === 6000 && (await shareOf(SB, z2)) === 0)
    await raises('the shares must add up to the price', () => split(SB, [{ copy_id: z1, price_cents: 6000 }, { copy_id: z2, price_cents: 1 }]), /add up to the sale price/)
    await raises('every copy needs a share', () => split(SB, [{ copy_id: z1, price_cents: 6000 }]), /each figure on this sale/)
    await raises('a copy cannot be named twice', () => split(SB, [{ copy_id: z1, price_cents: 3000 }, { copy_id: z1, price_cents: 3000 }]), /each figure on this sale/)
    await raises('a copy that is not on the sale is refused', () => split(SB, [{ copy_id: z1, price_cents: 3000 }, { copy_id: z3, price_cents: 3000 }]), /each figure on this sale/)
    await raises('an extra copy is refused', () => split(SB, [{ copy_id: z1, price_cents: 3000 }, { copy_id: z2, price_cents: 3000 }, { copy_id: z3, price_cents: 0 }]), /each figure on this sale/)
    await raises('a negative share is refused', () => split(SB, [{ copy_id: z1, price_cents: 7000 }, { copy_id: z2, price_cents: -1000 }]), /whole number of cents/)
    await raises('a share with a fraction is refused', () => split(SB, [{ copy_id: z1, price_cents: 5999.5 }, { copy_id: z2, price_cents: 0.5 }]), /whole number of cents/)
    await raises('a share typed as text is refused', () => split(SB, [{ copy_id: z1, price_cents: '6000' }, { copy_id: z2, price_cents: 0 }]), /whole number of cents/)
    await raises('a share with no amount is refused', () => split(SB, [{ copy_id: z1 }, { copy_id: z2, price_cents: 6000 }]), /whole number of cents/)
    await raises('a split that is not a list is refused', () => split(SB, { copy_id: z1 }), /expected shape/)
    await raises('a split for a sale that does not exist is refused', () => split('10000000-0000-4000-8000-0000000000b9', []), /no longer exists/)
    await raises('the column itself refuses a negative share', () => q('update public.sale_copies set price_cents = -1 where sale_id = $1', [SB]), /check/)
    ok('the refused changes left the split as it was', (await shareOf(SB, z1)) === 6000 && (await shareOf(SB, z2)) === 0)

    // A later change of price leaves the shares (the app reads them as proportions).
    await change({ id: SB, sale_price_cents: 3000 })
    ok('changing the price keeps the stored shares', (await shareOf(SB, z1)) === 6000 && (await shareOf(SB, z2)) === 0 && (await sale(SB)).sale_price_cents === 3000)
    await split(SB, [{ copy_id: z1, price_cents: 2000 }, { copy_id: z2, price_cents: 1000 }])
    ok('a new split follows the new price', (await shareOf(SB, z1)) === 2000 && (await shareOf(SB, z2)) === 1000)
    await split(SB, [])
    ok('an empty list goes back to an even split', (await shareOf(SB, z1)) === null && (await shareOf(SB, z2)) === null)
    await split(SB, [{ copy_id: z1, price_cents: 2500 }, { copy_id: z2, price_cents: 500 }])

    // A save whose answer was lost, tried again after he went back to an even split: the first try's split is cleared.
    const SR = '10000000-0000-4000-8000-0000000000b4'
    const z4 = await copy(fig), z5 = await copy(fig)
    const retried = { ...bundle, new_id: SR, code: 'AS-052', sale_price_cents: 2000, copy_ids: [z4, z5] }
    await sellSplit(retried, [{ copy_id: z4, price_cents: 1200 }, { copy_id: z5, price_cents: 800 }])
    ok('first try stored its split', (await shareOf(SR, z4)) === 1200 && (await shareOf(SR, z5)) === 800)
    const salesNow = (await q('select count(*)::int n from public.sales'))[0].n
    ok('the retry with an even split returns the same sale', (await sellSplit({ ...retried, sale_price_cents: 2500 }, [])) === SR)
    ok('the retry cleared the split, kept the new price, and made no second sale', (await shareOf(SR, z4)) === null && (await shareOf(SR, z5)) === null && (await sale(SR)).sale_price_cents === 2500 && (await q('select count(*)::int n from public.sales'))[0].n === salesNow)
    // A brand-new bundle saved with an even split stores nothing.
    const SE = '10000000-0000-4000-8000-0000000000b5'
    const z6 = await copy(fig), z7 = await copy(fig)
    ok('a new bundle with an even split is recorded', (await sellSplit({ ...bundle, new_id: SE, code: 'AS-053', copy_ids: [z6, z7] }, [])) === SE)
    ok('and has no shares', (await shareOf(SE, z6)) === null && (await shareOf(SE, z7)) === null && (await copyStatus(z6)) === 'sold')

    // A plain sale still works exactly as before, and has no shares.
    const SP = '10000000-0000-4000-8000-0000000000b2'
    await sell({ ...bundle, new_id: SP, code: 'AS-051', sale_price_cents: 1000, copy_ids: [z3] })
    ok('a sale recorded the old way has no share', (await shareOf(SP, z3)) === null)

    await as(U2)
    await raises('another user cannot split my sale', () => split(SB, []), /no longer exists/)
    await raises('another user cannot record a sale of my copies with a split', () => sellSplit({ ...bundle, new_id: '10000000-0000-4000-8000-0000000000b3', copy_ids: [z1] }, [{ copy_id: z1, price_cents: 5000 }]), /no longer in stock|no longer exists/)
    await as('', 'anon')
    await raises('anon cannot use set_sale_split', () => q(`select public.set_sale_split('${SB}', '[]'::jsonb)`), /permission denied/)
    await raises('anon cannot use record_sale_split', () => q(`select public.record_sale_split('{}'::jsonb, '[]'::jsonb)`), /permission denied/)
    await as(U1)
    ok('my split is as I left it', (await shareOf(SB, z1)) === 2500 && (await shareOf(SB, z2)) === 500)
    await db.exec('reset role')
    const acl10 = await q(`select p.proname, has_function_privilege('anon', p.oid, 'execute') anon, has_function_privilege('authenticated', p.oid, 'execute') auth, p.prosecdef from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('set_sale_split','record_sale_split')`)
    ok('split function grants', acl10.length === 2 && acl10.every((r) => r.anon === false && r.auth === true && r.prosecdef === false), JSON.stringify(acl10))
    ok('sold copies still cannot be deleted by the signed-in role', (await q(`select has_table_privilege('authenticated', 'public.sale_copies', 'delete') as d`))[0].d === false)
    ok('the migration is recorded', (await q(`select count(*)::int n from public.schema_migrations where version = '0010_sale_split'`))[0].n === 1)

    // ===================================================================================
    // Saved listing text, templates, package presets, variants, and storage places (0011)
    // ===================================================================================
    // The starting lists exist for every account.
    const ltSeedPresets = await q(`select owner_id, name, weight_oz, length_in, width_in, height_in, sort_order from public.package_presets order by owner_id, sort_order`)
    const ltSeedVariants = await q(`select owner_id, name, sort_order from public.variants order by owner_id, sort_order`)
    for (const ltUser of [U1, U2]) {
      const ltGotPresets = ltSeedPresets.filter((r) => r.owner_id === ltUser).map((r) => `${r.name}|${r.weight_oz}|${Number(r.length_in)}x${Number(r.width_in)}x${Number(r.height_in)}|${r.sort_order}`).join('; ')
      ok(`starting package presets for ${ltUser}`, ltGotPresets === 'Single Hero|14|9x6x6|1; Single Chase in a protector|24|10x8x6|2; Two-figure set|40|12x10x6|3', ltGotPresets)
      const ltGotVariants = ltSeedVariants.filter((r) => r.owner_id === ltUser).map((r) => `${r.name}|${r.sort_order}`).join('; ')
      ok(`starting variants for ${ltUser}`, ltGotVariants === 'Hero|1; Chase|2; Rare Chase|3', ltGotVariants)
    }
    ok('the starting lists are for those two accounts only', ltSeedPresets.length === 6 && ltSeedVariants.length === 6)
    const ltTheirEbay: string = (await q(`select id from public.platforms where owner_id = $1 and lower(name) = 'ebay'`, [U2]))[0].id
    const ltTheirPreset: string = (await q(`select id from public.package_presets where owner_id = $1 and sort_order = 1`, [U2]))[0].id

    await as(U1)
    const ltSave = async (payload: Row): Promise<string> => (await q('select public.save_listing_text($1::jsonb) as id', [JSON.stringify(payload)]))[0].id
    const ltText = async (tid: string): Promise<Row> => (await q('select * from public.listing_texts where id = $1', [tid]))[0]
    const ltPrices = async (tid: string): Promise<string> =>
      (await q(`select p.name, x.price_cents, x.floor_cents from public.listing_text_prices x join public.platforms p on p.id = x.platform_id where x.listing_text_id = $1 order by lower(p.name)`, [tid]))
        .map((r) => `${r.name}:${r.price_cents}/${r.floor_cents}`).join(' ')
    const ltCount = async (table: string, where = 'true', params?: unknown[]): Promise<number> => (await q(`select count(*)::int n from public.${table} where ${where}`, params))[0].n
    const ltPackage = (r: Row): string => `${r.package_preset_id}|${r.weight_oz}|${r.length_in === null ? null : Number(r.length_in)}|${r.width_in === null ? null : Number(r.width_in)}|${r.height_in === null ? null : Number(r.height_in)}`
    const ltMissing = '99999999-9999-4999-8999-999999999999'
    const [ltHeroBox, ltChaseBox, ltSetBox]: string[] = (await q(`select id from public.package_presets order by sort_order`)).map((r) => r.id)
    const ltMyVariant: string = (await q(`select id from public.variants where name = 'Hero'`))[0].id

    // --- save_listing_text: created on the first save, and never twice for the same figure
    const ltHero = await ltSave({ figure_id: hero, ebay_title: 'PIX! Bellatrix Hero' })
    let ltRow = await ltText(ltHero)
    ok('a saved text is created for a figure', typeof ltHero === 'string' && ltHero.length === 36 && ltRow.figure_id === hero && ltRow.release_id === null && ltRow.owner_id === U1 && ltRow.ebay_title === 'PIX! Bellatrix Hero')
    ok('what was not sent starts blank', ltRow.ebay_description === null && ltRow.vinted_title === null && ltRow.vinted_description === null && ltPackage(ltRow) === 'null|null|null|null|null' && (await ltPrices(ltHero)) === '')
    ok('a second create for the same figure changes the same text', (await ltSave({ figure_id: hero, release_id: null, vinted_title: 'Bellatrix PIX' })) === ltHero && (await ltCount('listing_texts')) === 1)
    ltRow = await ltText(ltHero)
    ok('only what was sent is written', ltRow.ebay_title === 'PIX! Bellatrix Hero' && ltRow.vinted_title === 'Bellatrix PIX')
    ok('a save that names only the figure changes nothing', (await ltSave({ figure_id: hero })) === ltHero && (await ltText(ltHero)).ebay_title === 'PIX! Bellatrix Hero' && (await ltText(ltHero)).vinted_title === 'Bellatrix PIX' && (await ltCount('listing_texts')) === 1)

    const ltHtml = '  <p>Brand new.</p>\n\n<ul>\n\t<li>Sealed</li>\n</ul>\n'
    await ltSave({ figure_id: hero, ebay_description: ltHtml, vinted_description: 'Line one\nLine two' })
    ltRow = await ltText(ltHero)
    ok('text is stored exactly as typed, line breaks included', ltRow.ebay_description === ltHtml && ltRow.vinted_description === 'Line one\nLine two')
    ok('and the titles were left alone', ltRow.ebay_title === 'PIX! Bellatrix Hero' && ltRow.vinted_title === 'Bellatrix PIX')
    ok('a change moves the "last changed" time on', new Date(ltRow.updated_at) >= new Date(ltRow.created_at))

    // Blank text is "not written" (null), never an empty text.
    await ltSave({ figure_id: hero, ebay_title: '   ', vinted_title: '', ebay_description: null, vinted_description: ' \n\t \r\n' })
    ltRow = await ltText(ltHero)
    ok('blank text is stored as nothing', ltRow.ebay_title === null && ltRow.vinted_title === null && ltRow.ebay_description === null && ltRow.vinted_description === null)
    ok('a text with nothing in it stays as a row', (await ltCount('listing_texts')) === 1)
    await ltSave({ figure_id: hero, ebay_title: '  Padded title ', vinted_description: 'Kept' })
    ok('text that is not blank keeps its own spaces', (await ltText(ltHero)).ebay_title === '  Padded title ')

    // An eBay title is at most 80 characters.
    const lt80 = 'x'.repeat(80)
    await ltSave({ figure_id: hero, ebay_title: lt80 })
    ok('an eBay title of exactly 80 characters is saved', (await ltText(ltHero)).ebay_title === lt80)
    await raises('an eBay title of 81 characters is refused', () => ltSave({ figure_id: hero, ebay_title: lt80 + 'y', vinted_title: 'should not be saved' }), /An eBay title can be at most 80 characters\./)
    await raises('spaces at the ends count towards the 80', () => ltSave({ figure_id: hero, ebay_title: lt80 + ' ' }), /at most 80 characters/)
    ltRow = await ltText(ltHero)
    ok('a refused save writes nothing at all', ltRow.ebay_title === lt80 && ltRow.vinted_title === null && ltRow.vinted_description === 'Kept')
    await ltSave({ figure_id: hero, ebay_title: '😀'.repeat(80) })
    ok('characters are counted the way a person counts them', (await ltText(ltHero)).ebay_title === '😀'.repeat(80))
    await raises('81 of those is refused too', () => ltSave({ figure_id: hero, ebay_title: '😀'.repeat(81) }), /at most 80 characters/)
    await raises('the column itself refuses a title over 80', () => q(`update public.listing_texts set ebay_title = repeat('x', 81) where id = $1`, [ltHero]), /check/)
    await ltSave({ figure_id: hero, vinted_title: 'A Vinted title has no limit here: ' + 'y'.repeat(200), ebay_title: 'PIX! Bellatrix Hero' })
    ok('only the eBay title has the limit', (await ltText(ltHero)).vinted_title.length === 234)

    // The shape of what is sent.
    await raises('a text must be text', () => ltSave({ figure_id: hero, ebay_title: 5 }), /expected shape/)
    await raises('a text cannot be a list', () => ltSave({ figure_id: hero, vinted_description: ['a'] }), /expected shape/)
    await raises('a save needs a figure or a release', () => ltSave({ ebay_title: 'x' }), /expected shape/)
    await raises('a save cannot be for a figure and a release', () => ltSave({ figure_id: hero, release_id: rel }), /expected shape/)
    await raises('a target that is not an id is refused', () => ltSave({ figure_id: 'hero' }), /expected shape/)
    await raises('a save that is not an object is refused', () => q(`select public.save_listing_text('[]'::jsonb)`), /expected shape/)
    await raises('a figure that does not exist', () => ltSave({ figure_id: ltMissing, ebay_title: 'x' }), /That figure no longer exists\./)
    await raises('a release that does not exist', () => ltSave({ release_id: ltMissing, ebay_title: 'x' }), /That release no longer exists\./)
    await raises('a release id is not a figure', () => ltSave({ figure_id: rel }), /That figure no longer exists\./)
    ok('the refused saves left nothing behind', (await ltCount('listing_texts')) === 1 && (await ltText(ltHero)).ebay_title === 'PIX! Bellatrix Hero')

    // --- prices: only the sites named, and for each only the amounts sent
    await ltSave({ figure_id: hero, prices: [{ platform_id: ebay, price_cents: 2499, floor_cents: 1800 }, { platform_id: vinted, price_cents: 2000 }] })
    ok('a price and a floor are saved per site', (await ltPrices(ltHero)) === 'eBay:2499/1800 Vinted:2000/null', await ltPrices(ltHero))
    ok('a price row belongs to the signed-in user', (await ltCount('listing_text_prices', 'owner_id = $1', [U1])) === 2)
    await ltSave({ figure_id: hero, prices: [{ platform_id: ebay, floor_cents: 1500 }] })
    ok('a floor alone leaves the price, and the other site, alone', (await ltPrices(ltHero)) === 'eBay:2499/1500 Vinted:2000/null', await ltPrices(ltHero))
    await ltSave({ figure_id: hero, prices: [{ platform_id: ebay, price_cents: null }] })
    ok('a price can be cleared while the floor stays', (await ltPrices(ltHero)) === 'eBay:null/1500 Vinted:2000/null', await ltPrices(ltHero))
    await ltSave({ figure_id: hero, prices: [{ platform_id: ebay }] })
    await ltSave({ figure_id: hero, prices: [] })
    ok('a site named with no amounts, and an empty list, change nothing', (await ltPrices(ltHero)) === 'eBay:null/1500 Vinted:2000/null', await ltPrices(ltHero))
    await ltSave({ figure_id: hero, prices: [{ platform_id: ebay, floor_cents: null }] })
    ok('a site left with no price and no floor has its row removed', (await ltPrices(ltHero)) === 'Vinted:2000/null' && (await ltCount('listing_text_prices')) === 1, await ltPrices(ltHero))
    await ltSave({ figure_id: hero, prices: [{ platform_id: ebay, price_cents: null, floor_cents: null }] })
    ok('a site sent with nothing to keep gets no row', (await ltCount('listing_text_prices')) === 1)
    await ltSave({ figure_id: hero, prices: [{ platform_id: vinted, price_cents: 0 }] })
    ok('a price of zero is zero, not blank', (await ltPrices(ltHero)) === 'Vinted:0/null', await ltPrices(ltHero))
    await ltSave({ figure_id: hero, prices: [{ platform_id: ebay, price_cents: 2499 }, { platform_id: vinted, price_cents: 2000, floor_cents: 2500 }] })
    ok('a row is made again, and a floor above the price is allowed', (await ltPrices(ltHero)) === 'eBay:2499/null Vinted:2000/2500', await ltPrices(ltHero))
    ok('saving prices leaves the text alone', (await ltText(ltHero)).ebay_title === 'PIX! Bellatrix Hero' && (await ltText(ltHero)).vinted_description === 'Kept')

    const ltPricesBefore = await ltPrices(ltHero)
    await raises('a negative price is refused', () => ltSave({ figure_id: hero, prices: [{ platform_id: ebay, price_cents: -1 }] }), /whole number of cents/)
    await raises('a negative floor is refused', () => ltSave({ figure_id: hero, prices: [{ platform_id: ebay, floor_cents: -100 }] }), /whole number of cents/)
    await raises('a price with a fraction of a cent is refused', () => ltSave({ figure_id: hero, prices: [{ platform_id: ebay, price_cents: 10.5 }] }), /whole number of cents/)
    await raises('a price typed as text is refused', () => ltSave({ figure_id: hero, prices: [{ platform_id: ebay, price_cents: '2499' }] }), /whole number of cents/)
    await raises('a site that does not exist', () => ltSave({ figure_id: hero, prices: [{ platform_id: ltMissing, price_cents: 100 }] }), /That selling site no longer exists\./)
    await raises('a site that is someone else\'s', () => ltSave({ figure_id: hero, prices: [{ platform_id: ltTheirEbay, price_cents: 100 }] }), /That selling site no longer exists\./)
    await raises('a site named twice', () => ltSave({ figure_id: hero, prices: [{ platform_id: ebay, price_cents: 1 }, { platform_id: ebay, floor_cents: 1 }] }), /twice/)
    await raises('prices that are not a list', () => ltSave({ figure_id: hero, prices: { platform_id: ebay, price_cents: 1 } }), /expected shape/)
    await raises('a price with no site', () => ltSave({ figure_id: hero, prices: [{ price_cents: 1 }] }), /expected shape/)
    await raises('a price entry that is not an object', () => ltSave({ figure_id: hero, prices: [ebay] }), /expected shape/)
    await raises('a refused price refuses the text sent with it', () => ltSave({ figure_id: hero, vinted_title: 'should not be saved', prices: [{ platform_id: vinted, price_cents: 1 }, { platform_id: ebay, price_cents: -1 }] }), /whole number of cents/)
    ok('the refused saves changed no price and no text', (await ltPrices(ltHero)) === ltPricesBefore && (await ltText(ltHero)).vinted_title !== 'should not be saved')
    await raises('the column itself refuses a negative amount', () => q(`update public.listing_text_prices set floor_cents = -1 where listing_text_id = $1`, [ltHero]), /check/)

    // --- the package: a preset, or a weight and size typed by hand
    await ltSave({ figure_id: hero, package_preset_id: ltHeroBox })
    ok('a preset is chosen', ltPackage(await ltText(ltHero)) === `${ltHeroBox}|null|null|null|null`, ltPackage(await ltText(ltHero)))
    await ltSave({ figure_id: hero, weight_oz: 20, length_in: 9.5, width_in: 6, height_in: 6.25 })
    ok('a weight and size sent on their own leave the preset alone', ltPackage(await ltText(ltHero)) === `${ltHeroBox}|20|9.5|6|6.25`, ltPackage(await ltText(ltHero)))
    await ltSave({ figure_id: hero, package_preset_id: ltChaseBox })
    ok('choosing a preset clears the weight and size typed by hand', ltPackage(await ltText(ltHero)) === `${ltChaseBox}|null|null|null|null`, ltPackage(await ltText(ltHero)))
    await ltSave({ figure_id: hero, package_preset_id: null, weight_oz: 16, length_in: 10, width_in: 8, height_in: 6 })
    ok('a package typed by hand, with no preset', ltPackage(await ltText(ltHero)) === 'null|16|10|8|6', ltPackage(await ltText(ltHero)))
    await ltSave({ figure_id: hero, package_preset_id: ltSetBox, weight_oz: 30 })
    ok('a preset clears what was typed by hand, except what came with it', ltPackage(await ltText(ltHero)) === `${ltSetBox}|30|null|null|null`, ltPackage(await ltText(ltHero)))
    await ltSave({ figure_id: hero, package_preset_id: null })
    ok('taking the preset off leaves what was typed by hand', ltPackage(await ltText(ltHero)) === 'null|30|null|null|null', ltPackage(await ltText(ltHero)))
    await ltSave({ figure_id: hero, weight_oz: null, length_in: 200, width_in: 0.01, height_in: 12 })
    ok('a weight can be cleared, and the size limits are allowed', ltPackage(await ltText(ltHero)) === 'null|null|200|0.01|12', ltPackage(await ltText(ltHero)))
    await ltSave({ figure_id: hero, weight_oz: 2400, length_in: null, width_in: null, height_in: null })
    ok('sizes can be cleared, and 150 pounds is allowed', ltPackage(await ltText(ltHero)) === 'null|2400|null|null|null', ltPackage(await ltText(ltHero)))
    await raises('a preset that does not exist', () => ltSave({ figure_id: hero, package_preset_id: ltMissing }), /That package preset no longer exists\./)
    await raises('a preset that is someone else\'s', () => ltSave({ figure_id: hero, package_preset_id: ltTheirPreset }), /That package preset no longer exists\./)
    await raises('a preset that is not an id', () => ltSave({ figure_id: hero, package_preset_id: 'Single Hero' }), /expected shape/)
    await raises('a weight of zero', () => ltSave({ figure_id: hero, weight_oz: 0 }), /package weight/)
    await raises('a weight over 150 pounds', () => ltSave({ figure_id: hero, weight_oz: 2401 }), /package weight/)
    await raises('a weight with part of an ounce', () => ltSave({ figure_id: hero, weight_oz: 1.5 }), /package weight/)
    await raises('a weight typed as text', () => ltSave({ figure_id: hero, weight_oz: '14' }), /package weight/)
    await raises('a size of zero', () => ltSave({ figure_id: hero, length_in: 0 }), /package size/)
    await raises('a negative size', () => ltSave({ figure_id: hero, width_in: -2 }), /package size/)
    await raises('a size over 200 inches', () => ltSave({ figure_id: hero, height_in: 200.01 }), /package size/)
    await raises('a size with three decimal places', () => ltSave({ figure_id: hero, length_in: 9.555 }), /package size/)
    await raises('a size typed as text', () => ltSave({ figure_id: hero, width_in: '9' }), /package size/)
    await raises('a refused size refuses the preset sent with it', () => ltSave({ figure_id: hero, package_preset_id: ltHeroBox, length_in: 0 }), /package size/)
    ok('the refused saves left the package as it was', ltPackage(await ltText(ltHero)) === 'null|2400|null|null|null', ltPackage(await ltText(ltHero)))
    await raises('the column itself refuses a weight over the limit', () => q(`update public.listing_texts set weight_oz = 2401 where id = $1`, [ltHero]), /check/)
    await raises('the column itself refuses a size of zero', () => q(`update public.listing_texts set height_in = 0 where id = $1`, [ltHero]), /check/)

    // --- a set: the text for a release is its own row
    const ltSet = await ltSave({ release_id: rel, figure_id: null, ebay_title: 'PIX! Bellatrix + Draco set', package_preset_id: ltChaseBox, prices: [{ platform_id: ebay, price_cents: 6000 }] })
    ltRow = await ltText(ltSet)
    ok('a saved text for a set is its own row', ltSet !== ltHero && ltRow.release_id === rel && ltRow.figure_id === null && ltRow.owner_id === U1 && (await ltCount('listing_texts')) === 2 && (await ltPrices(ltSet)) === 'eBay:6000/null')
    ok('a second create for the same release changes the same text', (await ltSave({ release_id: rel, vinted_title: 'Set of two' })) === ltSet && (await ltCount('listing_texts')) === 2 && (await ltText(ltSet)).ebay_title === 'PIX! Bellatrix + Draco set')
    ok('the figure\'s text and prices are untouched by the set\'s', (await ltText(ltHero)).ebay_title === 'PIX! Bellatrix Hero' && (await ltPrices(ltHero)) === ltPricesBefore)
    await raises('a saved text is for a figure or a release, not both', () => q(`insert into public.listing_texts (figure_id, release_id) values ($1, $2)`, [chase, rel]), /check/)
    await raises('and not for nothing', () => q(`insert into public.listing_texts (ebay_title) values ('x')`), /check/)
    await raises('one saved text per figure', () => q(`insert into public.listing_texts (figure_id) values ($1)`, [hero]), /duplicate key|unique/)
    await raises('one saved text per release', () => q(`insert into public.listing_texts (release_id) values ($1)`, [rel]), /duplicate key|unique/)

    // --- package presets are plain rows; removing one leaves the texts that used it with no package
    await ltSave({ figure_id: hero, package_preset_id: ltChaseBox, weight_oz: 22 })
    const ltBox = await one(`insert into public.package_presets (name, weight_oz, length_in, width_in, height_in, sort_order) values ('Big box', 64, 14, 12, 8.5, 4) returning id`)
    await raises('two presets cannot share a name, whatever the capitals', () => q(`insert into public.package_presets (name, weight_oz, length_in, width_in, height_in) values ('single HERO', 1, 1, 1, 1)`), /duplicate key|unique/)
    await raises('a preset needs a name', () => q(`insert into public.package_presets (name, weight_oz, length_in, width_in, height_in) values ('  ', 1, 1, 1, 1)`), /check/)
    await raises('a preset needs a weight above zero', () => q(`insert into public.package_presets (name, weight_oz, length_in, width_in, height_in) values ('Feather', 0, 1, 1, 1)`), /check/)
    await raises('a preset cannot be longer than 200 inches', () => q(`insert into public.package_presets (name, weight_oz, length_in, width_in, height_in) values ('Pole', 10, 201, 1, 1)`), /check/)
    await raises('a preset needs every size', () => q(`insert into public.package_presets (name, weight_oz, length_in, width_in) values ('Flat', 10, 5, 5)`), /null value|not-null/)
    await q(`update public.package_presets set name = 'Bigger box', weight_oz = 70 where id = $1`, [ltBox])
    ltRow = (await q(`select * from public.package_presets where id = $1`, [ltBox]))[0]
    ok('a preset can be added and changed', ltRow.name === 'Bigger box' && ltRow.weight_oz === 70 && Number(ltRow.height_in) === 8.5 && ltRow.owner_id === U1 && new Date(ltRow.updated_at) >= new Date(ltRow.created_at))
    await q(`delete from public.package_presets where id = $1`, [ltBox])
    await q(`delete from public.package_presets where id = $1`, [ltChaseBox])
    ok('a preset can be removed', (await ltCount('package_presets')) === 2)
    ok('removing a preset leaves the texts that used it with no package', ltPackage(await ltText(ltHero)) === 'null|22|null|null|null' && ltPackage(await ltText(ltSet)) === 'null|null|null|null|null', `${ltPackage(await ltText(ltHero))} / ${ltPackage(await ltText(ltSet))}`)
    ok('and keeps the texts themselves', (await ltCount('listing_texts')) === 2 && (await ltText(ltSet)).ebay_title === 'PIX! Bellatrix + Draco set')

    // --- variants are plain rows; "Standard" is never one of them
    const ltGlow = await one(`insert into public.variants (name, sort_order) values ('Glow', 4) returning id`)
    await raises('"Standard" cannot be added as a variant', () => q(`insert into public.variants (name) values ('Standard')`), /check/)
    await raises('however it is spelled', () => q(`insert into public.variants (name) values ('  standard ')`), /check/)
    await raises('a variant needs a name', () => q(`insert into public.variants (name) values (' ')`), /check/)
    await raises('two variants cannot share a name, whatever the capitals', () => q(`insert into public.variants (name) values ('hero')`), /duplicate key|unique/)
    await q(`update public.variants set name = 'Glow Chase' where id = $1`, [ltGlow])
    await raises('a variant cannot be renamed to one that exists', () => q(`update public.variants set name = 'CHASE' where id = $1`, [ltGlow]), /duplicate key|unique/)
    await raises('a variant cannot be renamed to "Standard"', () => q(`update public.variants set name = 'STANDARD' where id = $1`, [ltGlow]), /check/)
    ok('a variant can be added and renamed', (await q(`select name from public.variants where id = $1`, [ltGlow]))[0].name === 'Glow Chase' && (await ltCount('variants')) === 4)
    await q(`delete from public.variants where id = $1`, [ltGlow])
    ok('a variant can be removed', (await ltCount('variants')) === 3)

    // --- templates: one per brand and kind
    const ltTpl = await one(`insert into public.listing_templates (brand_id, kind, ebay_title) values ($1, 'figure', 'PIX! {name} {variant}') returning id`, [brand])
    await raises('one template per brand and kind', () => q(`insert into public.listing_templates (brand_id, kind) values ($1, 'figure')`, [brand]), /duplicate key|unique/)
    const ltTplSet = await one(`insert into public.listing_templates (brand_id, kind, vinted_title) values ($1, 'set', '{hero} + {chase}') returning id`, [brand])
    await raises('a template is for a figure or a set', () => q(`insert into public.listing_templates (brand_id, kind) values ($1, 'bundle')`, [brand]), /check/)
    await raises('a template needs a brand that exists', () => q(`insert into public.listing_templates (brand_id, kind) values ($1, 'figure')`, [ltMissing]), /foreign key/)
    await q(`update public.listing_templates set ebay_description = $2, ebay_title = null where id = $1`, [ltTpl, '<p>{name}</p>\n<p>{license}</p>'])
    ltRow = (await q(`select * from public.listing_templates where id = $1`, [ltTpl]))[0]
    ok('a template can be added and changed', ltRow.ebay_description === '<p>{name}</p>\n<p>{license}</p>' && ltRow.ebay_title === null && ltRow.kind === 'figure' && ltRow.owner_id === U1 && ltTplSet !== ltTpl && (await ltCount('listing_templates')) === 2)
    const ltBrand = await one(`insert into public.brands (name) values ('Short-lived brand') returning id`)
    await q(`insert into public.listing_templates (brand_id, kind, ebay_title) values ($1, 'figure', '{name}')`, [ltBrand])
    await q(`delete from public.brands where id = $1`, [ltBrand])
    ok('removing a brand removes its templates', (await ltCount('listing_templates')) === 2 && (await ltCount('listing_templates', 'brand_id = $1', [ltBrand])) === 0)

    // --- a link this account cannot see must not end in a silent "saved"
    await as(U2)
    await q(`insert into public.listing_texts (figure_id) values ($1)`, [chase])
    await as(U1)
    await raises('a text that cannot be created is refused', () => ltSave({ figure_id: chase, ebay_title: 'Draco' }), /could not be saved/)
    await as(U2)
    await q(`delete from public.listing_texts where figure_id = $1`, [chase])
    await as(U1)
    const ltChase = await ltSave({ figure_id: chase, ebay_title: 'PIX! Draco Chase' })
    ok('once that is gone the text is created', (await ltText(ltChase)).figure_id === chase && (await ltCount('listing_texts')) === 3)
    await as(U2)
    await q(`insert into public.listing_text_prices (listing_text_id, platform_id, price_cents) values ($1, $2, 1)`, [ltChase, vinted])
    await as(U1)
    await raises('a price that cannot be stored is refused', () => ltSave({ figure_id: chase, vinted_title: 'should not be saved', prices: [{ platform_id: vinted, price_cents: 500 }] }), /could not be saved/)
    ok('and the text sent with it is not written', (await ltText(ltChase)).vinted_title === null && (await ltPrices(ltChase)) === '')
    await as(U2)
    await q(`delete from public.listing_text_prices where listing_text_id = $1`, [ltChase])
    await as(U1)
    await ltSave({ figure_id: chase, prices: [{ platform_id: vinted, price_cents: 500 }] })
    ok('once that is gone the price is stored', (await ltPrices(ltChase)) === 'Vinted:500/null')

    // --- storage places: renaming keeps the old name as an earlier name
    const ltBag1 = await one(`insert into public.storage_locations (name, sort_order) values ('Bag 01', 1) returning id`)
    const ltBag2 = await one(`insert into public.storage_locations (name, sort_order) values ('Bag 02', 2) returning id`)
    const ltTub = await one(`insert into public.storage_locations (name, sort_order) values ('Spare tub', 3) returning id`)
    const ltKept = await copy(hero), ltKept2 = await copy(hero)
    await q(`update public.copies set storage_location_id = $1 where id = $2`, [ltBag1, ltKept])
    const ltRename = async (place: string, name: string | null) => q('select public.rename_storage_location($1, $2)', [place, name])
    const ltRemove = async (place: string) => q('select public.delete_storage_location($1)', [place])
    const ltPlace = async (place: string): Promise<string | undefined> => (await q('select name from public.storage_locations where id = $1', [place]))[0]?.name
    const ltEarlier = async (place: string): Promise<string> => (await q('select name from public.storage_aliases where storage_location_id = $1 order by lower(name)', [place])).map((r) => r.name).join(' | ')
    const ltWhere = async (cid: string): Promise<string | null> => (await q('select storage_location_id from public.copies where id = $1', [cid]))[0].storage_location_id

    await ltRename(ltBag1, '  Hall   closet ')
    ok('a rename tidies the spaces and keeps the old name as an earlier name', (await ltPlace(ltBag1)) === 'Hall closet' && (await ltEarlier(ltBag1)) === 'Bag 01', `${await ltPlace(ltBag1)} / ${await ltEarlier(ltBag1)}`)
    ok('the earlier name belongs to the signed-in user', (await ltCount('storage_aliases', 'owner_id = $1', [U1])) === 1)
    ok('the copies stay in the renamed place', (await ltWhere(ltKept)) === ltBag1)
    await ltRename(ltBag1, 'Shelf A')
    ok('a second rename keeps both earlier names', (await ltPlace(ltBag1)) === 'Shelf A' && (await ltEarlier(ltBag1)) === 'Bag 01 | Hall closet', await ltEarlier(ltBag1))
    await ltRename(ltBag1, 'bag 01')
    ok('renaming back to an earlier name: it is the name again, not an earlier one', (await ltPlace(ltBag1)) === 'bag 01' && (await ltEarlier(ltBag1)) === 'Hall closet | Shelf A', `${await ltPlace(ltBag1)} / ${await ltEarlier(ltBag1)}`)
    await ltRename(ltBag1, 'Bag 01')
    ok('a change of capitals only changes the spelling and records no earlier name', (await ltPlace(ltBag1)) === 'Bag 01' && (await ltEarlier(ltBag1)) === 'Hall closet | Shelf A', `${await ltPlace(ltBag1)} / ${await ltEarlier(ltBag1)}`)
    await ltRename(ltBag1, ' Bag  01 ')
    ok('renaming to the very same name changes nothing', (await ltPlace(ltBag1)) === 'Bag 01' && (await ltEarlier(ltBag1)) === 'Hall closet | Shelf A' && (await ltCount('storage_aliases')) === 2)
    await raises('a name another place has is refused, whatever the capitals', () => ltRename(ltBag1, 'BAG 02'), /You already have a storage place called Bag 02\./)
    ok('the refused rename changed nothing', (await ltPlace(ltBag1)) === 'Bag 01' && (await ltPlace(ltBag2)) === 'Bag 02' && (await ltEarlier(ltBag1)) === 'Hall closet | Shelf A' && (await ltEarlier(ltBag2)) === '')
    await raises('a storage place needs a name', () => ltRename(ltBag1, '   '), /A storage place needs a name\./)
    await raises('a missing name is refused too', () => ltRename(ltBag1, null), /A storage place needs a name\./)
    await raises('a name over 40 characters is refused', () => ltRename(ltBag1, 'n'.repeat(41)), /at most 40 characters/)
    await raises('a place that does not exist', () => ltRename(ltMissing, 'Anywhere'), /That storage place no longer exists\./)
    ok('the refused renames changed nothing', (await ltPlace(ltBag1)) === 'Bag 01' && (await ltCount('storage_aliases')) === 2 && (await ltCount('storage_locations')) === 3)

    // Another place cannot take a name that is the first place's earlier name: a data file may still call the
    // FIRST place by it, and the next sync would then put that place's copies in this one.
    await raises('a name that is another place\'s earlier name is refused, whatever the capitals', () => ltRename(ltBag2, ' shelf  a '), /^Bag 01 used to be called Shelf A, and a data file may still use that name for it\. Choose another name\.$/)
    ok('that refused rename changed nothing', (await ltPlace(ltBag2)) === 'Bag 02' && (await ltEarlier(ltBag2)) === '' && (await ltPlace(ltBag1)) === 'Bag 01' && (await ltEarlier(ltBag1)) === 'Hall closet | Shelf A' && (await ltCount('storage_aliases')) === 2,
      `${await ltPlace(ltBag2)} / ${await ltEarlier(ltBag2)} / ${await ltEarlier(ltBag1)}`)
    await ltRename(ltBag2, 'Top shelf')
    ok('a name nobody has had is fine', (await ltPlace(ltBag2)) === 'Top shelf' && (await ltEarlier(ltBag2)) === 'Bag 02' && (await ltEarlier(ltBag1)) === 'Hall closet | Shelf A')
    await raises('the earlier name of the place just renamed is refused for the first place too', () => ltRename(ltBag1, 'bag 02'), /^Top shelf used to be called Bag 02, and a data file may still use that name for it\./)
    // A place made later with a name that is someone's earlier name, then renamed: the earlier name follows the place that last had it.
    const ltHall = await one(`insert into public.storage_locations (name, sort_order) values ('Hall closet', 4) returning id`)
    await ltRename(ltHall, 'n'.repeat(40))
    ok('a name of exactly 40 characters is allowed', (await ltPlace(ltHall)) === 'n'.repeat(40))
    ok('an earlier name follows the place that last had it', (await ltEarlier(ltHall)) === 'Hall closet' && (await ltEarlier(ltBag1)) === 'Shelf A')
    await ltRename(ltHall, 'Garage')
    ok('each rename adds one earlier name', (await ltEarlier(ltHall)) === 'Hall closet | ' + 'n'.repeat(40) && (await ltCount('storage_aliases')) === 4, await ltEarlier(ltHall))
    ok('an earlier name never equals a current name', (await q(`select count(*)::int n from public.storage_aliases a join public.storage_locations s on lower(s.name) = lower(a.name)`))[0].n === 0)
    await raises('an earlier name points at one place only, whatever the capitals', () => q(`insert into public.storage_aliases (storage_location_id, name) values ($1, 'bag 02')`, [ltBag1]), /duplicate key|unique/)
    await raises('an earlier name cannot be blank', () => q(`insert into public.storage_aliases (storage_location_id, name) values ($1, ' ')`, [ltBag1]), /check/)

    // One earlier name can be let go by removing its row (the signed-in user's own rows only). A name typed on
    // the wrong place and then put back stays that place's earlier name; once its row is gone the name is free
    // for another place. (Tried inside a transaction and undone, so the places stay as the checks below expect.)
    await db.exec('begin')
    await ltRename(ltTub, 'Wrong row')
    await ltRename(ltTub, 'Spare tub')
    const ltSlip = await one(`select id from public.storage_aliases where name = 'Wrong row'`)
    ok('a name typed on the wrong place and put back is that place\'s earlier name', (await ltEarlier(ltTub)) === 'Wrong row' && (await ltCount('storage_aliases')) === 5)
    await db.exec('savepoint lt_slip')
    await raises('and is refused for another place', () => ltRename(ltBag2, 'wrong row'), /^Spare tub used to be called Wrong row, and a data file may still use that name for it\. Choose another name\.$/)
    await db.exec('rollback to savepoint lt_slip')
    await as(U2)
    await q('delete from public.storage_aliases where id = $1', [ltSlip])
    await as(U1)
    ok('another user cannot remove my earlier name', (await ltEarlier(ltTub)) === 'Wrong row' && (await ltCount('storage_aliases')) === 5)
    await q('delete from public.storage_aliases where id = $1', [ltSlip])
    ok('I can remove one earlier name, and only that one', (await ltEarlier(ltTub)) === '' && (await ltCount('storage_aliases')) === 4 && (await ltEarlier(ltBag1)) === 'Shelf A' && (await ltPlace(ltTub)) === 'Spare tub')
    await q('delete from public.storage_aliases where id = $1', [ltSlip])
    ok('removing one that is already gone is not an error', (await ltCount('storage_aliases')) === 4)
    await ltRename(ltBag2, 'wrong  row')
    ok('the freed name is then accepted for another place', (await ltPlace(ltBag2)) === 'wrong row' && (await ltEarlier(ltBag2)) === 'Bag 02 | Top shelf', `${await ltPlace(ltBag2)} / ${await ltEarlier(ltBag2)}`)
    await db.exec('rollback')
    await as(U1)
    ok('that was only tried, then undone', (await ltPlace(ltBag2)) === 'Top shelf' && (await ltEarlier(ltBag2)) === 'Bag 02' && (await ltEarlier(ltTub)) === '' && (await ltCount('storage_aliases')) === 4)

    // --- sync_file: sync_batch behind one check. A sync worked out on a device that had not heard of a rename is refused.
    // Here: "Bag 01" (earlier name Shelf A), "Top shelf" (earlier name Bag 02), "Spare tub", "Garage" (earlier names Hall closet, nnn…).
    const ltSync = async (payload: Row): Promise<Row> => (await q('select public.sync_file($1::jsonb) as counts', [JSON.stringify(payload)]))[0].counts
    const ltPlaces = async (): Promise<string> => (await q('select name from public.storage_locations order by lower(name)')).map((r) => r.name).join(' | ')
    const ltPlacesBefore = await ltPlaces()
    const ltRunsBefore = await ltCount('import_runs')
    const ltStopped = (was: string, now: string) => new RegExp(`^This sync was stopped: the storage place ${was} is now called ${now}, and this device had not caught up yet\\. Look at the list again, then sync\\.$`)
    await q(`update public.copies set storage_location_id = $1 where id = $2`, [ltBag2, ltKept2])
    await raises('a sync that lists a place by its earlier name is refused', () => ltSync({ file_name: 'stale.xlsx', storage_locations: [{ name: 'Bag 02', sort_order: 1 }] }), ltStopped('Bag 02', 'Top shelf'))
    await raises('whatever the capitals', () => ltSync({ storage_locations: [{ name: 'Spare tub' }, { name: 'HALL CLOSET' }] }), ltStopped('Hall closet', 'Garage'))
    await raises('a sync that puts a copy in a place by its earlier name is refused', () => ltSync({ storage_locations: [], copies: [{ code: 'C-9001', release_code: 'R-900', figure_code: null, bucket: 'for_sale', storage: 'bag 02' }] }), ltStopped('Bag 02', 'Top shelf'))
    await raises('a bag rename that would give a place another place\'s earlier name is refused', () => ltSync({ storage_renames: [{ old_name: 'Spare tub', new_name: 'Shelf A' }] }), ltStopped('Shelf A', 'Bag 01'))
    // The file calls a bag "Bag 02" and the app "Thrilljoy Selling Bag 02". When neither is a place today, the bag was renamed in the app.
    await raises('a bag rename whose bag was renamed in the app is refused', () => ltSync({ storage_renames: [{ old_name: 'Bag 02', new_name: 'Thrilljoy Selling Bag 02' }], storage_locations: [{ name: 'Thrilljoy Selling Bag 02', sort_order: 2 }] }), ltStopped('Bag 02', 'Top shelf'))
    ok('a refused sync changes nothing: no place made or renamed, no copy moved, no run recorded',
      (await ltPlaces()) === ltPlacesBefore && (await ltWhere(ltKept)) === ltBag1 && (await ltWhere(ltKept2)) === ltBag2 && (await ltCount('import_runs')) === ltRunsBefore && (await ltCount('copies', `code = 'C-9001'`)) === 0, await ltPlaces())
    await raises('(the older function alone would have made the old place again)', async () => {
      await db.exec('begin')
      try {
        await q('select public.sync_batch_unchecked($1::jsonb)', [JSON.stringify({ storage_locations: [{ name: 'Bag 02', sort_order: 1 }] })])
        if ((await ltCount('storage_locations', `name = 'Bag 02'`)) === 1) throw new Error('the old place came back')
      } finally {
        await db.exec('rollback')
      }
    }, /the old place came back/)
    ok('and that was only tried, then undone', (await ltPlaces()) === ltPlacesBefore)
    // The name an older copy of the app still calls goes through the same check.
    await raises('the old name is checked too', () => q('select public.sync_batch($1::jsonb)', [JSON.stringify({ storage_locations: [{ name: 'Bag 02', sort_order: 1 }] })]), /This sync was stopped/)
    ok('and the refused old-name sync changed nothing', (await ltPlaces()) === ltPlacesBefore)
    // A sync worked out from up-to-date data uses today's names, and goes through to sync_batch as it always did.
    const ltCounts = await ltSync({ file_name: 'fresh.xlsx', storage_locations: [{ name: 'top SHELF', sort_order: 1 }, { name: 'Brand new place', sort_order: 9 }], storage_renames: [{ old_name: 'Hall closet', new_name: 'Garage' }] })
    ok('a sync that uses today\'s names goes through and gives the counts back', ltCounts.copies_added === 0 && ltCounts.listings_ended === 0 && (await ltCount('import_runs')) === ltRunsBefore + 1 && (await ltCount('import_runs', `file_name = 'fresh.xlsx'`)) === 1, JSON.stringify(ltCounts))
    ok('a place nobody has had is still made, and a spent bag rename is not a reason to refuse', (await ltPlaces()) === ['Bag 01', 'Brand new place', 'Garage', 'Spare tub', 'Top shelf'].join(' | '), await ltPlaces())
    await ltRemove((await q(`select id from public.storage_locations where name = 'Brand new place'`))[0].id)
    await raises('a sync that is not in the expected shape is refused as before', () => q(`select public.sync_file('[]'::jsonb)`), /expected shape/)
    ok('the places are as they were', (await ltPlaces()) === ltPlacesBefore, await ltPlaces())
    await q(`update public.copies set storage_location_id = null where id = $1`, [ltKept2])

    // Which lock a function leaves on my storage places, read from the rows themselves while its transaction
    // is still open (this database has one connection, so two devices at once cannot be acted out).
    //   'update'         FOR UPDATE: holds off everything, the check a copy save makes on its storage place included.
    //   'no key update'  holds off a rename, a removal and another sync, and lets that check through.
    const ltLocks = async (run: () => Promise<unknown>): Promise<string> => {
      await db.exec('begin')
      try {
        await run()
        // Reading a row's header is for the database's owner only. (Undone with the transaction.)
        await db.exec('reset role')
        const rows = await q(`
          select s.name,
            case when h.t_xmax::text <> pg_current_xact_id()::xid::text or (h.t_infomask & 128) = 0 then 'none'
                 when (h.t_infomask & 80) = 80 then 'share'
                 when (h.t_infomask & 64) = 64 and (h.t_infomask2 & 8192) <> 0 then 'update'
                 when (h.t_infomask & 64) = 64 then 'no key update'
                 when (h.t_infomask & 16) = 16 then 'key share'
                 else 'none' end as held
          from public.storage_locations s
          cross join lateral inspect.heap_page_items(inspect.get_raw_page('public.storage_locations', (s.ctid::text::point)[0]::int)) h
          where h.lp = (s.ctid::text::point)[1]::int and s.owner_id = $1
          order by lower(s.name)`, [U1])
        return rows.map((r) => `${r.name}: ${r.held}`).join(' | ')
      } finally {
        await db.exec('rollback')
        await as(U1)
      }
    }
    const ltSyncLocks = await ltLocks(() => ltSync({ file_name: 'locks.xlsx', storage_locations: [] }))
    ok('a sync holds every storage place with the lock that lets a copy save on the other device through (it cannot then deadlock with one)',
      ltSyncLocks === 'Bag 01: no key update | Garage: no key update | Spare tub: no key update | Top shelf: no key update', ltSyncLocks)
    // The same name again changes nothing, so what is left on the row is only the lock the function took.
    const ltRenameLocks = await ltLocks(() => ltRename(ltBag2, 'Top shelf'))
    ok('a rename takes the full lock on its own place only, which a sync under way holds off (and which holds off a sync)',
      ltRenameLocks === 'Bag 01: none | Garage: none | Spare tub: none | Top shelf: update', ltRenameLocks)
    ok('and looking at the locks changed nothing', (await ltPlaces()) === ltPlacesBefore && (await ltCount('import_runs', `file_name = 'locks.xlsx'`)) === 0, await ltPlaces())

    // The app (buildSync) and the database (sync_file) must agree on which storage names count. For each
    // case: the plan worked out from up-to-date data is let through, and the plan a device would work out
    // without the earlier names is refused exactly when those names would have changed it.
    const ltBagRename = [{ old_name: 'Bag 01', new_name: 'Thrilljoy Selling Bag 01' }]
    const ltCases: Array<{ name: string; places: string[]; earlier: Array<[place: string, name: string]>; file: string[]; renames?: ImportData['storage_renames']; stale: boolean }> = [
      { name: 'a renamed place', places: ['Top shelf', 'Closet'], earlier: [['Top shelf', 'Shelf']], file: ['Shelf', 'Closet'], stale: true },
      { name: 'a place renamed twice, other capitals', places: ['Blue tub'], earlier: [['Blue tub', 'Shelf'], ['Blue tub', 'Top shelf']], file: ['SHELF', 'top Shelf'], stale: true },
      { name: 'a name in use today wins over the same earlier name', places: ['Top shelf', 'Shelf'], earlier: [['Top shelf', 'Shelf']], file: ['Shelf'], stale: false },
      { name: 'a selling bag renamed in the app', places: ['Blue tub'], earlier: [['Blue tub', 'Thrilljoy Selling Bag 01']], file: ['Thrilljoy Selling Bag 01'], renames: ltBagRename, stale: true },
      { name: 'a selling bag renamed back to the file\'s short name', places: ['Bag 01'], earlier: [['Bag 01', 'Thrilljoy Selling Bag 01']], file: ['Thrilljoy Selling Bag 01'], renames: ltBagRename, stale: true },
      { name: 'a bag renamed in the app before it ever had its long name', places: ['Blue tub'], earlier: [['Blue tub', 'Bag 01']], file: ['Thrilljoy Selling Bag 01'], renames: ltBagRename, stale: true },
      { name: 'a bag still called by its short name, which is also another place\'s earlier name', places: ['Bag 01', 'Blue tub'], earlier: [['Blue tub', 'Bag 01']], file: ['Thrilljoy Selling Bag 01'], renames: ltBagRename, stale: false },
      { name: 'a bag rename already done, whose old name is now another place\'s earlier name', places: ['Thrilljoy Selling Bag 01', 'Tub'], earlier: [['Tub', 'Bag 01']], file: ['Thrilljoy Selling Bag 01'], renames: ltBagRename, stale: false },
      { name: 'no place ever renamed', places: ['Bag 01'], earlier: [], file: ['Thrilljoy Selling Bag 01', 'Shelf'], renames: ltBagRename, stale: false },
      { name: 'an earlier name the file does not use', places: ['Closet', 'Garage'], earlier: [['Closet', 'Shelf']], file: ['Closet', 'Attic'], stale: false },
    ]
    for (const ltCase of ltCases) {
      await db.exec('begin')
      await q('update public.copies set storage_location_id = null')
      await q('delete from public.storage_locations')
      const ltIds = new Map<string, string>()
      for (const [ltIndex, ltName] of ltCase.places.entries()) ltIds.set(ltName, await one('insert into public.storage_locations (name, sort_order) values ($1, $2) returning id', [ltName, ltIndex + 1]))
      for (const [ltOf, ltName] of ltCase.earlier) await q('insert into public.storage_aliases (storage_location_id, name) values ($1, $2)', [ltIds.get(ltOf), ltName])
      const ltMemory: Db = {
        ...EMPTY_DB,
        storageLocations: ltCase.places.map((ltName, ltIndex) => ({ id: ltIds.get(ltName)!, name: ltName, sort_order: ltIndex + 1 })),
        storageAliases: ltCase.earlier.map(([ltOf, ltName], ltIndex) => ({ id: `alias-${ltIndex}`, storage_location_id: ltIds.get(ltOf)!, name: ltName })),
      }
      const ltFile: ImportData = {
        file_name: 'case.xlsx', brands: [], platforms: [], releases: [], figures: [], copies: [], listings: [], listing_figures: [], listing_copies: [], sales: [], sale_copies: [],
        storage_locations: ltCase.file.map((ltName, ltIndex) => ({ name: ltName, sort_order: ltIndex + 1 })),
        storage_renames: ltCase.renames ?? [],
      }
      const ltFresh = buildSync(ltFile, ltMemory, '2026-11-30').payload
      const ltBlind = buildSync(ltFile, { ...ltMemory, storageAliases: [] }, '2026-11-30').payload
      ok(`${ltCase.name}: the earlier names ${ltCase.stale ? 'change' : 'do not change'} the plan`, (JSON.stringify(ltFresh) !== JSON.stringify(ltBlind)) === ltCase.stale)
      await db.exec('savepoint lt_fresh')
      try {
        await ltSync(ltFresh)
      } catch (problem) {
        failures.push(`${ltCase.name}: a plan worked out from up-to-date data was refused: ${(problem as Error).message}`)
      }
      // (What the up-to-date sync did is undone before the other plan is tried against the same places.)
      await db.exec('rollback to savepoint lt_fresh')
      if (ltCase.stale) await raises(`${ltCase.name}: the plan worked out without the earlier names is refused`, () => ltSync(ltBlind), /^This sync was stopped: the storage place /)
      await db.exec('rollback')
    }
    ok('the cases left the places as they were', (await ltPlaces()) === ltPlacesBefore && (await ltWhere(ltKept)) === ltBag1, await ltPlaces())

    // A sale never moves a copy: it keeps its storage place through the sale, being shipped and a refund.
    // The app's "Was in: <place>" on a sold copy rests on this, so it is pinned here. (Undone again: the removals below count this copy as in stock.)
    await db.exec('begin')
    const ltSale = '10000000-0000-4000-8000-0000000000c7'
    await sell({ new_id: ltSale, code: 'S-870', platform_id: vinted, listing_id: null, sold_on: '2026-12-01', today: '2026-12-01', sale_price_cents: 1000, status: 'to_ship', copy_ids: [ltKept], take_down_listing_ids: [] })
    ok('a sold copy keeps its storage place', (await copyStatus(ltKept)) === 'sold' && (await ltWhere(ltKept)) === ltBag1)
    await change({ id: ltSale, status: 'shipped' })
    ok('and keeps it once the sale is shipped', (await copyStatus(ltKept)) === 'shipped' && (await ltWhere(ltKept)) === ltBag1)
    await q('select public.refund_sale($1)', [ltSale])
    ok('and a refund puts it back in stock in the same place', (await copyStatus(ltKept)) === 'in_hand' && (await ltWhere(ltKept)) === ltBag1)
    await db.exec('rollback')

    // Removing a storage place: only one that holds no copies.
    await raises('a place with one copy cannot be removed', () => ltRemove(ltBag1), /1 copy is stored there\. Move it first\./)
    await q(`update public.copies set storage_location_id = $1, status = 'sold' where id = $2`, [ltBag1, ltKept2])
    await raises('a place with two copies cannot be removed (a sold copy counts)', () => ltRemove(ltBag1), /2 copies are stored there\. Move them first\./)
    ok('the refused removal changed nothing', (await ltPlace(ltBag1)) === 'Bag 01' && (await ltWhere(ltKept)) === ltBag1 && (await ltWhere(ltKept2)) === ltBag1)
    await ltRemove(ltTub)
    ok('a place with no copies is removed', (await ltPlace(ltTub)) === undefined && (await ltCount('storage_locations')) === 3)
    await ltRemove(ltTub)
    await ltRemove(ltMissing)
    ok('removing a place that is already gone is not an error', (await ltCount('storage_locations')) === 3)
    await ltRemove(ltHall)
    ok('its earlier names go with it', (await ltPlace(ltHall)) === undefined && (await ltCount('storage_aliases', 'storage_location_id = $1', [ltHall])) === 0 && (await ltCount('storage_aliases')) === 2)
    await q(`update public.copies set storage_location_id = null where id = any($1::uuid[])`, [[ltKept, ltKept2]])
    await ltRemove(ltBag1)
    ok('once its copies are moved a place can be removed', (await ltPlace(ltBag1)) === undefined && (await ltCount('copies', 'id = any($1::uuid[])', [[ltKept, ltKept2]])) === 2)

    // --- another signed-in user sees and changes nothing
    await as(U2)
    ok('another user sees none of my saved text, prices, templates or earlier names',
      (await q('select (select count(*) from public.listing_texts) + (select count(*) from public.listing_text_prices) + (select count(*) from public.listing_templates) + (select count(*) from public.storage_aliases) as n'))[0].n == 0)
    ok('another user sees only their own starting lists', (await ltCount('package_presets')) === 3 && (await ltCount('variants')) === 3
      && (await ltCount('package_presets', 'id = $1', [ltHeroBox])) === 0 && (await ltCount('variants', 'id = $1', [ltMyVariant])) === 0)
    await raises('another user cannot save text for my figure', () => ltSave({ figure_id: hero, ebay_title: 'Not yours' }), /That figure no longer exists\./)
    await raises('another user cannot save text for my release', () => ltSave({ release_id: rel, ebay_title: 'Not yours' }), /That release no longer exists\./)
    await raises('another user cannot rename my storage place', () => ltRename(ltBag2, 'Not yours'), /That storage place no longer exists\./)
    // My earlier names mean nothing to them: a sync of theirs that uses one is not refused, and makes a place of their own.
    await ltSync({ file_name: 'theirs.xlsx', storage_locations: [{ name: 'Bag 02', sort_order: 1 }] })
    ok('another user\'s sync is not held up by my earlier names', (await ltPlaces()) === 'Bag 02' && (await q('select owner_id from public.storage_locations'))[0].owner_id === U2, await ltPlaces())
    await ltRemove((await q(`select id from public.storage_locations where name = 'Bag 02'`))[0].id)
    await ltRemove(ltBag2)
    await q(`update public.listing_texts set ebay_title = 'Not yours' where id = $1`, [ltHero])
    await q(`delete from public.listing_texts where id = $1`, [ltSet])
    await q(`update public.listing_text_prices set price_cents = 1 where listing_text_id = $1`, [ltHero])
    await q(`delete from public.listing_text_prices where listing_text_id = $1`, [ltHero])
    await q(`update public.listing_templates set ebay_description = 'Not yours' where id = $1`, [ltTpl])
    await q(`delete from public.listing_templates where id = $1`, [ltTplSet])
    await q(`update public.package_presets set name = 'Not yours' where id = $1`, [ltHeroBox])
    await q(`delete from public.package_presets where id = $1`, [ltSetBox])
    await q(`update public.variants set name = 'Not yours' where id = $1`, [ltMyVariant])
    await q(`delete from public.variants where id = $1`, [ltMyVariant])
    await q(`delete from public.storage_aliases where storage_location_id = $1`, [ltBag2])
    for (const [ltTable, ltInsert] of [
      ['package_presets', `insert into public.package_presets (owner_id, name, weight_oz, length_in, width_in, height_in) values ('${U1}', 'Planted', 1, 1, 1, 1)`],
      ['variants', `insert into public.variants (owner_id, name) values ('${U1}', 'Planted')`],
      ['listing_templates', `insert into public.listing_templates (owner_id, brand_id, kind) values ('${U1}', '${brand}', 'figure')`],
      ['listing_texts', `insert into public.listing_texts (owner_id, figure_id) values ('${U1}', '${fig}')`],
      ['listing_text_prices', `insert into public.listing_text_prices (owner_id, listing_text_id, platform_id, price_cents) values ('${U1}', '${ltSet}', '${vinted}', 1)`],
      ['storage_aliases', `insert into public.storage_aliases (owner_id, storage_location_id, name) values ('${U1}', '${ltBag2}', 'Planted')`],
    ]) {
      await raises(`another user cannot add a row to ${ltTable} in my name`, () => q(ltInsert), /row-level security/)
    }
    // Their own figure works for them, but not with my preset or my selling site.
    const ltTheirBrand = await one(`insert into public.brands (name) values ('Their brand') returning id`)
    const ltTheirRel = await one(`insert into public.releases (brand_id, name) values ($1, 'Their release') returning id`, [ltTheirBrand])
    const ltTheirFig = await one(`insert into public.figures (release_id, name, variant) values ($1, 'Their figure', 'Hero') returning id`, [ltTheirRel])
    await raises('another user cannot use my package preset', () => ltSave({ figure_id: ltTheirFig, package_preset_id: ltHeroBox }), /That package preset no longer exists\./)
    await raises('another user cannot use my selling site', () => ltSave({ figure_id: ltTheirFig, prices: [{ platform_id: ebay, price_cents: 1 }] }), /That selling site no longer exists\./)
    const ltTheirs = await ltSave({ figure_id: ltTheirFig, ebay_title: 'Theirs', package_preset_id: ltTheirPreset, prices: [{ platform_id: ltTheirEbay, price_cents: 100 }] })
    ok('their own saved text is theirs', (await ltText(ltTheirs)).owner_id === U2 && (await ltCount('listing_texts')) === 1 && (await ltCount('listing_text_prices', 'owner_id = $1', [U2])) === 1)
    const ltTheirPlace = await one(`insert into public.storage_locations (name) values ('Top shelf') returning id`)
    await ltRename(ltTheirPlace, 'Bag 02')
    ok('their own storage place and earlier name are theirs, and may share a name, or an earlier name, with mine', (await ltPlace(ltTheirPlace)) === 'Bag 02' && (await ltEarlier(ltTheirPlace)) === 'Top shelf')
    await raises('their own stale sync is refused in their own words', () => ltSync({ storage_locations: [{ name: 'Top shelf' }] }), ltStopped('Top shelf', 'Bag 02'))

    // --- not signed in
    await as('', 'anon')
    for (const [name, call] of [
      ['save_listing_text', `select public.save_listing_text('{}'::jsonb)`],
      ['rename_storage_location', `select public.rename_storage_location('${ltBag2}', 'Anywhere')`],
      ['delete_storage_location', `select public.delete_storage_location('${ltBag2}')`],
      ['sync_file', `select public.sync_file('{}'::jsonb)`],
      ['sync_batch', `select public.sync_batch('{}'::jsonb)`],
      ['sync_batch_unchecked', `select public.sync_batch_unchecked('{}'::jsonb)`],
      ['package_presets', 'select * from public.package_presets'],
      ['variants', 'select * from public.variants'],
      ['listing_templates', 'select * from public.listing_templates'],
      ['listing_texts', 'select * from public.listing_texts'],
      ['listing_text_prices', 'select * from public.listing_text_prices'],
      ['storage_aliases', 'select * from public.storage_aliases'],
      ['variants (adding)', `insert into public.variants (owner_id, name) values ('${U1}', 'Planted')`],
      ['listing_texts (changing)', `update public.listing_texts set ebay_title = 'Planted'`],
      ['storage_aliases (removing)', 'delete from public.storage_aliases'],
    ]) {
      await raises(`anon cannot use ${name}`, () => q(call), /permission denied/)
    }
    await as('', 'authenticated')
    await raises('save_listing_text needs a signed-in user', () => ltSave({ figure_id: hero, ebay_title: 'x' }), /Not signed in/)
    await raises('rename_storage_location needs a signed-in user', () => ltRename(ltBag2, 'Anywhere'), /Not signed in/)
    await raises('delete_storage_location needs a signed-in user', () => ltRemove(ltBag2), /Not signed in/)
    await raises('sync_file needs a signed-in user', () => ltSync({ storage_locations: [{ name: 'Bag 02' }] }), /Not signed in/)

    // --- everything of mine is as I left it
    await as(U1)
    ltRow = await ltText(ltHero)
    ok('my figure\'s saved text is as I left it', ltRow.ebay_title === 'PIX! Bellatrix Hero' && ltRow.vinted_description === 'Kept' && ltPackage(ltRow) === 'null|22|null|null|null' && (await ltPrices(ltHero)) === ltPricesBefore, JSON.stringify(ltRow))
    ok('my set\'s saved text is as I left it', (await ltText(ltSet)).ebay_title === 'PIX! Bellatrix + Draco set' && (await ltPrices(ltSet)) === 'eBay:6000/null' && (await ltCount('listing_texts')) === 3)
    ok('my templates are as I left them', (await ltCount('listing_templates')) === 2 && (await q(`select ebay_description from public.listing_templates where id = $1`, [ltTpl]))[0].ebay_description === '<p>{name}</p>\n<p>{license}</p>')
    ok('my presets and variants are as I left them', (await q(`select name from public.package_presets order by sort_order`)).map((r) => r.name).join('; ') === 'Single Hero; Two-figure set'
      && (await q(`select name from public.variants order by sort_order`)).map((r) => r.name).join('; ') === 'Hero; Chase; Rare Chase')
    ok('my storage place and its earlier name are as I left them', (await ltPlace(ltBag2)) === 'Top shelf' && (await ltEarlier(ltBag2)) === 'Bag 02' && (await ltCount('storage_locations')) === 1 && (await ltCount('storage_aliases')) === 1)
    ok('I do not see the other user\'s saved text', (await ltCount('listing_texts', 'id = $1', [ltTheirs])) === 0)

    // --- removing a figure, a release or a selling site takes the saved text that hangs off it
    const ltGoneFig = await one(`insert into public.figures (release_id, name, variant) values ($1, 'Short-lived', 'Rare Chase') returning id`, [rel])
    const ltGoneText = await ltSave({ figure_id: ltGoneFig, ebay_title: 'Short-lived', prices: [{ platform_id: ebay, price_cents: 100 }, { platform_id: vinted, floor_cents: 50 }] })
    ok('a text with two prices exists for the new figure', (await ltCount('listing_texts', 'id = $1', [ltGoneText])) === 1 && (await ltCount('listing_text_prices', 'listing_text_id = $1', [ltGoneText])) === 2)
    await q(`delete from public.figures where id = $1`, [ltGoneFig])
    ok('removing a figure removes its saved text and prices', (await ltCount('listing_texts', 'id = $1', [ltGoneText])) === 0 && (await ltCount('listing_text_prices', 'listing_text_id = $1', [ltGoneText])) === 0)
    const ltGoneRel = await one(`insert into public.releases (brand_id, name) values ($1, 'Short-lived release') returning id`, [brand])
    const ltGoneSet = await ltSave({ release_id: ltGoneRel, vinted_title: 'Short-lived set', prices: [{ platform_id: vinted, price_cents: 900 }] })
    await q(`delete from public.releases where id = $1`, [ltGoneRel])
    ok('removing a release removes its saved text and prices', (await ltCount('listing_texts', 'id = $1', [ltGoneSet])) === 0 && (await ltCount('listing_text_prices', 'listing_text_id = $1', [ltGoneSet])) === 0)
    const ltSite = await one(`insert into public.platforms (name) values ('Mercari') returning id`)
    await ltSave({ figure_id: hero, prices: [{ platform_id: ltSite, price_cents: 1500, floor_cents: 1000 }] })
    ok('a price for a third site is saved', (await ltPrices(ltHero)) === `${ltPricesBefore.replace(' Vinted', ' Mercari:1500/1000 Vinted')}`, await ltPrices(ltHero))
    await q(`delete from public.platforms where id = $1`, [ltSite])
    ok('removing a selling site removes its saved prices and nothing else', (await ltPrices(ltHero)) === ltPricesBefore && (await ltCount('listing_texts')) === 3)

    await db.exec('reset role')
    const ltTables = ['package_presets', 'variants', 'listing_templates', 'listing_texts', 'listing_text_prices', 'storage_aliases']
    const locks11 = await q(`select c.relname, c.relrowsecurity as rls, (select count(*)::int from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) as policies,
      has_table_privilege('anon', c.oid, 'select') as anon_read, has_table_privilege('anon', c.oid, 'insert') or has_table_privilege('anon', c.oid, 'update') or has_table_privilege('anon', c.oid, 'delete') as anon_write,
      has_table_privilege('authenticated', c.oid, 'truncate') as auth_truncate,
      has_table_privilege('authenticated', c.oid, 'select') and has_table_privilege('authenticated', c.oid, 'insert') and has_table_privilege('authenticated', c.oid, 'update') and has_table_privilege('authenticated', c.oid, 'delete') as auth_everyday
      from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = any($1::text[])`, [ltTables])
    ok('listing text tables are locked', locks11.length === 6 && locks11.every((r) => r.rls === true && r.policies === 1 && r.anon_read === false && r.anon_write === false && r.auth_truncate === false && r.auth_everyday === true), JSON.stringify(locks11))
    const policies11 = await q(`select tablename, cmd, roles::text as roles, qual, with_check from pg_policies where schemaname = 'public' and tablename = any($1::text[])`, [ltTables])
    ok('each policy compares the row\'s owner to the signed-in user, for reading and for writing', policies11.length === 6 && policies11.every((r) => r.cmd === 'ALL' && r.roles === '{authenticated}'
      && /auth\.uid\(\)/.test(r.qual) && /owner_id/.test(r.qual) && /auth\.uid\(\)/.test(r.with_check) && /owner_id/.test(r.with_check)), JSON.stringify(policies11))
    const acl11 = await q(`select p.proname, has_function_privilege('anon', p.oid, 'execute') anon, has_function_privilege('authenticated', p.oid, 'execute') auth, p.prosecdef from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('save_listing_text','rename_storage_location','delete_storage_location','sync_file','sync_batch','sync_batch_unchecked')`)
    ok('listing text function grants', acl11.length === 6 && acl11.every((r) => r.anon === false && r.auth === true && r.prosecdef === false), JSON.stringify(acl11))
    ok('the listing text migration is recorded', (await q(`select count(*)::int n from public.schema_migrations where version = '0011_listing_text'`))[0].n === 1)

    // ===================================================================================
    // Hunt list, signed copies, and linking hand-made records to a data file (0012)
    // ===================================================================================
    await as(U1)
    const hlMissing = '88888888-8888-4888-8888-888888888888'
    const hlHunt = async (id: string): Promise<Row> => (await q('select *, found_on::text as found_day from public.hunt_items where id = $1', [id]))[0]
    const hlSig = async (copyId: string): Promise<Row | undefined> => (await q('select * from public.copy_signatures where copy_id = $1', [copyId]))[0]
    const hlCount = async (table: string, where = 'true', params?: unknown[]): Promise<number> => (await q(`select count(*)::int n from public.${table} where ${where}`, params))[0].n

    // --- hunt_items: the table's own rules
    const hlWant = await one(`insert into public.hunt_items (name) values ('Aaron Burr') returning id`)
    let hlRow = await hlHunt(hlWant)
    ok('a hunt item needs only a name: it is mine, and everything else starts blank', hlRow.owner_id === U1 && hlRow.brand_id === null && hlRow.figure_id === null && hlRow.target_price_cents === null
      && hlRow.max_price_cents === null && hlRow.notes === null && hlRow.found_on === null && hlRow.created_at !== null && hlRow.updated_at !== null, JSON.stringify(hlRow))
    await raises('a hunt item needs a name', () => q(`insert into public.hunt_items (name) values ('   ')`), /check/)
    await raises('a missing name is refused too', () => q(`insert into public.hunt_items (name) values (null)`), /null value|not-null/)
    await raises('a name cannot be blanked later', () => q(`update public.hunt_items set name = '' where id = $1`, [hlWant]), /check/)
    await raises('a target price cannot be negative', () => q(`update public.hunt_items set target_price_cents = -1 where id = $1`, [hlWant]), /check/)
    await raises('the most he would pay cannot be negative', () => q(`update public.hunt_items set max_price_cents = -1 where id = $1`, [hlWant]), /check/)
    await raises('a found date before 2000 is refused', () => q(`update public.hunt_items set found_on = '1999-12-31' where id = $1`, [hlWant]), /check/)
    await raises('a two-digit year typed as a date is refused', () => q(`update public.hunt_items set found_on = '0026-11-29' where id = $1`, [hlWant]), /check/)
    await raises('a hunt item cannot point at a figure that does not exist', () => q(`update public.hunt_items set figure_id = $2 where id = $1`, [hlWant, hlMissing]), /foreign key/)
    await raises('or at a brand that does not exist', () => q(`update public.hunt_items set brand_id = $2 where id = $1`, [hlWant, hlMissing]), /foreign key/)
    hlRow = await hlHunt(hlWant)
    ok('the refused changes left it as it was', hlRow.name === 'Aaron Burr' && hlRow.target_price_cents === null && hlRow.max_price_cents === null && hlRow.found_on === null && hlRow.figure_id === null && hlRow.brand_id === null)
    await q(`update public.hunt_items set target_price_cents = 0, max_price_cents = 3500, notes = 'Hamilton line', found_on = '2000-01-01' where id = $1`, [hlWant])
    hlRow = await hlHunt(hlWant)
    ok('prices, notes and the day found are stored; a price of zero is zero, not blank', hlRow.target_price_cents === 0 && hlRow.max_price_cents === 3500 && hlRow.notes === 'Hamilton line' && hlRow.found_day === '2000-01-01', JSON.stringify(hlRow))
    ok('a change moves the "last changed" time on', new Date(hlRow.updated_at) >= new Date(hlRow.created_at))
    await q(`update public.hunt_items set target_price_cents = 2000, max_price_cents = 1000, found_on = null where id = $1`, [hlWant])
    hlRow = await hlHunt(hlWant)
    ok('a maximum below the target is allowed, and "found" can be undone', hlRow.target_price_cents === 2000 && hlRow.max_price_cents === 1000 && hlRow.found_on === null)

    // Removing a brand or a figure keeps the item on the list, no longer pointing at it.
    const hlBrandGone = await one(`insert into public.brands (name) values ('Short-lived brand') returning id`)
    const hlFigGone = await one(`insert into public.figures (release_id, name, variant) values ($1, 'Wanted', 'Rare Chase') returning id`, [rel])
    const hlLinkedItem = await one(`insert into public.hunt_items (name, brand_id, figure_id, target_price_cents, max_price_cents, notes) values ('Wanted (Rare Chase)', $1, $2, 2000, 3500, 'Seen at the con') returning id`, [hlBrandGone, hlFigGone])
    hlRow = await hlHunt(hlLinkedItem)
    ok('a hunt item can name a brand and a catalogue figure', hlRow.brand_id === hlBrandGone && hlRow.figure_id === hlFigGone)
    await q(`delete from public.brands where id = $1`, [hlBrandGone])
    hlRow = await hlHunt(hlLinkedItem)
    ok('removing the brand keeps the item, with no brand', hlRow !== undefined && hlRow.brand_id === null && hlRow.figure_id === hlFigGone)
    await q(`delete from public.figures where id = $1`, [hlFigGone])
    hlRow = await hlHunt(hlLinkedItem)
    ok('removing the figure keeps the item, with no figure and everything else as typed', hlRow !== undefined && hlRow.figure_id === null && hlRow.name === 'Wanted (Rare Chase)' && hlRow.target_price_cents === 2000 && hlRow.max_price_cents === 3500 && hlRow.notes === 'Seen at the con', JSON.stringify(hlRow))
    ok('two items are on the list', (await hlCount('hunt_items')) === 2)
    const hlShort = await one(`insert into public.hunt_items (name) values ('Added by mistake') returning id`)
    await q(`delete from public.hunt_items where id = $1`, [hlShort])
    ok('a hunt item can be removed', (await hlCount('hunt_items')) === 2 && (await hlHunt(hlShort)) === undefined)

    // --- copy_signatures: one row per signed copy
    const hlSigned = await copy(hero), hlSigned2 = await copy(hero)
    await q(`insert into public.copy_signatures (copy_id, signed_by, authenticated_by, signed_count) values ($1, 'Lin-Manuel Miranda', 'JSA', 250)`, [hlSigned])
    let hlSigRow = (await hlSig(hlSigned))!
    ok('a signature is stored and is mine', hlSigRow.owner_id === U1 && hlSigRow.signed_by === 'Lin-Manuel Miranda' && hlSigRow.authenticated_by === 'JSA' && hlSigRow.signed_count === 250, JSON.stringify(hlSigRow))
    await q(`insert into public.copy_signatures (copy_id, signed_by) values ($1, 'Someone')`, [hlSigned2])
    hlSigRow = (await hlSig(hlSigned2))!
    ok('who authenticated it and how many were signed may be left blank', hlSigRow.authenticated_by === null && hlSigRow.signed_count === null)
    await raises('a copy has one signature record, never two', () => q(`insert into public.copy_signatures (copy_id, signed_by) values ($1, 'Someone else')`, [hlSigned]), /duplicate key|unique/)
    await raises('a signature needs a signer', () => q(`update public.copy_signatures set signed_by = '  ' where copy_id = $1`, [hlSigned]), /check/)
    await raises('a missing signer is refused too', () => q(`insert into public.copy_signatures (copy_id, signed_by) values ($1, null)`, [h2]), /null value|not-null/)
    await raises('"how many were signed" cannot be zero', () => q(`update public.copy_signatures set signed_count = 0 where copy_id = $1`, [hlSigned]), /check/)
    await raises('or negative', () => q(`update public.copy_signatures set signed_count = -5 where copy_id = $1`, [hlSigned]), /check/)
    // (Refused by the rule that the copy must be mine, which is asked before the database looks for the copy at all.)
    await raises('a signature needs a copy that exists', () => q(`insert into public.copy_signatures (copy_id, signed_by) values ($1, 'Nobody')`, [hlMissing]), /row-level security policy for table "copy_signatures"/)
    hlSigRow = (await hlSig(hlSigned))!
    ok('the refused changes left the signature as it was', hlSigRow.signed_by === 'Lin-Manuel Miranda' && hlSigRow.signed_count === 250 && (await hlCount('copy_signatures')) === 2)
    // What the app does when the copy already has one: the same insert, changed into an update.
    await q(`insert into public.copy_signatures (copy_id, signed_by, authenticated_by, signed_count) values ($1, 'Leslie Odom Jr.', null, 1)
             on conflict (copy_id) do update set signed_by = excluded.signed_by, authenticated_by = excluded.authenticated_by, signed_count = excluded.signed_count`, [hlSigned2])
    hlSigRow = (await hlSig(hlSigned2))!
    ok('saving a signature again changes the one row', hlSigRow.signed_by === 'Leslie Odom Jr.' && hlSigRow.authenticated_by === null && hlSigRow.signed_count === 1 && (await hlCount('copy_signatures')) === 2
      && new Date(hlSigRow.updated_at) >= new Date(hlSigRow.created_at), JSON.stringify(hlSigRow))
    await q(`delete from public.copies where id = $1`, [hlSigned2])
    ok('removing a copy removes its signature, and no other', (await hlSig(hlSigned2)) === undefined && (await hlSig(hlSigned)) !== undefined && (await hlCount('copy_signatures')) === 1)
    const hlSigned3 = await copy(chase)
    await q(`insert into public.copy_signatures (copy_id, signed_by) values ($1, 'Unsigned after all')`, [hlSigned3])
    await q(`delete from public.copy_signatures where copy_id = $1`, [hlSigned3])
    ok('removing a signature leaves the copy', (await hlSig(hlSigned3)) === undefined && (await hlCount('copies', 'id = $1', [hlSigned3])) === 1)

    // --- sync_file_linked: hand-made records take the file's IDs, then the file is synced, in one step.
    // Made by hand in the app: a Pop (release, figure, two copies) with the app's own IDs, and a Thrilljoy
    // figure whose release and copy have no ID at all.
    const hlFunko = await one(`insert into public.brands (name) values ('Funko') returning id`)
    const hlRel = await one(`insert into public.releases (brand_id, code, name, box_number, standalone) values ($1, 'AR-001', 'Aaron Burr #2', '2', true) returning id`, [hlFunko])
    const hlFig = await one(`insert into public.figures (release_id, code, name, variant, label, box_number) values ($1, 'AF-001', 'Aaron Burr', 'Standard', 'Aaron Burr #2', '2') returning id`, [hlRel])
    const hlCopy = await one(`insert into public.copies (code, release_id, figure_id, bucket, status, cost_cents, source_note) values ('AC-0001', $1, $2, 'greg', 'in_hand', 1234, 'Added in the app') returning id`, [hlRel, hlFig])
    const hlCopy2 = await one(`insert into public.copies (code, release_id, figure_id, bucket, status, source_note) values ('AC-0002', $1, $2, 'greg', 'in_hand', 'Added in the app') returning id`, [hlRel, hlFig])
    const hlTRel = await one(`insert into public.releases (brand_id, name) values ($1, 'Wednesday') returning id`, [brand])
    const hlTFig = await one(`insert into public.figures (release_id, code, name, variant) values ($1, 'AF-002', 'Wednesday', 'Hero') returning id`, [hlTRel])
    const hlTCopy = await one(`insert into public.copies (release_id, figure_id, bucket, status, cost_cents) values ($1, $2, 'for_sale', 'in_hand', 500) returning id`, [hlTRel, hlTFig])
    // Records that came from a data file earlier: they carry the file's IDs.
    const hlFileRel = await one(`insert into public.releases (brand_id, code, name) values ($1, 'R-001', 'From the file') returning id`, [brand])
    const hlFileFig = await one(`insert into public.figures (release_id, code, name, variant) values ($1, 'F-001', 'From the file', 'Hero') returning id`, [hlFileRel])
    const hlFileCopy = await one(`insert into public.copies (code, release_id, figure_id, bucket, status) values ('C-0001', $1, $2, 'for_sale', 'in_hand') returning id`, [hlFileRel, hlFileFig])
    const hlSoldCopy = await one(`insert into public.copies (code, release_id, figure_id, bucket, status) values ('SOLD-17-1', $1, $2, 'for_sale', 'sold') returning id`, [hlFileRel, hlFileFig])
    // A copy of the Pop added by hand that has been sold since (on his other device, say), and one that has been sent off.
    const hlHandSold = await one(`insert into public.copies (code, release_id, figure_id, bucket, status, cost_cents, source_note) values ('AC-0003', $1, $2, 'for_sale', 'sold', 800, 'Added in the app') returning id`, [hlRel, hlFig])
    const hlHandShipped = await one(`insert into public.copies (release_id, figure_id, bucket, status, source_note) values ($1, $2, 'for_sale', 'shipped', 'Added in the app') returning id`, [hlRel, hlFig])
    // What hangs off the hand-made records: a signature on the copy, and a hunt list entry for the figure.
    await q(`insert into public.copy_signatures (copy_id, signed_by, authenticated_by, signed_count) values ($1, 'Leslie Odom Jr.', 'JSA', 100)`, [hlCopy])
    await q(`update public.hunt_items set figure_id = $2, brand_id = $3 where id = $1`, [hlWant, hlFig, hlFunko])
    // Another user's figure happens to carry the ID my Pop is about to take. IDs are each user's own.
    await as(U2)
    await q(`update public.figures set code = 'FK-002' where id = $1`, [ltTheirFig])
    await as(U1)

    // The data file: the same Pop under the file's IDs with two copies, and the same Thrilljoy figure in a release the app has not got.
    const hlFile = {
      file_name: 'linked.xlsx',
      brands: [{ name: 'Funko' }, { name: 'Thrilljoy' }],
      storage_locations: [{ name: 'Top shelf', sort_order: 1 }],
      releases: [
        { brand: 'Funko', code: 'FK-002', name: 'Aaron Burr #02', box_number: '02', license: 'Hamilton', standalone: true },
        { brand: 'Thrilljoy', code: 'R-500', name: 'Wednesday (2026)', standalone: false },
      ],
      figures: [
        { release_code: 'FK-002', code: 'FK-002', name: 'Aaron Burr', variant: 'Standard', label: 'Aaron Burr #02', box_number: '02', pop_line: 'Pop! Broadway' },
        { release_code: 'R-500', code: 'F-500', name: 'Wednesday Addams', variant: 'Hero' },
      ],
      copies: [
        { code: 'FKC-0001', release_code: 'FK-002', figure_code: 'FK-002', bucket: 'kaitlyn', storage: 'Top shelf', boxed: true, cost_cents: 999, source_note: 'Funko file' },
        { code: 'FKC-0002', release_code: 'FK-002', figure_code: 'FK-002', bucket: 'kaitlyn', storage: 'Top shelf', boxed: true, source_note: 'Funko file' },
        { code: 'C-5001', release_code: 'R-500', figure_code: 'F-500', bucket: 'for_sale', storage: null, source_note: 'Thrilljoy file' },
      ],
    }
    const hlGood = {
      releases: [{ id: hlRel, code: 'FK-002' }],
      figures: [{ id: hlFig, code: 'FK-002' }, { id: hlTFig, code: 'F-500' }],
      copies: [{ id: hlCopy, code: 'FKC-0001' }, { id: hlTCopy, code: 'C-5001' }],
    }
    const hlLink = async (links: unknown, payload: unknown): Promise<Row> =>
      (await q('select public.sync_file_linked($1::jsonb, $2::jsonb) as counts', [JSON.stringify(links), JSON.stringify(payload)]))[0].counts
    const hlWatched = [hlRel, hlTRel, hlFileRel, hlFig, hlTFig, hlFileFig, hlCopy, hlCopy2, hlTCopy, hlFileCopy, hlSoldCopy, hlHandSold, hlHandShipped]
    // My rows and their IDs, in one line: how many of each kind, how many syncs were recorded, and the ID of each record above.
    const hlState = async (): Promise<string> => JSON.stringify((await q(`
      select (select count(*)::int from public.releases) as releases, (select count(*)::int from public.figures) as figures,
             (select count(*)::int from public.copies) as copies, (select count(*)::int from public.import_runs) as runs,
             (select count(*)::int from public.storage_locations) as places,
             (select string_agg(x.id::text || '=' || coalesce(x.code, 'none'), ' ' order by x.id)
              from (select id, code from public.releases union all select id, code from public.figures union all select id, code from public.copies) x
              where x.id = any($1::uuid[])) as ids`, [hlWatched]))[0])
    const hlCodeOf = async (table: string, rowId: string): Promise<string | null> => (await q(`select code from public.${table} where id = $1`, [rowId]))[0].code
    const hlBefore = await hlState()
    const hlRefused = async (name: string, links: unknown, pattern: RegExp, payload: unknown = hlFile) => {
      await raises(name, () => hlLink(links, payload), pattern)
      const hlNow = await hlState()
      ok(`${name}: nothing was changed`, hlNow === hlBefore, hlNow)
    }

    // The shape of what is sent.
    const hlShape = /^The links are not in the expected shape\.$/
    await hlRefused('links that are a list, not an object', [], hlShape)
    await hlRefused('links that are null', null, hlShape)
    await hlRefused('links that are a piece of text', 'figures', hlShape)
    await raises('links that are missing altogether', () => q('select public.sync_file_linked(null, $1::jsonb)', [JSON.stringify(hlFile)]), hlShape)
    await hlRefused('a list under a name the function does not know (it would be skipped, and a twin added)', { figure: hlGood.figures }, hlShape)
    await hlRefused('a known list next to an unknown one', { ...hlGood, listings: [] }, hlShape)
    await hlRefused('a list that is an object', { figures: {} }, hlShape)
    await hlRefused('a list that is a piece of text', { ...hlGood, copies: 'FKC-0001' }, hlShape)
    await hlRefused('a link that is not an object', { figures: [hlFig] }, hlShape)
    await hlRefused('a link with no record', { figures: [{ code: 'F-500' }] }, hlShape)
    await hlRefused('a link whose record is not an id', { figures: [{ id: 'AF-001', code: 'F-500' }] }, hlShape)
    await hlRefused('a link whose record is a number', { releases: [{ id: 5, code: 'R-500' }] }, hlShape)
    await hlRefused('a link with no ID to take', { figures: [{ id: hlFig }] }, hlShape)
    await hlRefused('a link whose ID is a number', { figures: [{ id: hlFig, code: 500 }] }, hlShape)
    await hlRefused('a link whose ID is null', { copies: [{ id: hlCopy, code: null }] }, hlShape)
    await hlRefused('one bad link among good ones', { ...hlGood, copies: [...hlGood.copies, { id: hlCopy2 }] }, hlShape)

    // The ID a record is to take must be a file's ID.
    const hlNotFile = (code: string) => new RegExp(`^The ID ${code} is not an ID from a data file\\. Look at the list again, then sync\\.$`)
    await hlRefused('one of the app\'s own IDs is not a file ID', { figures: [{ id: hlFig, code: 'AF-009' }] }, hlNotFile('AF-009'))
    await hlRefused('nor is any ID that starts with A', { releases: [{ id: hlRel, code: 'A-1' }] }, hlNotFile('A-1'))
    await hlRefused('small letters are refused', { figures: [{ id: hlFig, code: 'fk-002' }] }, hlNotFile('fk-002'))
    await hlRefused('an ID with no dash is refused', { figures: [{ id: hlFig, code: 'FK002' }] }, hlNotFile('FK002'))
    await hlRefused('an ID with a space after it is refused', { figures: [{ id: hlFig, code: 'FK-002 ' }] }, hlNotFile('FK-002 '))
    await hlRefused('an ID with a line break after it is refused', { figures: [{ id: hlFig, code: 'FK-002\n' }] }, /is not an ID from a data file/)
    await hlRefused('an ID with letters after the dash is refused', { copies: [{ id: hlCopy, code: 'FKC-00a1' }] }, hlNotFile('FKC-00a1'))
    await hlRefused('a sold-history ID is refused', { copies: [{ id: hlCopy, code: 'SOLD-17-1' }] }, hlNotFile('SOLD-17-1'))
    await hlRefused('an empty ID is refused', { copies: [{ id: hlCopy, code: '' }] }, /^The ID  is not an ID from a data file\./)
    await hlRefused('the first bad ID is the one named, and the good links with it are not made', { ...hlGood, copies: [{ id: hlCopy, code: 'FKC-0001' }, { id: hlTCopy, code: 'AC-0009' }, { id: hlCopy2, code: 'nope' }] }, hlNotFile('AC-0009'))

    // No record twice, no ID twice.
    await hlRefused('the same record twice in a list', { figures: [{ id: hlFig, code: 'FK-002' }, { id: hlFig, code: 'FK-003' }] }, /^A record was chosen to be linked twice\. Look at the list again, then sync\.$/)
    await hlRefused('the same record twice, written in capitals the second time', { figures: [{ id: hlFig, code: 'FK-002' }, { id: hlFig.toUpperCase(), code: 'FK-003' }] }, /chosen to be linked twice/)
    await hlRefused('the same record twice with the same ID', { copies: [{ id: hlCopy, code: 'FKC-0001' }, { id: hlCopy, code: 'FKC-0001' }] }, /chosen to be linked twice/)
    await hlRefused('the same ID for two records', { figures: [{ id: hlFig, code: 'F-500' }, { id: hlTFig, code: 'F-500' }] }, /^The ID F-500 was chosen for two records\. Look at the list again, then sync\.$/)
    await hlRefused('the same ID for two copies, among good links', { ...hlGood, copies: [{ id: hlCopy, code: 'FKC-0001' }, { id: hlCopy2, code: 'FKC-0002' }, { id: hlTCopy, code: 'FKC-0002' }] }, /^The ID FKC-0002 was chosen for two records\./)

    // The record must be mine and still there.
    const hlGone = /^A record chosen to be linked no longer exists\. Look at the list again, then sync\.$/
    await hlRefused('a figure that does not exist', { figures: [{ id: hlMissing, code: 'F-500' }] }, hlGone)
    await hlRefused('a figure\'s id in the list of releases', { releases: [{ id: hlFig, code: 'R-500' }] }, hlGone)
    await hlRefused('a copy\'s id in the list of figures', { figures: [{ id: hlCopy, code: 'F-500' }] }, hlGone)
    await hlRefused('a release\'s id in the list of copies', { copies: [{ id: hlRel, code: 'C-5001' }] }, hlGone)
    await hlRefused('another user\'s figure', { figures: [{ id: ltTheirFig, code: 'F-500' }] }, hlGone)
    await hlRefused('another user\'s release', { releases: [{ id: ltTheirRel, code: 'R-500' }] }, hlGone)
    await hlRefused('one missing copy among good links', { ...hlGood, copies: [...hlGood.copies, { id: hlMissing, code: 'FKC-0002' }] }, hlGone)

    // A record that already carries a file's ID is never given another.
    const hlLinkedAlready = (code: string) => new RegExp(`^The record with the ID ${code} is already linked to a data file\\.$`)
    await hlRefused('a figure that came from a file', { figures: [{ id: hlFileFig, code: 'F-777' }] }, hlLinkedAlready('F-001'))
    await hlRefused('a release that came from a file', { releases: [{ id: hlFileRel, code: 'R-777' }] }, hlLinkedAlready('R-001'))
    await hlRefused('a copy that came from a file', { copies: [{ id: hlFileCopy, code: 'C-7777' }] }, hlLinkedAlready('C-0001'))
    await hlRefused('a sold-history copy', { copies: [{ id: hlSoldCopy, code: 'C-7777' }] }, hlLinkedAlready('SOLD-17-1'))
    await hlRefused('a record given the file ID it already has', { figures: [{ id: hlFileFig, code: 'F-001' }] }, hlLinkedAlready('F-001'))
    await hlRefused('one already-linked figure among good links', { ...hlGood, figures: [...hlGood.figures, { id: hlFileFig, code: 'F-777' }] }, hlLinkedAlready('F-001'))

    // A copy is linked only while it is in stock: the sync never touches a sold copy, so the file's copy would never be added.
    const hlSoldSince = /^A copy chosen to be linked has been sold since\. Look at the list again, then sync\.$/
    await hlRefused('a hand-made copy that has been sold since', { copies: [{ id: hlHandSold, code: 'FKC-0002' }] }, hlSoldSince)
    await hlRefused('a hand-made copy with no ID that has been sent off', { copies: [{ id: hlHandShipped, code: 'FKC-0002' }] }, hlSoldSince)
    await hlRefused('one sold copy among good links', { ...hlGood, copies: [...hlGood.copies, { id: hlHandSold, code: 'FKC-0002' }] }, hlSoldSince)

    // The file's ID must be free among my records of the same kind.
    const hlUsed = (code: string) => new RegExp(`^The ID ${code} is already used by another record\\.$`)
    await hlRefused('a figure ID another figure of mine has', { figures: [{ id: hlFig, code: 'F-001' }] }, hlUsed('F-001'))
    await hlRefused('a release ID another release of mine has', { releases: [{ id: hlTRel, code: 'R-001' }] }, hlUsed('R-001'))
    await hlRefused('a copy ID another copy of mine has', { copies: [{ id: hlTCopy, code: 'C-0001' }] }, hlUsed('C-0001'))
    await hlRefused('one taken ID among good links', { ...hlGood, copies: [{ id: hlCopy, code: 'FKC-0001' }, { id: hlTCopy, code: 'C-0001' }] }, hlUsed('C-0001'))

    // Good links, but the sync itself refuses: the IDs are put back with it.
    await hlRefused('a sync that uses a storage place\'s earlier name', hlGood, /^This sync was stopped: the storage place Bag 02 is now called Top shelf/, { ...hlFile, storage_locations: [{ name: 'Bag 02', sort_order: 1 }] })
    await hlRefused('a file that is not in the expected shape', hlGood, /The file is empty or not in the expected shape\./, [])
    await hlRefused('a file that is null', hlGood, /The file is empty or not in the expected shape\./, null)
    await hlRefused('a file whose copy names a figure it does not hold', hlGood, /Copies: 1 have no ID or name a release, figure or storage location that does not exist\./,
      { ...hlFile, copies: [...hlFile.copies, { code: 'C-5002', release_code: 'R-500', figure_code: 'F-999', bucket: 'for_sale', storage: null }] })
    await hlRefused('a file whose figure names a release it does not hold', hlGood, /Figures: 1 have no ID or name a release that does not exist\./,
      { ...hlFile, figures: [...hlFile.figures, { release_code: 'R-999', code: 'F-501', name: 'Lost', variant: 'Hero' }] })
    // (Without the link, the very same file would add the Pop a second time: that is what the links prevent.)
    await raises('(a plain sync of this file would add twins)', async () => {
      await db.exec('begin')
      try {
        const hlPlain = (await q('select public.sync_file($1::jsonb) as counts', [JSON.stringify(hlFile)]))[0].counts
        if (hlPlain.figures_added === 2 && hlPlain.copies_added === 3 && (await hlCount('figures', `name = 'Aaron Burr'`)) === 2) throw new Error('two Aaron Burrs')
      } finally {
        await db.exec('rollback')
        await as(U1)
      }
    }, /two Aaron Burrs/)
    ok('and that was only tried, then undone', (await hlState()) === hlBefore, await hlState())

    // --- the links are made and the file is synced, in one step
    const hlFiguresBefore = await hlCount('figures'), hlReleasesBefore = await hlCount('releases'), hlCopiesBefore = await hlCount('copies'), hlRunsBefore = await hlCount('import_runs')
    const hlCounts = await hlLink(hlGood, hlFile)
    ok('the sync that follows the links updates the hand-made records instead of adding them again',
      hlCounts.releases_added === 1 && hlCounts.releases_updated === 1 && hlCounts.figures_added === 0 && hlCounts.figures_updated === 2 && hlCounts.copies_added === 1 && hlCounts.copies_updated === 2
      && hlCounts.copies_retired === 0, JSON.stringify(hlCounts))
    ok('no twin figure, one new release, one new copy', (await hlCount('figures')) === hlFiguresBefore && (await hlCount('releases')) === hlReleasesBefore + 1 && (await hlCount('copies')) === hlCopiesBefore + 1
      && (await hlCount('figures', `name = 'Aaron Burr'`)) === 1 && (await hlCount('figures', `code = 'FK-002'`)) === 1 && (await hlCount('releases', `code = 'FK-002'`)) === 1)
    ok('the sync was recorded once', (await hlCount('import_runs')) === hlRunsBefore + 1 && (await hlCount('import_runs', `file_name = 'linked.xlsx'`)) === 1)
    ok('no app-made ID is left on a linked record', (await hlCodeOf('releases', hlRel)) === 'FK-002' && (await hlCodeOf('figures', hlFig)) === 'FK-002' && (await hlCodeOf('figures', hlTFig)) === 'F-500'
      && (await hlCodeOf('copies', hlCopy)) === 'FKC-0001' && (await hlCodeOf('copies', hlTCopy)) === 'C-5001' && (await hlCount('releases', `code = 'AR-001'`)) === 0 && (await hlCount('figures', `code in ('AF-001', 'AF-002')`)) === 0
      && (await hlCount('copies', `code = 'AC-0001'`)) === 0)
    let hlAfter = (await q('select * from public.releases where id = $1', [hlRel]))[0]
    ok('the hand-made release is the same record, now with the file\'s ID, name, box number and license', hlAfter.owner_id === U1 && hlAfter.name === 'Aaron Burr #02' && hlAfter.box_number === '02' && hlAfter.license === 'Hamilton'
      && hlAfter.standalone === true && hlAfter.brand_id === hlFunko, JSON.stringify(hlAfter))
    hlAfter = (await q('select * from public.figures where id = $1', [hlFig]))[0]
    ok('the hand-made figure is the same record in the same release, with the file\'s details', hlAfter.release_id === hlRel && hlAfter.label === 'Aaron Burr #02' && hlAfter.box_number === '02' && hlAfter.pop_line === 'Pop! Broadway' && hlAfter.variant === 'Standard', JSON.stringify(hlAfter))
    hlAfter = (await q('select * from public.copies where id = $1', [hlCopy]))[0]
    ok('the hand-made copy is the same record: the cost typed by hand is kept, owner and storage follow the file', hlAfter.cost_cents === 1234 && hlAfter.bucket === 'kaitlyn' && hlAfter.storage_location_id === ltBag2
      && hlAfter.status === 'in_hand' && hlAfter.release_id === hlRel && hlAfter.figure_id === hlFig && hlAfter.source_note === 'Funko file', JSON.stringify(hlAfter))
    hlAfter = (await q('select * from public.copies where id = $1', [hlCopy2]))[0]
    ok('a hand-made copy that was not linked stays exactly as it was', hlAfter.code === 'AC-0002' && hlAfter.bucket === 'greg' && hlAfter.storage_location_id === null && hlAfter.source_note === 'Added in the app' && hlAfter.figure_id === hlFig)
    hlAfter = (await q(`select c.*, r.code as release_code from public.copies c join public.releases r on r.id = c.release_id where c.code = 'FKC-0002'`))[0]
    ok('the file\'s second copy is added to the same figure', hlAfter !== undefined && hlAfter.figure_id === hlFig && hlAfter.release_code === 'FK-002' && hlAfter.cost_cents === null && hlAfter.id !== hlCopy && hlAfter.id !== hlCopy2)
    // The Thrilljoy figure was linked without its release: the sync moves it, and its copy, into the file's release.
    const hlNewRel: string = (await q(`select id from public.releases where code = 'R-500'`))[0].id
    hlAfter = (await q('select * from public.figures where id = $1', [hlTFig]))[0]
    ok('a figure linked without its release moves to the file\'s release and takes the file\'s name', hlAfter.release_id === hlNewRel && hlAfter.name === 'Wednesday Addams' && hlAfter.variant === 'Hero', JSON.stringify(hlAfter))
    hlAfter = (await q('select * from public.copies where id = $1', [hlTCopy]))[0]
    ok('its copy, which had no ID at all, goes with it and keeps its cost', hlAfter.code === 'C-5001' && hlAfter.release_id === hlNewRel && hlAfter.figure_id === hlTFig && hlAfter.cost_cents === 500 && hlAfter.bucket === 'for_sale', JSON.stringify(hlAfter))
    hlAfter = (await q('select * from public.releases where id = $1', [hlTRel]))[0]
    ok('the hand-made release that was not linked is left alone, now empty', hlAfter.code === null && hlAfter.name === 'Wednesday' && (await hlCount('figures', 'release_id = $1', [hlTRel])) === 0)
    ok('the records that already had file IDs are untouched', (await hlCodeOf('releases', hlFileRel)) === 'R-001' && (await hlCodeOf('figures', hlFileFig)) === 'F-001' && (await hlCodeOf('copies', hlFileCopy)) === 'C-0001' && (await hlCodeOf('copies', hlSoldCopy)) === 'SOLD-17-1')
    hlSigRow = (await hlSig(hlCopy))!
    ok('what hangs off a linked record still does: the copy\'s signature and the figure\'s hunt list entry', hlSigRow !== undefined && hlSigRow.signed_by === 'Leslie Odom Jr.' && hlSigRow.signed_count === 100 && (await hlHunt(hlWant)).figure_id === hlFig)
    ok('no ID is on two of my records', (await q(`select count(*)::int n from (select code from public.copies where code is not null group by code having count(*) > 1 union all select code from public.figures where code is not null group by code having count(*) > 1
      union all select code from public.releases where code is not null group by code having count(*) > 1) d`))[0].n === 0)

    // The same request again (a retry after a lost reply): the records are linked already, so it is refused and changes nothing.
    const hlLinkedState = await hlState()
    await raises('the same links a second time are refused', () => hlLink(hlGood, hlFile), /^The record with the ID FK-002 is already linked to a data file\.$/)
    ok('and the refused retry changed nothing', (await hlState()) === hlLinkedState, await hlState())
    // The same file with no links chosen is a plain sync, and has nothing left to add.
    for (const [hlName, hlNone] of [['an empty object', {}], ['empty lists', { releases: [], figures: [], copies: [] }], ['lists that are null', { releases: null, figures: null }]] as Array<[string, unknown]>) {
      const hlAgain = await hlLink(hlNone, hlFile)
      ok(`no links (${hlName}): the file is synced as usual and adds nothing`, hlAgain.releases_added === 0 && hlAgain.figures_added === 0 && hlAgain.copies_added === 0 && hlAgain.copies_retired === 0 && hlAgain.releases_updated === 2
        && hlAgain.figures_updated === 2 && hlAgain.copies_updated === 3, JSON.stringify(hlAgain))
    }
    const hlPlainAgain = (await q('select public.sync_file($1::jsonb) as counts', [JSON.stringify(hlFile)]))[0].counts
    ok('and so does the ordinary sync', hlPlainAgain.releases_added === 0 && hlPlainAgain.figures_added === 0 && hlPlainAgain.copies_added === 0, JSON.stringify(hlPlainAgain))
    ok('syncing again made no new records', (await hlCount('figures')) === hlFiguresBefore && (await hlCount('releases')) === hlReleasesBefore + 1 && (await hlCount('copies')) === hlCopiesBefore + 1 && (await hlCount('import_runs')) === hlRunsBefore + 5)
    ok('and the cost typed by hand is still there', (await q('select cost_cents from public.copies where id = $1', [hlCopy]))[0].cost_cents === 1234)
    const hlMine = await hlState()

    // --- another signed-in user sees and changes nothing
    await as(U2)
    ok('another user sees none of my hunt list or signatures', (await hlCount('hunt_items')) === 0 && (await hlCount('copy_signatures')) === 0)
    await q(`update public.hunt_items set name = 'Not yours', found_on = '2026-11-30' where id = $1`, [hlWant])
    await q(`delete from public.hunt_items where id = $1`, [hlLinkedItem])
    await q(`update public.copy_signatures set signed_by = 'Not yours' where copy_id = $1`, [hlSigned])
    await q(`delete from public.copy_signatures where copy_id = $1`, [hlCopy])
    await raises('another user cannot add a hunt item in my name', () => q(`insert into public.hunt_items (owner_id, name) values ('${U1}', 'Planted')`), /row-level security/)
    await raises('another user cannot add a signature in my name', () => q(`insert into public.copy_signatures (owner_id, copy_id, signed_by) values ('${U1}', '${hlSigned3}', 'Planted')`), /row-level security/)
    // Nor in their own name on a copy of mine: a copy has room for one signature, and theirs would take it.
    await raises('another user cannot add a signature of their own to my copy', () => q(`insert into public.copy_signatures (copy_id, signed_by) values ('${hlSigned3}', 'Planted')`), /row-level security/)
    await raises('nor on my copy with their own name spelled out', () => q(`insert into public.copy_signatures (owner_id, copy_id, signed_by) values ('${U2}', '${hlCopy2}', 'Planted')`), /row-level security/)
    await raises('another user cannot link my figure', () => hlLink({ figures: [{ id: hlFileFig, code: 'F-900' }] }, { file_name: 'theirs.xlsx' }), hlGone)
    await raises('another user cannot link my hand-made copy', () => hlLink({ copies: [{ id: hlCopy2, code: 'FKC-0900' }] }, { file_name: 'theirs.xlsx' }), hlGone)
    await raises('their own figure that already has a file ID is refused in the same words', () => hlLink({ figures: [{ id: ltTheirFig, code: 'FK-900' }] }, { file_name: 'theirs.xlsx' }), hlLinkedAlready('FK-002'))
    // Their own hand-made release may take an ID that one of MY releases has: IDs are each user's own.
    const hlTheirCounts = await hlLink({ releases: [{ id: ltTheirRel, code: 'R-001' }] }, { file_name: 'theirs-linked.xlsx', releases: [{ brand: 'Their brand', code: 'R-001', name: 'Their release, from the file' }] })
    hlAfter = (await q('select * from public.releases where id = $1', [ltTheirRel]))[0]
    ok('their own link works for them, even with an ID I also use', hlTheirCounts.releases_added === 0 && hlTheirCounts.releases_updated === 1 && hlAfter.code === 'R-001' && hlAfter.name === 'Their release, from the file' && hlAfter.owner_id === U2, JSON.stringify(hlTheirCounts))
    const hlTheirItem = await one(`insert into public.hunt_items (name, figure_id) values ('Theirs', $1) returning id`, [ltTheirFig])
    ok('their own hunt item is theirs', (await hlHunt(hlTheirItem)).owner_id === U2 && (await hlCount('hunt_items')) === 1)

    // --- not signed in
    await as('', 'anon')
    for (const [name, call] of [
      ['sync_file_linked', `select public.sync_file_linked('{}'::jsonb, '{}'::jsonb)`],
      ['hunt_items', 'select * from public.hunt_items'],
      ['hunt_items (adding)', `insert into public.hunt_items (owner_id, name) values ('${U1}', 'Planted')`],
      ['hunt_items (changing)', `update public.hunt_items set name = 'Planted'`],
      ['hunt_items (removing)', 'delete from public.hunt_items'],
      ['copy_signatures', 'select * from public.copy_signatures'],
      ['copy_signatures (adding)', `insert into public.copy_signatures (owner_id, copy_id, signed_by) values ('${U1}', '${hlSigned3}', 'Planted')`],
      ['copy_signatures (changing)', `update public.copy_signatures set signed_by = 'Planted'`],
      ['copy_signatures (removing)', 'delete from public.copy_signatures'],
    ]) {
      await raises(`anon cannot use ${name}`, () => q(call), /permission denied/)
    }
    await as('', 'authenticated')
    await raises('sync_file_linked needs a signed-in user', () => hlLink({ copies: [{ id: hlCopy2, code: 'FKC-0900' }] }, hlFile), /Not signed in/)
    ok('with no user id nothing of mine can be seen', (await hlCount('hunt_items')) === 0 && (await hlCount('copy_signatures')) === 0)

    // --- everything of mine is as I left it
    await as(U1)
    ok('my records and their IDs are as I left them', (await hlState()) === hlMine, await hlState())
    hlRow = await hlHunt(hlWant)
    ok('my hunt list is as I left it', (await hlCount('hunt_items')) === 2 && hlRow.name === 'Aaron Burr' && hlRow.found_on === null && hlRow.figure_id === hlFig && (await hlHunt(hlLinkedItem)).name === 'Wanted (Rare Chase)'
      && (await hlHunt(hlTheirItem)) === undefined, JSON.stringify(hlRow))
    ok('my signatures are as I left them', (await hlCount('copy_signatures')) === 2 && (await hlSig(hlSigned))!.signed_by === 'Lin-Manuel Miranda' && (await hlSig(hlCopy))!.signed_by === 'Leslie Odom Jr.')
    await q(`insert into public.copy_signatures (copy_id, signed_by) values ($1, 'Daveed Diggs')`, [hlSigned3])
    await q(`update public.copy_signatures set authenticated_by = 'PSA' where copy_id = $1`, [hlSigned3])
    ok('and I can still sign a copy of mine that another user tried to sign', (await hlSig(hlSigned3))!.signed_by === 'Daveed Diggs' && (await hlSig(hlSigned3))!.authenticated_by === 'PSA' && (await hlSig(hlSigned3))!.owner_id === U1)
    ok('my release that shares an ID with theirs kept its own name', (await q('select name from public.releases where id = $1', [hlFileRel]))[0].name === 'From the file')

    // --- sync_file_linked: a linked copy that was marked "on its way" becomes "in hand" (the file lists what he holds).
    // He added two copies of the Pop by hand as on their way. One has arrived and is in the file as FKC-0003, in a
    // storage place; he also marked one of the file's own copies (FKC-0002) as on its way by hand, which is his to say.
    const owCopy = await one(`insert into public.copies (code, release_id, figure_id, bucket, status, cost_cents, source_note) values ('AC-0010', $1, $2, 'kaitlyn', 'incoming', 700, 'Added in the app') returning id`, [hlRel, hlFig])
    const owStill = await one(`insert into public.copies (code, release_id, figure_id, bucket, status, source_note) values ('AC-0011', $1, $2, 'kaitlyn', 'incoming', 'Added in the app') returning id`, [hlRel, hlFig])
    await q(`update public.copies set status = 'incoming' where code = 'FKC-0002'`)
    const owFile = { ...hlFile, file_name: 'arrived.xlsx', copies: [...hlFile.copies, { code: 'FKC-0003', release_code: 'FK-002', figure_code: 'FK-002', bucket: 'kaitlyn', storage: 'Top shelf', boxed: true, source_note: 'Funko file' }] }
    // Refused (the sync itself refuses the file): the status is put back with the ID.
    await raises('a linked sync that is refused', () => hlLink({ copies: [{ id: owCopy, code: 'FKC-0003' }] }, []), /The file is empty or not in the expected shape\./)
    let owRow = (await q('select code, status from public.copies where id = $1', [owCopy]))[0]
    ok('a refused linked sync leaves the copy on its way, under its own ID', owRow.code === 'AC-0010' && owRow.status === 'incoming', JSON.stringify(owRow))
    const owCounts = await hlLink({ copies: [{ id: owCopy, code: 'FKC-0003' }] }, owFile)
    owRow = (await q('select code, status, cost_cents, storage_location_id, source_note from public.copies where id = $1', [owCopy]))[0]
    ok('a linked copy that was on its way is in hand, in the place the file says, with its cost kept', owCounts.copies_added === 0 && owRow.code === 'FKC-0003' && owRow.status === 'in_hand' && owRow.cost_cents === 700
      && owRow.storage_location_id === ltBag2 && owRow.source_note === 'Funko file', JSON.stringify({ owCounts, owRow }))
    ok('a copy on its way that was not linked stays on its way', (await copyStatus(owStill)) === 'incoming' && (await hlCodeOf('copies', owStill)) === 'AC-0011')
    ok('and so does a copy from the file that he marked as on its way himself: the sync keeps a status set in the app', (await q(`select status from public.copies where code = 'FKC-0002'`))[0].status === 'incoming')
    await q(`update public.copies set status = 'in_hand' where code = 'FKC-0002'`)
    await q('delete from public.copies where id = $1', [owStill])

    // --- 0013: a copy that was sold and then refunded leaves stock with a sync like any other copy, and can come back.
    // Three copies from the file, in stock. One is sold and the sale refunded (back in stock, the sale kept as history);
    // one is sold through a sale that stands; one was never sold. Then all three are gone from the file.
    const rfCopy = async (code: string) => one(`insert into public.copies (code, release_id, figure_id, bucket, status, source_note) values ($1, $2, $3, 'for_sale', 'in_hand', 'From the file') returning id`, [code, hlFileRel, hlFileFig])
    const rfRefunded = await rfCopy('C-8001'), rfSold = await rfCopy('C-8002'), rfPlain = await rfCopy('C-8003')
    const RF1 = '10000000-0000-4000-8000-0000000000f1', RF2 = '10000000-0000-4000-8000-0000000000f2'
    await sell({ new_id: RF1, code: 'S-801', platform_id: vinted, listing_id: null, sold_on: '2026-11-29', sale_price_cents: 1000, status: 'complete', copy_ids: [rfRefunded] })
    await q('select public.refund_sale($1)', [RF1])
    await sell({ new_id: RF2, code: 'S-802', platform_id: vinted, listing_id: null, sold_on: '2026-11-29', sale_price_cents: 1000, status: 'to_ship', copy_ids: [rfSold] })
    ok('after the refund the copy is back in stock and its refunded sale is kept', (await copyStatus(rfRefunded)) === 'in_hand' && (await sale(RF1)).status === 'refunded'
      && (await hlCount('sale_copies', 'copy_id = $1', [rfRefunded])) === 1 && (await copyStatus(rfSold)) === 'sold')
    // What the app sends for a file these have left, worked out by the app's own rule from the same rows.
    const rfDb = async (): Promise<Db> => ({
      ...EMPTY_DB,
      copies: (await q('select id, code, release_id, figure_id, bucket, storage_location_id, status, cost_cents from public.copies')) as Db['copies'],
      sales: (await q('select id, code, status from public.sales')) as Db['sales'],
      saleCopies: (await q('select sale_id, copy_id from public.sale_copies')) as Db['saleCopies'],
    })
    const rfData = (copies: Row[]): ImportData => ({ file_name: 'refunds.xlsx', brands: [], storage_locations: [], storage_renames: [], platforms: [], releases: [], figures: [], copies, listings: [], listing_figures: [], listing_copies: [], sales: [], sale_copies: [] } as unknown as ImportData)
    // (One copy of the family stays in the file, so the app knows which IDs this file speaks for.)
    const rfStays = { code: 'C-0001', release_code: 'R-001', figure_code: 'F-001', bucket: 'for_sale', storage: null, status: 'in_hand', flaw: false }
    const rfLeaving = buildSync(rfData([rfStays]), await rfDb(), '2026-11-30')
    ok('the app lists the refunded copy and the never-sold copy as leaving, not the one on a sale that stands',
      ['C-8001', 'C-8003'].every((code) => rfLeaving.payload.retire_copy_codes.includes(code)) && !rfLeaving.payload.retire_copy_codes.includes('C-8002'), JSON.stringify(rfLeaving.payload.retire_copy_codes))
    const rfGone = (await q('select public.sync_file($1::jsonb) as counts', [JSON.stringify({ file_name: 'refunds.xlsx', retire_copy_codes: ['C-8001', 'C-8002', 'C-8003'], retire_note: 'Left the file.' })]))[0].counts
    let rfRow = (await q('select status, source_note from public.copies where id = $1', [rfRefunded]))[0]
    ok('a sync takes the refunded copy out of stock, with the note, as well as the copy that was never sold', rfGone.copies_retired === 2 && rfRow.status === 'sold' && /Left the file\.$/.test(rfRow.source_note)
      && (await copyStatus(rfPlain)) === 'sold', JSON.stringify({ rfGone, rfRow }))
    rfRow = (await q('select status, source_note from public.copies where id = $1', [rfSold]))[0]
    ok('a copy on a sale that stands is never touched', rfRow.status === 'sold' && rfRow.source_note === 'From the file', JSON.stringify(rfRow))
    const rfGoneAgain = (await q('select public.sync_file($1::jsonb) as counts', [JSON.stringify({ file_name: 'refunds.xlsx', retire_copy_codes: ['C-8001', 'C-8002', 'C-8003'], retire_note: 'Left the file.' })]))[0].counts
    ok('the same sync again has nothing left to take out', rfGoneAgain.copies_retired === 0, JSON.stringify(rfGoneAgain))
    // A later file lists all three again: the two a sync took out come back in stock; the one sold for real stays sold.
    const rfListed = ['C-8001', 'C-8002', 'C-8003'].map((code) => ({ ...rfStays, code }))
    const rfBack = buildSync(rfData([rfStays, ...rfListed]), await rfDb(), '2026-11-30')
    ok('the app says which two come back, by the same rule', JSON.stringify(rfBack.summary.returning) === JSON.stringify(['C-8001 Sealed blind box', 'C-8003 Sealed blind box']) && !rfBack.payload.retire_copy_codes.some((code) => code.startsWith('C-800')),
      JSON.stringify([rfBack.summary.returning, rfBack.payload.retire_copy_codes]))
    await q('select public.sync_file($1::jsonb)', [JSON.stringify({ file_name: 'refunds.xlsx', copies: rfListed.map((row) => ({ ...row, source_note: 'Back in the file' })) })])
    ok('listed again, the refunded copy and the never-sold copy are back in stock; the one on a sale that stands stays sold', (await copyStatus(rfRefunded)) === 'in_hand' && (await copyStatus(rfPlain)) === 'in_hand'
      && (await copyStatus(rfSold)) === 'sold' && (await q('select source_note from public.copies where id = $1', [rfSold]))[0].source_note === 'From the file')

    await db.exec('reset role')
    // 0013 changed the two conditions about sales in sync_batch_unchecked, and nothing else anywhere.
    const rfOld1 = `(public.copies.status = 'sold' and not exists (select 1 from public.sale_copies sc where sc.copy_id = public.copies.id))`
    const rfNew1 = `(public.copies.status = 'sold' and not exists (select 1 from public.sale_copies sc join public.sales s on s.id = sc.sale_id where sc.copy_id = public.copies.id and s.status <> 'refunded'))`
    const rfOld2 = `and not exists (select 1 from public.sale_copies sc where sc.copy_id = c.id);`
    const rfNew2 = `and not exists (select 1 from public.sale_copies sc join public.sales s on s.id = sc.sale_id where sc.copy_id = c.id and s.status <> 'refunded');`
    ok('0013 leaves every column, rule and other function as it was, and who may run the sync as it was', rfBefore.shape.length > 1000 && rfAfter.shape === rfBefore.shape,
      rfAfter.shape.split('\n').filter((line) => !rfBefore.shape.split('\n').includes(line)).join(' | '))
    ok('0013 changes only the two conditions about sales in the sync', rfBefore.sync.split(rfOld1).length === 2 && rfBefore.sync.split(rfOld2).length === 2 && rfAfter.sync !== rfBefore.sync
      && rfAfter.sync === rfBefore.sync.replace(rfOld1, rfNew1).replace(rfOld2, rfNew2))
    ok('the refunded-copies migration is recorded', (await q(`select count(*)::int n from public.schema_migrations where version = '0013_sync_refunded_copies'`))[0].n === 1)
    const hlTables = ['hunt_items', 'copy_signatures']
    const locks12 = await q(`select c.relname, c.relrowsecurity as rls, (select count(*)::int from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) as policies,
      has_table_privilege('anon', c.oid, 'select') as anon_read, has_table_privilege('anon', c.oid, 'insert') or has_table_privilege('anon', c.oid, 'update') or has_table_privilege('anon', c.oid, 'delete') as anon_write,
      has_table_privilege('anon', c.oid, 'truncate') as anon_truncate, has_table_privilege('authenticated', c.oid, 'truncate') as auth_truncate,
      has_table_privilege('authenticated', c.oid, 'select') and has_table_privilege('authenticated', c.oid, 'insert') and has_table_privilege('authenticated', c.oid, 'update') and has_table_privilege('authenticated', c.oid, 'delete') as auth_everyday
      from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = any($1::text[])`, [hlTables])
    ok('the hunt list and signature tables are locked', locks12.length === 2 && locks12.every((r) => r.rls === true && r.policies === 1 && r.anon_read === false && r.anon_write === false && r.anon_truncate === false && r.auth_truncate === false && r.auth_everyday === true), JSON.stringify(locks12))
    const policies12 = await q(`select tablename, cmd, roles::text as roles, qual, with_check from pg_policies where schemaname = 'public' and tablename = any($1::text[])`, [hlTables])
    ok('each of the two policies compares the row\'s owner to the signed-in user, for reading and for writing', policies12.length === 2 && policies12.every((r) => r.cmd === 'ALL' && r.roles === '{authenticated}'
      && /auth\.uid\(\)/.test(r.qual) && /owner_id/.test(r.qual) && /auth\.uid\(\)/.test(r.with_check) && /owner_id/.test(r.with_check)), JSON.stringify(policies12))
    const hlTriggers = await q(`select c.relname from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_proc p on p.oid = t.tgfoid
      where not t.tgisinternal and p.proname = 'set_updated_at' and c.relname = any($1::text[]) order by c.relname`, [hlTables])
    ok('both tables keep their "last changed" time', hlTriggers.map((r) => r.relname).join() === 'copy_signatures,hunt_items', JSON.stringify(hlTriggers))
    ok('the hunt list can be looked up by figure', (await q(`select count(*)::int n from pg_indexes where schemaname = 'public' and tablename = 'hunt_items' and indexdef like '%(figure_id)%'`))[0].n === 1)
    const acl12 = await q(`select p.proname, pg_get_function_identity_arguments(p.oid) as args, has_function_privilege('anon', p.oid, 'execute') anon, has_function_privilege('authenticated', p.oid, 'execute') auth,
      has_function_privilege('public', p.oid, 'execute') everyone, p.prosecdef, (select count(*)::int from unnest(p.proconfig) c where c = 'search_path=""') as empty_path
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'sync_file_linked'`)
    ok('sync_file_linked is for the signed-in user only, runs with their rights, and looks nowhere by default', acl12.length === 1 && acl12[0].args === 'links jsonb, payload jsonb' && acl12[0].anon === false && acl12[0].auth === true
      && acl12[0].everyone === false && acl12[0].prosecdef === false && acl12[0].empty_path === 1, JSON.stringify(acl12))
    ok('nothing that existed before was changed: every column, rule and function is as it was', hlExistingBefore.length > 1000 && hlExistingAfter === hlExistingBefore,
      hlExistingAfter.split('\n').filter((line) => !hlExistingBefore.split('\n').includes(line)).concat(hlExistingBefore.split('\n').filter((line) => !hlExistingAfter.split('\n').includes(line))).join(' | '))
    ok('the hunt list migration is recorded', (await q(`select count(*)::int n from public.schema_migrations where version = '0012_hunt_signed_links'`))[0].n === 1)

    // ===================================================================================
    // His own photos (0014)
    // ===================================================================================
    await as(U1)
    const mpMissing = '77777777-7777-4777-8777-777777777777'
    const mpRel = await one(`insert into public.releases (brand_id, name) values ($1, 'Photo shoot') returning id`, [brand])
    const mpFigure = async (name: string): Promise<string> => one(`insert into public.figures (release_id, name, variant) values ($1, $2, 'Hero') returning id`, [mpRel, name])
    const mpCopyOf = async (figure: string | null): Promise<string> => one(`insert into public.copies (release_id, figure_id, bucket, status) values ($1, $2, 'for_sale', 'in_hand') returning id`, [mpRel, figure])
    // Figure A has two copies, B has one, C has none (it is removed further down). One sealed box belongs to no figure.
    const mpA = await mpFigure('Photo A'), mpB = await mpFigure('Photo B'), mpC = await mpFigure('Photo C')
    const mpA1 = await mpCopyOf(mpA), mpA2 = await mpCopyOf(mpA), mpB1 = await mpCopyOf(mpB), mpSealed = await mpCopyOf(null)
    const mpCopyNames: Record<string, string> = { [mpA1]: 'A1', [mpA2]: 'A2', [mpB1]: 'B1', [mpSealed]: 'sealed' }
    // Where the app keeps his own photos: <user id>/mine/<photo id>.jpg (a short name stands in for the id here).
    const mpPath = (name: string, user = U1): string => `${user}/mine/${name}.jpg`
    const mpThumb = (name: string, user = U1): string => `${user}/mine/${name}_t.jpg`
    const mpAdd = async (name: string, figure: string | null = null, more: { copy?: string; main?: boolean; sort?: number } = {}): Promise<string> =>
      one(`insert into public.my_photos (figure_id, copy_id, path, thumb_path, bytes, is_main, sort_order) values ($1, $2, $3, $4, 300000, $5, $6) returning id`,
        [figure, more.copy ?? null, mpPath(name), mpThumb(name), more.main ?? false, more.sort ?? 0])
    const mpPhoto = async (id: string): Promise<Row> => (await q('select * from public.my_photos where id = $1', [id]))[0]
    const mpCount = async (where = 'true', params?: unknown[]): Promise<number> => (await q(`select count(*)::int n from public.my_photos where ${where}`, params))[0].n
    // The photos in one place (a figure, or Unsorted), in order: name, * for the main one, @ its place, : its copy.
    const mpOn = async (figure: string | null): Promise<string> =>
      (await q(`select path, is_main, sort_order, copy_id from public.my_photos where figure_id is not distinct from $1::uuid order by sort_order, created_at, id`, [figure]))
        .map((r) => `${String(r.path).split('/').pop()!.replace('.jpg', '')}${r.is_main ? '*' : ''}@${r.sort_order}${r.copy_id ? `:${mpCopyNames[r.copy_id]}` : ''}`).join(' ')
    // Every photo I can see, with the mark the database puts on a row each time it is written (so "nothing was
    // written" can be told apart from "written back the same").
    const mpEverything = async (): Promise<string> => JSON.stringify(await q(`select id, owner_id, figure_id, copy_id, path, thumb_path, bytes, is_main, sort_order, updated_at::text as changed, xmin::text as written from public.my_photos order by id`))
    // Called the way the app calls them: by the names of what is sent.
    const mpAssign = (ids: Array<string | null> | null, figure: string | null, copyId: string | null = null) =>
      q('select public.assign_my_photos(photo_ids => $1::uuid[], figure => $2::uuid, copy => $3::uuid)', [ids, figure, copyId])
    // `figure` is where the device believes the photo is (what its screen showed when he tapped).
    const mpMain = (photo: string | null, figure: string | null) => q('select public.set_main_my_photo(photo => $1::uuid, figure => $2::uuid)', [photo, figure])
    const mpCopy = (photo: string | null, figure: string | null, copyId: string | null) =>
      q('select public.set_my_photo_copy(photo => $1::uuid, figure => $2::uuid, copy => $3::uuid)', [photo, figure, copyId])
    const mpOrder = (ids: Array<string | null> | null) => q('select public.order_my_photos(photo_ids => $1::uuid[])', [ids])
    const mpRefused = async (name: string, run: () => Promise<unknown>, pattern: RegExp) => {
      const before = await mpEverything()
      await raises(name, run, pattern)
      ok(`${name}: nothing was changed`, (await mpEverything()) === before)
    }
    const mpUnchanged = async (name: string, run: () => Promise<unknown>) => {
      const before = await mpEverything()
      await run()
      ok(name, (await mpEverything()) === before, await mpEverything())
    }

    // --- my_photos: the table's own rules
    const mpFirst = await one(`insert into public.my_photos (path, thumb_path, bytes) values ($1, $2, 1) returning id`, [mpPath('first'), mpThumb('first')])
    let mpRow = await mpPhoto(mpFirst)
    ok('a photo needs only its two files and its size: it is mine, Unsorted, not a main photo and of no copy', mpRow.owner_id === U1 && mpRow.figure_id === null && mpRow.copy_id === null && mpRow.is_main === false
      && mpRow.sort_order === 0 && mpRow.width === null && mpRow.height === null && mpRow.bytes === 1 && mpRow.created_at !== null && mpRow.updated_at !== null && /^[0-9a-f-]{36}$/.test(mpRow.id), JSON.stringify(mpRow))
    // The app makes the id up before the upload starts, so a second try cannot add the photo twice.
    const MP1 = '14000000-0000-4000-8000-000000000001'
    const mpInsert = `insert into public.my_photos (id, figure_id, copy_id, path, thumb_path, width, height, bytes, is_main, sort_order) values ($1, $2, $3, $4, $5, 1600, 1200, 412345, true, 1) returning id`
    ok('the id the app made up is the photo\'s id', (await one(mpInsert, [MP1, mpA, mpA1, mpPath(MP1), mpThumb(MP1)])) === MP1)
    mpRow = await mpPhoto(MP1)
    ok('a photo added straight onto a figure and a copy, as its main photo, with its pixel size', mpRow.figure_id === mpA && mpRow.copy_id === mpA1 && mpRow.is_main === true && mpRow.sort_order === 1
      && mpRow.width === 1600 && mpRow.height === 1200 && mpRow.bytes === 412345 && mpRow.path === mpPath(MP1) && mpRow.thumb_path === mpThumb(MP1), JSON.stringify(mpRow))
    await raises('the same id a second time adds no second photo', () => q(mpInsert, [MP1, mpA, mpA1, mpPath('other'), mpThumb('other')]), /my_photos_pkey|duplicate key/)
    await raises('the same file cannot be recorded twice', () => q(`insert into public.my_photos (path, thumb_path, bytes) values ($1, $2, 5)`, [mpPath('first'), mpThumb('again')]), /my_photos_owner_id_path_key|duplicate key/)
    ok('what the app reads for each photo is all there', (await q('select id, figure_id, copy_id, path, thumb_path, width, height, bytes, is_main, sort_order, created_at from public.my_photos')).length === 2)
    for (const [name, columns, values] of [
      ['a blank path', 'path, thumb_path, bytes', `'   ', 't.jpg', 5`],
      ['no path', 'thumb_path, bytes', `'t.jpg', 5`],
      ['a blank thumbnail path', 'path, thumb_path, bytes', `'p.jpg', '', 5`],
      ['no thumbnail path', 'path, bytes', `'p.jpg', 5`],
      ['no size', 'path, thumb_path', `'p.jpg', 't.jpg'`],
      ['a size of zero', 'path, thumb_path, bytes', `'p.jpg', 't.jpg', 0`],
      ['a size below zero', 'path, thumb_path, bytes', `'p.jpg', 't.jpg', -5`],
      ['a width of zero', 'path, thumb_path, bytes, width', `'p.jpg', 't.jpg', 5, 0`],
      ['a height below zero', 'path, thumb_path, bytes, height', `'p.jpg', 't.jpg', 5, -1`],
      ['no word on whether it is the main photo', 'path, thumb_path, bytes, is_main', `'p.jpg', 't.jpg', 5, null`],
      ['no place in the order', 'path, thumb_path, bytes, sort_order', `'p.jpg', 't.jpg', 5, null`],
    ]) {
      await raises(`a photo with ${name} is refused`, () => q(`insert into public.my_photos (${columns}) values (${values})`), /violates check constraint|violates not-null constraint/)
    }
    await raises('a photo of a copy must be on a figure', () => q(`insert into public.my_photos (copy_id, path, thumb_path, bytes) values ($1, 'p.jpg', 't.jpg', 5)`, [mpA1]), /my_photos_copy_needs_figure/)
    await raises('an Unsorted photo cannot be added as a main photo', () => q(`insert into public.my_photos (path, thumb_path, bytes, is_main) values ('p.jpg', 't.jpg', 5, true)`), /my_photos_main_needs_figure/)
    await raises('nor be made a main photo afterwards', () => q(`update public.my_photos set is_main = true where id = $1`, [mpFirst]), /my_photos_main_needs_figure/)
    await raises('nor be given a copy afterwards', () => q(`update public.my_photos set copy_id = $2 where id = $1`, [mpFirst, mpA1]), /my_photos_copy_needs_figure/)
    await raises('a figure that does not exist is refused', () => q(`insert into public.my_photos (figure_id, path, thumb_path, bytes) values ($1, 'p.jpg', 't.jpg', 5)`, [mpMissing]), /foreign key/)
    await raises('a copy that does not exist is refused', () => q(`insert into public.my_photos (figure_id, copy_id, path, thumb_path, bytes) values ($1, $2, 'p.jpg', 't.jpg', 5)`, [mpA, mpMissing]), /foreign key/)
    await raises('a second main photo on the same figure is refused', () => q(`insert into public.my_photos (figure_id, path, thumb_path, bytes, is_main) values ($1, 'p.jpg', 't.jpg', 5, true)`, [mpA]), /my_photos_one_main_per_figure|duplicate key/)
    const mpSecond = await mpAdd('second', mpA)
    await raises('and so is making a second one main with a plain change', () => q(`update public.my_photos set is_main = true where id = $1`, [mpSecond]), /my_photos_one_main_per_figure|duplicate key/)
    const mpOtherMain = await mpAdd('othermain', mpB, { main: true })
    ok('each figure has its own main photo, and any number of photos can be Unsorted or not main', (await mpCount('is_main')) === 2 && (await mpAdd('loose1')) !== (await mpAdd('loose2')) && (await mpCount('figure_id is null')) === 3)
    ok('only the failed tries are missing: nothing was half added', (await mpCount()) === 6 && (await mpCount(`path in ('p.jpg', '   ') or path like '%/other.jpg'`)) === 0)
    // The "last changed" time moves with every change.
    await q(`update public.my_photos set updated_at = '2026-01-01T00:00:00Z' where id = $1`, [mpFirst])
    await q(`update public.my_photos set sort_order = 4 where id = $1`, [mpFirst])
    mpRow = await mpPhoto(mpFirst)
    ok('a change moves the "last changed" time on', mpRow.sort_order === 4 && new Date(mpRow.updated_at) > new Date('2026-11-01T00:00:00Z'), JSON.stringify(mpRow))
    // Removing a photo is a plain removal of its row (the app then removes the two files).
    await q('delete from public.my_photos')
    ok('photos are removed with a plain removal', (await mpCount()) === 0 && mpOtherMain !== mpSecond)

    // --- assign_my_photos: out of Unsorted, between figures, back to Unsorted
    const mpPa = await mpAdd('a', null, { sort: 1 }), mpPb = await mpAdd('b', null, { sort: 2 }), mpPc = await mpAdd('c', null, { sort: 3 }), mpPd = await mpAdd('d', null, { sort: 4 }), mpPe = await mpAdd('e', null, { sort: 5 })
    ok('(five photos wait in Unsorted)', (await mpOn(null)) === 'a@1 b@2 c@3 d@4 e@5' && (await mpOn(mpA)) === '')
    // Two go on figure A, which has no photos: in the order given (a photo named twice counts once), the first one main.
    const mpTouched = (await mpPhoto(mpPb)).updated_at
    await mpAssign([mpPb, mpPa, mpPb], mpA)
    ok('photos put on a figure arrive in the order given, and the first to arrive on a figure with no main photo becomes it', (await mpOn(mpA)) === 'b*@1 a@2', await mpOn(mpA))
    ok('the others stay in Unsorted, untouched', (await mpOn(null)) === 'c@3 d@4 e@5', await mpOn(null))
    ok('a moved photo\'s "last changed" time moves on', new Date((await mpPhoto(mpPb)).updated_at) >= new Date(mpTouched) && (await mpPhoto(mpPb)).owner_id === U1)
    // One more, said to be of copy A1: it goes to the end and the main photo stays.
    await mpAssign([mpPc], mpA, mpA1)
    ok('a later photo goes to the end, is not main, and carries the copy it shows', (await mpOn(mpA)) === 'b*@1 a@2 c@3:A1', await mpOn(mpA))
    await mpUnchanged('the same request again (a retry after a lost reply) writes nothing', () => mpAssign([mpPc], mpA, mpA1))
    // "Which copy is this?": the photo stays where it is; only the copy changes.
    await mpAssign([mpPa], mpA, mpA2)
    await mpAssign([mpPb], mpA, mpA1)
    ok('saying which copy a photo shows leaves its place and the main photo alone', (await mpOn(mpA)) === 'b*@1:A1 a@2:A2 c@3:A1', await mpOn(mpA))
    await mpAssign([mpPa], mpA, null)
    ok('and "none" takes the copy off again', (await mpOn(mpA)) === 'b*@1:A1 a@2 c@3:A1', await mpOn(mpA))
    // The main photo of A moves to B: it is B's first, so main there; A's first remaining photo takes over on A.
    await mpAssign([mpPb], mpB)
    ok('a photo moved to another figure stops showing the old figure\'s copy and, arriving first, is main there', (await mpOn(mpB)) === 'b*@1', await mpOn(mpB))
    ok('the figure left behind gets a new main photo: its first remaining one', (await mpOn(mpA)) === 'a*@2 c@3:A1', await mpOn(mpA))
    // A photo that is not main moves: nothing else changes on the figure it leaves.
    await mpAssign([mpPc], mpB, mpB1)
    ok('a photo that was not main leaves without changing the main photo, and joins the end of the other figure', (await mpOn(mpA)) === 'a*@2' && (await mpOn(mpB)) === 'b*@1 c@2:B1', `${await mpOn(mpA)} | ${await mpOn(mpB)}`)
    // The last photo of A leaves: A is simply empty.
    await mpAssign([mpPa], mpB)
    ok('a figure\'s last photo can leave: the figure has none, and the photo is not main where it arrives', (await mpOn(mpA)) === '' && (await mpOn(mpB)) === 'b*@1 c@2:B1 a@3', `${await mpOn(mpA)} | ${await mpOn(mpB)}`)
    // Three at once, from Unsorted and from B (its main among them), onto A as photos of copy A1.
    await mpAssign([mpPd, mpPb, mpPc], mpA, mpA1)
    ok('several photos from different places arrive together in the order given, the first one main, all of the copy named', (await mpOn(mpA)) === 'd*@1:A1 b@2:A1 c@3:A1', await mpOn(mpA))
    ok('and the figure whose main photo was among them has a new one', (await mpOn(mpB)) === 'a*@3' && (await mpOn(null)) === 'e@5', `${await mpOn(mpB)} | ${await mpOn(null)}`)
    // A list that mixes a photo already on the figure with one arriving: the first keeps its place, the second joins the end.
    await mpAssign([mpPa, mpPc], mpA, mpA2)
    ok('a photo already on the figure keeps its place and takes the copy; one arriving joins the end and is not main', (await mpOn(mpA)) === 'd*@1:A1 b@2:A1 c@3:A2 a@4:A2' && (await mpOn(mpB)) === '', `${await mpOn(mpA)} | ${await mpOn(mpB)}`)
    // The app removes a photo with a plain removal. Here the main one goes and nothing is promoted yet:
    // the next photo to arrive on that figure becomes its main one.
    await q('delete from public.my_photos where id = $1', [mpPd])
    await mpAssign([mpPb, mpPe], mpA, mpA1)
    ok('a figure that has photos but no main one: the first photo to ARRIVE becomes it, not one that was there and is named first', (await mpOn(mpA)) === 'b@2:A1 c@3:A2 a@4:A2 e*@5:A1' && (await mpOn(null)) === '', await mpOn(mpA))
    // Back to Unsorted: to the end of what is there, in the order given, no longer main, no longer of a copy.
    const mpPf = await mpAdd('f', null, { sort: 7 })
    await mpAssign([mpPe, mpPc], null)
    ok('photos sent back to Unsorted join its end in the order given, not main and of no copy', (await mpOn(null)) === 'f@7 e@8 c@9' && (await mpCount('figure_id is null and (is_main or copy_id is not null)')) === 0, await mpOn(null))
    ok('and the figure they left has its first remaining photo as main', (await mpOn(mpA)) === 'b*@2:A1 a@4:A2', await mpOn(mpA))
    await mpUnchanged('sending Unsorted photos to Unsorted again writes nothing', () => mpAssign([mpPc, mpPe, mpPf], null, null))
    await mpAssign([mpPc, mpPb], mpA, null)
    ok('one out of Unsorted and one already there, with no copy named', (await mpOn(mpA)) === 'b*@2 a@4:A2 c@5' && (await mpOn(null)) === 'f@7 e@8', `${await mpOn(mpA)} | ${await mpOn(null)}`)
    // "First remaining" is by place in the order, then the older photo.
    const mpPg = await mpAdd('g', mpB, { main: true, sort: 1 }), mpPh = await mpAdd('h', mpB, { sort: 5 }), mpPi = await mpAdd('i', mpB, { sort: 5 })
    await q(`update public.my_photos set created_at = case when id = $1 then timestamptz '2026-02-01T00:00:00Z' else timestamptz '2026-01-01T00:00:00Z' end where id in ($1, $2)`, [mpPh, mpPi])
    await mpAssign([mpPg], null)
    ok('when two remaining photos share a place, the older one becomes main', (await mpOn(mpB)) === 'i*@5 h@5' && (await mpOn(null)) === 'f@7 e@8 g@9', `${await mpOn(mpB)} | ${await mpOn(null)}`)
    // A new main photo is chosen only for a figure whose main photo left. A figure that had none (the app had not
    // promoted one yet after a removal) is not given one because some other photo of it moved away.
    const mpPx = await mpAdd('x', mpC, { sort: 1 }), mpPy = await mpAdd('y', mpC, { sort: 2 })
    await mpAssign([mpPx], null)
    ok('a photo that was not main leaving a figure with no main photo leaves it with none', (await mpOn(mpC)) === 'y@2' && (await mpOn(null)) === 'f@7 e@8 g@9 x@10', `${await mpOn(mpC)} | ${await mpOn(null)}`)
    await q('delete from public.my_photos where id in ($1, $2)', [mpPx, mpPy])
    // The main photos of two figures go to a third in one request: both figures left behind get a new one.
    await mpAssign([mpPb, mpPi], mpC)
    ok('two figures lose their main photo in one request and each gets a new one', (await mpOn(mpC)) === 'b*@1 i@2' && (await mpOn(mpA)) === 'a*@4:A2 c@5' && (await mpOn(mpB)) === 'h*@5',
      `${await mpOn(mpC)} | ${await mpOn(mpA)} | ${await mpOn(mpB)}`)
    await mpUnchanged('an empty list does nothing', () => mpAssign([], mpA, mpA1))
    await mpUnchanged('nor does no list at all', () => mpAssign(null, mpA, null))
    ok('never more than one main photo per figure, and none in Unsorted', (await q(`select count(*)::int n from (select figure_id from public.my_photos where is_main group by figure_id having count(*) > 1 or figure_id is null) d`))[0].n === 0 && (await mpCount('is_main')) === 3)

    // Someone else's figure, copy and photo, to be refused with (made as the other user, who is used again further down).
    await as(U2)
    const mpTheirRel: string = (await q('select release_id from public.figures where id = $1', [ltTheirFig]))[0].release_id
    const mpTheirCopy = await one(`insert into public.copies (release_id, figure_id, bucket, status) values ($1, $2, 'for_sale', 'in_hand') returning id`, [mpTheirRel, ltTheirFig])
    const mpTheirPhoto = await one(`insert into public.my_photos (path, thumb_path, bytes) values ($1, $2, 200000) returning id`, [mpPath('theirs', U2), mpThumb('theirs', U2)])
    await as(U1)

    // --- assign_my_photos: what it refuses. Each refusal leaves every photo exactly as it was.
    await mpRefused('a figure that does not exist', () => mpAssign([mpPf], mpMissing), /^That figure no longer exists\.$/)
    await mpRefused('another user\'s figure', () => mpAssign([mpPf], ltTheirFig), /^That figure no longer exists\.$/)
    await mpRefused('a copy\'s id given as the figure', () => mpAssign([mpPf], mpA1), /^That figure no longer exists\.$/)
    await mpRefused('a photo that does not exist', () => mpAssign([mpMissing], mpA), /^One of those photos no longer exists\.$/)
    await mpRefused('one missing photo among good ones', () => mpAssign([mpPf, mpMissing, mpPe], mpA), /^One of those photos no longer exists\.$/)
    await mpRefused('a blank in the list of photos', () => mpAssign([mpPf, null], mpA), /^One of those photos no longer exists\.$/)
    await mpRefused('another user\'s photo', () => mpAssign([mpPf, mpTheirPhoto], mpA), /^One of those photos no longer exists\.$/)
    await mpRefused('a missing photo sent back to Unsorted', () => mpAssign([mpPa, mpMissing], null), /^One of those photos no longer exists\.$/)
    await mpRefused('a copy of another figure', () => mpAssign([mpPf], mpA, mpB1), /^That copy is not a copy of this figure\.$/)
    await mpRefused('a copy of another figure, for a photo already on the figure', () => mpAssign([mpPa], mpA, mpB1), /^That copy is not a copy of this figure\.$/)
    await mpRefused('a sealed box, which is a copy of no figure', () => mpAssign([mpPf], mpA, mpSealed), /^That copy is not a copy of this figure\.$/)
    await mpRefused('a copy that does not exist', () => mpAssign([mpPf], mpA, mpMissing), /^That copy is not a copy of this figure\.$/)
    await mpRefused('another user\'s copy', () => mpAssign([mpPf], mpA, mpTheirCopy), /^That copy is not a copy of this figure\.$/)
    await mpRefused('a figure with no copies, and a copy named', () => mpAssign([mpPf], mpC, mpA1), /^That copy is not a copy of this figure\.$/)
    await mpRefused('a copy but no figure', () => mpAssign([mpPa], null, mpA2), /^Choose the figure before saying which copy a photo shows\.$/)

    // --- set_main_my_photo
    await mpMain(mpPc, mpA)
    ok('the main mark moves to the photo chosen, and stays within its figure', (await mpOn(mpA)) === 'a@4:A2 c*@5' && (await mpOn(mpB)) === 'h*@5' && (await mpOn(mpC)) === 'b*@1 i@2', await mpOn(mpA))
    await mpUnchanged('choosing the photo that is already main writes nothing', () => mpMain(mpPc, mpA))
    ok('one main photo per figure', (await mpCount('is_main')) === 3 && (await mpCount('is_main and figure_id = $1', [mpA])) === 1)
    await mpRefused('an Unsorted photo as main', () => mpMain(mpPf, null), /^Put this photo on a figure first\. Only a photo on a figure can be its main photo\.$/)
    await mpRefused('a photo that does not exist as main', () => mpMain(mpMissing, mpA), /^That photo no longer exists\.$/)
    await mpRefused('no photo at all as main', () => mpMain(null, null), /^That photo no longer exists\.$/)
    await mpRefused('another user\'s photo as main', () => mpMain(mpTheirPhoto, mpA), /^That photo no longer exists\.$/)
    // A device with old data: its screen still shows the photo where it was before the other device moved it.
    // Nothing may be changed, least of all the main photo of the figure the photo is on now.
    ok('(photo a is on figure A and not its main photo; figure B has its own main photo)', (await mpOn(mpA)) === 'a@4:A2 c*@5' && (await mpOn(mpB)) === 'h*@5')
    await mpRefused('"Make main" from a screen that still shows the photo on another figure', () => mpMain(mpPa, mpB), /^That photo has been moved to another place\.$/)
    await mpRefused('"Make main" from a screen that still shows a photo on a figure it has left for Unsorted', () => mpMain(mpPf, mpA), /^That photo has been moved to another place\.$/)
    await mpRefused('"Make main" for a photo believed Unsorted that is on a figure by now', () => mpMain(mpPa, null), /^That photo has been moved to another place\.$/)
    // After a plain removal of the main photo the app promotes the next one with this same function.
    const mpPz = await mpAdd('z', mpB, { main: false, sort: 9 })
    await q('delete from public.my_photos where id = $1', [mpPh])
    ok('(the main photo was removed: the figure has one photo and no main)', (await mpOn(mpB)) === 'z@9')
    await mpMain(mpPz, mpB)
    await q(`update public.my_photos set path = $2, thumb_path = $3 where id = $1`, [mpPz, mpPath('h'), mpThumb('h')])
    ok('a figure with no main photo gets one (and a removed photo\'s file name is free again)', (await mpOn(mpB)) === 'h*@9', await mpOn(mpB))

    // --- set_my_photo_copy: "Which copy is this?" changes the copy and nothing else
    await mpCopy(mpPc, mpA, mpA1)
    ok('saying which copy the main photo shows leaves it main and in its place', (await mpOn(mpA)) === 'a@4:A2 c*@5:A1', await mpOn(mpA))
    await mpUnchanged('the same copy again (a retry after a lost reply) writes nothing', () => mpCopy(mpPc, mpA, mpA1))
    await mpCopy(mpPc, mpA, mpA2)
    ok('another copy of the same figure can be chosen instead', (await mpOn(mpA)) === 'a@4:A2 c*@5:A2', await mpOn(mpA))
    await mpCopy(mpPc, mpA, null)
    ok('and "none" takes the copy off again', (await mpOn(mpA)) === 'a@4:A2 c*@5', await mpOn(mpA))
    await mpUnchanged('"none" for a photo that shows no copy writes nothing', () => mpCopy(mpPc, mpA, null))
    await mpUnchanged('nor does "none" for an Unsorted photo', () => mpCopy(mpPf, null, null))
    // A device with old data: its screen still shows photo a on figure B, where it was before the other device
    // moved it to A. The photo must not be moved back, and "none" must not take off the copy it shows on A.
    await mpRefused('choosing a copy from a screen that still shows the photo on another figure', () => mpCopy(mpPa, mpB, mpB1), /^That photo has been moved to another place\.$/)
    await mpRefused('choosing "none" from a screen that still shows the photo on another figure', () => mpCopy(mpPa, mpB, null), /^That photo has been moved to another place\.$/)
    await mpRefused('choosing a copy for a photo that has gone back to Unsorted since', () => mpCopy(mpPf, mpA, mpA1), /^That photo has been moved to another place\.$/)
    await mpRefused('choosing a copy for a photo believed Unsorted that is on a figure by now', () => mpCopy(mpPa, null, null), /^That photo has been moved to another place\.$/)
    await mpRefused('a copy for an Unsorted photo', () => mpCopy(mpPf, null, mpA1), /^Choose the figure before saying which copy a photo shows\.$/)
    await mpRefused('a copy of another figure as the copy a photo shows', () => mpCopy(mpPa, mpA, mpB1), /^That copy is not a copy of this figure\.$/)
    await mpRefused('a sealed box as the copy a photo shows', () => mpCopy(mpPa, mpA, mpSealed), /^That copy is not a copy of this figure\.$/)
    await mpRefused('a copy that does not exist as the copy a photo shows', () => mpCopy(mpPa, mpA, mpMissing), /^That copy is not a copy of this figure\.$/)
    await mpRefused('another user\'s copy as the copy a photo shows', () => mpCopy(mpPa, mpA, mpTheirCopy), /^That copy is not a copy of this figure\.$/)
    await mpRefused('a copy for a photo that does not exist', () => mpCopy(mpMissing, mpA, mpA1), /^That photo no longer exists\.$/)
    await mpRefused('a copy for no photo at all', () => mpCopy(null, mpA, mpA1), /^That photo no longer exists\.$/)
    await mpRefused('a copy for another user\'s photo', () => mpCopy(mpTheirPhoto, mpA, mpA1), /^That photo no longer exists\.$/)

    // --- order_my_photos
    // Two more photos on A that this device has not seen (added from another device a moment ago).
    const mpPj = await mpAdd('j', mpA, { sort: 2 }), mpPk = await mpAdd('k', mpA, { sort: 9 })
    ok('(figure A before it is put in order)', (await mpOn(mpA)) === 'j@2 a@4:A2 c*@5 k@9', await mpOn(mpA))
    await mpOrder([mpPc, mpPa])
    ok('the photos named are numbered from 1 in the order given; the ones not named follow in the order they had; the main photo is the same one', (await mpOn(mpA)) === 'c*@1 a@2:A2 j@3 k@4', await mpOn(mpA))
    await mpOrder([mpPk, mpPj, mpPa, mpPc, mpPk])
    ok('a whole new order (a photo named twice keeps its first place)', (await mpOn(mpA)) === 'k@1 j@2 a@3:A2 c*@4', await mpOn(mpA))
    await mpUnchanged('the same order again writes nothing', () => mpOrder([mpPk, mpPj, mpPa, mpPc]))
    await mpOrder([mpPg, mpPf, mpPe])
    ok('the Unsorted photos can be put in order too', (await mpOn(null)) === 'g@1 f@2 e@3', await mpOn(null))
    ok('putting one place in order leaves every other place alone', (await mpOn(mpB)) === 'h*@9' && (await mpOn(mpC)) === 'b*@1 i@2' && (await mpOn(mpA)) === 'k@1 j@2 a@3:A2 c*@4')
    await mpOrder([mpPi])
    ok('one photo named: it comes first and the rest follow', (await mpOn(mpC)) === 'i@1 b*@2', await mpOn(mpC))
    await mpUnchanged('an empty order does nothing', () => mpOrder([]))
    await mpUnchanged('nor does no order at all', () => mpOrder(null))
    await mpRefused('an order across two figures', () => mpOrder([mpPa, mpPb]), /^Those photos are not all on the same figure\.$/)
    await mpRefused('an order mixing a figure\'s photos with Unsorted ones', () => mpOrder([mpPa, mpPf, mpPk]), /^Those photos are not all on the same figure\.$/)
    await mpRefused('an order with a photo that does not exist', () => mpOrder([mpPa, mpMissing]), /^One of those photos no longer exists\.$/)
    await mpRefused('an order with a blank in it', () => mpOrder([null, mpPa]), /^One of those photos no longer exists\.$/)
    await mpRefused('an order with another user\'s photo', () => mpOrder([mpPa, mpTheirPhoto]), /^One of those photos no longer exists\.$/)

    // --- one change at a time: each function holds off the others (for this user) until it has finished
    const mpHeld = async (run: () => Promise<unknown>): Promise<number> => {
      await db.exec('begin')
      try {
        await run()
        await db.exec('reset role')
        return (await q(`select count(*)::int n from pg_locks where locktype = 'advisory' and granted`))[0].n
      } finally {
        await db.exec('rollback')
        await as(U1)
      }
    }
    const mpBeforeHeld = await mpEverything()
    ok('putting photos on a figure waits its turn', (await mpHeld(() => mpAssign([mpPf], mpB))) === 1)
    ok('choosing a main photo waits its turn', (await mpHeld(() => mpMain(mpPa, mpA))) === 1)
    ok('saying which copy a photo shows waits its turn', (await mpHeld(() => mpCopy(mpPk, mpA, mpA1))) === 1)
    ok('putting photos in order waits its turn', (await mpHeld(() => mpOrder([mpPa, mpPk]))) === 1)
    ok('(those four were only tried, then undone, and nothing is held afterwards)', (await mpEverything()) === mpBeforeHeld && (await mpHeld(async () => undefined)) === 0)

    // --- a copy is removed: its photos stay on the figure, no longer saying which copy
    await mpMain(mpPa, mpA)
    ok('(the photo of copy A2 is the main photo of figure A)', (await mpOn(mpA)) === 'k@1 j@2 a*@3:A2 c@4')
    await q('delete from public.copies where id = $1', [mpA2])
    ok('removing a copy keeps its photo on the figure, in its place, still main, of no copy', (await mpOn(mpA)) === 'k@1 j@2 a*@3 c@4' && (await mpPhoto(mpPa)).copy_id === null, await mpOn(mpA))

    // --- a figure is removed: its photos go back to Unsorted as ordinary Unsorted photos
    const mpBeforeGone = await mpCount()
    ok('(figure C has a main photo and one more)', (await mpOn(mpC)) === 'i@1 b*@2')
    await q('delete from public.figures where id = $1', [mpC])
    const mpWasMain = await mpPhoto(mpPb), mpWasPlain = await mpPhoto(mpPi)
    ok('removing a figure keeps its photos: they are Unsorted, the main one no longer main, their files and sizes as they were', (await mpCount()) === mpBeforeGone
      && mpWasMain.figure_id === null && mpWasMain.is_main === false && mpWasMain.copy_id === null && mpWasMain.path === mpPath('b') && mpWasMain.thumb_path === mpThumb('b') && mpWasMain.bytes === 300000 && mpWasMain.owner_id === U1
      && mpWasPlain.figure_id === null && mpWasPlain.is_main === false && mpWasPlain.copy_id === null && (await mpCount('figure_id is null')) === 5, JSON.stringify([mpWasMain, mpWasPlain]))
    ok('no photo is left pointing at the figure that is gone, and the other figures are untouched', (await mpCount('figure_id = $1', [mpC])) === 0 && (await mpOn(mpA)) === 'k@1 j@2 a*@3 c@4' && (await mpOn(mpB)) === 'h*@9')
    await mpAssign([mpPb], mpB, mpB1)
    ok('a photo whose figure was removed can go on another figure like any Unsorted photo', (await mpOn(mpB)) === 'h*@9 b@10:B1', await mpOn(mpB))
    // The same tidy-up when a plain change takes a photo off its figure: here a main photo that shows a copy.
    await mpMain(mpPb, mpB)
    ok('(a main photo that shows copy B1)', (await mpOn(mpB)) === 'h@9 b*@10:B1')
    await q('update public.my_photos set figure_id = null where id = $1', [mpPb])
    mpRow = await mpPhoto(mpPb)
    ok('a photo taken off its figure by a plain change is an ordinary Unsorted photo too: not main, of no copy', mpRow.figure_id === null && mpRow.is_main === false && mpRow.copy_id === null, JSON.stringify(mpRow))
    await mpRefused('taking a photo off its figure and making it main in the same change', () => q('update public.my_photos set figure_id = null, is_main = true where id = $1', [mpPc]), /my_photos_main_needs_figure/)
    await mpRefused('taking a photo off its figure and giving it a copy in the same change', () => q('update public.my_photos set figure_id = null, copy_id = $2 where id = $1', [mpPc, mpA1]), /my_photos_copy_needs_figure/)
    await mpMain(mpPz, mpB)

    // --- the files: the storage rules from 0008 already cover <user id>/mine/
    const mpFilesBefore: number = (await q('select count(*)::int n from storage.objects'))[0].n
    await q(`insert into storage.objects (bucket_id, name) values ('photos', $1), ('photos', $2)`, [mpPath(MP1), mpThumb(MP1)])
    ok('a photo and its thumbnail can be put under my own "mine" folder, and I can see them', (await q(`select count(*)::int n from storage.objects where name like $1`, [`${U1}/mine/%`]))[0].n === 2)
    await raises('a file cannot be put under another user\'s "mine" folder', () => q(`insert into storage.objects (bucket_id, name) values ('photos', $1)`, [mpPath(MP1, U2)]), /row-level security/)
    await raises('nor under a "mine" folder at the top of the bucket', () => q(`insert into storage.objects (bucket_id, name) values ('photos', $1)`, [`mine/${MP1}.jpg`]), /row-level security/)
    await raises('nor in my folder of another bucket', () => q(`insert into storage.objects (bucket_id, name) values ('elsewhere', $1)`, [mpPath('x')]), /row-level security/)
    await raises('a file of mine cannot be moved into another user\'s folder', () => q(`update storage.objects set name = $2 where name = $1`, [mpPath(MP1), mpPath(MP1, U2)]), /row-level security/)
    await q(`delete from storage.objects where name = $1`, [mpThumb(MP1)])
    ok('a file of mine can be removed', (await q('select count(*)::int n from storage.objects'))[0].n === mpFilesBefore + 1)
    const mpMine = await mpEverything()
    const mpMineCount = await mpCount()

    // --- another signed-in user sees and changes nothing
    await as(U2)
    ok('another user sees none of my photos and none of my files', (await mpCount()) === 1 && (await mpPhoto(mpTheirPhoto)).owner_id === U2 && (await q('select count(*)::int n from storage.objects'))[0].n === 0)
    await q(`update public.my_photos set figure_id = null, is_main = false, sort_order = 99, path = 'taken' where id = $1`, [mpPa])
    await q(`update public.my_photos set sort_order = 99 where owner_id = $1`, [U1])
    await q(`delete from public.my_photos where id = $1`, [mpPa])
    await q(`delete from public.my_photos where owner_id = $1`, [U1])
    await raises('another user cannot add a photo in my name', () => q(`insert into public.my_photos (owner_id, path, thumb_path, bytes) values ($1, 'planted.jpg', 'planted_t.jpg', 5)`, [U1]), /row-level security/)
    await raises('another user cannot hand a photo of theirs to me', () => q(`update public.my_photos set owner_id = $2 where id = $1`, [mpTheirPhoto, U1]), /row-level security/)
    await raises('another user cannot put my photo on a figure', () => mpAssign([mpPf], ltTheirFig), /^One of those photos no longer exists\.$/)
    await raises('another user cannot send my photo back to Unsorted', () => mpAssign([mpPa], null), /^One of those photos no longer exists\.$/)
    await raises('another user cannot put their photo on my figure', () => mpAssign([mpTheirPhoto], mpA), /^That figure no longer exists\.$/)
    await raises('another user cannot say their photo shows my copy', () => mpAssign([mpTheirPhoto], ltTheirFig, mpA1), /^That copy is not a copy of this figure\.$/)
    await raises('another user cannot choose my main photo', () => mpMain(mpPk, mpA), /^That photo no longer exists\.$/)
    await raises('another user cannot say which copy my photo shows', () => mpCopy(mpPk, mpA, mpA1), /^That photo no longer exists\.$/)
    await raises('nor take the copy off my photo', () => mpCopy(mpPa, mpA, null), /^That photo no longer exists\.$/)
    await raises('another user cannot put my photos in order', () => mpOrder([mpPc, mpPa]), /^One of those photos no longer exists\.$/)
    await raises('another user cannot remove or change my files, or put one in my folder', async () => {
      await q(`delete from storage.objects where name = $1`, [mpPath(MP1)])
      await q(`update storage.objects set name = 'gone' where name = $1`, [mpPath(MP1)])
      await q(`insert into storage.objects (bucket_id, name) values ('photos', $1)`, [mpPath('planted')])
    }, /row-level security/)
    // Everything works for them with what is theirs.
    await q(`insert into storage.objects (bucket_id, name) values ('photos', $1)`, [mpPath('theirs', U2)])
    await mpAssign([mpTheirPhoto], ltTheirFig, mpTheirCopy)
    mpRow = await mpPhoto(mpTheirPhoto)
    ok('their own photo goes on their own figure and copy, as its main photo', mpRow.figure_id === ltTheirFig && mpRow.copy_id === mpTheirCopy && mpRow.is_main === true && mpRow.sort_order === 1 && mpRow.owner_id === U2, JSON.stringify(mpRow))
    const mpTheirSecond = await one(`insert into public.my_photos (figure_id, path, thumb_path, bytes) values ($1, $2, $3, 5) returning id`, [ltTheirFig, mpPath('theirs2', U2), mpThumb('theirs2', U2)])
    await mpOrder([mpTheirSecond, mpTheirPhoto])
    await mpMain(mpTheirSecond, ltTheirFig)
    ok('and they can order their own photos and choose their own main one', (await mpPhoto(mpTheirSecond)).is_main === true && (await mpPhoto(mpTheirSecond)).sort_order === 1 && (await mpPhoto(mpTheirPhoto)).is_main === false && (await mpPhoto(mpTheirPhoto)).sort_order === 2)
    await raises('another user cannot say their photo shows my copy, this way either', () => mpCopy(mpTheirSecond, ltTheirFig, mpA1), /^That copy is not a copy of this figure\.$/)
    await mpCopy(mpTheirSecond, ltTheirFig, mpTheirCopy)
    ok('and they can say which of their own copies their own photo shows', (await mpPhoto(mpTheirSecond)).copy_id === mpTheirCopy && (await mpPhoto(mpTheirSecond)).is_main === true && (await mpPhoto(mpTheirSecond)).sort_order === 1)
    // A figure's id is all a row needs to point at it. If another account ever wrote a "main photo" row naming MY
    // figure, it must not take my figure's one place for a main photo.
    const mpSquat = await one(`insert into public.my_photos (figure_id, path, thumb_path, bytes, is_main, sort_order) values ($1, $2, $3, 5, true, 1) returning id`, [mpA, mpPath('squat', U2), mpThumb('squat', U2)])

    // --- not signed in
    await as('', 'anon')
    for (const [name, call] of [
      ['assign_my_photos', `select public.assign_my_photos(array['${mpPa}']::uuid[], null, null)`],
      ['assign_my_photos (nothing to do)', `select public.assign_my_photos('{}'::uuid[], null, null)`],
      ['set_main_my_photo', `select public.set_main_my_photo('${mpPa}', '${mpA}')`],
      ['set_my_photo_copy', `select public.set_my_photo_copy('${mpPa}', '${mpA}', null)`],
      ['order_my_photos', `select public.order_my_photos(array['${mpPa}']::uuid[])`],
      ['my_photos', 'select * from public.my_photos'],
      ['my_photos (counting)', 'select count(*) from public.my_photos'],
      ['my_photos (adding)', `insert into public.my_photos (owner_id, path, thumb_path, bytes) values ('${U1}', 'planted.jpg', 'planted_t.jpg', 5)`],
      ['my_photos (changing)', `update public.my_photos set is_main = false`],
      ['my_photos (removing)', 'delete from public.my_photos'],
      ['my_photos (emptying)', 'truncate public.my_photos'],
      ['the photo files', 'select * from storage.objects'],
    ]) {
      await raises(`anon cannot use ${name}`, () => q(call), /permission denied/)
    }
    await as('', 'authenticated')
    await raises('assign_my_photos needs a signed-in user', () => mpAssign([mpPa], null), /^Not signed in\.$/)
    await raises('set_main_my_photo needs a signed-in user', () => mpMain(mpPa, mpA), /^Not signed in\.$/)
    await raises('set_my_photo_copy needs a signed-in user', () => mpCopy(mpPa, mpA, null), /^Not signed in\.$/)
    await raises('order_my_photos needs a signed-in user', () => mpOrder([mpPa]), /^Not signed in\.$/)
    ok('with no user id no photo can be seen', (await mpCount()) === 0)
    await raises('and none can be added', () => q(`insert into public.my_photos (path, thumb_path, bytes) values ('planted.jpg', 'planted_t.jpg', 5)`), /owner_id|not-null|row-level security/)

    // --- everything of mine is as I left it
    await as(U1)
    ok('my photos are exactly as I left them', (await mpEverything()) === mpMine && (await mpCount()) === mpMineCount, await mpEverything())
    ok('my file is still there, and I see none of theirs', (await q('select count(*)::int n from storage.objects'))[0].n === mpFilesBefore + 1 && (await q(`select count(*)::int n from storage.objects where name = $1`, [mpPath(MP1)]))[0].n === 1)
    ok('I see none of their photos', (await mpPhoto(mpTheirPhoto)) === undefined && (await mpPhoto(mpSquat)) === undefined)
    // The other account's row naming my figure is in the way of nothing: I choose, move and get main photos as before.
    ok('(figure A, as I see it)', (await mpOn(mpA)) === 'k@1 j@2 a*@3 c@4', await mpOn(mpA))
    await mpMain(mpPk, mpA)
    ok('I can still choose my figure\'s main photo', (await mpOn(mpA)) === 'k*@1 j@2 a@3 c@4', await mpOn(mpA))
    await mpAssign([mpPk], mpB)
    ok('and when it leaves, the next of MINE takes over', (await mpOn(mpA)) === 'j*@2 a@3 c@4' && (await mpOn(mpB)) === 'h*@9 k@10', `${await mpOn(mpA)} | ${await mpOn(mpB)}`)
    await mpAssign([mpPj, mpPa, mpPc], null)
    await mpAssign([mpPc], mpA)
    ok('and the first of mine to arrive on it again becomes main', (await mpOn(mpA)) === 'c*@1', await mpOn(mpA))

    await db.exec('reset role')
    ok('their row naming my figure was never touched by anything I did', (await q('select owner_id, figure_id, is_main, sort_order from public.my_photos where id = $1', [mpSquat]))
      .map((r) => `${r.owner_id} ${r.figure_id} ${r.is_main} ${r.sort_order}`).join() === `${U2} ${mpA} true 1`)
    const locks14 = await q(`select c.relname, c.relrowsecurity as rls, (select count(*)::int from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) as policies,
      has_table_privilege('anon', c.oid, 'select, insert, update, delete, truncate, references, trigger') as anon_any,
      has_table_privilege('authenticated', c.oid, 'truncate, references, trigger') as auth_more,
      has_table_privilege('authenticated', c.oid, 'select') and has_table_privilege('authenticated', c.oid, 'insert') and has_table_privilege('authenticated', c.oid, 'update') and has_table_privilege('authenticated', c.oid, 'delete') as auth_everyday,
      (select count(*)::int from aclexplode(c.relacl) a where a.grantee = 0) as everyone
      from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'my_photos'`)
    ok('the table of his own photos is locked', locks14.length === 1 && locks14[0].rls === true && locks14[0].policies === 1 && locks14[0].anon_any === false && locks14[0].auth_more === false && locks14[0].auth_everyday === true
      && locks14[0].everyone === 0, JSON.stringify(locks14))
    const policies14 = await q(`select policyname, permissive, cmd, roles::text as roles, qual, with_check from pg_policies where schemaname = 'public' and tablename = 'my_photos'`)
    ok('its one policy compares the row\'s owner to the signed-in user, for reading and for writing', policies14.length === 1 && policies14[0].policyname === 'my_photos_owner_only' && policies14[0].permissive === 'PERMISSIVE'
      && policies14[0].cmd === 'ALL' && policies14[0].roles === '{authenticated}' && /auth\.uid\(\)/.test(policies14[0].qual) && /owner_id/.test(policies14[0].qual)
      && /auth\.uid\(\)/.test(policies14[0].with_check) && /owner_id/.test(policies14[0].with_check), JSON.stringify(policies14))
    const acl14 = await q(`select p.proname, pg_get_function_identity_arguments(p.oid) as args, p.prorettype::regtype::text as gives, has_function_privilege('anon', p.oid, 'execute') anon, has_function_privilege('authenticated', p.oid, 'execute') auth,
      has_function_privilege('public', p.oid, 'execute') everyone, p.prosecdef, (select count(*)::int from unnest(p.proconfig) c where c = 'search_path=""') as empty_path
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('assign_my_photos', 'set_main_my_photo', 'set_my_photo_copy', 'order_my_photos') order by p.proname`)
    ok('the four functions take what the app sends, by these names', acl14.map((r) => `${r.proname}(${r.args})`).join(' ')
      === 'assign_my_photos(photo_ids uuid[], figure uuid, copy uuid) order_my_photos(photo_ids uuid[]) set_main_my_photo(photo uuid, figure uuid) set_my_photo_copy(photo uuid, figure uuid, copy uuid)',
      JSON.stringify(acl14))
    ok('each is for the signed-in user only, runs with their rights, looks nowhere by default and gives nothing back', acl14.length === 4 && acl14.every((r) => r.anon === false && r.auth === true && r.everyone === false
      && r.prosecdef === false && r.empty_path === 1 && r.gives === 'void'), JSON.stringify(acl14))
    const tidy14 = await q(`select has_function_privilege('anon', p.oid, 'execute') anon, has_function_privilege('authenticated', p.oid, 'execute') auth, has_function_privilege('public', p.oid, 'execute') everyone,
      p.prosecdef, (select count(*)::int from unnest(p.proconfig) c where c = 'search_path=""') as empty_path
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'my_photos_left_figure'`)
    ok('the tidy-up that runs when a photo loses its figure cannot be called by anyone', tidy14.length === 1 && tidy14[0].anon === false && tidy14[0].auth === false && tidy14[0].everyone === false && tidy14[0].prosecdef === false
      && tidy14[0].empty_path === 1, JSON.stringify(tidy14))
    const triggers14 = await q(`select t.tgname, p.proname from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_proc p on p.oid = t.tgfoid
      where not t.tgisinternal and c.relnamespace = 'public'::regnamespace and c.relname = 'my_photos' order by t.tgname`)
    ok('the table keeps its "last changed" time and tidies a photo that loses its figure', triggers14.map((r) => `${r.tgname}:${r.proname}`).join() === 'my_photos_left_figure:my_photos_left_figure,my_photos_set_updated_at:set_updated_at',
      JSON.stringify(triggers14))
    const indexes14 = (await q(`select indexdef from pg_indexes where schemaname = 'public' and tablename = 'my_photos' order by indexname`)).map((r) => String(r.indexdef))
    ok('photos can be looked up by figure and by copy, a file is recorded once, and a figure has one main photo', indexes14.length === 5
      && indexes14.some((d) => /^CREATE INDEX my_photos_figure_id_idx .*\(figure_id\)$/.test(d)) && indexes14.some((d) => /^CREATE INDEX my_photos_copy_id_idx .*\(copy_id\)$/.test(d))
      && indexes14.some((d) => /^CREATE UNIQUE INDEX my_photos_owner_id_path_key .*\(owner_id, path\)$/.test(d)) && indexes14.some((d) => /^CREATE UNIQUE INDEX my_photos_pkey .*\(id\)$/.test(d))
      && indexes14.some((d) => /^CREATE UNIQUE INDEX my_photos_one_main_per_figure .*\(owner_id, figure_id\) WHERE \(is_main AND \(figure_id IS NOT NULL\)\)$/.test(d)), JSON.stringify(indexes14))
    const links14 = await q(`select a.attname, k.confrelid::regclass::text as points_at, k.confdeltype::text as when_removed from pg_constraint k join pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
      where k.conrelid = 'public.my_photos'::regclass and k.contype = 'f' order by a.attname`)
    ok('removing a figure or a copy blanks the photo\'s link to it; a user with photos cannot be removed', links14.map((r) => `${r.attname}>${r.points_at}:${r.when_removed}`).join(' ')
      === 'copy_id>copies:n figure_id>figures:n owner_id>auth.users:r', JSON.stringify(links14))
    ok('0014 changed nothing that existed: every column, rule, function, policy, index, trigger, right and bucket is as it was', mpExistingBefore.length > 1000 && mpExistingAfter === mpExistingBefore,
      mpExistingAfter.split('\n').filter((line) => !mpExistingBefore.split('\n').includes(line)).concat(mpExistingBefore.split('\n').filter((line) => !mpExistingAfter.split('\n').includes(line))).join(' | '))
    ok('the migration for his own photos is recorded', (await q(`select count(*)::int n from public.schema_migrations where version = '0014_my_photos'`))[0].n === 1)

    // ===================================================================================
    // Pictures of receipts (0015)
    // ===================================================================================
    await as(U1)
    const rcMissing = '15151515-1515-4515-8515-151515151515'
    const rcPurchase = async (source: string, day: string | null = '2026-11-20'): Promise<string> => one(`insert into public.purchases (bought_on, source, total_cents) values ($1, $2, 4500) returning id`, [day, source])
    const rcExpense = async (what: string): Promise<string> => one(`insert into public.expenses (spent_on, description, amount_cents) values ('2026-11-21', $1, 1899) returning id`, [what])
    const rcP1 = await rcPurchase('Target'), rcP2 = await rcPurchase('Walmart', null)
    const rcE1 = await rcExpense('Pop protectors'), rcE2 = await rcExpense('Bubble wrap')
    // Where the app keeps receipt pictures: <user id>/receipts/<receipt id>.jpg (a short name stands in for the id here).
    const rcPath = (name: string, user = U1): string => `${user}/receipts/${name}.jpg`
    const rcThumb = (name: string, user = U1): string => `${user}/receipts/${name}_t.jpg`
    const rcAdd = async (name: string, on: { purchase?: string; expense?: string } = {}): Promise<string> =>
      one(`insert into public.receipts (purchase_id, expense_id, path, thumb_path, bytes) values ($1, $2, $3, $4, 700000) returning id`, [on.purchase ?? null, on.expense ?? null, rcPath(name), rcThumb(name)])
    const rcRow = async (id: string): Promise<Row> => (await q('select * from public.receipts where id = $1', [id]))[0]
    const rcCount = async (where = 'true', params?: unknown[]): Promise<number> => (await q(`select count(*)::int n from public.receipts where ${where}`, params))[0].n
    // Every receipt I can see, by file name: P1, P2, E1, E2 for what it is on, - for nothing.
    const rcNames: Record<string, string> = { [rcP1]: 'P1', [rcP2]: 'P2', [rcE1]: 'E1', [rcE2]: 'E2' }
    const rcWhere = async (): Promise<string> =>
      (await q(`select path, purchase_id, expense_id from public.receipts order by path`))
        .map((r) => `${String(r.path).split('/').pop()!.replace('.jpg', '')}:${r.purchase_id ? (rcNames[r.purchase_id] ?? '?') : r.expense_id ? (rcNames[r.expense_id] ?? '?') : '-'}`).join(' ')
    // Everything about every receipt I can see, with the mark the database puts on a row each time it is written.
    const rcEverything = async (): Promise<string> => JSON.stringify(await q(`select id, owner_id, purchase_id, expense_id, path, thumb_path, width, height, bytes, updated_at::text as changed, xmin::text as written from public.receipts order by id`))
    const rcRefused = async (name: string, run: () => Promise<unknown>, pattern: RegExp) => {
      const before = await rcEverything()
      await raises(name, run, pattern)
      ok(`${name}: nothing was changed`, (await rcEverything()) === before)
    }
    // The app's own writes, as the database receives them. Putting receipts on a purchase or an expense, or taking them
    // off, changes ONLY the rows that still are where the device saw them, and says which rows it changed.
    const rcMove = async (ids: string[], from: { purchase?: string; expense?: string }, to: { purchase?: string; expense?: string }): Promise<string[]> =>
      (await q(`update public.receipts set purchase_id = $2, expense_id = $3 where id = any($1::uuid[]) and purchase_id is not distinct from $4::uuid and expense_id is not distinct from $5::uuid returning id`,
        [ids, to.purchase ?? null, to.expense ?? null, from.purchase ?? null, from.expense ?? null])).map((r) => r.id as string)
    const rcRemove = async (id: string, seen: { purchase?: string; expense?: string }): Promise<number> =>
      (await q(`delete from public.receipts where id = $1 and purchase_id is not distinct from $2::uuid and expense_id is not distinct from $3::uuid returning id`, [id, seen.purchase ?? null, seen.expense ?? null])).length

    // --- receipts: the table's own rules
    const rcFirst = await one(`insert into public.receipts (path, thumb_path, bytes) values ($1, $2, 1) returning id`, [rcPath('first'), rcThumb('first')])
    let rc = await rcRow(rcFirst)
    ok('a receipt picture needs only its two files and its size: it is mine and on nothing yet', rc.owner_id === U1 && rc.purchase_id === null && rc.expense_id === null && rc.width === null && rc.height === null
      && rc.bytes === 1 && rc.created_at !== null && rc.updated_at !== null && /^[0-9a-f-]{36}$/.test(rc.id), JSON.stringify(rc))
    // The app makes the id up before the upload starts, so a second try cannot add the picture twice.
    const RC1 = '15000000-0000-4000-8000-000000000001'
    const rcInsert = `insert into public.receipts (id, purchase_id, expense_id, path, thumb_path, width, height, bytes) values ($1, $2, $3, $4, $5, 800, 2400, 612345) returning id`
    ok('the id the app made up is the receipt\'s id', (await one(rcInsert, [RC1, rcP1, null, rcPath(RC1), rcThumb(RC1)])) === RC1)
    rc = await rcRow(RC1)
    ok('a receipt picture added straight onto a purchase, with its pixel size', rc.purchase_id === rcP1 && rc.expense_id === null && rc.width === 800 && rc.height === 2400 && rc.bytes === 612345
      && rc.path === rcPath(RC1) && rc.thumb_path === rcThumb(RC1), JSON.stringify(rc))
    await rcRefused('the same id a second time adds no second receipt', () => q(rcInsert, [RC1, rcP1, null, rcPath('other'), rcThumb('other')]), /receipts_pkey|duplicate key/)
    await rcRefused('the same file cannot be recorded twice', () => q(`insert into public.receipts (path, thumb_path, bytes) values ($1, $2, 5)`, [rcPath('first'), rcThumb('again')]), /receipts_owner_id_path_key|duplicate key/)
    ok('what the app reads for each receipt is all there', (await q('select id, purchase_id, expense_id, path, thumb_path, width, height, bytes, created_at from public.receipts')).length === 2)
    for (const [name, columns, values] of [
      ['a blank path', 'path, thumb_path, bytes', `'   ', 't.jpg', 5`],
      ['no path', 'thumb_path, bytes', `'t.jpg', 5`],
      ['a blank thumbnail path', 'path, thumb_path, bytes', `'p.jpg', '', 5`],
      ['no thumbnail path', 'path, bytes', `'p.jpg', 5`],
      ['no size', 'path, thumb_path', `'p.jpg', 't.jpg'`],
      ['a size of zero', 'path, thumb_path, bytes', `'p.jpg', 't.jpg', 0`],
      ['a size below zero', 'path, thumb_path, bytes', `'p.jpg', 't.jpg', -5`],
      ['a width of zero', 'path, thumb_path, bytes, width', `'p.jpg', 't.jpg', 5, 0`],
      ['a height below zero', 'path, thumb_path, bytes, height', `'p.jpg', 't.jpg', 5, -1`],
    ]) {
      await rcRefused(`a receipt with ${name} is refused`, () => q(`insert into public.receipts (${columns}) values (${values})`), /violates check constraint|violates not-null constraint/)
    }
    await rcRefused('a receipt cannot be on a purchase AND on an expense', () => q(`insert into public.receipts (purchase_id, expense_id, path, thumb_path, bytes) values ($1, $2, 'p.jpg', 't.jpg', 5)`, [rcP1, rcE1]), /receipts_one_home/)
    await rcRefused('nor be put on an expense while it is on a purchase', () => q(`update public.receipts set expense_id = $2 where id = $1`, [RC1, rcE1]), /receipts_one_home/)
    await rcRefused('a purchase that does not exist is refused', () => q(`insert into public.receipts (purchase_id, path, thumb_path, bytes) values ($1, 'p.jpg', 't.jpg', 5)`, [rcMissing]), /row-level security|foreign key/)
    await rcRefused('an expense that does not exist is refused', () => q(`insert into public.receipts (expense_id, path, thumb_path, bytes) values ($1, 'p.jpg', 't.jpg', 5)`, [rcMissing]), /row-level security|foreign key/)
    await rcRefused('and a receipt cannot be moved onto a purchase that does not exist', () => q(`update public.receipts set purchase_id = $2 where id = $1`, [rcFirst, rcMissing]), /row-level security|foreign key/)
    const rcStamp = (await rcRow(rcFirst)).updated_at
    await q(`update public.receipts set width = 800, height = 2400 where id = $1`, [rcFirst])
    ok('a change stamps the time it was made', new Date((await rcRow(rcFirst)).updated_at) >= new Date(rcStamp) && (await rcRow(rcFirst)).width === 800)

    // --- several pictures per record; putting on and taking off, only where the row still is what the device saw
    // (first and RC1 are there already: first on nothing, RC1 on P1)
    const rcA = await rcAdd('a'), rcB = await rcAdd('b'), rcC = await rcAdd('c'), rcD = await rcAdd('d', { expense: rcE1 }), rcE = await rcAdd('e', { purchase: rcP1 })
    ok('(where everything starts)', (await rcWhere()) === `${RC1}:P1 a:- b:- c:- d:E1 e:P1 first:-`, await rcWhere())
    ok('a purchase can have several receipt pictures', (await rcCount('purchase_id = $1', [rcP1])) === 2)
    ok('"Put on a purchase": the pictures that are on nothing go on it, and the database says which it moved', (await rcMove([rcA, rcB], {}, { purchase: rcP1 })).sort().join() === [rcA, rcB].sort().join()
      && (await rcWhere()) === `${RC1}:P1 a:P1 b:P1 c:- d:E1 e:P1 first:-`, await rcWhere())
    ok('"Put on an expense" works the same way', (await rcMove([rcC], {}, { expense: rcE1 })).join() === rcC && (await rcWhere()) === `${RC1}:P1 a:P1 b:P1 c:E1 d:E1 e:P1 first:-`, await rcWhere())
    // A phone that still shows a and first as "not attached" (a was put on P1 on the computer since) asks for both on P2.
    // The mark the database puts on a row each time it is written: the same mark means the row was not written at all.
    const rcMark = async (id: string): Promise<string> => (await q('select xmin::text || \' \' || updated_at::text as mark from public.receipts where id = $1', [id]))[0].mark
    let rcBefore = await rcMark(rcA)
    ok('a device with old data moves only what still is where it saw it: the receipt the computer attached stays put', (await rcMove([rcA, rcFirst], {}, { purchase: rcP2 })).join() === rcFirst
      && (await rcWhere()) === `${RC1}:P1 a:P1 b:P1 c:E1 d:E1 e:P1 first:P2`, await rcWhere())
    ok('...and that receipt was not written at all', (await rcMark(rcA)) === rcBefore)
    ok('"Take it off this purchase": back to nothing', (await rcMove([rcFirst], { purchase: rcP2 }, {})).join() === rcFirst && (await rcWhere()) === `${RC1}:P1 a:P1 b:P1 c:E1 d:E1 e:P1 first:-`, await rcWhere())
    rcBefore = await rcMark(rcB)
    ok('a take-off from a purchase the receipt is no longer on changes nothing', (await rcMove([rcB], { purchase: rcP2 }, {})).length === 0 && (await rcRow(rcB)).purchase_id === rcP1 && (await rcMark(rcB)) === rcBefore)
    ok('nor does a take-off from an expense when it is on a purchase', (await rcMove([rcB], { expense: rcE1 }, {})).length === 0 && (await rcRow(rcB)).purchase_id === rcP1 && (await rcMark(rcB)) === rcBefore)
    ok('the same move sent twice changes nothing more (a second try)', (await rcMove([rcFirst], { purchase: rcP2 }, {})).length === 0 && (await rcWhere()) === `${RC1}:P1 a:P1 b:P1 c:E1 d:E1 e:P1 first:-`)
    ok('"Remove for good" removes only a receipt that still is where the device saw it', (await rcRemove(rcB, {})) === 0 && (await rcRow(rcB)) !== undefined && (await rcRemove(rcB, { purchase: rcP1 })) === 1 && (await rcRow(rcB)) === undefined)

    // --- removing a purchase or an expense KEEPS its receipt pictures: they go back to nothing
    const rcFiles = await rcCount()
    const rcCostCopy = await one(`insert into public.copies (release_id, figure_id, bucket, status, cost_cents) values ($1, $2, 'for_sale', 'in_hand', 4500) returning id`, [mpRel, mpA])
    await q(`insert into public.purchase_copies (copy_id, purchase_id) values ($1, $2)`, [rcCostCopy, rcP1])
    await q('select public.delete_purchase($1)', [rcP1])
    ok('removing a purchase (the way the app does) removes the purchase', (await q('select count(*)::int n from public.purchases where id = $1', [rcP1]))[0].n === 0)
    ok('...and still sets its copies\' costs back to unknown, as before', (await q('select cost_cents from public.copies where id = $1', [rcCostCopy]))[0].cost_cents === null
      && (await q('select count(*)::int n from public.purchase_copies where copy_id = $1', [rcCostCopy]))[0].n === 0)
    ok('...and KEEPS every one of its receipt pictures, now on nothing', (await rcCount()) === rcFiles && (await rcWhere()) === `${RC1}:- a:- c:E1 d:E1 e:- first:-`, await rcWhere())
    rc = await rcRow(RC1)
    ok('...with its files, sizes and owner as they were', rc.owner_id === U1 && rc.path === rcPath(RC1) && rc.thumb_path === rcThumb(RC1) && rc.bytes === 612345 && rc.width === 800 && rc.height === 2400, JSON.stringify(rc))
    await q('select public.delete_purchase($1)', [rcP1])
    ok('removing it a second time (a second tap) changes nothing', (await rcWhere()) === `${RC1}:- a:- c:E1 d:E1 e:- first:-`)
    await q(`delete from public.expenses where id = $1`, [rcE1])
    ok('removing an expense KEEPS its receipt pictures too, now on nothing', (await rcCount()) === rcFiles && (await rcWhere()) === `${RC1}:- a:- c:- d:- e:- first:-`, await rcWhere())
    ok('a receipt that lost its purchase can be put on another', (await rcMove([RC1, rcE], {}, { purchase: rcP2 })).length === 2 && (await rcWhere()) === `${RC1}:P2 a:- c:- d:- e:P2 first:-`, await rcWhere())
    await rcMove([rcD], {}, { expense: rcE2 })
    const rcMine = await rcEverything()
    const rcMineCount = await rcCount()

    // --- another signed-in user
    await as(U2)
    ok('another user sees none of my receipts', (await rcCount()) === 0)
    ok('another user cannot move my receipt', (await q(`update public.receipts set purchase_id = null where id = $1 returning id`, [RC1])).length === 0)
    ok('another user cannot remove my receipt', (await q(`delete from public.receipts where id = $1 returning id`, [RC1])).length === 0)
    await raises('another user cannot add a receipt in my name', () => q(`insert into public.receipts (owner_id, path, thumb_path, bytes) values ($1, 'planted.jpg', 'planted_t.jpg', 5)`, [U1]), /row-level security/)
    await raises('another user cannot hang a receipt of THEIRS on MY purchase', () => q(`insert into public.receipts (purchase_id, path, thumb_path, bytes) values ($1, $2, $3, 5)`, [rcP2, rcPath('x', U2), rcThumb('x', U2)]), /row-level security/)
    await raises('...nor on MY expense', () => q(`insert into public.receipts (expense_id, path, thumb_path, bytes) values ($1, $2, $3, 5)`, [rcE2, rcPath('x', U2), rcThumb('x', U2)]), /row-level security/)
    const rcTheirPurchase = await one(`insert into public.purchases (total_cents) values (5) returning id`)
    const rcTheirExpense = await one(`insert into public.expenses (spent_on, description, amount_cents) values ('2026-11-22', 'Their tape', 5) returning id`)
    const rcTheirs = await one(`insert into public.receipts (purchase_id, path, thumb_path, bytes) values ($1, $2, $3, 5) returning id`, [rcTheirPurchase, rcPath('theirs', U2), rcThumb('theirs', U2)])
    const rcTheirLoose = await one(`insert into public.receipts (path, thumb_path, bytes) values ($1, $2, 5) returning id`, [rcPath('loose', U2), rcThumb('loose', U2)])
    ok('their own receipt on their own purchase is theirs', (await rcRow(rcTheirs)).owner_id === U2 && (await rcCount()) === 2)
    await raises('they cannot move a receipt of theirs onto MY purchase either', () => q(`update public.receipts set purchase_id = $2 where id = $1`, [rcTheirLoose, rcP2]), /row-level security/)
    await raises('...or onto MY expense', () => q(`update public.receipts set expense_id = $2 where id = $1`, [rcTheirLoose, rcE2]), /row-level security/)
    await raises('they cannot hand a receipt of theirs over to me', () => q(`update public.receipts set owner_id = $2 where id = $1`, [rcTheirLoose, U1]), /row-level security/)
    ok('nothing of theirs was changed by any of that', (await rcRow(rcTheirLoose)).purchase_id === null && (await rcRow(rcTheirLoose)).expense_id === null && (await rcRow(rcTheirLoose)).owner_id === U2)
    // The same path as one of mine is not "the same file": the rule is per owner.
    ok('the "a file is recorded once" rule is per owner', (await one(`insert into public.receipts (path, thumb_path, bytes) values ($1, $2, 5) returning id`, [rcPath('first'), rcThumb('first')])).length === 36)
    await as(U1)
    await raises('and I cannot hang a receipt of mine on THEIR purchase', () => q(`update public.receipts set purchase_id = $2 where id = $1`, [rcA, rcTheirPurchase]), /row-level security/)
    await raises('...or on THEIR expense', () => q(`update public.receipts set expense_id = $2 where id = $1`, [rcA, rcTheirExpense]), /row-level security/)
    await raises('...not even with a new receipt', () => q(`insert into public.receipts (purchase_id, path, thumb_path, bytes) values ($1, 'mine-on-theirs.jpg', 'mine-on-theirs_t.jpg', 5)`, [rcTheirPurchase]), /row-level security/)
    ok('my receipts are exactly as I left them', (await rcEverything()) === rcMine && (await rcCount()) === rcMineCount, await rcEverything())
    // They remove their purchase and their expense: only THEIR receipt is touched.
    await as(U2)
    await q('select public.delete_purchase($1)', [rcTheirPurchase])
    await q(`delete from public.expenses where id = $1`, [rcTheirExpense])
    ok('their purchase removed: their receipt is kept, on nothing', (await rcRow(rcTheirs)).purchase_id === null && (await rcCount()) === 3)
    await as(U1)
    ok('...and mine are still exactly as I left them', (await rcEverything()) === rcMine)

    // --- a visitor
    await as('', 'anon')
    for (const [name, call] of [
      ['receipts', 'select * from public.receipts'],
      ['receipts (counting)', 'select count(*) from public.receipts'],
      ['receipts (adding)', `insert into public.receipts (owner_id, path, thumb_path, bytes) values ('${U1}', 'planted.jpg', 'planted_t.jpg', 5)`],
      ['receipts (changing)', `update public.receipts set purchase_id = null`],
      ['receipts (removing)', 'delete from public.receipts'],
      ['receipts (emptying)', 'truncate public.receipts'],
    ]) {
      await raises(`anon cannot use ${name}`, () => q(call), /permission denied/)
    }
    await as('', 'authenticated')
    ok('with no user id no receipt can be seen', (await rcCount()) === 0)
    await raises('and none can be added', () => q(`insert into public.receipts (path, thumb_path, bytes) values ('planted.jpg', 'planted_t.jpg', 5)`), /owner_id|not-null|row-level security/)
    await raises('and none can be emptied out by a signed-in user', () => q('truncate public.receipts'), /permission denied/)

    await db.exec('reset role')
    ok('everything of mine is still there once nobody is signed in', (await q(`select count(*)::int n from public.receipts where owner_id = $1`, [U1]))[0].n === rcMineCount)
    const locks15 = await q(`select c.relname, c.relrowsecurity as rls, (select count(*)::int from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) as policies,
      has_table_privilege('anon', c.oid, 'select, insert, update, delete, truncate, references, trigger') as anon_any,
      has_table_privilege('authenticated', c.oid, 'truncate, references, trigger') as auth_more,
      has_table_privilege('authenticated', c.oid, 'select') and has_table_privilege('authenticated', c.oid, 'insert') and has_table_privilege('authenticated', c.oid, 'update') and has_table_privilege('authenticated', c.oid, 'delete') as auth_everyday,
      (select count(*)::int from aclexplode(c.relacl) a where a.grantee = 0) as everyone
      from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'receipts'`)
    ok('the table of receipt pictures is locked', locks15.length === 1 && locks15[0].rls === true && locks15[0].policies === 1 && locks15[0].anon_any === false && locks15[0].auth_more === false && locks15[0].auth_everyday === true
      && locks15[0].everyone === 0, JSON.stringify(locks15))
    const policies15 = await q(`select policyname, permissive, cmd, roles::text as roles, qual, with_check from pg_policies where schemaname = 'public' and tablename = 'receipts'`)
    ok('its one policy compares the row\'s owner to the signed-in user, for reading and for writing', policies15.length === 1 && policies15[0].policyname === 'receipts_owner_only' && policies15[0].permissive === 'PERMISSIVE'
      && policies15[0].cmd === 'ALL' && policies15[0].roles === '{authenticated}' && /auth\.uid\(\)/.test(policies15[0].qual) && /owner_id/.test(policies15[0].qual)
      && !/purchases|expenses/.test(policies15[0].qual) && /auth\.uid\(\)/.test(policies15[0].with_check) && /owner_id/.test(policies15[0].with_check), JSON.stringify(policies15))
    ok('...and, for writing, requires the purchase or the expense named to be the signed-in user\'s own', /purchases/.test(policies15[0].with_check) && /expenses/.test(policies15[0].with_check)
      && /purchase_id IS NULL/i.test(policies15[0].with_check) && /expense_id IS NULL/i.test(policies15[0].with_check), policies15[0].with_check)
    const triggers15 = await q(`select t.tgname, p.proname from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_proc p on p.oid = t.tgfoid
      where not t.tgisinternal and c.relnamespace = 'public'::regnamespace and c.relname = 'receipts' order by t.tgname`)
    ok('the table keeps its "last changed" time, and has no other trigger', triggers15.map((r) => `${r.tgname}:${r.proname}`).join() === 'receipts_set_updated_at:set_updated_at', JSON.stringify(triggers15))
    const indexes15 = (await q(`select indexdef from pg_indexes where schemaname = 'public' and tablename = 'receipts' order by indexname`)).map((r) => String(r.indexdef))
    ok('receipts can be looked up by purchase and by expense, and a file is recorded once', indexes15.length === 4
      && indexes15.some((d) => /^CREATE INDEX receipts_purchase_id_idx .*\(purchase_id\)$/.test(d)) && indexes15.some((d) => /^CREATE INDEX receipts_expense_id_idx .*\(expense_id\)$/.test(d))
      && indexes15.some((d) => /^CREATE UNIQUE INDEX receipts_owner_id_path_key .*\(owner_id, path\)$/.test(d)) && indexes15.some((d) => /^CREATE UNIQUE INDEX receipts_pkey .*\(id\)$/.test(d)), JSON.stringify(indexes15))
    const links15 = await q(`select a.attname, k.confrelid::regclass::text as points_at, k.confdeltype::text as when_removed from pg_constraint k join pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
      where k.conrelid = 'public.receipts'::regclass and k.contype = 'f' order by a.attname`)
    ok('removing a purchase or an expense blanks the receipt\'s link to it; a user with receipts cannot be removed', links15.map((r) => `${r.attname}>${r.points_at}:${r.when_removed}`).join(' ')
      === 'expense_id>expenses:n owner_id>auth.users:r purchase_id>purchases:n', JSON.stringify(links15))
    const columns15 = (await q(`select column_name || ' ' || data_type || ' ' || is_nullable as c from information_schema.columns where table_schema = 'public' and table_name = 'receipts' order by ordinal_position`)).map((r) => String(r.c))
    ok('the table has exactly these columns', columns15.join(', ') === 'id uuid NO, owner_id uuid NO, purchase_id uuid YES, expense_id uuid YES, path text NO, thumb_path text NO, width integer YES, height integer YES, bytes integer NO, '
      + 'created_at timestamp with time zone NO, updated_at timestamp with time zone NO', columns15.join(', '))
    ok('0015 changed nothing that existed: every column, rule, function, policy, index, trigger, right and bucket is as it was (and it adds no function)', rcExistingBefore.length > 1000 && rcExistingAfter === rcExistingBefore,
      rcExistingAfter.split('\n').filter((line) => !rcExistingBefore.split('\n').includes(line)).concat(rcExistingBefore.split('\n').filter((line) => !rcExistingAfter.split('\n').includes(line))).join(' | '))
    ok('the migration for receipt pictures is recorded', (await q(`select count(*)::int n from public.schema_migrations where version = '0015_receipts'`))[0].n === 1)

    expect(failures).toEqual([])
    await db.close()
  }, 120_000)
})
