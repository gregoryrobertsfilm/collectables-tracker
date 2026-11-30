-- 0013_sync_refunded_copies.sql
-- A copy that was sold in the app and then refunded can be taken out of stock by a sync
-- again, like any other copy.
--
-- A refund puts the copy back in stock and keeps the sale as history, marked "refunded"
-- (refund_sale, 0005), so the copy still has a row in sale_copies. The sync's two rules
-- about copies and sales asked only "is this copy on any sale at all?":
--
--  * a copy that has left the file is taken out of stock, "never one that is on a sale".
--    A refunded copy was therefore skipped, by every sync, for good: the sync screen said
--    it would be taken out of stock, the database left it in stock, and the file's check
--    table stayed one copy out.
--  * a copy an earlier sync took out of stock comes back when a later file lists it again,
--    unless it is on a sale. The same question, so the same fix: once a refunded copy can
--    be taken out of stock, it must be able to come back too.
--
-- Both now ask "is this copy on a sale that still stands (one that is not refunded)?",
-- which is what "on a sale" already means to record_sale and refund_sale. A copy sold
-- through a sale that stands is history and is left exactly as it is, as before. The app
-- works its preview out by the same rule (copiesOnStandingSale in src/lib/import/sync.ts).
--
-- The function below is sync_batch_unchecked exactly as it stood (the body from 0007,
-- under the name 0011 gave it) with those two conditions changed and nothing else: the
-- tests compare the two definitions. "create or replace" keeps who may run it (the
-- signed-in user only, never a visitor) and it still runs with the signed-in user's own
-- rights (SECURITY INVOKER), so Row Level Security applies to everything it does.
--
-- No table, column or stored value is changed.

begin;

