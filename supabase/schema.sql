-- Binder app schema (Gen 1 binder + set binders). Paste into the Supabase SQL editor and run once.
-- An existing database from before set binders needs supabase/migrations/2026-11-07-binders.sql instead.
--
-- Two kinds of data live in separate tables on purpose:
--   * cards, price_history, price_drops, price_refreshes : catalog + prices. Written only by scripts and the
--     refresh-prices function (service role key).
--   * ownership, binder_picks, push_subscriptions : YOUR records. Written only by the app, as you.
-- A price refresh or catalog re-seed has no write access path to ownership/paid fields.

create table if not exists public.cards (
  id                    text primary key,
  dex                   int,  -- national dex for Gen 1 binder cards; null for set-only cards
  pokemon               text not null,
  card                  text not null,
  set_name              text,
  set_code              text not null,
  number                text not null,
  tier                  text,
  language              text not null check (language in ('EN', 'JP')),
  pickable              boolean not null default false,
  price_usd             numeric(10, 2),
  price_source          text,
  price_date            date,
  tcgplayer_url         text,
  tcgplayer_product_id  bigint,
  limitless_url         text
);

create table if not exists public.price_history (
  card_id     text not null references public.cards (id) on delete cascade,
  price_date  date not null,
  price_usd   numeric(10, 2) not null,
  primary key (card_id, price_date)
);

-- Price drops on cards of $15+, shown in the app: weekly ones (scripts/price-alerts.mjs, also sent as alerts)
-- and ones the app's Refresh button finds (supabase/functions/refresh-prices).
create table if not exists public.price_drops (
  card_id    text not null references public.cards (id) on delete cascade,
  drop_date  date not null,           -- the refresh that saw the lower price
  from_date  date not null,           -- the earlier price: a week before, or the last refresh (Refresh button)
  from_usd   numeric(10, 2) not null,
  to_usd     numeric(10, 2) not null,
  primary key (card_id, drop_date)
);

-- Every price refresh, weekly or from the app's Refresh button: the app shows the latest.
create table if not exists public.price_refreshes (
  id     bigint generated always as identity primary key,
  at     timestamptz not null default now(),
  kind   text not null check (kind in ('weekly', 'manual')),
  cards  integer not null            -- prices updated
);
create index if not exists price_refreshes_at on public.price_refreshes (at desc);

-- One row per binder per card: each binder tracks its own copy ('gen1', '30c', ...).
create table if not exists public.ownership (
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  collection  text not null default 'gen1',
  card_id     text not null references public.cards (id) on delete cascade,
  owned       boolean not null default false,
  paid_usd    numeric(10, 2) check (paid_usd is null or paid_usd >= 0),
  updated_at  timestamptz not null default now(),
  primary key (user_id, collection, card_id)
);

create table if not exists public.binder_picks (
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  dex         int  not null check (dex between 1 and 151),
  card_id     text not null references public.cards (id) on delete cascade,
  updated_at  timestamptz not null default now(),
  primary key (user_id, dex)
);

-- Devices that turned price alerts on (Web Push). Only the alerts script reads these, with the service key.
create table if not exists public.push_subscriptions (
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  endpoint    text not null,
  p256dh      text not null,
  auth        text not null,
  created_at  timestamptz not null default now(),
  primary key (user_id, endpoint)
);

-- Row level security: catalog is read-only to the app; your records are visible only to you.
alter table public.cards          enable row level security;
alter table public.price_history  enable row level security;
alter table public.ownership      enable row level security;
alter table public.binder_picks   enable row level security;
alter table public.price_drops    enable row level security;
alter table public.price_refreshes enable row level security;
alter table public.push_subscriptions enable row level security;

drop policy if exists "cards readable" on public.cards;
create policy "cards readable" on public.cards for select to authenticated using (true);

drop policy if exists "history readable" on public.price_history;
create policy "history readable" on public.price_history for select to authenticated using (true);

drop policy if exists "drops readable" on public.price_drops;
create policy "drops readable" on public.price_drops for select to authenticated using (true);

drop policy if exists "refreshes readable" on public.price_refreshes;
create policy "refreshes readable" on public.price_refreshes for select to authenticated using (true);

drop policy if exists "own rows" on public.ownership;
create policy "own rows" on public.ownership for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "own picks" on public.binder_picks;
create policy "own picks" on public.binder_picks for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "own devices" on public.push_subscriptions;
create policy "own devices" on public.push_subscriptions for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create or replace function public.touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

drop trigger if exists ownership_touch on public.ownership;
create trigger ownership_touch before update on public.ownership
  for each row execute function public.touch_updated_at();

drop trigger if exists picks_touch on public.binder_picks;
create trigger picks_touch before update on public.binder_picks
  for each row execute function public.touch_updated_at();
