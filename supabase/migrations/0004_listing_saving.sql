-- 0004_listing_saving.sql
-- Stage 5: creating, editing and ending listings.
--
--  * listings.ended_on: the day a listing was ended, so ended listings stay as history
--    with their dates. NULL = not recorded.
--  * save_listing(payload): creates or changes a listing together with its figures and
--    attached copies in ONE step. Either everything is saved or nothing is, so a listing
--    can never be left without its figures.
--      - New listing: no "id". The app sends "new_id", an ID it made up once for this
--        form. If a listing with that ID already exists (the first try was saved but its
--        answer was lost), the call changes THAT listing to what was sent instead of
--        creating another, so trying again can never create it twice and never loses
--        a correction made before the second try.
--      - Existing listing: "id" plus ONLY the fields that changed. A field that is not in
--        the payload is left exactly as it is, so a phone holding slightly old data
--        cannot undo a change made on the computer.
--      - "copy_ids" replaces the attached copies; "add_copy_ids" attaches more without
--        touching the ones already there.
--  * delete_draft_listing(id): removes a listing that was only ever a draft. A listing
--    that has been live can never go back to draft, so live, ended and sold listings are
--    history and are never deleted. Removing a draft that is already gone is not an error.
--
-- Both functions run with the rights of the signed-in user (SECURITY INVOKER), so Row
-- Level Security applies to everything they do.

begin;

alter table public.listings add column ended_on date;

create or replace function public.save_listing(payload jsonb)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  lid uuid;
  v_new_id uuid;
  v_is_new boolean;
  v_old_status text;
  v_quantity integer;
  v_bad integer;
  v_key text;
