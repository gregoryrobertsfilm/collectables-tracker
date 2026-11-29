-- 0005_sales_and_tasks.sql
-- Stage 6: marking things sold, the sales log, take-down tasks, fee presets.
--
--  * platforms gets a fee preset: a percentage, a fixed amount per order, and whether the
--    percentage is charged on the buyer's sales tax too (eBay: 13.6% + $0.40, on the
--    total including tax; Vinted: nothing).
--  * settings: one row of app settings (default sales-tax rate used to estimate the eBay
--    fee, and after how many days a listing counts as "up too long").
--  * tasks: "Take this down" reminders, kept on the home screen until ticked off.
--  * record_sale(payload): records a sale in ONE step: the sale, the copies sold, the
--    copies marked sold, the listing's quantity reduced (or the listing closed), and the
--    take-down tasks. Either all of it is saved or none of it.
--  * update_sale(payload): changes a sale; only the fields sent are written.
--  * refund_sale(sale): marks the sale refunded, puts its copies back in stock, and ticks
--    off the take-down tasks that sale caused.
--  * finish_task(task, how, on_date): ticks a take-down task off, ending the listing or
--    keeping it up for another copy.
--
-- Every function runs with the rights of the signed-in user (SECURITY INVOKER), so Row
-- Level Security applies to everything it does. Sales are history: nothing here deletes
-- a sale.

begin;

-- ---------------------------------------------------------------------------------------
-- Fee presets on each selling site
-- ---------------------------------------------------------------------------------------
alter table public.platforms
  -- Hundredths of a percent, so it stays a whole number: 13.6% is 1360.
  add column fee_bp integer not null default 0 check (fee_bp >= 0 and fee_bp <= 10000),
  add column fee_fixed_cents integer not null default 0 check (fee_fixed_cents >= 0),
  -- True when the percentage is charged on the buyer's sales tax as well (eBay).
  add column fee_on_tax boolean not null default false;

update public.platforms set fee_bp = 1360, fee_fixed_cents = 40, fee_on_tax = true where lower(name) = 'ebay';

-- ---------------------------------------------------------------------------------------
-- App settings: one row per owner
-- ---------------------------------------------------------------------------------------
create table public.settings (
  owner_id uuid primary key default auth.uid() references auth.users (id) on delete restrict,
  -- Sales tax assumed when estimating a fee that is charged on tax. Hundredths of a percent: 7.5% is 750.
  tax_rate_bp integer not null default 750 check (tax_rate_bp >= 0 and tax_rate_bp <= 3000),
  -- A live listing older than this many days shows on the home screen.
  stale_listing_days integer not null default 30 check (stale_listing_days >= 1 and stale_listing_days <= 3650),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------------------
-- Tasks ("Take this down")
-- ---------------------------------------------------------------------------------------
create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete restrict,
  kind text not null default 'take_down' check (kind in ('take_down')),
  -- The listing to take down, the sale that caused it, and the copy that sold (when one exact copy was on both).
  listing_id uuid references public.listings (id) on delete restrict,
  sale_id uuid references public.sales (id) on delete restrict,
  copy_id uuid references public.copies (id) on delete restrict,
  note text,
  created_at timestamptz not null default now(),
  -- NULL = still to do.
  done_at timestamptz,
  done_how text check (done_how is null or done_how in ('ended', 'kept', 'done'))
);
create index tasks_open_idx on public.tasks (owner_id) where done_at is null;
create index tasks_listing_id_idx on public.tasks (listing_id);
create index tasks_sale_id_idx on public.tasks (sale_id);

do $$
declare
  t text;
begin
  foreach t in array array['settings', 'tasks']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy %I on public.%I for all to authenticated '
      'using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id)',
      t || '_owner_only', t
    );
    -- Start from nothing, then give the signed-in role only what it needs. No deleting:
    -- settings is one row that is changed in place, and finished tasks are kept as history.
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update on table public.%I to authenticated', t);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------------------
-- update_sale: change a sale. Only the fields that are sent are written.
-- ---------------------------------------------------------------------------------------
create or replace function public.update_sale(payload jsonb)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  sid uuid;
  v_old_status text;
  v_new_status text;
