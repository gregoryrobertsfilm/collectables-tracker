-- 0015_receipts.sql
-- Pictures of receipts.
--
--  * receipts: one row per picture of a receipt (a photo of a till receipt, a screenshot of
--    an order email). A receipt picture is on a purchase, or on a supply expense, or on
--    neither yet ("Not attached yet", the inbox of the Receipts screen: a receipt snapped
--    in the shop before the purchase is logged). Never on both. A purchase or an expense
--    can have several (a long receipt in two shots, front and back).
--    Removing a purchase or an expense KEEPS its receipt pictures: the link is blanked and
--    they go back to "Not attached yet". Nothing here ever removes a picture by itself.
--    The files are in the same PRIVATE bucket as the other pictures, at
--        <user id>/receipts/<receipt id>.jpg   and   <user id>/receipts/<receipt id>_t.jpg
--    The path does not hold the purchase, so attaching a receipt never moves a file. The
--    bucket's existing rules already cover these paths (the first folder is the user's
--    id): a signed-in user reaches only their own, and there are no public links.
--
-- There is no new function. Every write is a plain write to this one table, and the app
-- makes its attach / take-off writes "only where the row still is what this device saw"
-- (a WHERE on the link it was shown), so a phone holding old data cannot move a receipt
-- the computer just attached elsewhere.
--
-- Nothing existing is changed: no table, column, function, policy, index, trigger or
-- bucket that was there before is touched, and no stored value is altered.

begin;

create table public.receipts (
  -- The app makes the id up once, before the upload starts, and it names the files too, so
  -- a retry on a weak signal can never add the same picture twice.
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete restrict,
  -- The purchase it is the receipt of. NULL = not on a purchase. Removing the purchase
  -- blanks this and keeps the picture.
  purchase_id uuid references public.purchases (id) on delete set null,
  -- The supply expense it is the receipt of. NULL = not on an expense. Removing the
  -- expense blanks this and keeps the picture.
  expense_id uuid references public.expenses (id) on delete set null,
  -- Where the files are in the "photos" bucket: <user id>/receipts/<receipt id>.jpg
  path text not null check (length(btrim(path)) > 0),
  thumb_path text not null check (length(btrim(thumb_path)) > 0),
  width integer check (width is null or width > 0),
  height integer check (height is null or height > 0),
  -- The full picture plus its thumbnail, in bytes (for "storage used").
  bytes integer not null check (bytes > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, path),
  -- On a purchase, or on an expense, or on neither. Never on both.
  constraint receipts_one_home check (purchase_id is null or expense_id is null)
);
create index receipts_purchase_id_idx on public.receipts (purchase_id);
create index receipts_expense_id_idx on public.receipts (expense_id);

create trigger receipts_set_updated_at before update on public.receipts
  for each row execute function public.set_updated_at();

alter table public.receipts enable row level security;
-- One policy. Reading and removing: only the signed-in user's own rows. Writing: the row
-- must be the signed-in user's own AND the purchase or expense it names must be theirs
-- too. Without the second half another account could hang a row of its own on a purchase
-- that is not theirs (a purchase's id is all it would take).
create policy receipts_owner_only on public.receipts for all to authenticated
  using ((select auth.uid()) = owner_id)
  with check (
    (select auth.uid()) = owner_id
    and (
      purchase_id is null
      or exists (
        select 1 from public.purchases p
        where p.id = receipts.purchase_id and p.owner_id = (select auth.uid())
      )
    )
    and (
      expense_id is null
      or exists (
        select 1 from public.expenses e
        where e.id = receipts.expense_id and e.owner_id = (select auth.uid())
      )
    )
  );
-- Start from nothing, then give the signed-in role only the four everyday rights.
revoke all on table public.receipts from public, anon, authenticated;
grant select, insert, update, delete on table public.receipts to authenticated;

insert into public.schema_migrations (version) values ('0015_receipts');

commit;