begin
  if uid is null then
    raise exception 'Not signed in.';
  end if;
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'The listing is empty or not in the expected shape.';
  end if;

  lid := nullif(payload ->> 'id', '')::uuid;
  v_new_id := nullif(payload ->> 'new_id', '')::uuid;
  v_is_new := lid is null;

  -- Trying again after a save whose answer was lost: the listing is already there, so
  -- this becomes a change to it (everything sent is written again) rather than a second one.
  if v_is_new and v_new_id is not null
     and exists (select 1 from public.listings l where l.id = v_new_id and l.owner_id = uid) then
    lid := v_new_id;
    v_is_new := false;
  end if;

  -- Shape of the lists.
  foreach v_key in array array['figure_ids', 'copy_ids', 'add_copy_ids'] loop
    if payload ? v_key and jsonb_typeof(payload -> v_key) <> 'array' then
      raise exception 'The listing is not in the expected shape.';
    end if;
  end loop;

  if v_is_new or payload ? 'figure_ids' then
    if coalesce(jsonb_array_length(payload -> 'figure_ids'), 0) = 0 then
      raise exception 'A listing needs at least one figure.';
    end if;
    -- Every figure must exist.
    select count(*) into v_bad
    from jsonb_array_elements_text(payload -> 'figure_ids') as f(id)
    left join public.figures g on g.id = f.id::uuid and g.owner_id = uid
    where g.id is null;
    if v_bad > 0 then
      raise exception 'A figure on this listing no longer exists.';
    end if;
  end if;
  if v_is_new or payload ? 'quantity' then
    if coalesce((payload ->> 'quantity')::integer, 0) < 1 then
      raise exception 'A listing needs a quantity of 1 or more.';
    end if;
  end if;
  if v_is_new or payload ? 'status' then
    if (payload ->> 'status') is null or (payload ->> 'status') not in ('draft', 'live', 'ended', 'sold') then
      raise exception 'The listing has an unknown status.';
    end if;
  end if;
  if v_is_new or payload ? 'platform_id' then
    if nullif(payload ->> 'platform_id', '') is null then
      raise exception 'Choose which site the listing is on.';
    end if;
  end if;

  if v_is_new then
    insert into public.listings (
      id, code, platform_id, status, title, price_cents, floor_cents, quantity, external_id, url,
      listed_on, ended_on, reminder_on, reminder_note, note, needs_review)
    values (
      coalesce(v_new_id, gen_random_uuid()),
      nullif(payload ->> 'code', ''),
      (payload ->> 'platform_id')::uuid,
      payload ->> 'status',
      nullif(payload ->> 'title', ''),
      (payload ->> 'price_cents')::integer,
      (payload ->> 'floor_cents')::integer,
      (payload ->> 'quantity')::integer,
      nullif(payload ->> 'external_id', ''),
      nullif(payload ->> 'url', ''),
      nullif(payload ->> 'listed_on', '')::date,
      nullif(payload ->> 'ended_on', '')::date,
      nullif(payload ->> 'reminder_on', '')::date,
      nullif(payload ->> 'reminder_note', ''),
      nullif(payload ->> 'note', ''),
      coalesce((payload ->> 'needs_review')::boolean, false))
    returning id into lid;
  else
    -- Lock the row, so two saves at the same moment are handled one after the other.
    select l.status into v_old_status
    from public.listings l
    where l.id = lid and l.owner_id = uid
    for update;
    if not found then
      raise exception 'That listing no longer exists.';
    end if;
    if payload ? 'status' and (payload ->> 'status') = 'draft' and v_old_status <> 'draft' then
      raise exception 'A listing that has been live cannot go back to a draft. End it instead.';
    end if;

    -- Only the fields that were sent are changed.
    update public.listings set
      platform_id = case when payload ? 'platform_id' then (payload ->> 'platform_id')::uuid else platform_id end,
      status = case when payload ? 'status' then payload ->> 'status' else status end,
      title = case when payload ? 'title' then nullif(payload ->> 'title', '') else title end,
      price_cents = case when payload ? 'price_cents' then (payload ->> 'price_cents')::integer else price_cents end,
      floor_cents = case when payload ? 'floor_cents' then (payload ->> 'floor_cents')::integer else floor_cents end,
      quantity = case when payload ? 'quantity' then (payload ->> 'quantity')::integer else quantity end,
      external_id = case when payload ? 'external_id' then nullif(payload ->> 'external_id', '') else external_id end,
      url = case when payload ? 'url' then nullif(payload ->> 'url', '') else url end,
      listed_on = case when payload ? 'listed_on' then nullif(payload ->> 'listed_on', '')::date else listed_on end,
      ended_on = case when payload ? 'ended_on' then nullif(payload ->> 'ended_on', '')::date else ended_on end,
      reminder_on = case when payload ? 'reminder_on' then nullif(payload ->> 'reminder_on', '')::date else reminder_on end,
      reminder_note = case when payload ? 'reminder_note' then nullif(payload ->> 'reminder_note', '') else reminder_note end,
      note = case when payload ? 'note' then nullif(payload ->> 'note', '') else note end,
      needs_review = case when payload ? 'needs_review' then coalesce((payload ->> 'needs_review')::boolean, false) else needs_review end
    where id = lid and owner_id = uid;
  end if;

  -- Figures: replaced only when a new list was sent.
  if v_is_new or payload ? 'figure_ids' then
    delete from public.listing_figures where listing_id = lid and owner_id = uid;
    insert into public.listing_figures (listing_id, figure_id, position)
    select lid, f.id::uuid, min(f.ord)::integer
    from jsonb_array_elements_text(payload -> 'figure_ids') with ordinality as f(id, ord)
    group by f.id;
    -- A copy attached earlier whose figure is no longer on the listing comes off it.
    delete from public.listing_copies lc
    where lc.listing_id = lid and lc.owner_id = uid
      and not exists (
        select 1
        from public.copies k
        join public.listing_figures lf on lf.listing_id = lid and lf.figure_id = k.figure_id
        where k.id = lc.copy_id);
  end if;

  -- Every copy being attached must be a copy of a figure on this listing.
  select count(*) into v_bad
  from (
    select c.id from jsonb_array_elements_text(coalesce(payload -> 'copy_ids', '[]'::jsonb)) as c(id)
    union
    select c.id from jsonb_array_elements_text(coalesce(payload -> 'add_copy_ids', '[]'::jsonb)) as c(id)
  ) wanted
  left join public.copies k on k.id = wanted.id::uuid and k.owner_id = uid
  where k.id is null
     or k.figure_id is null
     or not exists (select 1 from public.listing_figures lf where lf.listing_id = lid and lf.figure_id = k.figure_id);
  if v_bad > 0 then
    raise exception 'An attached copy is not a copy of a figure on this listing.';
  end if;

  if payload ? 'copy_ids' then
    delete from public.listing_copies where listing_id = lid and owner_id = uid;
    insert into public.listing_copies (listing_id, copy_id)
    select distinct lid, c.id::uuid
    from jsonb_array_elements_text(payload -> 'copy_ids') as c(id);
  end if;
  if payload ? 'add_copy_ids' then
    insert into public.listing_copies (listing_id, copy_id)
    select distinct lid, c.id::uuid
    from jsonb_array_elements_text(payload -> 'add_copy_ids') as c(id)
    on conflict do nothing;
  end if;

  -- No more copies attached than the listing offers (per figure), or the counts of what is
  -- listed and what is still to list would be wrong.
  if v_is_new or payload ? 'quantity' or payload ? 'copy_ids' or payload ? 'add_copy_ids' then
    select l.quantity into v_quantity from public.listings l where l.id = lid;
    select count(*) into v_bad
    from (
      select k.figure_id
      from public.listing_copies lc
      join public.copies k on k.id = lc.copy_id
      where lc.listing_id = lid
      group by k.figure_id
      having count(*) > v_quantity
    ) over_attached;
    if v_bad > 0 then
      raise exception 'More copies are chosen than the listing''s quantity. Untick a copy or raise the quantity.';
    end if;
  end if;

  return lid;
end;
$$;

revoke all on function public.save_listing(jsonb) from public, anon;
grant execute on function public.save_listing(jsonb) to authenticated;

create or replace function public.delete_draft_listing(listing uuid)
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
  -- Lock the row while checking, so a save that makes it live at the same moment is seen.
  select l.status into v_status
  from public.listings l
  where l.id = listing and l.owner_id = uid
  for update;
  if not found then
    -- Already removed (for example a second tap after the first answer was lost).
    return;
  end if;
  if v_status <> 'draft' then
    raise exception 'Only a draft can be removed. A listing that has been live is kept as history: end it instead.';
  end if;
  delete from public.listing_copies where listing_id = listing and owner_id = uid;
  delete from public.listing_figures where listing_id = listing and owner_id = uid;
  delete from public.listings where id = listing and owner_id = uid;
end;
$$;

revoke all on function public.delete_draft_listing(uuid) from public, anon;
grant execute on function public.delete_draft_listing(uuid) to authenticated;

insert into public.schema_migrations (version) values ('0004_listing_saving');

commit;