begin
  if uid is null then
    raise exception 'Not signed in.';
  end if;
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'The sale is empty or not in the expected shape.';
  end if;
  sid := nullif(payload ->> 'id', '')::uuid;
  if sid is null then
    raise exception 'The sale is not in the expected shape.';
  end if;

  -- Lock the row, so two changes at the same moment are handled one after the other.
  select s.status into v_old_status
  from public.sales s
  where s.id = sid and s.owner_id = uid
  for update;
  if not found then
    raise exception 'That sale no longer exists.';
  end if;

  v_new_status := v_old_status;
  if payload ? 'status' then
    v_new_status := payload ->> 'status';
    if v_new_status is null or v_new_status not in ('to_ship', 'shipped', 'complete', 'refunded') then
      raise exception 'The sale has an unknown status.';
    end if;
    if v_new_status <> v_old_status and (v_new_status = 'refunded' or v_old_status = 'refunded') then
      raise exception 'A refund is done with the Refund button, and a refunded sale stays refunded. Record a new sale instead.';
    end if;
  end if;
  if payload ? 'sale_price_cents' and (payload ->> 'sale_price_cents') is null then
    raise exception 'A sale needs a sale price.';
  end if;
  if payload ? 'platform_id' and nullif(payload ->> 'platform_id', '') is null then
    raise exception 'Choose which site the sale was on.';
  end if;

  update public.sales set
    platform_id = case when payload ? 'platform_id' then (payload ->> 'platform_id')::uuid else platform_id end,
    sold_on = case when payload ? 'sold_on' then nullif(payload ->> 'sold_on', '')::date else sold_on end,
    sale_price_cents = case when payload ? 'sale_price_cents' then (payload ->> 'sale_price_cents')::integer else sale_price_cents end,
    shipping_charged_cents = case when payload ? 'shipping_charged_cents' then (payload ->> 'shipping_charged_cents')::integer else shipping_charged_cents end,
    platform_fee_cents = case when payload ? 'platform_fee_cents' then (payload ->> 'platform_fee_cents')::integer else platform_fee_cents end,
    label_cost_cents = case when payload ? 'label_cost_cents' then (payload ->> 'label_cost_cents')::integer else label_cost_cents end,
    other_cost_cents = case when payload ? 'other_cost_cents' then (payload ->> 'other_cost_cents')::integer else other_cost_cents end,
    buyer = case when payload ? 'buyer' then nullif(payload ->> 'buyer', '') else buyer end,
    order_number = case when payload ? 'order_number' then nullif(payload ->> 'order_number', '') else order_number end,
    external_id = case when payload ? 'external_id' then nullif(payload ->> 'external_id', '') else external_id end,
    note = case when payload ? 'note' then nullif(payload ->> 'note', '') else note end,
    needs_review = case when payload ? 'needs_review' then coalesce((payload ->> 'needs_review')::boolean, false) else needs_review end,
    status = v_new_status,
    updated_at = now()
  where id = sid and owner_id = uid;

  -- The copies follow the sale: sold while it waits to ship, shipped after that.
  if v_new_status <> v_old_status then
    update public.copies k
    set status = case when v_new_status = 'to_ship' then 'sold' else 'shipped' end
    from public.sale_copies sc
    where sc.sale_id = sid and sc.copy_id = k.id and k.owner_id = uid and k.status in ('sold', 'shipped');
  end if;

  return sid;
end;
$$;

revoke all on function public.update_sale(jsonb) from public, anon;
grant execute on function public.update_sale(jsonb) to authenticated;

-- ---------------------------------------------------------------------------------------
-- record_sale: mark copies sold, all in one step.
-- ---------------------------------------------------------------------------------------
create or replace function public.record_sale(payload jsonb)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  sid uuid;
  v_new_id uuid;
  v_listing uuid;
  v_status text;
  v_sold_on date;
  v_wanted uuid[];
  v_found integer;
  v_bad integer;
  v_units integer;
  v_quantity integer;
  v_listing_status text;
  v_listing_external text;
  v_key text;
