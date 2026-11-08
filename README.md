# Gen 1 Binder

Phone-first PWA for tracking card binders. Two binders so far, switched from the title in the header:

- **Gen 1 Binder**: one full-art card per Gen 1 Pokémon, any of several cards per pocket. Catalog: `src/data/catalog.json`.
- **30th Celebration**: the 30C set to complete, one pocket per card (1–158 plus Classic Collection CC1–CC30; the Mew G/R/B secret rares are left out). Catalog: `src/data/sets/30c.json`.

Each binder tracks its own copies, so a card that fits both (e.g. 30C 132 Articuno) is marked owned separately in each. The detail sheet notes when the other binder has one.

The check-box button turns on **quick mark**: tapping a pocket marks it owned or not instead of opening the store, for entering a stack of cards at once. A pocket with a choice of cards opens its detail sheet instead.

### Adding a set

1. Add `src/data/sets/<id>.json` (same shape as `30c.json`) and register it in `collections` in `src/catalog.ts` (also add the id to `CollectionId`).
2. Add its Limitless search to `QUERIES` in `scripts/refresh-prices.mjs`.
3. `npm run images`, commit, push, then run the "Seed Supabase catalog" workflow (insert-only) so the cards exist before anything is marked owned.

## Run it

```sh
npm install
npm run dev          # http://localhost:5173
```

Without Supabase keys the app runs in **"This device only"** mode: owned cards and paid amounts are saved in the browser, starting from the catalog export (32/82).

## Budget planner

The cart button in the header, for the binder on screen. Enter an amount and it lists the missing cards to buy, one per slot, using each slot's cheapest English option. In the Gen 1 binder that option must pass the filters (no regional forms / no Full Arts / no gallery). A set has no filters, since it needs every card. Logic is in `src/planner.ts`:

- **Most cards**: cheapest first until the next one doesn't fit, which is the maximum number of slots for that budget.
- **No gallery** (Gen 1 only): the same, skipping Trainer/Galarian Gallery cards (shown only when that filter is off and the cart differs).
- **Big tickets**: priciest card that still fits, repeated, so fewer cards but more expensive slots filled.

Each cart shows what's left over and the next card it can't afford. "Mark all as bought" flips the cart to owned in one write (paid amounts stay blank) and offers Undo.

## Hosting

GitHub Pages, deployed by `.github/workflows/deploy.yml` on every push to `main`.

## Sync (Supabase)

Project **PokeBinder** (us-west-2). The GitHub repo secrets `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are set. The site gets the URL and anon key at build time; only the Actions jobs use the service key.

- Tables: `supabase/schema.sql` (safe to re-run). Databases created before set binders need `supabase/migrations/2026-11-07-binders.sql` once (per-binder ownership; `cards.dex` optional).
- Catalog: loaded by the "Seed Supabase catalog" workflow (insert-only). Re-run it after adding cards. It also checks that the per-binder migration is in place, without writing anything to `ownership`.
- Sign-in: email + password. The free tier can't customise email templates, so emailed codes aren't possible, and magic links open in Safari instead of the home-screen app. Email confirmation is off. New sign-ups are turned off once the owner's account exists.
- First sign-in copies Gen 1 owned cards into Supabase, using the device's "This device only" records if it has any, otherwise the catalog export. That step is insert-only, so it never overwrites anything already there.

For local development with sync, `.env.local` (gitignored) holds the URL and anon key.

## Prices

`.github/workflows/refresh-prices.yml` runs every Monday (or from the Actions tab). It reads the Limitless list view (one search for Gen 1 Pokémon, one per tracked set) and updates English `price_usd`/`price_date` in Supabase, plus a `price_history` row per card. Before Supabase is set up, it's a dry run that only reports changes. Run it locally with `npm run prices -- --dry-run`. Japanese prices are not refreshed.

GitHub pauses scheduled workflows after 60 days with no commits. If that happens, re-enable the workflow from the Actions tab.

## Where data lives

| Data | Table | Written by |
|---|---|---|
| Catalog, prices | `cards`, `price_history` | `npm run seed`, the price-refresh job (service key) |
| Owned, paid (per binder), Gen 1 binder pick | `ownership`, `binder_picks` | the app only, as you (row-level security) |

A price refresh can't overwrite your owned or paid fields, because they're in tables it never writes to.

## Scripts

- `npm run images`: downloads card images once (TCGplayer CDN, checked against Limitless; Limitless image as fallback) into `public/cards/{sm,lg}/*.webp`. Skips existing files; `--force` redoes them all.
- `npm run icons`: regenerates app icons.
- `npm run seed`: seeds `cards` in Supabase (same as the "Seed Supabase catalog" workflow).
- `npm run prices`: price refresh (see above).
