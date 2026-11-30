import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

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
const FILES = ['0001_core.sql', '0002_import_batch.sql', '0003_tags_and_saved_filters.sql', '0004_listing_saving.sql', '0005_sales_and_tasks.sql', '0006_brands_and_sync.sql', '0007_sync_fixes.sql', '0008_photos.sql', '0009_purchases_and_expenses.sql', '0010_sale_split.sql']
const U1 = '11111111-1111-1111-1111-111111111111'
const U2 = '22222222-2222-2222-2222-222222222222'

type Row = Record<string, any> // oxlint-disable-line typescript/no-explicit-any -- rows straight from a test database

describe('the database changes, rehearsed on a throwaway database', () => {
  it('apply cleanly, and saving listings behaves', async () => {
    const db = new PGlite()
    // What Supabase provides and the migrations rely on.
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
      insert into auth.users values ('${U1}'), ('${U2}');
    `)
    for (const file of FILES) {
      // Sites that already exist when 0005 runs (as in the real database) must get their fee presets.
      if (file.startsWith('0005')) await db.exec(`insert into public.platforms (owner_id, name) values ('${U2}', 'eBay'), ('${U2}', 'Vinted')`)
      await db.exec(readFileSync(MIGRATIONS + file, 'utf8'))
    }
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

    expect(failures).toEqual([])
    await db.close()
  }, 120_000)
})