begin
  if uid is null then
    raise exception 'Not signed in.';
  end if;
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'The sale is empty or not in the expected shape.';
  end if;
  foreach v_key in array array['copy_ids', 'take_down_listing_ids'] loop
    if payload ? v_key and jsonb_typeof(payload -> v_key) <> 'array' then
      raise exception 'The sale is not in the expected shape.';
    end if;
  end loop;

  v_new_id := nullif(payload ->> 'new_id', '')::uuid;
  v_listing := nullif(payload ->> 'listing_id', '')::uuid;
  v_status := coalesce(nullif(payload ->> 'status', ''), 'to_ship');
  v_sold_on := nullif(payload ->> 'sold_on', '')::date;
  select coalesce(array_agg(distinct c.id::uuid), '{}'::uuid[]) into v_wanted
  from jsonb_array_elements_text(coalesce(payload -> 'copy_ids', '[]'::jsonb)) as c(id);

  if coalesce(array_length(v_wanted, 1), 0) = 0 then
    raise exception 'Choose the copy that was sold.';
  end if;
  if v_status not in ('to_ship', 'shipped', 'complete') then
    raise exception 'The sale has an unknown status.';
  end if;
  if nullif(payload ->> 'platform_id', '') is null then
    raise exception 'Choose which site the sale was on.';
  end if;
  if (payload ->> 'sale_price_cents') is null then
    raise exception 'A sale needs a sale price.';
  end if;

  -- Trying again after a save whose answer was lost: the sale is already recorded. The
  -- copies cannot be sold twice, so only the amounts and details are brought up to date.
  if v_new_id is not null and exists (select 1 from public.sales s where s.id = v_new_id and s.owner_id = uid) then
    if exists (
      select 1 from unnest(v_wanted) as w(id)
      where not exists (select 1 from public.sale_copies sc where sc.sale_id = v_new_id and sc.copy_id = w.id)
    ) or (select count(*) from public.sale_copies sc where sc.sale_id = v_new_id) <> array_length(v_wanted, 1) then
      raise exception 'This sale was already saved with different copies. Open it from the Sales screen to check it.';
    end if;
    perform public.update_sale((payload - 'new_id' - 'copy_ids' - 'take_down_listing_ids' - 'listing_id' - 'code') || jsonb_build_object('id', v_new_id));
    return v_new_id;
  end if;

  -- Lock the copies, then check each one is mine, in stock, and not already sold.
  select count(*) into v_found
  from (
    select k.id from public.copies k
    where k.id = any (v_wanted) and k.owner_id = uid
    order by k.id
    for update
  ) locked;
  select count(*) into v_bad
  from unnest(v_wanted) as w(id)
  left join public.copies k on k.id = w.id and k.owner_id = uid
  where k.id is null or k.status not in ('in_hand', 'incoming');
  if v_bad > 0 or v_found <> array_length(v_wanted, 1) then
    raise exception 'A copy on this sale is no longer in stock (it may already be marked sold).';
  end if;
  if exists (
    select 1
    from public.sale_copies sc
    join public.sales s on s.id = sc.sale_id
    where sc.copy_id = any (v_wanted) and s.status <> 'refunded'
  ) then
    raise exception 'A copy on this sale is already on another sale.';
  end if;

  -- The listing it sold from, if any.
  if v_listing is not null then
    select l.status, l.quantity, l.external_id into v_listing_status, v_quantity, v_listing_external
    from public.listings l
    where l.id = v_listing and l.owner_id = uid
    for update;
    if not found then
      raise exception 'That listing no longer exists.';
    end if;
    select count(*) into v_bad
    from public.copies k
    where k.id = any (v_wanted)
      and not exists (select 1 from public.listing_figures lf where lf.listing_id = v_listing and lf.figure_id = k.figure_id);
    if v_bad > 0 then
      raise exception 'A copy on this sale is not a copy of a figure on that listing.';
    end if;
  end if;

  insert into public.sales (
    id, code, platform_id, listing_id, sold_on, sale_price_cents, shipping_charged_cents,
    platform_fee_cents, label_cost_cents, other_cost_cents, buyer, order_number, external_id,
    status, note, needs_review)
  values (
    coalesce(v_new_id, gen_random_uuid()),
    nullif(payload ->> 'code', ''),
    (payload ->> 'platform_id')::uuid,
    v_listing,
    v_sold_on,
    (payload ->> 'sale_price_cents')::integer,
    (payload ->> 'shipping_charged_cents')::integer,
    (payload ->> 'platform_fee_cents')::integer,
    (payload ->> 'label_cost_cents')::integer,
    (payload ->> 'other_cost_cents')::integer,
    nullif(payload ->> 'buyer', ''),
    nullif(payload ->> 'order_number', ''),
    coalesce(nullif(payload ->> 'external_id', ''), v_listing_external),
    v_status,
    nullif(payload ->> 'note', ''),
    false)
  returning id into sid;

  insert into public.sale_copies (sale_id, copy_id)
  select sid, w.id from unnest(v_wanted) as w(id);

  update public.copies
  set status = case when v_status = 'to_ship' then 'sold' else 'shipped' end
  where id = any (v_wanted) and owner_id = uid;

  -- A live listing gives up what was sold: one unit for a single figure, one per set for
  -- a set (a set sells one copy of each figure). At nothing left, the listing is sold.
  if v_listing is not null and v_listing_status = 'live' then
    select coalesce(max(n), 0) into v_units
    from (select count(*) as n from public.copies k where k.id = any (v_wanted) group by k.figure_id) per_figure;
    if v_quantity - v_units <= 0 then
      update public.listings
      set status = 'sold', ended_on = coalesce(v_sold_on, nullif(payload ->> 'today', '')::date)
      where id = v_listing and owner_id = uid;
    else
      update public.listings set quantity = v_quantity - v_units where id = v_listing and owner_id = uid;
      -- Still up for the other copies: every copy that is sold by now comes off it (the
      -- ones on this sale, and any named copy that was sold some other way).
      delete from public.listing_copies lc
      using public.copies k
      where lc.listing_id = v_listing and lc.owner_id = uid and k.id = lc.copy_id and k.status in ('sold', 'shipped');
      -- The same rule save_listing keeps: never more named copies of a figure than the
      -- listing offers. (It names its exact copies and a different one was pulled.)
      select count(*) into v_bad
      from (
        select k.figure_id
        from public.listing_copies lc
        join public.copies k on k.id = lc.copy_id
        where lc.listing_id = v_listing
        group by k.figure_id
        having count(*) > v_quantity - v_units
      ) over_attached;
      if v_bad > 0 then
        raise exception 'This listing names its exact copies, and the copy chosen is not one of them. Choose one of the named copies, or open the listing and untick a copy first.';
      end if;
    end if;
  end if;

  -- Take-down tasks: every OTHER live listing a sold copy is attached to, plus the
  -- listings the app worked out are left with no copy behind them. One open task per listing.
  insert into public.tasks (kind, listing_id, sale_id, copy_id)
  select 'take_down', l.id, sid,
    (select lc.copy_id from public.listing_copies lc where lc.listing_id = l.id and lc.copy_id = any (v_wanted) order by lc.copy_id limit 1)
  from public.listings l
  where l.owner_id = uid
    and l.status = 'live'
    and l.id is distinct from v_listing
    and (
      exists (select 1 from public.listing_copies lc where lc.listing_id = l.id and lc.copy_id = any (v_wanted))
      or l.id in (
        select t.id::uuid from jsonb_array_elements_text(coalesce(payload -> 'take_down_listing_ids', '[]'::jsonb)) as t(id))
    )
    and not exists (
      select 1 from public.tasks open_task
      where open_task.listing_id = l.id and open_task.kind = 'take_down' and open_task.done_at is null);

  return sid;