create or replace function public.sync_batch_unchecked(payload jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  counts jsonb := '{}'::jsonb;
  got integer;
  v_added integer;
  v_write text[];
  v_kept integer;
begin
  if uid is null then
    raise exception 'Not signed in.';
  end if;
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'The file is empty or not in the expected shape.';
  end if;

  -- Storage locations that have a new name keep their copies: the name changes in place.
  update public.storage_locations s
  set name = x.new_name
  from jsonb_to_recordset(coalesce(payload -> 'storage_renames', '[]'::jsonb)) as x(old_name text, new_name text)
  where s.owner_id = uid and lower(s.name) = lower(x.old_name)
    and not exists (select 1 from public.storage_locations t where t.owner_id = uid and lower(t.name) = lower(x.new_name));

  -- Editable lists: add any names that are not there yet (ignoring capitals), after the existing ones.
  insert into public.brands (name, sort_order)
  select n.name,
         (select coalesce(max(b.sort_order), 0) from public.brands b where b.owner_id = uid)
           + row_number() over (order by n.name)
  from (
    select distinct on (lower(x.name)) x.name
    from jsonb_to_recordset(coalesce(payload -> 'brands', '[]'::jsonb)) as x(name text)
    where x.name is not null
    order by lower(x.name), x.name
  ) n
  where not exists (select 1 from public.brands b where b.owner_id = uid and lower(b.name) = lower(n.name));

  insert into public.storage_locations (name, sort_order)
  select n.name,
         (select coalesce(max(s.sort_order), 0) from public.storage_locations s where s.owner_id = uid)
           + row_number() over (order by n.sort_order, n.name)
  from (
    select distinct on (lower(x.name)) x.name, coalesce(x.sort_order, 0) as sort_order
    from jsonb_to_recordset(coalesce(payload -> 'storage_locations', '[]'::jsonb)) as x(name text, sort_order integer)
    where x.name is not null
    order by lower(x.name), x.name
  ) n
  where not exists (select 1 from public.storage_locations s where s.owner_id = uid and lower(s.name) = lower(n.name));

  insert into public.platforms (name, sort_order)
  select n.name,
         (select coalesce(max(p.sort_order), 0) from public.platforms p where p.owner_id = uid)
           + row_number() over (order by n.sort_order, n.name)
  from (
    select distinct on (lower(x.name)) x.name, coalesce(x.sort_order, 0) as sort_order
    from jsonb_to_recordset(coalesce(payload -> 'platforms', '[]'::jsonb)) as x(name text, sort_order integer)
    where x.name is not null
    order by lower(x.name), x.name
  ) n
  where not exists (select 1 from public.platforms p where p.owner_id = uid and lower(p.name) = lower(n.name));

  -- ---------------------------------------------------------------- Releases
  select count(*) into got
  from jsonb_to_recordset(coalesce(payload -> 'releases', '[]'::jsonb)) as x(brand text, code text)
  left join public.brands b on b.owner_id = uid and lower(b.name) = lower(x.brand)
  where b.id is null or x.code is null;
  if got > 0 then
    raise exception 'Releases: % have no ID or name a brand that does not exist.', got;
  end if;
  select count(*) into v_added
  from jsonb_to_recordset(coalesce(payload -> 'releases', '[]'::jsonb)) as x(code text)
  where not exists (select 1 from public.releases r where r.owner_id = uid and r.code = x.code);

  insert into public.releases (brand_id, code, name, license, edition_size, exclusive, barcode, box_number, url, notes, standalone)
  select b.id, x.code, x.name, x.license, x.edition_size, x.exclusive, x.barcode, x.box_number, x.url, x.notes, coalesce(x.standalone, false)
  from jsonb_to_recordset(coalesce(payload -> 'releases', '[]'::jsonb)) as x(
    brand text, code text, name text, license text, edition_size integer, exclusive text,
    barcode text, box_number text, url text, notes text, standalone boolean)
  join public.brands b on b.owner_id = uid and lower(b.name) = lower(x.brand)
  on conflict (owner_id, code) do update set
    brand_id = excluded.brand_id,
    name = excluded.name,
    -- A value in the file wins; a blank in the file keeps what was typed in the app.
    license = coalesce(excluded.license, public.releases.license),
    edition_size = coalesce(excluded.edition_size, public.releases.edition_size),
    exclusive = coalesce(excluded.exclusive, public.releases.exclusive),
    -- A barcode or link added in the app is kept when the file has none.
    barcode = coalesce(excluded.barcode, public.releases.barcode),
    box_number = excluded.box_number,
    url = coalesce(excluded.url, public.releases.url),
    notes = coalesce(excluded.notes, public.releases.notes),
    standalone = excluded.standalone;
  get diagnostics got = row_count;
  counts := counts || jsonb_build_object('releases_added', v_added, 'releases_updated', got - v_added);

  -- ---------------------------------------------------------------- Figures
  select count(*) into got
  from jsonb_to_recordset(coalesce(payload -> 'figures', '[]'::jsonb)) as x(release_code text, code text)
  left join public.releases r on r.owner_id = uid and r.code = x.release_code
  where r.id is null or x.code is null;
  if got > 0 then
    raise exception 'Figures: % have no ID or name a release that does not exist.', got;
  end if;
  select count(*) into v_added
  from jsonb_to_recordset(coalesce(payload -> 'figures', '[]'::jsonb)) as x(code text)
  where not exists (select 1 from public.figures f where f.owner_id = uid and f.code = x.code);

  insert into public.figures (release_id, code, name, variant, how_to_tell, other_names, label, box_number, pop_line,
                              product_type, special_feature, stickers, sticker_info)
  select r.id, x.code, x.name, x.variant, x.how_to_tell, x.other_names, x.label, x.box_number, x.pop_line,
         x.product_type, x.special_feature, x.stickers, x.sticker_info
  from jsonb_to_recordset(coalesce(payload -> 'figures', '[]'::jsonb)) as x(
    release_code text, code text, name text, variant text, how_to_tell text, other_names text, label text,
    box_number text, pop_line text, product_type text, special_feature text, stickers text, sticker_info text)
  join public.releases r on r.owner_id = uid and r.code = x.release_code
  on conflict (owner_id, code) do update set
    release_id = excluded.release_id,
    name = excluded.name,
    variant = excluded.variant,
    -- Wording added in the app is kept when the file has none.
    how_to_tell = coalesce(excluded.how_to_tell, public.figures.how_to_tell),
    other_names = coalesce(excluded.other_names, public.figures.other_names),
    label = excluded.label,
    box_number = excluded.box_number,
    pop_line = excluded.pop_line,
    product_type = excluded.product_type,
    special_feature = excluded.special_feature,
    stickers = excluded.stickers,
    sticker_info = excluded.sticker_info;
  get diagnostics got = row_count;
  counts := counts || jsonb_build_object('figures_added', v_added, 'figures_updated', got - v_added);

  -- ---------------------------------------------------------------- Copies
  select count(*) into got
  from jsonb_to_recordset(coalesce(payload -> 'copies', '[]'::jsonb)) as x(code text, release_code text, figure_code text, storage text)
  left join public.releases r on r.owner_id = uid and r.code = x.release_code
  left join public.figures f on f.owner_id = uid and f.code = x.figure_code
  left join public.storage_locations s on s.owner_id = uid and lower(s.name) = lower(x.storage)
  where x.code is null or r.id is null
     or (x.figure_code is not null and (f.id is null or f.release_id <> r.id))
     or (x.storage is not null and s.id is null);
  if got > 0 then
    raise exception 'Copies: % have no ID or name a release, figure or storage location that does not exist.', got;
  end if;
  select count(*) into v_added
  from jsonb_to_recordset(coalesce(payload -> 'copies', '[]'::jsonb)) as x(code text)
  where not exists (select 1 from public.copies c where c.owner_id = uid and c.code = x.code);

  insert into public.copies (code, release_id, figure_id, bucket, storage_location_id, boxed, has_sleeve, has_coa,
                             in_protector, flaw, condition_note, cost_cents, status, source_note, box_condition,
                             protector_note, check_note)
  select x.code, r.id, f.id, x.bucket, s.id, x.boxed, x.has_sleeve, x.has_coa, x.in_protector,
         coalesce(x.flaw, false), x.condition_note, x.cost_cents, 'in_hand', x.source_note, x.box_condition,
         x.protector_note, x.check_note
  from jsonb_to_recordset(coalesce(payload -> 'copies', '[]'::jsonb)) as x(
    code text, release_code text, figure_code text, bucket text, storage text, boxed boolean,
    has_sleeve boolean, has_coa boolean, in_protector boolean, flaw boolean, condition_note text,
    cost_cents integer, source_note text, box_condition text, protector_note text, check_note text)
  join public.releases r on r.owner_id = uid and r.code = x.release_code
  left join public.figures f on f.owner_id = uid and f.code = x.figure_code
  left join public.storage_locations s on s.owner_id = uid and lower(s.name) = lower(x.storage)
  on conflict (owner_id, code) do update set
    -- A sealed box revealed in the app keeps the figure it was revealed as.
    figure_id = coalesce(excluded.figure_id, public.copies.figure_id),
    release_id = excluded.release_id,
    bucket = excluded.bucket,
    storage_location_id = excluded.storage_location_id,
    boxed = excluded.boxed,
    has_sleeve = excluded.has_sleeve,
    has_coa = coalesce(excluded.has_coa, public.copies.has_coa),
    in_protector = coalesce(excluded.in_protector, public.copies.in_protector),
    -- A flaw or a condition note added in the app is kept: the file can add one, but a blank in the file never removes one.
    flaw = excluded.flaw or public.copies.flaw,
    condition_note = coalesce(excluded.condition_note, public.copies.condition_note),
    -- A cost typed in the app is never overwritten. The file's cost is used only when the app has none.
    cost_cents = coalesce(public.copies.cost_cents, excluded.cost_cents),
    source_note = excluded.source_note,
    box_condition = excluded.box_condition,
    protector_note = excluded.protector_note,
    check_note = excluded.check_note,
    -- A copy an earlier sync took out of stock (sold, with no sale behind it) is back in the file: back in stock.
    status = case when public.copies.status = 'sold' then 'in_hand' else public.copies.status end
  -- A copy sold through a sale is history and is left exactly as it is.
  where public.copies.status in ('in_hand', 'incoming')
     or (public.copies.status = 'sold' and not exists (select 1 from public.sale_copies sc join public.sales s on s.id = sc.sale_id where sc.copy_id = public.copies.id and s.status <> 'refunded'));
  get diagnostics got = row_count;
  counts := counts || jsonb_build_object('copies_added', v_added, 'copies_updated', got - v_added);

  -- Copies that have left the file: out of stock, kept as history. Never one that is on a sale.
  update public.copies c
  set status = 'sold',
      source_note = concat_ws(' ', c.source_note, nullif(payload ->> 'retire_note', ''))
  where c.owner_id = uid
    and c.code in (select jsonb_array_elements_text(coalesce(payload -> 'retire_copy_codes', '[]'::jsonb)))
    and c.status in ('in_hand', 'incoming')
    and not exists (select 1 from public.sale_copies sc join public.sales s on s.id = sc.sale_id where sc.copy_id = c.id and s.status <> 'refunded');
  get diagnostics got = row_count;
  counts := counts || jsonb_build_object('copies_retired', got);
  -- ...and they come off any listing that named them.
  delete from public.listing_copies lc
  using public.copies c
  where lc.owner_id = uid and c.id = lc.copy_id and c.status in ('sold', 'shipped')
    and c.code in (select jsonb_array_elements_text(coalesce(payload -> 'retire_copy_codes', '[]'::jsonb)));

  -- ---------------------------------------------------------------- Listings
  select count(*) into got
  from jsonb_to_recordset(coalesce(payload -> 'listings', '[]'::jsonb)) as x(code text, platform text)
  left join public.platforms p on p.owner_id = uid and lower(p.name) = lower(x.platform)
  where x.code is null or p.id is null;
  if got > 0 then
    raise exception 'Listings: % have no ID or name a site that does not exist.', got;
  end if;

  -- A listing changed in the app since the last sync belongs to the app: leave it alone.
  select count(*) into v_kept
  from jsonb_to_recordset(coalesce(payload -> 'listings', '[]'::jsonb)) as x(code text)
  join public.listings l on l.owner_id = uid and l.code = x.code
  where l.updated_at > coalesce(l.synced_at, l.created_at);

  select coalesce(array_agg(x.code), '{}'::text[]) into v_write
  from jsonb_to_recordset(coalesce(payload -> 'listings', '[]'::jsonb)) as x(code text)
  where not exists (
    select 1 from public.listings l
    where l.owner_id = uid and l.code = x.code and l.updated_at > coalesce(l.synced_at, l.created_at));

  select count(*) into v_added
  from unnest(v_write) as w(code)
  where not exists (select 1 from public.listings l where l.owner_id = uid and l.code = w.code);

  insert into public.listings (code, platform_id, status, title, price_cents, floor_cents, quantity,
                               external_id, url, listed_on, note, source_note, needs_review, synced_at)
  select x.code, p.id, x.status, x.title, x.price_cents, x.floor_cents, x.quantity,
         x.external_id, x.url, x.listed_on, x.note, x.source_note, coalesce(x.needs_review, false), now()
  from jsonb_to_recordset(coalesce(payload -> 'listings', '[]'::jsonb)) as x(
    code text, platform text, status text, title text, price_cents integer, floor_cents integer,
    quantity integer, external_id text, url text, listed_on date, note text, source_note text,
    needs_review boolean)
  join public.platforms p on p.owner_id = uid and lower(p.name) = lower(x.platform)
  where x.code = any (v_write)
  on conflict (owner_id, code) do update set
    platform_id = excluded.platform_id,
    status = excluded.status,
    title = excluded.title,
    price_cents = excluded.price_cents,
    floor_cents = excluded.floor_cents,
    quantity = excluded.quantity,
    external_id = excluded.external_id,
    url = coalesce(excluded.url, public.listings.url),
    listed_on = excluded.listed_on,
    note = excluded.note,
    source_note = excluded.source_note,
    needs_review = excluded.needs_review,
    ended_on = case when excluded.status in ('ended', 'sold') then public.listings.ended_on else null end,
    synced_at = now();
  get diagnostics got = row_count;
  -- The row's "last changed" stamp is set by a trigger to the same moment as synced_at,
  -- so a synced listing does not look as if it had been changed in the app. Any change
  -- made in the app afterwards, even seconds later, has a later stamp.
  counts := counts || jsonb_build_object('listings_added', v_added, 'listings_updated', got - v_added, 'listings_left_as_edited', v_kept);

  delete from public.listing_figures lf
  using public.listings l
  where lf.listing_id = l.id and l.owner_id = uid and l.code = any (v_write);
  delete from public.listing_copies lc
  using public.listings l
  where lc.listing_id = l.id and l.owner_id = uid and l.code = any (v_write);

  select count(*) into got
  from jsonb_to_recordset(coalesce(payload -> 'listing_figures', '[]'::jsonb)) as x(listing_code text, figure_code text)
  left join public.figures f on f.owner_id = uid and f.code = x.figure_code
  where x.listing_code = any (v_write) and f.id is null;
  if got > 0 then
    raise exception 'Listings: % name a figure that does not exist.', got;
  end if;
  insert into public.listing_figures (listing_id, figure_id, position)
  select l.id, f.id, coalesce(x.position, 1)
  from jsonb_to_recordset(coalesce(payload -> 'listing_figures', '[]'::jsonb)) as x(
    listing_code text, figure_code text, position integer)
  join public.listings l on l.owner_id = uid and l.code = x.listing_code
  join public.figures f on f.owner_id = uid and f.code = x.figure_code
  where x.listing_code = any (v_write);

  insert into public.listing_copies (listing_id, copy_id)
  select l.id, c.id
  from jsonb_to_recordset(coalesce(payload -> 'listing_copies', '[]'::jsonb)) as x(listing_code text, copy_code text)
  join public.listings l on l.owner_id = uid and l.code = x.listing_code
  join public.copies c on c.owner_id = uid and c.code = x.copy_code and c.status in ('in_hand', 'incoming')
  where x.listing_code = any (v_write)
  on conflict do nothing;

  -- Listings that have left the file: ended, kept as history. Not ones changed in the app.
  update public.listings l
  set status = 'ended',
      ended_on = coalesce(nullif(payload ->> 'ended_on', '')::date, current_date),
      needs_review = false,
      synced_at = now()
  where l.owner_id = uid
    and l.code in (select jsonb_array_elements_text(coalesce(payload -> 'end_listing_codes', '[]'::jsonb)))
    and l.status in ('live', 'draft')
    and l.updated_at <= coalesce(l.synced_at, l.created_at);
  get diagnostics got = row_count;
  counts := counts || jsonb_build_object('listings_ended', got);

  insert into public.import_runs (file_name, counts)
  values (payload ->> 'file_name', counts);

  return counts;
end;
$$;

insert into public.schema_migrations (version) values ('0013_sync_refunded_copies');

commit;
