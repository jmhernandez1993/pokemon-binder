-- The app's Refresh button (supabase/functions/refresh-prices). Run once in the Supabase SQL editor on a
-- database created before it existed (supabase/schema.sql already includes this for fresh installs).
-- Safe to run again.
--
--   * price_refreshes : when prices were last refreshed, by the weekly job or the button. Catalog data like
--                       price_history: written only by scripts/refresh-prices.mjs and the function.

create table if not exists public.price_refreshes (
  id     bigint generated always as identity primary key,
  at     timestamptz not null default now(),
  kind   text not null check (kind in ('weekly', 'manual')),
  cards  integer not null            -- prices updated
);
create index if not exists price_refreshes_at on public.price_refreshes (at desc);

alter table public.price_refreshes enable row level security;

drop policy if exists "refreshes readable" on public.price_refreshes;
create policy "refreshes readable" on public.price_refreshes for select to authenticated using (true);

-- The weekly run before this existed (2026-12-01), so the first press has a refresh to compare with.
insert into public.price_refreshes (at, kind, cards)
select '2026-12-01T03:54:39Z', 'weekly', 364
where not exists (select 1 from public.price_refreshes);
