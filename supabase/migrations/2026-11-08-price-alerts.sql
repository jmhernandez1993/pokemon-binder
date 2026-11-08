-- Price-drop alerts. Run once in the Supabase SQL editor on a database created before alerts existed
-- (supabase/schema.sql already includes this for fresh installs). Safe to run again.
--
--   * price_drops        : catalog data, like price_history. Written only by scripts/price-alerts.mjs.
--   * push_subscriptions : YOUR devices that turned alerts on. Written only by the app, as you.

create table if not exists public.price_drops (
  card_id    text not null references public.cards (id) on delete cascade,
  drop_date  date not null,           -- the refresh that saw the lower price
  from_date  date not null,           -- the price a week earlier it's compared with
  from_usd   numeric(10, 2) not null,
  to_usd     numeric(10, 2) not null,
  primary key (card_id, drop_date)
);

create table if not exists public.push_subscriptions (
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  endpoint    text not null,
  p256dh      text not null,
  auth        text not null,
  created_at  timestamptz not null default now(),
  primary key (user_id, endpoint)
);

alter table public.price_drops         enable row level security;
alter table public.push_subscriptions  enable row level security;

drop policy if exists "drops readable" on public.price_drops;
create policy "drops readable" on public.price_drops for select to authenticated using (true);

drop policy if exists "own devices" on public.push_subscriptions;
create policy "own devices" on public.push_subscriptions for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
