-- 0014_my_photos.sql
-- His own photos of his actual items (the ones he uses for listings).
--
--  * my_photos: one row per photo he took. A photo is on a figure, or on none yet
--    ("Unsorted", the inbox a bulk upload from the Photos screen lands in). It can also
--    say which copy of that figure it shows. One photo per figure can be the "main" one,
--    and the photos of a figure are kept in his order. Removing a figure sends its photos
--    back to Unsorted; removing a copy leaves the photo on the figure. The files are in
--    the same PRIVATE bucket as the reference pictures, at
--        <user id>/mine/<photo id>.jpg   and   <user id>/mine/<photo id>_t.jpg
--    The path does not hold the figure, so moving a photo never moves a file. The
--    bucket's existing rules already cover these paths (the first folder is the user's
--    id): a signed-in user reaches only their own, and there are no public links.
--  * assign_my_photos(photo_ids, figure, copy): put photos on a figure (and, if wanted,
--    on one of its copies), or send them back to Unsorted.
--  * set_main_my_photo(photo, figure): make one photo the main one for its figure.
--  * set_my_photo_copy(photo, figure, copy): say which copy of its figure a photo shows.
--  * order_my_photos(photo_ids): put a figure's photos (or the Unsorted ones) in order.
--    The two that change one photo where it is (main, copy) are told which figure the
--    device believes the photo is on, and refuse when it has been moved since: a phone
--    with old data must never move a photo back or change another figure's main photo.
--
-- Nothing existing is changed: the photos table of reference pictures, the bucket and
-- its rules stay exactly as they are, no column is added to or removed from a table that
-- already holds data, and no existing function is touched. The four functions run with
-- the rights of the signed-in user (SECURITY INVOKER), so Row Level Security applies to
-- everything they do.

begin;

