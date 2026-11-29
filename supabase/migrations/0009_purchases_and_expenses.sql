-- 0009_purchases_and_expenses.sql
-- Purchases (one receipt covering one or many copies) and supply expenses.
--
--  * purchases: the date, where it was bought, the total paid (tax and shipping included)
--    and a note.
--  * purchase_copies: which copies a purchase covers. A copy is on at most one purchase.
--    What each copy cost stays where it always was: copies.cost_cents. A purchase's total
--    is split across its copies (evenly by default, adjustable per copy in the app).
--  * expenses: supplies such as protectors, boxes, bubble wrap and tape.
--  * save_purchase(payload): creates or changes a purchase in ONE step: its details, the
--    copies it covers and their costs, and any brand-new copies bought with it. Either
--    all of it is saved or none of it. Only what is sent is written: a copy that is on
--    the purchase and is not named is left alone, so a phone with older data cannot undo
--    a change made on the computer.
--  * delete_purchase(purchase): removes a purchase record. Its copies stay; their costs
--    go back to unknown (the purchase was where those costs came from).
--
-- Nothing existing is changed: no column is added to or removed from a table that already
-- holds data. Every function runs with the rights of the signed-in user (SECURITY
-- INVOKER), so Row Level Security applies to everything it does.

begin;

-- ---------------------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------------------
create table public.purchases (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete restrict,
  code text check (code is null or length(btrim(code)) > 0),          -- e.g. AP-001
  -- NULL = date not recorded. (The year check catches a two-digit year typed on a computer.)
  bought_on date check (bought_on is null or bought_on >= date '2000-01-01'),
  -- Where it was bought (a shop, a site, a person).
  source text,
  -- Everything paid, tax and shipping included. Whole cents.
  total_cents integer not null check (total_cents >= 0),
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, code)
);

create trigger purchases_set_updated_at before update on public.purchases
  for each row execute function public.set_updated_at();

create table public.purchase_copies (
  -- A copy is on at most one purchase.
  copy_id uuid primary key references public.copies (id) on delete cascade,
  purchase_id uuid not null references public.purchases (id) on delete cascade,
  owner_id uuid not null default auth.uid() references auth.users (id) on delete restrict,
  created_at timestamptz not null default now()
);
create index purchase_copies_purchase_id_idx on public.purchase_copies (purchase_id);

