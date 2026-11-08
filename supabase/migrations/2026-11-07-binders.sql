-- Multiple binders (Gen 1 + 30th Celebration). Paste into the Supabase SQL editor and run once.
-- Safe to re-run. No owned or paid value changes: existing rows become the Gen 1 binder's.
begin;

-- Set binders include trainers and non-Gen 1 Pokémon, so a card's dex number is optional now.
alter table public.cards alter column dex drop not null;
alter table public.cards drop constraint if exists cards_dex_check;

-- Each binder tracks its own copy of a card (30C 132 Articuno can be owned in either or both).
alter table public.ownership add column if not exists collection text not null default 'gen1';
alter table public.ownership drop constraint if exists ownership_pkey;
alter table public.ownership add constraint ownership_pkey primary key (user_id, collection, card_id);

commit;

-- Result: one row per binder that has records. Right after this update that's just gen1.
select collection, count(*) as rows, count(*) filter (where owned) as owned
from public.ownership group by collection;
