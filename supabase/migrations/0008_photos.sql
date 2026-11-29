-- 0008_photos.sql
-- Pictures of figures.
--
--  * photos: one row per picture of a figure. The picture files themselves live in a
--    PRIVATE storage bucket; each row holds the paths of the full picture and of a small
--    thumbnail. One picture per figure can be the "main" one (shown in lists).
--    kind = 'reference' is a stock or reference picture (not for listings);
--    kind = 'mine' is Greg's own photo (a later stage).
--  * The storage bucket "photos": private, pictures only, at most 5 MB each. A signed-in
--    user can see, add, replace and remove only the files in their own folder (the first
--    folder of every path is the user's id). Nobody who is not signed in can see anything,
--    and there are no public links: the app shows pictures through short-lived signed links.
--  * set_main_photo(photo): makes one picture the main one for its figure.

begin;

create table public.photos (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete restrict,
  figure_id uuid not null references public.figures (id) on delete cascade,
  kind text not null default 'reference' check (kind in ('reference', 'mine')),
  -- Where the files are in the "photos" bucket: <user id>/<figure id>/<picture id>.jpg
  path text not null check (length(btrim(path)) > 0),
  thumb_path text not null check (length(btrim(thumb_path)) > 0),
  width integer check (width is null or width > 0),
  height integer check (height is null or height > 0),
  is_main boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  unique (owner_id, path)
);
create index photos_figure_id_idx on public.photos (figure_id);
-- At most one main picture per figure.
create unique index photos_one_main_per_figure on public.photos (figure_id) where is_main;

alter table public.photos enable row level security;
create policy photos_owner_only on public.photos for all to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
revoke all on table public.photos from public, anon, authenticated;
grant select, insert, update, delete on table public.photos to authenticated;

create or replace function public.set_main_photo(photo uuid)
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
  select p.figure_id into v_figure from public.photos p where p.id = photo and p.owner_id = uid;
  if not found then
    raise exception 'That picture no longer exists.';
  end if;
  -- Two steps, so the "one main picture per figure" rule is never broken in between.
  update public.photos set is_main = false where figure_id = v_figure and owner_id = uid and is_main and id <> photo;
  update public.photos set is_main = true where id = photo and owner_id = uid;
end;
$$;

revoke all on function public.set_main_photo(uuid) from public, anon;
grant execute on function public.set_main_photo(uuid) to authenticated;

-- The private bucket: pictures only (the app always saves JPEG), 5 MB at most.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', false, 5242880, array['image/jpeg'])
on conflict (id) do nothing;

-- Each signed-in user reaches only their own folder of that bucket.
create policy photos_bucket_owner_read on storage.objects for select to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy photos_bucket_owner_add on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy photos_bucket_owner_change on storage.objects for update to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy photos_bucket_owner_remove on storage.objects for delete to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text);

insert into public.schema_migrations (version) values ('0008_photos');

commit;