create table public.expenses (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete restrict,
  spent_on date not null check (spent_on >= date '2000-01-01'),
  description text not null check (length(btrim(description)) > 0),
  amount_cents integer not null check (amount_cents >= 0),
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger expenses_set_updated_at before update on public.expenses
  for each row execute function public.set_updated_at();

do $$
declare
  t text;
begin
  foreach t in array array['purchases', 'purchase_copies', 'expenses']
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
-- save_purchase: create or change a purchase, its copies and their costs, all or nothing.
--
-- payload:
--   new_id        an ID the app makes up once for a NEW purchase. Saving again with the
--                 same one (a retry on a weak signal) changes that purchase instead of
--                 making a second one.
--   id            the purchase to change (when there is no new_id).
--   code          its code (only used when it is created).
--   bought_on, source, total_cents, note
--                 only the ones that are sent are written.
--   copies        [{ id, cost_cents }]: copies ALREADY IN THE APP to put on this purchase
--                 (or already on it), with what each cost. Copies on the purchase that
--                 are not named are left exactly as they are.
--   remove_copy_ids
--                 [id, ...]: copies to take off this purchase. Their cost goes back to
--                 unknown. An id that is not on this purchase is ignored.
--   new_copies    [{ id, code, release_id, figure_id, bucket, storage_location_id, status,
--                 boxed, has_sleeve, has_coa, in_protector, cost_cents }]: copies bought
--                 with this purchase that are not in the app yet. They are created and
--                 put on the purchase. An id that already exists is not created twice.
--
-- A second save with the same new_id (a retry) may change amounts and add copies, but it
-- is refused if it would leave out a copy the first save put on the purchase: the app
-- must not quietly keep a copy on a purchase that the screen no longer shows.
-- ---------------------------------------------------------------------------------------
create or replace function public.save_purchase(payload jsonb)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  pid uuid;
  v_created boolean := false;
  v_rows integer;
  v_total integer;
  v_sum bigint;
  v_has_copies boolean;
  v_has_new boolean;
  v_has_remove boolean;
begin
  if uid is null then
    raise exception 'Not signed in.';
  end if;
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'The purchase is empty or not in the expected shape.';
  end if;

  v_has_copies := payload ? 'copies';
  v_has_new := payload ? 'new_copies';
  v_has_remove := payload ? 'remove_copy_ids';
  if v_has_remove and jsonb_typeof(payload -> 'remove_copy_ids') <> 'array' then
    raise exception 'The purchase is not in the expected shape.';
  end if;
  if v_has_copies and jsonb_typeof(payload -> 'copies') <> 'array' then
    raise exception 'The purchase is not in the expected shape.';
  end if;
  if v_has_new and jsonb_typeof(payload -> 'new_copies') <> 'array' then
    raise exception 'The purchase is not in the expected shape.';
  end if;
  if v_has_new and jsonb_array_length(payload -> 'new_copies') > 200 then
    raise exception 'A purchase can add at most 200 new copies at once.';
  end if;

  if payload ? 'total_cents' then
    if jsonb_typeof(payload -> 'total_cents') <> 'number' or (payload ->> 'total_cents')::numeric < 0
       or (payload ->> 'total_cents')::numeric > 2147483647 or (payload ->> 'total_cents')::numeric % 1 <> 0 then
      raise exception 'Type the total paid.';
    end if;
  end if;

  if payload ? 'new_id' then
    pid := nullif(payload ->> 'new_id', '')::uuid;
    if pid is null then
      raise exception 'The purchase is not in the expected shape.';
    end if;
    if not (payload ? 'total_cents') then
      raise exception 'Type the total paid.';
    end if;
    insert into public.purchases (id, owner_id, code, bought_on, source, total_cents, note)
    values (
      pid, uid,
      nullif(btrim(payload ->> 'code'), ''),
      nullif(payload ->> 'bought_on', '')::date,
      nullif(btrim(payload ->> 'source'), ''),
      (payload ->> 'total_cents')::integer,
      nullif(btrim(payload ->> 'note'), '')
    )
    on conflict (id) do nothing;
    get diagnostics v_rows = row_count;
    v_created := v_rows = 1;
  else
    pid := nullif(payload ->> 'id', '')::uuid;
    if pid is null then
      raise exception 'The purchase is not in the expected shape.';
    end if;
  end if;

  -- Lock the row, so two changes at the same moment are handled one after the other.
  perform 1 from public.purchases p where p.id = pid and p.owner_id = uid for update;
  if not found then
    raise exception 'That purchase no longer exists.';
  end if;

  -- A retry of a NEW purchase that already saved: it must name every copy that is on it.
  if payload ? 'new_id' and not v_created and exists (
    select 1 from public.purchase_copies pc
    where pc.purchase_id = pid and pc.owner_id = uid
      and not exists (
        select 1 from jsonb_array_elements(
          coalesce(case when v_has_copies then payload -> 'copies' end, '[]'::jsonb)
          || coalesce(case when v_has_new then payload -> 'new_copies' end, '[]'::jsonb)
        ) e
        where jsonb_typeof(e) = 'object' and nullif(e ->> 'id', '')::uuid = pc.copy_id
      )
  ) then
    raise exception 'This purchase was already saved a moment ago. Open it from Purchases to change which copies are on it.';
  end if;

  if not v_created then
    update public.purchases p
    set bought_on = case when payload ? 'bought_on' then nullif(payload ->> 'bought_on', '')::date else p.bought_on end,
        source = case when payload ? 'source' then nullif(btrim(payload ->> 'source'), '') else p.source end,
        total_cents = case when payload ? 'total_cents' then (payload ->> 'total_cents')::integer else p.total_cents end,
        note = case when payload ? 'note' then nullif(btrim(payload ->> 'note'), '') else p.note end
    where p.id = pid and p.owner_id = uid
      and (payload ? 'bought_on' or payload ? 'source' or payload ? 'total_cents' or payload ? 'note');
  end if;

  -- Every cost on a purchase is a whole number of cents, 0 or more.
  if exists (
    select 1
    from jsonb_array_elements(
      coalesce(case when v_has_copies then payload -> 'copies' end, '[]'::jsonb)
      || coalesce(case when v_has_new then payload -> 'new_copies' end, '[]'::jsonb)
    ) e
    where jsonb_typeof(e) <> 'object'
       or nullif(e ->> 'id', '') is null
       or jsonb_typeof(e -> 'cost_cents') is distinct from 'number'
       or (e ->> 'cost_cents')::numeric < 0
       or (e ->> 'cost_cents')::numeric > 2147483647
       or (e ->> 'cost_cents')::numeric % 1 <> 0
  ) then
    raise exception 'Every copy on a purchase needs a cost (0 is allowed).';
  end if;

  -- Copies taken off the purchase: their cost goes back to unknown.
  if v_has_remove then
    with gone as (
      delete from public.purchase_copies pc
      using jsonb_array_elements_text(payload -> 'remove_copy_ids') r
      where pc.copy_id = nullif(r, '')::uuid and pc.purchase_id = pid and pc.owner_id = uid
      returning pc.copy_id
    )
    update public.copies c set cost_cents = null
    from gone
    where c.id = gone.copy_id and c.owner_id = uid and c.cost_cents is not null;
  end if;

  if v_has_copies then
    if (select count(*) <> count(distinct e ->> 'id') from jsonb_array_elements(payload -> 'copies') e) then
      raise exception 'A copy is on this purchase twice.';
    end if;
    if exists (
      select 1 from jsonb_array_elements(payload -> 'copies') e
      where not exists (select 1 from public.copies c where c.id = (e ->> 'id')::uuid and c.owner_id = uid)
    ) then
      raise exception 'One of those copies no longer exists. Refresh and choose again.';
    end if;
    if exists (
      select 1 from jsonb_array_elements(payload -> 'copies') e
      join public.purchase_copies pc on pc.copy_id = (e ->> 'id')::uuid and pc.owner_id = uid
      where pc.purchase_id <> pid
    ) then
      raise exception 'One of those copies is already on another purchase. Take it off that one first.';
    end if;

    insert into public.purchase_copies (copy_id, purchase_id, owner_id)
    select (e ->> 'id')::uuid, pid, uid
    from jsonb_array_elements(payload -> 'copies') e
    on conflict (copy_id) do nothing;

    -- Every copy named must now be on THIS purchase. (One that could not join, for a
    -- reason this account cannot see, must not get a cost and a silent "saved".)
    if exists (
      select 1 from jsonb_array_elements(payload -> 'copies') e
      where not exists (
        select 1 from public.purchase_copies pc
        where pc.copy_id = (e ->> 'id')::uuid and pc.purchase_id = pid and pc.owner_id = uid
      )
    ) then
      raise exception 'One of those copies is already on another purchase. Take it off that one first.';
    end if;

    update public.copies c
    set cost_cents = (e ->> 'cost_cents')::integer
    from jsonb_array_elements(payload -> 'copies') e
    where c.id = (e ->> 'id')::uuid and c.owner_id = uid
      and c.cost_cents is distinct from (e ->> 'cost_cents')::integer;
  end if;

  if v_has_new then
    if (select count(*) <> count(distinct e ->> 'id') from jsonb_array_elements(payload -> 'new_copies') e) then
      raise exception 'A copy is on this purchase twice.';
    end if;
    if exists (
      select 1 from jsonb_array_elements(payload -> 'new_copies') e
      where nullif(e ->> 'release_id', '') is null
         or coalesce(e ->> 'bucket', '') not in ('for_sale', 'greg', 'kaitlyn')
         or coalesce(e ->> 'status', 'in_hand') not in ('incoming', 'in_hand')
    ) then
      raise exception 'A new copy is missing its figure or whose it is.';
    end if;

    -- An id that already exists (this save was sent twice) is not created again.
    insert into public.copies (
      id, owner_id, code, release_id, figure_id, bucket, storage_location_id, status,
      boxed, has_sleeve, has_coa, in_protector, flaw, cost_cents, source_note
    )
    select
      (e ->> 'id')::uuid, uid,
      nullif(btrim(e ->> 'code'), ''),
      (e ->> 'release_id')::uuid,
      nullif(e ->> 'figure_id', '')::uuid,
      e ->> 'bucket',
      nullif(e ->> 'storage_location_id', '')::uuid,
      coalesce(e ->> 'status', 'in_hand'),
      (e ->> 'boxed')::boolean,
      (e ->> 'has_sleeve')::boolean,
      (e ->> 'has_coa')::boolean,
      (e ->> 'in_protector')::boolean,
      false,
      (e ->> 'cost_cents')::integer,
      'Added in the app with a purchase'
    from jsonb_array_elements(payload -> 'new_copies') e
    on conflict (id) do nothing;

    -- Only copies that are this owner's and not on a different purchase join this one.
    insert into public.purchase_copies (copy_id, purchase_id, owner_id)
    select c.id, pid, uid
    from jsonb_array_elements(payload -> 'new_copies') e
    join public.copies c on c.id = (e ->> 'id')::uuid and c.owner_id = uid
    on conflict (copy_id) do nothing;

    if exists (
      select 1 from jsonb_array_elements(payload -> 'new_copies') e
      where not exists (
        select 1 from public.purchase_copies pc
        where pc.copy_id = (e ->> 'id')::uuid and pc.purchase_id = pid and pc.owner_id = uid
      )
    ) then
      raise exception 'One of the new copies could not be added. Go back, open the purchase again and check it.';
    end if;

    update public.copies c
    set cost_cents = (e ->> 'cost_cents')::integer
    from jsonb_array_elements(payload -> 'new_copies') e, public.purchase_copies pc
    where c.id = (e ->> 'id')::uuid and c.owner_id = uid
      and pc.copy_id = c.id and pc.purchase_id = pid
      and c.cost_cents is distinct from (e ->> 'cost_cents')::integer;
  end if;

  -- The copies may add up to less than the total (something on the receipt is not a
  -- copy in the app), never to more.
  if v_has_copies or v_has_new or v_has_remove or payload ? 'total_cents' then
    select p.total_cents into v_total from public.purchases p where p.id = pid;
    select coalesce(sum(c.cost_cents), 0) into v_sum
    from public.purchase_copies pc
    join public.copies c on c.id = pc.copy_id
    where pc.purchase_id = pid and pc.owner_id = uid;
    if v_sum > v_total then
      raise exception 'The copies add up to more than the total paid. Raise the total or lower a cost.';
    end if;
  end if;

  return pid;
end;
$$;

revoke all on function public.save_purchase(jsonb) from public, anon;
grant execute on function public.save_purchase(jsonb) to authenticated;

-- ---------------------------------------------------------------------------------------
-- delete_purchase: remove a purchase record. The copies stay; their costs go back to
-- unknown, because the purchase was where those costs came from.
-- ---------------------------------------------------------------------------------------
create or replace function public.delete_purchase(purchase uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
begin
  if uid is null then
    raise exception 'Not signed in.';
  end if;

  perform 1 from public.purchases p where p.id = purchase and p.owner_id = uid for update;
  if not found then
    -- Already removed (a second tap, or another device): nothing to do.
    return;
  end if;

  update public.copies c
  set cost_cents = null
  from public.purchase_copies pc
  where pc.purchase_id = purchase and pc.owner_id = uid
    and c.id = pc.copy_id and c.owner_id = uid
    and c.cost_cents is not null;

  -- Its purchase_copies rows go with it (ON DELETE CASCADE).
  delete from public.purchases p where p.id = purchase and p.owner_id = uid;
end;
$$;

revoke all on function public.delete_purchase(uuid) from public, anon;
grant execute on function public.delete_purchase(uuid) to authenticated;

insert into public.schema_migrations (version) values ('0009_purchases_and_expenses');

commit;
