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
const FILES = ['0001_core.sql', '0002_import_batch.sql', '0003_tags_and_saved_filters.sql', '0004_listing_saving.sql']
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
      insert into auth.users values ('${U1}'), ('${U2}');
    `)
    for (const file of FILES) await db.exec(readFileSync(MIGRATIONS + file, 'utf8'))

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

    expect(failures).toEqual([])
    await db.close()
  }, 120_000)
})