-- ---------------------------------------------------------------------------------------
-- The table
-- ---------------------------------------------------------------------------------------
create table public.my_photos (
  -- The app makes the id up once, before the upload starts, so a retry on a weak signal
  -- can never add the same photo twice.
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete restrict,
  -- NULL = Unsorted. Removing the figure sends the photo back to Unsorted.
  figure_id uuid references public.figures (id) on delete set null,
  -- Which copy of that figure it shows. NULL = not said. Removing the copy keeps the photo.
  copy_id uuid references public.copies (id) on delete set null,
  -- Where the files are in the "photos" bucket: <user id>/mine/<photo id>.jpg
  path text not null check (length(btrim(path)) > 0),
  thumb_path text not null check (length(btrim(thumb_path)) > 0),
  width integer check (width is null or width > 0),
  height integer check (height is null or height > 0),
  -- The full picture plus its thumbnail, in bytes (for "storage used").
  bytes integer not null check (bytes > 0),
  is_main boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, path),
  -- A photo can only be of a copy while it is on a figure.
  constraint my_photos_copy_needs_figure check (copy_id is null or figure_id is not null),
  -- Only a photo on a figure can be a main photo.
  constraint my_photos_main_needs_figure check (not is_main or figure_id is not null)
);
create index my_photos_figure_id_idx on public.my_photos (figure_id);
create index my_photos_copy_id_idx on public.my_photos (copy_id);
-- At most one main photo of his own per figure. (The owner is part of the rule so that a
-- row written by another account, which could name this figure's id, can never take the
-- figure's one place for a main photo.)
create unique index my_photos_one_main_per_figure on public.my_photos (owner_id, figure_id) where is_main and figure_id is not null;

create trigger my_photos_set_updated_at before update on public.my_photos
  for each row execute function public.set_updated_at();

-- A photo that loses its figure becomes a plain Unsorted photo: no longer a main photo,
-- no longer of a copy. Without this, removing a figure whose photos include a main one
-- would be refused by the two rules above (the database blanks figure_id on its own when
-- a figure is removed, and only that). A change that itself asks for a main photo or a
-- copy without a figure is left as asked, and is refused by those rules.
create or replace function public.my_photos_left_figure()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.figure_id is null and old.figure_id is not null then
    if new.is_main and old.is_main then
      new.is_main = false;
    end if;
    if new.copy_id is not null and new.copy_id is not distinct from old.copy_id then
      new.copy_id = null;
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.my_photos_left_figure() from public, anon, authenticated;

create trigger my_photos_left_figure before update of figure_id on public.my_photos
  for each row execute function public.my_photos_left_figure();

alter table public.my_photos enable row level security;
create policy my_photos_owner_only on public.my_photos for all to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
-- Start from nothing, then give the signed-in role only the four everyday rights.
revoke all on table public.my_photos from public, anon, authenticated;
grant select, insert, update, delete on table public.my_photos to authenticated;

-- ---------------------------------------------------------------------------------------
-- assign_my_photos: put photos on a figure, or send them back to Unsorted, in one step.
--
--   photo_ids   the photos, in the order they should arrive. A photo named twice counts
--               once. An empty list does nothing.
--   figure      the figure they go on. NULL = back to Unsorted.
--   copy        one of THAT figure's copies, or NULL for "not said". Must be NULL when
--               figure is NULL.
--
-- A photo that is already on that figure stays where it is in the order and stays main
-- if it was; only its copy is set (several photos put on a figure and a copy at once,
-- some of them already there). "Which copy is this?" for one photo is NOT saved with
-- this: it uses set_my_photo_copy, which never moves a photo.
-- A photo that changes place (to another figure, to Unsorted, or out of Unsorted):
--   * stops being a main photo and goes to the end of the order where it arrives, in the
--     order given;
--   * when the figure it arrives on has no main photo, the first photo to arrive becomes
--     the main one;
--   * when it was the main photo of the figure it left, that figure's first remaining
--     photo (by order, then oldest first) becomes its main one.
-- Either all of it happens or none of it.
-- ---------------------------------------------------------------------------------------
create or replace function public.assign_my_photos(photo_ids uuid[], figure uuid, copy uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  v_ids uuid[];
  v_found integer;
  v_first uuid;
  v_last integer;
  v_left uuid[];
begin
  if uid is null then
    raise exception 'Not signed in.';
  end if;
  if assign_my_photos.figure is null and assign_my_photos.copy is not null then
    raise exception 'Choose the figure before saying which copy a photo shows.';
  end if;

  -- Each photo once, in the order given.
  select coalesce(array_agg(d.id order by d.ord), '{}'::uuid[]) into v_ids
  from (
    select t.id, min(t.ord) as ord
    from unnest(assign_my_photos.photo_ids) with ordinality as t(id, ord)
    group by t.id
  ) d;
  if cardinality(v_ids) = 0 then
    return;
  end if;

  -- One change to his photos at a time (two devices at once): the second waits for the
  -- first to finish, so both work from the true order and the true main photo.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('my_photos ' || uid::text, 0));

  if assign_my_photos.figure is not null then
    perform 1 from public.figures f
    where f.id = assign_my_photos.figure and f.owner_id = uid
    for key share;
    if not found then
      raise exception 'That figure no longer exists.';
    end if;
    if assign_my_photos.copy is not null then
      perform 1 from public.copies c
      where c.id = assign_my_photos.copy and c.owner_id = uid and c.figure_id = assign_my_photos.figure
      for key share;
      if not found then
        raise exception 'That copy is not a copy of this figure.';
      end if;
    end if;
  end if;

  select count(*) into v_found
  from (
    select p.id from public.my_photos p
    where p.id = any (v_ids) and p.owner_id = uid
    order by p.id
    for update
  ) held;
  if v_found <> cardinality(v_ids) then
    raise exception 'One of those photos no longer exists.';
  end if;

  -- The first photo that changes place, in the order given.
  select t.id into v_first
  from unnest(v_ids) with ordinality as t(id, ord)
  join public.my_photos p on p.id = t.id
  where p.owner_id = uid and p.figure_id is distinct from assign_my_photos.figure
  order by t.ord
  limit 1;

  -- The figures that lose their main photo.
  select coalesce(array_agg(distinct p.figure_id), '{}'::uuid[]) into v_left
  from public.my_photos p
  where p.id = any (v_ids) and p.owner_id = uid and p.is_main
    and p.figure_id is not null and p.figure_id is distinct from assign_my_photos.figure;

  -- The end of the order where they arrive.
  select coalesce(max(p.sort_order), 0) into v_last
  from public.my_photos p
  where p.owner_id = uid and p.figure_id is not distinct from assign_my_photos.figure;

  -- Photos already there: only which copy they show.
  update public.my_photos p
  set copy_id = assign_my_photos.copy
  where p.id = any (v_ids) and p.owner_id = uid
    and p.figure_id is not distinct from assign_my_photos.figure
    and p.copy_id is distinct from assign_my_photos.copy;

  -- Photos that change place.
  update public.my_photos p
  set figure_id = assign_my_photos.figure,
      copy_id = assign_my_photos.copy,
      is_main = false,
      sort_order = v_last + m.pos
  from (
    select t.id, row_number() over (order by t.ord) as pos
    from unnest(v_ids) with ordinality as t(id, ord)
    join public.my_photos q on q.id = t.id
    where q.owner_id = uid and q.figure_id is distinct from assign_my_photos.figure
  ) m
  where p.id = m.id and p.owner_id = uid;

  -- The figure they arrive on has no main photo yet: the first to arrive becomes it.
  if assign_my_photos.figure is not null and v_first is not null and not exists (
    select 1 from public.my_photos p
    where p.owner_id = uid and p.figure_id = assign_my_photos.figure and p.is_main
  ) then
    update public.my_photos p set is_main = true where p.id = v_first and p.owner_id = uid;
  end if;

  -- Each figure whose main photo left: its first remaining photo becomes the main one.
  update public.my_photos p
  set is_main = true
  where p.owner_id = uid
    and p.id in (
      select distinct on (r.figure_id) r.id
      from public.my_photos r
      where r.owner_id = uid and r.figure_id = any (v_left)
      order by r.figure_id, r.sort_order, r.created_at, r.id
    )
    and not exists (
      select 1 from public.my_photos o
      where o.owner_id = uid and o.figure_id = p.figure_id and o.is_main
    );
end;
$$;

revoke all on function public.assign_my_photos(uuid[], uuid, uuid) from public, anon;
grant execute on function public.assign_my_photos(uuid[], uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------------------
-- set_main_my_photo: make one photo the main one for its figure. The photo must be on a
-- figure. Asking for the photo that is already the main one changes nothing.
--
--   photo    the photo.
--   figure   the figure the device believes the photo is on. When the photo is somewhere
--            else by now (moved on the other device), nothing is changed and it says so:
--            otherwise a phone with old data would replace the main photo of a figure he
--            was not even looking at.
-- ---------------------------------------------------------------------------------------
create or replace function public.set_main_my_photo(photo uuid, figure uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  v_figure uuid;
begin
  if uid is null then
    raise exception 'Not signed in.';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('my_photos ' || uid::text, 0));

  select p.figure_id into v_figure
  from public.my_photos p
  where p.id = set_main_my_photo.photo and p.owner_id = uid
  for update;
  if not found then
    raise exception 'That photo no longer exists.';
  end if;
  if v_figure is distinct from set_main_my_photo.figure then
    raise exception 'That photo has been moved to another place.';
  end if;
  if v_figure is null then
    raise exception 'Put this photo on a figure first. Only a photo on a figure can be its main photo.';
  end if;

  -- Two steps, so the "one main photo per figure" rule is never broken in between.
  update public.my_photos p set is_main = false
  where p.figure_id = v_figure and p.owner_id = uid and p.is_main and p.id <> set_main_my_photo.photo;
  update public.my_photos p set is_main = true
  where p.id = set_main_my_photo.photo and p.owner_id = uid and not p.is_main;
end;
$$;

revoke all on function public.set_main_my_photo(uuid, uuid) from public, anon;
grant execute on function public.set_main_my_photo(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------------------
-- set_my_photo_copy: say which copy of its figure a photo shows ("Which copy is this?").
-- Only the copy changes: the photo stays on its figure, in its place, main if it was.
--
--   photo    the photo.
--   figure   the figure the device believes the photo is on. When the photo is somewhere
--            else by now (moved on the other device), nothing is changed and it says so:
--            a phone with old data must never move the photo back, nor take the copy off
--            it where it is now.
--   copy     one of THAT figure's copies, or NULL for "not said".
--
-- Asking for the copy the photo already shows changes nothing.
-- ---------------------------------------------------------------------------------------
create or replace function public.set_my_photo_copy(photo uuid, figure uuid, copy uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  v_figure uuid;
begin
  if uid is null then
    raise exception 'Not signed in.';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('my_photos ' || uid::text, 0));

  select p.figure_id into v_figure
  from public.my_photos p
  where p.id = set_my_photo_copy.photo and p.owner_id = uid
  for update;
  if not found then
    raise exception 'That photo no longer exists.';
  end if;
  if v_figure is distinct from set_my_photo_copy.figure then
    raise exception 'That photo has been moved to another place.';
  end if;

  if set_my_photo_copy.copy is not null then
    if v_figure is null then
      raise exception 'Choose the figure before saying which copy a photo shows.';
    end if;
    perform 1 from public.copies c
    where c.id = set_my_photo_copy.copy and c.owner_id = uid and c.figure_id = v_figure
    for key share;
    if not found then
      raise exception 'That copy is not a copy of this figure.';
    end if;
  end if;

  update public.my_photos p set copy_id = set_my_photo_copy.copy
  where p.id = set_my_photo_copy.photo and p.owner_id = uid
    and p.copy_id is distinct from set_my_photo_copy.copy;
end;
$$;

revoke all on function public.set_my_photo_copy(uuid, uuid, uuid) from public, anon;
grant execute on function public.set_my_photo_copy(uuid, uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------------------
-- order_my_photos: put photos in order.
--
--   photo_ids   the photos, first to last. They must all be on the same figure, or all
--               be Unsorted. A photo named twice keeps its first place. An empty list
--               does nothing.
--
-- The photos named are numbered 1, 2, 3... in the order given. Any other photo in the
-- same place (one added from another device a moment ago, which this device had not
-- seen) follows them, in the order it already had, so it never lands in the middle.
-- Which photo is the main one does not change.
-- ---------------------------------------------------------------------------------------
create or replace function public.order_my_photos(photo_ids uuid[])
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  v_ids uuid[];
  v_found integer;
  v_places integer;
  v_figure uuid;
begin
  if uid is null then
    raise exception 'Not signed in.';
  end if;

  -- Each photo once, in the order given.
  select coalesce(array_agg(d.id order by d.ord), '{}'::uuid[]) into v_ids
  from (
    select t.id, min(t.ord) as ord
    from unnest(order_my_photos.photo_ids) with ordinality as t(id, ord)
    group by t.id
  ) d;
  if cardinality(v_ids) = 0 then
    return;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('my_photos ' || uid::text, 0));

  select count(*) into v_found
  from (
    select p.id from public.my_photos p
    where p.id = any (v_ids) and p.owner_id = uid
    order by p.id
    for update
  ) held;
  if v_found <> cardinality(v_ids) then
    raise exception 'One of those photos no longer exists.';
  end if;

  select count(*) into v_places
  from (
    select distinct p.figure_id from public.my_photos p
    where p.id = any (v_ids) and p.owner_id = uid
  ) places;
  if v_places <> 1 then
    raise exception 'Those photos are not all on the same figure.';
  end if;
  select p.figure_id into v_figure
  from public.my_photos p
  where p.id = v_ids[1] and p.owner_id = uid;

  -- The photos named: 1, 2, 3... in the order given.
  update public.my_photos p
  set sort_order = t.ord
  from unnest(v_ids) with ordinality as t(id, ord)
  where p.id = t.id and p.owner_id = uid and p.sort_order is distinct from t.ord;

  -- Any other photo in the same place follows them, in the order it had.
  update public.my_photos p
  set sort_order = cardinality(v_ids) + r.pos
  from (
    select o.id, row_number() over (order by o.sort_order, o.created_at, o.id) as pos
    from public.my_photos o
    where o.owner_id = uid and o.figure_id is not distinct from v_figure and not (o.id = any (v_ids))
  ) r
  where p.id = r.id and p.owner_id = uid and p.sort_order is distinct from cardinality(v_ids) + r.pos;
end;
$$;

revoke all on function public.order_my_photos(uuid[]) from public, anon;
grant execute on function public.order_my_photos(uuid[]) to authenticated;

insert into public.schema_migrations (version) values ('0014_my_photos');

commit;
