-- 0011_listing_text.sql
-- Saved listing text, templates, package presets, the variant list, and renaming or
-- removing storage places.
--
--  * package_presets: his usual packages ("Single Hero", 14 oz, 9 x 6 x 6 in). Weight in
--    whole ounces, sizes in inches.
--  * variants: the variant names offered when adding a figure (Hero, Chase, Rare Chase).
--    Figures keep their own variant text; this list only changes what is offered.
--  * listing_templates: the starting text for every figure (or every set) of one brand,
--    with {placeholders}. One row per brand and kind.
--  * listing_texts: the text he reuses when listing one figure, or one release's figures
--    sold together as a set: eBay title (at most 80 characters), eBay description, Vinted
--    title, Vinted description, and the package (a preset, or a weight and size typed by
--    hand). One row per figure, one per release.
--  * listing_text_prices: the list price and the floor for each selling site, per saved
--    text. A blank is NULL (not set), never zero.
--  * storage_aliases: the names a storage place used to have, so a data file that still
--    uses an old name keeps matching the renamed place.
--  * save_listing_text(payload): creates or changes the saved text for one figure or one
--    set in ONE step, its prices included. Only what is sent is written, so a phone with
--    older data cannot undo a change made on the computer.
--  * rename_storage_location(location, new_name): renames a storage place and keeps the
--    old name as an earlier name, in one step. A name that is another place's earlier
--    name is refused: a data file may still call that other place by it.
--  * delete_storage_location(location): removes a storage place that holds no copies.
--  * sync_file(payload): what the app now calls to sync a data file. It is the sync
--    itself behind one check: a sync worked out on a device that had not yet heard of a
--    renamed storage place is refused, instead of quietly undoing the rename.
--  * sync_batch(payload): the name an OLDER copy of the app still calls. The function that
--    had that name is renamed sync_batch_unchecked (its body is not changed), and
--    sync_batch becomes a one-line door to sync_file, so no version of the app can sync
--    around the check.
--
-- No table that already holds data is changed: no column is added or removed and no
-- existing value is touched. One existing function is renamed (sync_batch, see above).
-- Every function runs with the rights of the signed-in user (SECURITY INVOKER), so Row
-- Level Security applies to everything it does.

begin;

