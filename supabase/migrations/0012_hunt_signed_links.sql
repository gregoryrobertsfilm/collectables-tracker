-- 0012_hunt_signed_links.sql
-- The hunt list, signed copies, and linking records added by hand to a data file.
--
--  * hunt_items: figures he is looking for. A name, optionally a brand and the catalogue
--    figure it is, the price he hopes to pay and the most he would pay, notes, and the
--    day he got it (blank = still hunting). Removing a brand or a figure leaves the item
--    on the list, no longer pointing at it.
--  * copy_signatures: one row per signed copy: who signed it, who authenticated it, and
--    how many were signed in all. Removing the copy removes its row.
--  * sync_file_linked(links, payload): sync a data file after giving some records that
--    were added by hand the file's own IDs, in ONE step. A release, figure or copy added
--    in the app has an ID the app made up (AR-, AF-, AC-), or none. When the same real
--    thing later turns up in a data file under the file's ID, a plain sync would add it a
--    second time, because a sync matches by ID and by nothing else. Here the hand-made
--    record takes the file's ID first, so the sync that follows updates it instead. Either
--    all of it happens (the IDs and the sync) or none of it.
--
-- Nothing existing is changed: no column is added to or removed from a table that already
-- holds data, and no existing function is touched. The function runs with the rights of
-- the signed-in user (SECURITY INVOKER), so Row Level Security applies to everything it
-- does.

begin;