end;
$$;

revoke all on function public.record_sale(jsonb) from public, anon;
grant execute on function public.record_sale(jsonb) to authenticated;

-- ---------------------------------------------------------------------------------------
-- refund_sale: reverse a sale and put its copies back in stock.
-- ---------------------------------------------------------------------------------------
create or replace function public.refund_sale(sale uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  v_status text;
begin
  if uid is null then
    raise exception 'Not signed in.';
  end if;
  select s.status into v_status
  from public.sales s
  where s.id = sale and s.owner_id = uid
  for update;
  if not found then
    raise exception 'That sale no longer exists.';
  end if;
  if v_status = 'refunded' then
    -- Already done (for example a second tap after the first answer was lost).
    return;
  end if;

  update public.sales set status = 'refunded', updated_at = now() where id = sale and owner_id = uid;

  -- The copies come back: in hand again, in the bucket and bag they were in. A copy that
  -- has since been sold again on another sale is left alone.
  update public.copies k
  set status = 'in_hand'
  from public.sale_copies sc
  where sc.sale_id = sale and sc.copy_id = k.id and k.owner_id = uid and k.status in ('sold', 'shipped')
    and not exists (
      select 1 from public.sale_copies other
      join public.sales s2 on s2.id = other.sale_id
      where other.copy_id = k.id and other.sale_id <> sale and s2.status <> 'refunded');

  -- A task this sale caused may also be needed by a LATER sale of the same figure (only
  -- one open task is kept per listing). Hand such a task to that sale so it stays open.
  update public.tasks t
  set sale_id = nxt.sale_id, copy_id = nxt.copy_id
  from (
    select distinct on (t2.id) t2.id as task_id, s2.id as sale_id,
      (select lc.copy_id
       from public.listing_copies lc
       join public.sale_copies sc on sc.copy_id = lc.copy_id and sc.sale_id = s2.id
       where lc.listing_id = t2.listing_id
       order by lc.copy_id limit 1) as copy_id
    from public.tasks t2
    join public.listing_figures lf on lf.listing_id = t2.listing_id
    join public.copies k2 on k2.figure_id = lf.figure_id
    join public.sale_copies sc2 on sc2.copy_id = k2.id
    join public.sales s2 on s2.id = sc2.sale_id
    where t2.sale_id = sale and t2.owner_id = uid and t2.done_at is null
      and s2.id <> sale and s2.status <> 'refunded' and s2.created_at >= t2.created_at
    order by t2.id, s2.created_at desc, s2.id
  ) nxt
  where t.id = nxt.task_id;

  -- The rest of the take-down tasks this sale caused no longer apply: the copy is back.
  update public.tasks set done_at = now(), done_how = 'done'
  where sale_id = sale and owner_id = uid and done_at is null;
end;
$$;

revoke all on function public.refund_sale(uuid) from public, anon;
grant execute on function public.refund_sale(uuid) to authenticated;

-- ---------------------------------------------------------------------------------------
-- finish_task: tick a take-down task off.
--   how = 'ended': I took the listing down (the listing becomes ended).
--   how = 'kept' : it stays up for another copy (sold copies come off it).
--   how = 'done' : just tick it off.
-- ---------------------------------------------------------------------------------------
create or replace function public.finish_task(task uuid, how text, on_date date)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  v_listing uuid;
  v_done timestamptz;
begin
  if uid is null then
    raise exception 'Not signed in.';
  end if;
  if how is null or how not in ('ended', 'kept', 'done') then
    raise exception 'The task is not in the expected shape.';
  end if;
  select t.listing_id, t.done_at into v_listing, v_done
  from public.tasks t
  where t.id = task and t.owner_id = uid
  for update;
  if not found then
    raise exception 'That task no longer exists.';
  end if;
  if v_done is not null then
    return;
  end if;

  if v_listing is not null and how = 'ended' then
    update public.listings
    set status = 'ended', ended_on = coalesce(on_date, current_date)
    where id = v_listing and owner_id = uid and status = 'live';
  elsif v_listing is not null and how = 'kept' then
    -- Only a listing that is still live: a closed listing keeps its copies as history.
    delete from public.listing_copies lc
    using public.copies k, public.listings l
    where lc.listing_id = v_listing and lc.owner_id = uid
      and k.id = lc.copy_id and k.status in ('sold', 'shipped')
      and l.id = lc.listing_id and l.owner_id = uid and l.status = 'live';
  end if;

  update public.tasks set done_at = now(), done_how = how where id = task and owner_id = uid;
end;
$$;

revoke all on function public.finish_task(uuid, text, date) from public, anon;
grant execute on function public.finish_task(uuid, text, date) to authenticated;

insert into public.schema_migrations (version) values ('0005_sales_and_tasks');

commit;
