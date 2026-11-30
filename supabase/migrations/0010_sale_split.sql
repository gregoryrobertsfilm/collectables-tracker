-- 0010_sale_split.sql
-- A bundle's sale price split across its copies by hand.
--
--  * sale_copies.price_cents: this copy's share of its sale's price. Blank (NULL) on every
--    existing row, and blank means what it has always meant: the price is split evenly.
--    No existing value is changed or removed.
--  * set_sale_split(sale, shares): stores a share for every copy of a sale, or clears them
--    all (an empty list), all or nothing. The shares must cover each copy of the sale once
--    and add up to the sale price exactly.
--  * record_sale_split(payload, shares): record_sale and set_sale_split in ONE step, so a
--    sale is never saved without the split typed with it. An empty list means "split
--    evenly"; it also clears a split left by an earlier attempt with the same new_id (a
--    save whose answer was lost, tried again after he went back to an even split).
--    record_sale itself is unchanged.
--
-- If a sale's price is changed later (update_sale) its stored shares stay as they are; the
-- app then uses them as proportions of the new price until a new split is saved.
--
-- Every function runs with the rights of the signed-in user (SECURITY INVOKER), so Row
-- Level Security applies to everything it does.

begin;

alter table public.sale_copies
  add column price_cents integer check (price_cents is null or price_cents >= 0);

-- ---------------------------------------------------------------------------------------
-- set_sale_split: each copy's share of a sale's price, or back to an even split.
-- shares = [{"copy_id": "...", "price_cents": 1200}, ...]; [] clears the split.
-- ---------------------------------------------------------------------------------------
create or replace function public.set_sale_split(sale uuid, shares jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  v_price integer;
  v_copies integer;
  v_named integer;
  v_distinct integer;
  v_matched integer;
  v_bad integer;
  v_sum bigint;
begin
  if uid is null then
    raise exception 'Not signed in.';
  end if;
  if sale is null then
    raise exception 'The split is not in the expected shape.';
  end if;
  if shares is null or jsonb_typeof(shares) <> 'array' then
    raise exception 'The split is not in the expected shape.';
  end if;

  -- Lock the sale, so a change to its price and a new split are handled one after the other.
  select s.sale_price_cents into v_price
  from public.sales s
  where s.id = sale and s.owner_id = uid
  for update;
  if not found then
    raise exception 'That sale no longer exists.';
  end if;

  -- An empty list: back to an even split.
  if jsonb_array_length(shares) = 0 then
    update public.sale_copies sc set price_cents = null
    where sc.sale_id = sale and sc.owner_id = uid and sc.price_cents is not null;
    return;
  end if;

  select count(*) into v_bad
  from jsonb_array_elements(shares) as x(item)
  where jsonb_typeof(x.item) <> 'object'
     or nullif(x.item ->> 'copy_id', '') is null
     or jsonb_typeof(x.item -> 'price_cents') is distinct from 'number'
     or (x.item ->> 'price_cents') !~ '^[0-9]{1,9}$';
  if v_bad > 0 then
    raise exception 'The split is not in the expected shape. Each amount must be a whole number of cents, zero or more.';
  end if;

  select count(*) into v_copies from public.sale_copies sc where sc.sale_id = sale and sc.owner_id = uid;
  select count(*), count(distinct x.item ->> 'copy_id'), coalesce(sum((x.item ->> 'price_cents')::bigint), 0)
    into v_named, v_distinct, v_sum
  from jsonb_array_elements(shares) as x(item);
  select count(*) into v_matched
  from public.sale_copies sc
  where sc.sale_id = sale and sc.owner_id = uid
    and sc.copy_id in (select (x.item ->> 'copy_id')::uuid from jsonb_array_elements(shares) as x(item));

  if v_named <> v_distinct or v_named <> v_copies or v_matched <> v_copies then
    raise exception 'The split must give an amount to each figure on this sale, once. Open the sale again and try once more.';
  end if;
  if v_sum <> v_price then
    raise exception 'The amounts must add up to the sale price. Open the sale again and try once more.';
  end if;

  update public.sale_copies sc
  set price_cents = (x.item ->> 'price_cents')::integer
  from jsonb_array_elements(shares) as x(item)
  where sc.sale_id = sale and sc.owner_id = uid and sc.copy_id = (x.item ->> 'copy_id')::uuid;
end;
$$;

revoke all on function public.set_sale_split(uuid, jsonb) from public, anon;
grant execute on function public.set_sale_split(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------------------------
-- record_sale_split: mark copies sold AND store how the price is split, in one step.
-- If the split is refused, the sale is not saved either. shares = [] means split evenly.
-- ---------------------------------------------------------------------------------------
create or replace function public.record_sale_split(payload jsonb, shares jsonb)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  sid uuid;
begin
  if shares is null or jsonb_typeof(shares) <> 'array' then
    raise exception 'The split is not in the expected shape.';
  end if;
  sid := public.record_sale(payload);
  perform public.set_sale_split(sid, shares);
  return sid;
end;
$$;

revoke all on function public.record_sale_split(jsonb, jsonb) from public, anon;
grant execute on function public.record_sale_split(jsonb, jsonb) to authenticated;

insert into public.schema_migrations (version) values ('0010_sale_split');

commit;