-- ---------------------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------------------
create table public.package_presets (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete restrict,
  name text not null check (length(btrim(name)) > 0),
  -- Whole ounces. 2400 oz is 150 lb, the most a carrier takes.
  weight_oz integer not null check (weight_oz > 0 and weight_oz <= 2400),
  -- Inches, up to two decimal places.
  length_in numeric(6,2) not null check (length_in > 0 and length_in <= 200),
  width_in numeric(6,2) not null check (width_in > 0 and width_in <= 200),
  height_in numeric(6,2) not null check (height_in > 0 and height_in <= 200),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- One name, one preset, whatever the capitals.
create unique index package_presets_owner_name_key on public.package_presets (owner_id, lower(name));

create trigger package_presets_set_updated_at before update on public.package_presets
  for each row execute function public.set_updated_at();

create table public.variants (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete restrict,
  -- "Standard" is what a Pop with no variant uses; it is never offered, so never listed here.
  name text not null check (length(btrim(name)) > 0 and lower(btrim(name)) <> 'standard'),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index variants_owner_name_key on public.variants (owner_id, lower(name));

create trigger variants_set_updated_at before update on public.variants
  for each row execute function public.set_updated_at();

create table public.listing_templates (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete restrict,
  brand_id uuid not null references public.brands (id) on delete cascade,
  -- 'figure' = one figure; 'set' = a release's figures sold together.
  kind text not null check (kind in ('figure', 'set')),
  ebay_title text,
  ebay_description text,
  vinted_title text,
  vinted_description text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, brand_id, kind)
);
create index listing_templates_brand_id_idx on public.listing_templates (brand_id);

create trigger listing_templates_set_updated_at before update on public.listing_templates
  for each row execute function public.set_updated_at();

create table public.listing_texts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete restrict,
  -- What the text is for: exactly one of a figure, or a release (its figures as a set).
  figure_id uuid references public.figures (id) on delete cascade,
  release_id uuid references public.releases (id) on delete cascade,
  check ((figure_id is null) <> (release_id is null)),
  -- NULL in any of the four = not written (the app then uses the brand's template).
  ebay_title text check (ebay_title is null or char_length(ebay_title) <= 80),   -- eBay's limit
  ebay_description text,                                                         -- HTML source, kept as plain text
  vinted_title text,
  vinted_description text,
  -- The package: one of his presets, or a weight and size typed by hand, or nothing.
  -- Removing a preset leaves the texts that used it with no package.
  package_preset_id uuid references public.package_presets (id) on delete set null,
  weight_oz integer check (weight_oz is null or (weight_oz > 0 and weight_oz <= 2400)),
  length_in numeric(6,2) check (length_in is null or (length_in > 0 and length_in <= 200)),
  width_in numeric(6,2) check (width_in is null or (width_in > 0 and width_in <= 200)),
  height_in numeric(6,2) check (height_in is null or (height_in > 0 and height_in <= 200)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- One saved text per figure, and one per release.
create unique index listing_texts_figure_id_key on public.listing_texts (figure_id) where figure_id is not null;
create unique index listing_texts_release_id_key on public.listing_texts (release_id) where release_id is not null;
create index listing_texts_package_preset_id_idx on public.listing_texts (package_preset_id);

create trigger listing_texts_set_updated_at before update on public.listing_texts
  for each row execute function public.set_updated_at();

create table public.listing_text_prices (
  listing_text_id uuid not null references public.listing_texts (id) on delete cascade,
  platform_id uuid not null references public.platforms (id) on delete cascade,
  owner_id uuid not null default auth.uid() references auth.users (id) on delete restrict,
  -- Whole cents. NULL = not set, never zero.
  price_cents integer check (price_cents is null or price_cents >= 0),
  floor_cents integer check (floor_cents is null or floor_cents >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (listing_text_id, platform_id)
);
create index listing_text_prices_platform_id_idx on public.listing_text_prices (platform_id);

create trigger listing_text_prices_set_updated_at before update on public.listing_text_prices
  for each row execute function public.set_updated_at();

create table public.storage_aliases (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete restrict,
  storage_location_id uuid not null references public.storage_locations (id) on delete cascade,
  -- A name the place used to have, as it was spelled then.
  name text not null check (length(btrim(name)) > 0),
  created_at timestamptz not null default now()
);
-- An earlier name points at one place only, whatever the capitals.
create unique index storage_aliases_owner_name_key on public.storage_aliases (owner_id, lower(name));
create index storage_aliases_storage_location_id_idx on public.storage_aliases (storage_location_id);

do $$
declare
  t text;
begin
  foreach t in array array[
    'package_presets', 'variants', 'listing_templates', 'listing_texts', 'listing_text_prices', 'storage_aliases'
  ]
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy %I on public.%I for all to authenticated '
      'using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id)',
      t || '_owner_only', t
    );
    -- Start from nothing, then give the signed-in role only the four everyday rights.
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on table public.%I to authenticated', t);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------------------
-- Starting lists, for every account that exists today.
-- ---------------------------------------------------------------------------------------
insert into public.package_presets (owner_id, name, weight_oz, length_in, width_in, height_in, sort_order)
select u.id, x.name, x.weight_oz, x.length_in, x.width_in, x.height_in, x.sort_order
from auth.users u
cross join (values
  ('Single Hero', 14, 9, 6, 6, 1),
  ('Single Chase in a protector', 24, 10, 8, 6, 2),
  ('Two-figure set', 40, 12, 10, 6, 3)
) as x(name, weight_oz, length_in, width_in, height_in, sort_order);

insert into public.variants (owner_id, name, sort_order)
select u.id, x.name, x.sort_order
from auth.users u
cross join (values ('Hero', 1), ('Chase', 2), ('Rare Chase', 3)) as x(name, sort_order);

-- ---------------------------------------------------------------------------------------
-- save_listing_text: create or change the saved text for one figure or one set, with its
-- prices, all or nothing.
--
-- payload:
--   figure_id / release_id
--                 exactly one: what the text is for. The saved text for it is created if
--                 there is none yet; saving twice for the same target never makes a second.
--   ebay_title, ebay_description, vinted_title, vinted_description
--                 only the ones that are sent are written. Null, or nothing but spaces and
--                 line breaks, clears the field. Anything else is stored exactly as typed.
--   package_preset_id, weight_oz, length_in, width_in, height_in
--                 only the ones that are sent are written. Choosing a preset also clears
--                 the weight and sizes typed by hand, except any sent in the same save.
--   prices        [{ platform_id, price_cents, floor_cents }]: only the sites named are
--                 written, and for each site only the amounts that are sent. A site left
--                 with neither a price nor a floor has its row removed.
--
-- Returns the id of the saved text.
-- ---------------------------------------------------------------------------------------
create or replace function public.save_listing_text(payload jsonb)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  c_uuid constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  -- What counts as blank at the ends of a text: spaces, tabs and line breaks.
  c_blank constant text := E' \t\n\r\f\u000B';
  k text;
  v_raw text;
  v_num numeric;
  v_figure uuid;
  v_release uuid;
  tid uuid;
  v_ebay_title text;
  v_ebay_description text;
  v_vinted_title text;
  v_vinted_description text;
  v_preset uuid;
  v_weight integer;
  v_dims numeric[] := array[null, null, null]::numeric[];
  v_has_prices boolean;
begin
  if uid is null then
    raise exception 'Not signed in.';
  end if;
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'The listing text is empty or not in the expected shape.';
  end if;

  -- What the text is for: exactly one of a figure or a release.
  v_raw := payload ->> 'figure_id';
  if v_raw is not null then
    if v_raw !~ c_uuid then
      raise exception 'The listing text is not in the expected shape.';
    end if;
    v_figure := v_raw::uuid;
  end if;
  v_raw := payload ->> 'release_id';
  if v_raw is not null then
    if v_raw !~ c_uuid then
      raise exception 'The listing text is not in the expected shape.';
    end if;
    v_release := v_raw::uuid;
  end if;
  if (v_figure is null) = (v_release is null) then
    raise exception 'The listing text is not in the expected shape.';
  end if;

  if v_figure is not null then
    perform 1 from public.figures f where f.id = v_figure and f.owner_id = uid;
    if not found then
      raise exception 'That figure no longer exists.';
    end if;
  else
    perform 1 from public.releases r where r.id = v_release and r.owner_id = uid;
    if not found then
      raise exception 'That release no longer exists.';
    end if;
  end if;

  -- The four texts: a piece of text, or null.
  foreach k in array array['ebay_title', 'ebay_description', 'vinted_title', 'vinted_description']
  loop
    if payload ? k and jsonb_typeof(payload -> k) not in ('string', 'null') then
      raise exception 'The listing text is not in the expected shape.';
    end if;
  end loop;
  -- Blank (nothing but spaces and line breaks) is stored as "not written". Anything else
  -- is kept exactly as typed, line breaks included.
  v_ebay_title := payload ->> 'ebay_title';
  if v_ebay_title is not null and btrim(v_ebay_title, c_blank) = '' then v_ebay_title := null; end if;
  v_ebay_description := payload ->> 'ebay_description';
  if v_ebay_description is not null and btrim(v_ebay_description, c_blank) = '' then v_ebay_description := null; end if;
  v_vinted_title := payload ->> 'vinted_title';
  if v_vinted_title is not null and btrim(v_vinted_title, c_blank) = '' then v_vinted_title := null; end if;
  v_vinted_description := payload ->> 'vinted_description';
  if v_vinted_description is not null and btrim(v_vinted_description, c_blank) = '' then v_vinted_description := null; end if;

  if v_ebay_title is not null and char_length(v_ebay_title) > 80 then
    raise exception 'An eBay title can be at most 80 characters.';
  end if;

  -- The package.
  if payload ? 'package_preset_id' and jsonb_typeof(payload -> 'package_preset_id') <> 'null' then
    v_raw := payload ->> 'package_preset_id';
    if jsonb_typeof(payload -> 'package_preset_id') <> 'string' or v_raw !~ c_uuid then
      raise exception 'The listing text is not in the expected shape.';
    end if;
    v_preset := v_raw::uuid;
    perform 1 from public.package_presets p where p.id = v_preset and p.owner_id = uid;
    if not found then
      raise exception 'That package preset no longer exists.';
    end if;
  end if;

  if payload ? 'weight_oz' and jsonb_typeof(payload -> 'weight_oz') <> 'null' then
    if jsonb_typeof(payload -> 'weight_oz') <> 'number' then
      raise exception 'A package weight must be a whole number of ounces, from 1 to 2400 (150 pounds).';
    end if;
    v_num := (payload ->> 'weight_oz')::numeric;
    if v_num <= 0 or v_num > 2400 or v_num % 1 <> 0 then
      raise exception 'A package weight must be a whole number of ounces, from 1 to 2400 (150 pounds).';
    end if;
    v_weight := v_num::integer;
  end if;

  for i in 1..3 loop
    k := (array['length_in', 'width_in', 'height_in'])[i];
    if payload ? k and jsonb_typeof(payload -> k) <> 'null' then
      if jsonb_typeof(payload -> k) <> 'number' then
        raise exception 'A package size must be more than 0 and at most 200 inches, with no more than two decimal places.';
      end if;
      v_num := (payload ->> k)::numeric;
      if v_num <= 0 or v_num > 200 or (v_num * 100) % 1 <> 0 then
        raise exception 'A package size must be more than 0 and at most 200 inches, with no more than two decimal places.';
      end if;
      v_dims[i] := v_num;
    end if;
  end loop;

  -- The prices: a list of sites, each named once, each amount a whole number of cents.
  v_has_prices := payload ? 'prices';
  if v_has_prices then
    if jsonb_typeof(payload -> 'prices') <> 'array' or jsonb_array_length(payload -> 'prices') > 200 then
      raise exception 'The prices are not in the expected shape.';
    end if;
    if exists (
      select 1 from jsonb_array_elements(payload -> 'prices') e
      where jsonb_typeof(e) <> 'object'
         or jsonb_typeof(e -> 'platform_id') is distinct from 'string'
         or (e ->> 'platform_id') !~ c_uuid
    ) then
      raise exception 'The prices are not in the expected shape.';
    end if;
    if exists (
      select 1 from jsonb_array_elements(payload -> 'prices') e
      where (e ? 'price_cents' and jsonb_typeof(e -> 'price_cents') <> 'null'
             and (jsonb_typeof(e -> 'price_cents') <> 'number' or (e ->> 'price_cents') !~ '^[0-9]{1,9}$'))
         or (e ? 'floor_cents' and jsonb_typeof(e -> 'floor_cents') <> 'null'
             and (jsonb_typeof(e -> 'floor_cents') <> 'number' or (e ->> 'floor_cents') !~ '^[0-9]{1,9}$'))
    ) then
      raise exception 'The prices are not in the expected shape. Each amount must be a whole number of cents, zero or more.';
    end if;
    if (select count(*) <> count(distinct lower(e ->> 'platform_id')) from jsonb_array_elements(payload -> 'prices') e) then
      raise exception 'A selling site is in the prices twice.';
    end if;
    if exists (
      select 1 from jsonb_array_elements(payload -> 'prices') e
      where not exists (select 1 from public.platforms p where p.id = (e ->> 'platform_id')::uuid and p.owner_id = uid)
    ) then
      raise exception 'That selling site no longer exists.';
    end if;
  end if;

  -- Find the saved text for this target and lock it, so two saves at the same moment are
  -- handled one after the other. Create it when there is none. If another device created
  -- it in the same instant, the insert does nothing and the row is read again.
  for attempt in 1..2 loop
    if v_figure is not null then
      select t.id into tid from public.listing_texts t
      where t.figure_id = v_figure and t.owner_id = uid
      for update;
    else
      select t.id into tid from public.listing_texts t
      where t.release_id = v_release and t.owner_id = uid
      for update;
    end if;
    exit when tid is not null or attempt = 2;
    insert into public.listing_texts (owner_id, figure_id, release_id)
    values (uid, v_figure, v_release)
    on conflict do nothing;
  end loop;
  if tid is null then
    raise exception 'The listing text could not be saved. Refresh and try again.';
  end if;

  -- Only what was sent is written. Choosing a preset clears the weight and sizes typed by
  -- hand, except any that were sent with it.
  update public.listing_texts t
  set ebay_title = case when payload ? 'ebay_title' then v_ebay_title else t.ebay_title end,
      ebay_description = case when payload ? 'ebay_description' then v_ebay_description else t.ebay_description end,
      vinted_title = case when payload ? 'vinted_title' then v_vinted_title else t.vinted_title end,
      vinted_description = case when payload ? 'vinted_description' then v_vinted_description else t.vinted_description end,
      package_preset_id = case when payload ? 'package_preset_id' then v_preset else t.package_preset_id end,
      weight_oz = case when payload ? 'weight_oz' then v_weight when v_preset is not null then null else t.weight_oz end,
      length_in = case when payload ? 'length_in' then v_dims[1] when v_preset is not null then null else t.length_in end,
      width_in = case when payload ? 'width_in' then v_dims[2] when v_preset is not null then null else t.width_in end,
      height_in = case when payload ? 'height_in' then v_dims[3] when v_preset is not null then null else t.height_in end
  where t.id = tid and t.owner_id = uid
    and payload ?| array['ebay_title', 'ebay_description', 'vinted_title', 'vinted_description',
                         'package_preset_id', 'weight_oz', 'length_in', 'width_in', 'height_in'];

  if v_has_prices then
    -- Sites that already have a row: only the amounts sent change.
    update public.listing_text_prices p
    set price_cents = case when e ? 'price_cents' then (e ->> 'price_cents')::integer else p.price_cents end,
        floor_cents = case when e ? 'floor_cents' then (e ->> 'floor_cents')::integer else p.floor_cents end
    from jsonb_array_elements(payload -> 'prices') e
    where p.listing_text_id = tid and p.owner_id = uid
      and p.platform_id = (e ->> 'platform_id')::uuid
      and (e ? 'price_cents' or e ? 'floor_cents');

    -- Sites with no row yet get one, when there is an amount to keep.
    insert into public.listing_text_prices (listing_text_id, platform_id, owner_id, price_cents, floor_cents)
    select tid, (e ->> 'platform_id')::uuid, uid, (e ->> 'price_cents')::integer, (e ->> 'floor_cents')::integer
    from jsonb_array_elements(payload -> 'prices') e
    where ((e ->> 'price_cents') is not null or (e ->> 'floor_cents') is not null)
      and not exists (
        select 1 from public.listing_text_prices p
        where p.listing_text_id = tid and p.owner_id = uid and p.platform_id = (e ->> 'platform_id')::uuid
      )
    on conflict (listing_text_id, platform_id) do nothing;

    -- A site named here that is left with neither a price nor a floor has no row.
    delete from public.listing_text_prices p
    using jsonb_array_elements(payload -> 'prices') e
    where p.listing_text_id = tid and p.owner_id = uid
      and p.platform_id = (e ->> 'platform_id')::uuid
      and p.price_cents is null and p.floor_cents is null;

    -- Every amount sent must now be stored. (One that could not be, for a reason this
    -- account cannot see, must not get a silent "saved".)
    if exists (
      select 1 from jsonb_array_elements(payload -> 'prices') e
      where ((e ->> 'price_cents') is not null or (e ->> 'floor_cents') is not null)
        and not exists (
          select 1 from public.listing_text_prices p
          where p.listing_text_id = tid and p.owner_id = uid and p.platform_id = (e ->> 'platform_id')::uuid
        )
    ) then
      raise exception 'A price could not be saved. Refresh and try again.';
    end if;
  end if;

  return tid;
end;
$$;

revoke all on function public.save_listing_text(jsonb) from public, anon;
grant execute on function public.save_listing_text(jsonb) to authenticated;

-- ---------------------------------------------------------------------------------------
-- rename_storage_location: rename a storage place and remember its old name, in one step.
--
-- The old name is kept as an "earlier name" (storage_aliases), so a data file that still
-- uses it is matched to the renamed place instead of creating the old place again. A
-- change of capitals only ("bag 01" to "Bag 01") is a new spelling, not a new name: no
-- earlier name is recorded.
--
-- An earlier name never equals a current name. A place renamed back to one of its own
-- earlier names simply has that name again. A place cannot take ANOTHER place's earlier
-- name: the data files may still call that other place by it, so the next sync would put
-- that place's copies in this one. (The other place keeps the name for as long as it
-- exists; removing the place frees it.)
-- ---------------------------------------------------------------------------------------
create or replace function public.rename_storage_location(location uuid, new_name text)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  -- Ends trimmed, runs of spaces made one.
  v_name text := btrim(regexp_replace(coalesce(new_name, ''), '[[:space:]]+', ' ', 'g'));
  v_old text;
  v_other text;
  v_was text;
begin
  if uid is null then
    raise exception 'Not signed in.';
  end if;
  if v_name = '' then
    raise exception 'A storage place needs a name.';
  end if;
  if char_length(v_name) > 40 then
    raise exception 'A storage place name can be at most 40 characters.';
  end if;

  -- Lock the row, so two renames at the same moment are handled one after the other.
  select s.name into v_old
  from public.storage_locations s
  where s.id = rename_storage_location.location and s.owner_id = uid
  for update;
  if not found then
    raise exception 'That storage place no longer exists.';
  end if;

  -- The same name, perhaps with different capitals: only the spelling changes.
  if lower(v_old) = lower(v_name) then
    update public.storage_locations s set name = v_name
    where s.id = rename_storage_location.location and s.owner_id = uid and s.name <> v_name;
    return;
  end if;

  select s.name into v_other
  from public.storage_locations s
  where s.owner_id = uid and lower(s.name) = lower(v_name) and s.id <> rename_storage_location.location
  limit 1;
  if found then
    raise exception 'You already have a storage place called %.', v_other;
  end if;

  -- A name another place used to have is still what a data file may call THAT place.
  select s.name, a.name into v_other, v_was
  from public.storage_aliases a
  join public.storage_locations s on s.id = a.storage_location_id and s.owner_id = uid
  where a.owner_id = uid and lower(a.name) = lower(v_name)
    and a.storage_location_id <> rename_storage_location.location
  limit 1;
  if found then
    raise exception '% used to be called %, and a data file may still use that name for it. Choose another name.', v_other, v_was;
  end if;

  -- The old name becomes an earlier name of THIS place. (If it was left over as an earlier
  -- name of a different place, it moves here: this place is the one that last had it.)
  delete from public.storage_aliases a
  where a.owner_id = uid and lower(a.name) = lower(v_old)
    and a.storage_location_id <> rename_storage_location.location;
  insert into public.storage_aliases (owner_id, storage_location_id, name)
  select uid, rename_storage_location.location, v_old
  where not exists (
    select 1 from public.storage_aliases a
    where a.owner_id = uid and lower(a.name) = lower(v_old)
  );

  -- Renamed back to one of its own earlier names: that is its name again, not an earlier one.
  delete from public.storage_aliases a
  where a.owner_id = uid and lower(a.name) = lower(v_name)
    and a.storage_location_id = rename_storage_location.location;

  begin
    update public.storage_locations s set name = v_name
    where s.id = rename_storage_location.location and s.owner_id = uid;
  exception when unique_violation then
    -- Another device made a place with this name in the same instant.
    raise exception 'You already have a storage place called %.', v_name;
  end;
end;
$$;

revoke all on function public.rename_storage_location(uuid, text) from public, anon;
grant execute on function public.rename_storage_location(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------------------
-- delete_storage_location: remove a storage place that holds no copies. Copies of every
-- status count (a sold copy still says where it was kept). Its earlier names go with it.
-- ---------------------------------------------------------------------------------------
create or replace function public.delete_storage_location(location uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  v_copies integer;
begin
  if uid is null then
    raise exception 'Not signed in.';
  end if;

  perform 1 from public.storage_locations s
  where s.id = delete_storage_location.location and s.owner_id = uid
  for update;
  if not found then
    -- Already removed (a second tap, or another device): nothing to do.
    return;
  end if;

  select count(*) into v_copies
  from public.copies c
  where c.storage_location_id = delete_storage_location.location and c.owner_id = uid;
  if v_copies = 1 then
    raise exception '1 copy is stored there. Move it first.';
  elsif v_copies > 1 then
    raise exception '% copies are stored there. Move them first.', v_copies;
  end if;

  -- Its storage_aliases rows go with it (ON DELETE CASCADE).
  delete from public.storage_locations s
  where s.id = delete_storage_location.location and s.owner_id = uid;
end;
$$;

revoke all on function public.delete_storage_location(uuid) from public, anon;
grant execute on function public.delete_storage_location(uuid) to authenticated;

-- ---------------------------------------------------------------------------------------
-- sync_file: sync a data file. This is the sync from 0007 (body unchanged, now named
-- sync_batch_unchecked) behind one check.
--
-- The app works a sync out from the data it holds, and that is where a file's old name
-- for a storage place is turned into the place's name today. A device that has not yet
-- heard of a rename (the other device renamed the place a moment ago) still sends the old
-- name, and sync_batch would then make the old place again and move every copy back into
-- it. So a sync that uses a name which is no storage place today, but is an earlier name
-- of one, is refused in plain words; the app reads the latest and he syncs again.
--
-- The names looked at are every place a storage name appears in what is sent: the list
-- of places, each copy's place, and the file's own bag renames ("Bag 01" becomes
-- "Thrilljoy Selling Bag 01"). For a bag rename, the old name counts only while the new
-- name is not a place either: once the bag has its new name the rename is spent, and its
-- old name may by then be an earlier name of something else. A sync worked out from
-- up-to-date data never uses such a name, so it is never refused.
--
-- The old name stays as a door to the same check (defined after sync_file below), so a
-- copy of the app from before this change, still open on a device, is checked too.
-- ---------------------------------------------------------------------------------------
alter function public.sync_batch(jsonb) rename to sync_batch_unchecked;

create or replace function public.sync_file(payload jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  v_earlier text;
  v_now text;
begin
  -- (Not signed in, or not in the expected shape: the sync itself says so in its own words.)
  if uid is not null and jsonb_typeof(payload) = 'object' then
    -- A rename or a removal under way at this very moment finishes first, and one that starts
    -- now waits for this sync: rename_storage_location and delete_storage_location take FOR
    -- UPDATE on their place, and that and this lock hold each other off. Two syncs at once
    -- queue the same way.
    --
    -- FOR NO KEY UPDATE, not FOR UPDATE. Saving a copy with a different storage place (the
    -- other device, at the same moment) locks the copy and then checks the place exists,
    -- which takes FOR KEY SHARE on the place. FOR UPDATE is the one row lock that blocks
    -- that check: the save would hold its copy and wait for the place while this sync holds
    -- the place and waits for the copy, and Postgres would end one of them ("deadlock
    -- detected"). This strength lets that check straight through.
    perform 1 from public.storage_locations s where s.owner_id = uid order by s.id for no key update;

    select a.name, s.name into v_earlier, v_now
    from (
      select x.name
      from jsonb_to_recordset(coalesce(payload -> 'storage_locations', '[]'::jsonb)) as x(name text)
      union all
      select x.storage
      from jsonb_to_recordset(coalesce(payload -> 'copies', '[]'::jsonb)) as x(storage text)
      union all
      select x.new_name
      from jsonb_to_recordset(coalesce(payload -> 'storage_renames', '[]'::jsonb)) as x(new_name text)
      union all
      select x.old_name
      from jsonb_to_recordset(coalesce(payload -> 'storage_renames', '[]'::jsonb)) as x(old_name text, new_name text)
      where not exists (
        select 1 from public.storage_locations t
        where t.owner_id = uid and lower(t.name) = lower(x.new_name)
      )
    ) as used(name)
    join public.storage_aliases a on a.owner_id = uid and lower(a.name) = lower(used.name)
    join public.storage_locations s on s.id = a.storage_location_id and s.owner_id = uid
    where not exists (
      select 1 from public.storage_locations t
      where t.owner_id = uid and lower(t.name) = lower(used.name)
    )
    order by lower(a.name)
    limit 1;
    if found then
      raise exception 'This sync was stopped: the storage place % is now called %, and this device had not caught up yet. Look at the list again, then sync.', v_earlier, v_now;
    end if;
  end if;

  return public.sync_batch_unchecked(payload);
end;
$$;

revoke all on function public.sync_file(jsonb) from public, anon;
grant execute on function public.sync_file(jsonb) to authenticated;

-- The name older copies of the app call: the same check, then the same sync.
create function public.sync_batch(payload jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
begin
  return public.sync_file(payload);
end;
$$;

revoke all on function public.sync_batch(jsonb) from public, anon;
grant execute on function public.sync_batch(jsonb) to authenticated;
-- (sync_batch_unchecked keeps the rights it had under its old name: the signed-in user
-- only, never a visitor. sync_file calls it with the signed-in user's own rights.)

insert into public.schema_migrations (version) values ('0011_listing_text');

commit;