-- ---------------------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------------------
create table public.hunt_items (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete restrict,
  name text not null check (length(btrim(name)) > 0),
  -- Both optional. Removing the brand or the figure keeps the item, with this blank.
  brand_id uuid references public.brands (id) on delete set null,
  figure_id uuid references public.figures (id) on delete set null,
  -- Whole cents. NULL = not set, never zero.
  target_price_cents integer check (target_price_cents is null or target_price_cents >= 0),   -- what he hopes to pay
  max_price_cents integer check (max_price_cents is null or max_price_cents >= 0),            -- the most he would pay
  notes text,
  -- The day he got it. NULL = still hunting. (The year check catches a two-digit year typed on a computer.)
  found_on date check (found_on is null or found_on >= date '2000-01-01'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index hunt_items_figure_id_idx on public.hunt_items (figure_id);
create index hunt_items_brand_id_idx on public.hunt_items (brand_id);

create trigger hunt_items_set_updated_at before update on public.hunt_items
  for each row execute function public.set_updated_at();

create table public.copy_signatures (
  -- A copy has at most one signature record.
  copy_id uuid primary key references public.copies (id) on delete cascade,
  owner_id uuid not null default auth.uid() references auth.users (id) on delete restrict,
  signed_by text not null check (length(btrim(signed_by)) > 0),
  authenticated_by text,                                                -- e.g. JSA, PSA. NULL = not recorded
  -- How many were signed in all. NULL = not known.
  signed_count integer check (signed_count is null or signed_count > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger copy_signatures_set_updated_at before update on public.copy_signatures
  for each row execute function public.set_updated_at();

do $$
declare
  t text;
begin
  foreach t in array array['hunt_items', 'copy_signatures']
  loop
    execute format('alter table public.%I enable row level security', t);
    -- Start from nothing, then give the signed-in role only the four everyday rights.
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on table public.%I to authenticated', t);
  end loop;
end;
$$;

create policy hunt_items_owner_only on public.hunt_items for all to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);

-- A signature can only be written for a copy that is the signed-in user's own. A copy has
-- room for one signature record, so without this another account could take that room on
-- a copy that is not theirs, and its owner could then never record a signature on it.
create policy copy_signatures_owner_only on public.copy_signatures for all to authenticated
  using ((select auth.uid()) = owner_id)
  with check (
    (select auth.uid()) = owner_id
    and exists (
      select 1 from public.copies c
      where c.id = copy_signatures.copy_id and c.owner_id = (select auth.uid())
    )
  );

-- ---------------------------------------------------------------------------------------
-- sync_file_linked: give hand-made records the file's IDs, then sync the file, all or
-- nothing.
--
-- links:
--   releases, figures, copies
--                 each a list of { id, code }: the record (by its own id) and the file's
--                 ID it is to take. Any of the three may be left out, null or empty.
--
-- Every record named must:
--   * be the signed-in user's own, and still exist;
--   * have no ID today, or one the app made up (AR-001, AF-012, AC-0007). A record that
--     already carries a file's ID is never given another;
--   * be given an ID that looks like a file's (letters, a dash, digits, and not starting
--     with "A": R-001, F-012, C-0007, FK-002, FKC-0001), which no other record of the
--     same kind has. A release and a figure may share one (a Pop's release and figure do).
-- A copy must also still be in stock (in hand, or on its way). The sync leaves a sold copy
-- exactly as it is, so a sold copy given the file's ID would stand in the way of the
-- file's copy for good: it would never be added.
-- No record, and no ID, may be named twice in one list.
--
-- payload: exactly what sync_file takes. It is handed on unchanged.
--
-- Only the ID changes here, with one exception: a linked copy that was marked "on its
-- way" becomes "in hand". A data file lists what he holds, each copy in a storage place,
-- so a copy of his that the file lists has arrived; the sync itself keeps whatever status
-- a copy has in the app, and would leave it "on its way" in the bag for good. (A copy the
-- file adds as new starts "in hand" too.) Everything that hangs off a record (its copies,
-- listings, sales, pictures, saved text, purchase, signature, hunt list entry) points at
-- the record itself and is not touched. What the file then overwrites, and what it keeps
-- (a cost typed in the app, for one), is the sync's own rule.
--
-- Returns what sync_file returns: the counts.
-- ---------------------------------------------------------------------------------------
create or replace function public.sync_file_linked(links jsonb, payload jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  c_uuid constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  -- An ID the app made up: AR-001, AF-012, AC-0007.
  c_app constant text := '^A[A-Z]*-[0-9]+$';
  -- An ID from a data file: capital letters, a dash, digits, and never starting with "A".
  c_file constant text := '^[B-Z][A-Z]*-[0-9]+$';
  k text;
  -- Every link in one list: { kind, id, code, n }, kind being the table and n the order sent.
  v_list jsonb := '[]'::jsonb;
  v_code text;
  v_want integer;
  v_done integer := 0;
  got integer;
begin
  if uid is null then
    raise exception 'Not signed in.';
  end if;
  if links is null or jsonb_typeof(links) <> 'object' then
    raise exception 'The links are not in the expected shape.';
  end if;
  -- A list under a name this function does not know would be skipped, and the sync would
  -- then add the very twins the links were meant to prevent.
  if exists (select 1 from jsonb_object_keys(links) as j(name) where j.name not in ('releases', 'figures', 'copies')) then
    raise exception 'The links are not in the expected shape.';
  end if;

  foreach k in array array['releases', 'figures', 'copies']
  loop
    continue when not links ? k or jsonb_typeof(links -> k) = 'null';

    if jsonb_typeof(links -> k) <> 'array' or jsonb_array_length(links -> k) > 5000 then
      raise exception 'The links are not in the expected shape.';
    end if;
    if exists (
      select 1 from jsonb_array_elements(links -> k) e
      where jsonb_typeof(e) <> 'object'
         or jsonb_typeof(e -> 'id') is distinct from 'string'
         or (e ->> 'id') !~ c_uuid
         or jsonb_typeof(e -> 'code') is distinct from 'string'
    ) then
      raise exception 'The links are not in the expected shape.';
    end if;

    -- The ID a record is to take must be a file's ID, never one of the app's own.
    select t.e ->> 'code' into v_code
    from jsonb_array_elements(links -> k) with ordinality as t(e, n)
    where (t.e ->> 'code') !~ c_file
    order by t.n
    limit 1;
    if found then
      raise exception 'The ID % is not an ID from a data file. Look at the list again, then sync.', v_code;
    end if;

    -- No record twice, and no ID twice.
    if (select count(*) <> count(distinct lower(e ->> 'id')) from jsonb_array_elements(links -> k) e) then
      raise exception 'A record was chosen to be linked twice. Look at the list again, then sync.';
    end if;
    select d.code into v_code
    from (
      select e ->> 'code' as code
      from jsonb_array_elements(links -> k) e
      group by e ->> 'code'
      having count(*) > 1
    ) d
    order by d.code
    limit 1;
    if found then
      raise exception 'The ID % was chosen for two records. Look at the list again, then sync.', v_code;
    end if;

    v_list := v_list || coalesce((
      select jsonb_agg(
        jsonb_build_object('kind', k, 'id', lower(t.e ->> 'id'), 'code', t.e ->> 'code', 'n', jsonb_array_length(v_list) + t.n)
        order by t.n)
      from jsonb_array_elements(links -> k) with ordinality as t(e, n)
    ), '[]'::jsonb);
  end loop;

  v_want := jsonb_array_length(v_list);

  if v_want > 0 then
    -- The same lock the sync takes first (see sync_file in 0011), taken here before any
    -- record is held: two syncs at the same moment then queue one behind the other,
    -- instead of each holding something the other is waiting for.
    perform 1 from public.storage_locations s where s.owner_id = uid order by s.id for no key update;

    -- Hold the records named, so a change made on another device at this very moment
    -- finishes first. Copies before figures before releases: the order in which a save
    -- of a copy reaches for them.
    perform 1 from public.copies c
    where c.owner_id = uid
      and c.id in (select x.id from jsonb_to_recordset(v_list) as x(kind text, id uuid) where x.kind = 'copies')
    order by c.id
    for update;
    perform 1 from public.figures f
    where f.owner_id = uid
      and f.id in (select x.id from jsonb_to_recordset(v_list) as x(kind text, id uuid) where x.kind = 'figures')
    order by f.id
    for update;
    perform 1 from public.releases r
    where r.owner_id = uid
      and r.id in (select x.id from jsonb_to_recordset(v_list) as x(kind text, id uuid) where x.kind = 'releases')
    order by r.id
    for update;

    -- Every record named is the signed-in user's own, and is still there.
    select count(*) into got
    from jsonb_to_recordset(v_list) as x(kind text, id uuid)
    where not exists (select 1 from public.releases r where x.kind = 'releases' and r.id = x.id and r.owner_id = uid)
      and not exists (select 1 from public.figures f where x.kind = 'figures' and f.id = x.id and f.owner_id = uid)
      and not exists (select 1 from public.copies c where x.kind = 'copies' and c.id = x.id and c.owner_id = uid);
    if got > 0 then
      raise exception 'A record chosen to be linked no longer exists. Look at the list again, then sync.';
    end if;

    -- None of them carries a file's ID already.
    select cur.code into v_code
    from jsonb_to_recordset(v_list) as x(kind text, id uuid, n integer)
    cross join lateral (
      select r.code from public.releases r where x.kind = 'releases' and r.id = x.id and r.owner_id = uid
      union all
      select f.code from public.figures f where x.kind = 'figures' and f.id = x.id and f.owner_id = uid
      union all
      select c.code from public.copies c where x.kind = 'copies' and c.id = x.id and c.owner_id = uid
    ) cur
    where cur.code is not null and cur.code !~ c_app
    order by x.n
    limit 1;
    if found then
      raise exception 'The record with the ID % is already linked to a data file.', v_code;
    end if;

    -- A copy is linked only while it is in stock. (Asked after the check above, so that the
    -- same links sent a second time, after a lost reply, still answer "already linked".)
    if exists (
      select 1
      from jsonb_to_recordset(v_list) as x(kind text, id uuid)
      join public.copies c on c.id = x.id and c.owner_id = uid
      where x.kind = 'copies' and c.status not in ('in_hand', 'incoming')
    ) then
      raise exception 'A copy chosen to be linked has been sold since. Look at the list again, then sync.';
    end if;

    -- The file's ID is free: no other record of the same kind has it.
    select x.code into v_code
    from jsonb_to_recordset(v_list) as x(kind text, id uuid, code text, n integer)
    where (x.kind = 'releases' and exists (
            select 1 from public.releases r where r.owner_id = uid and r.code = x.code and r.id <> x.id))
       or (x.kind = 'figures' and exists (
            select 1 from public.figures f where f.owner_id = uid and f.code = x.code and f.id <> x.id))
       or (x.kind = 'copies' and exists (
            select 1 from public.copies c where c.owner_id = uid and c.code = x.code and c.id <> x.id))
    order by x.n
    limit 1;
    if found then
      raise exception 'The ID % is already used by another record.', v_code;
    end if;

    -- The records take the file's IDs.
    begin
      update public.releases r
      set code = x.code
      from jsonb_to_recordset(v_list) as x(kind text, id uuid, code text)
      where x.kind = 'releases' and r.id = x.id and r.owner_id = uid;
      get diagnostics got = row_count;
      v_done := v_done + got;

      update public.figures f
      set code = x.code
      from jsonb_to_recordset(v_list) as x(kind text, id uuid, code text)
      where x.kind = 'figures' and f.id = x.id and f.owner_id = uid;
      get diagnostics got = row_count;
      v_done := v_done + got;

      update public.copies c
      set code = x.code,
          -- The file lists what he holds: a linked copy that was "on its way" has arrived.
          status = case when c.status = 'incoming' then 'in_hand' else c.status end
      from jsonb_to_recordset(v_list) as x(kind text, id uuid, code text)
      where x.kind = 'copies' and c.id = x.id and c.owner_id = uid;
      get diagnostics got = row_count;
      v_done := v_done + got;
    exception when unique_violation then
      -- Another device gave a record one of these IDs in the same instant.
      raise exception 'One of the IDs is already used by another record. Look at the list again, then sync.';
    end;

    -- Every link must now be in place. (One that could not be, for a reason this account
    -- cannot see, must not be followed by a sync that adds a twin.)
    if v_done <> v_want then
      raise exception 'A record chosen to be linked no longer exists. Look at the list again, then sync.';
    end if;
  end if;

  -- The sync itself, in the same step: if it refuses, the IDs above are put back with it.
  return public.sync_file(payload);
end;
$$;

revoke all on function public.sync_file_linked(jsonb, jsonb) from public, anon;
grant execute on function public.sync_file_linked(jsonb, jsonb) to authenticated;

insert into public.schema_migrations (version) values ('0012_hunt_signed_links');

commit;
