-- 0003_tags_and_saved_filters.sql
-- Custom tags (on figures and on individual copies) and saved filter combinations.
--
-- Automatic tags (license, variant, owner, storage, where listed, flaw ...) are worked out
-- from the data and are NOT stored. Only tags Greg types himself live here.
--
-- Same security rules as every table (see 0001_core.sql): owner_id, Row Level Security,
-- one owner-only policy, nothing for people who are not signed in.

begin;

-- A custom tag, such as "horror", "holiday" or "keep for now".
create table public.tags (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete restrict,
  name text not null check (length(btrim(name)) > 0 and length(name) <= 40),
  created_at timestamptz not null default now()
);

-- One tag, one spelling, whatever the capitals.
create unique index tags_owner_name_key on public.tags (owner_id, lower(name));

-- A tag on a figure applies to every copy of it.
create table public.figure_tags (
  figure_id uuid not null references public.figures (id) on delete cascade,
  tag_id uuid not null references public.tags (id) on delete cascade,
  owner_id uuid not null default auth.uid() references auth.users (id) on delete restrict,
  primary key (figure_id, tag_id)
);

create index figure_tags_tag_id_idx on public.figure_tags (tag_id);

-- A tag on one particular copy.
create table public.copy_tags (
  copy_id uuid not null references public.copies (id) on delete cascade,
  tag_id uuid not null references public.tags (id) on delete cascade,
  owner_id uuid not null default auth.uid() references auth.users (id) on delete restrict,
  primary key (copy_id, tag_id)
);

create index copy_tags_tag_id_idx on public.copy_tags (tag_id);

-- A filter combination Greg uses often, such as "For sale + Chase + not listed".
-- "query" is the filter exactly as it appears in the app's address bar.
create table public.saved_filters (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete restrict,
  name text not null check (length(btrim(name)) > 0 and length(name) <= 60),
  query text not null check (length(query) <= 2000),
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

do $$
declare
  t text;
begin
  foreach t in array array['tags', 'figure_tags', 'copy_tags', 'saved_filters']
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

insert into public.schema_migrations (version) values ('0003_tags_and_saved_filters');

commit;
