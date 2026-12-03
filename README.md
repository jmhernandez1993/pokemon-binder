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

## Price drops

The bell in the header lists recent drops on cards you still need, across all binders. A drop is a card that cost **$15 or more** a week earlier and is now **15% or more** cheaper. A red dot means there are new ones. Tapping a row opens the card in its binder, where the card sheet also shows the drop.

**Notifications**: in the bell's sheet, "Notify me on this device" turns on push notifications for that phone or browser. After each Monday refresh that finds new drops, you get a single notification ("Cards you need dropped in price"), however many cards moved, so a market-wide dip doesn't mean dozens of alerts. Tapping it opens the list. A newer one replaces an unread older one. On iPhone this needs iOS 16.4+ and the app opened from the Home Screen (Share → Add to Home Screen); in a Safari tab, the sheet explains this instead of showing the switch.

**Refresh button**: the bell's sheet shows when prices were last updated, with a Refresh button that fetches current prices on the spot (about 15 seconds). It compares them with the last refresh, weekly or manual, using the same rule ($15+, 15%+), then tells you right there how many cards you need dropped. Those rows are marked New. It sends no notification, since you're looking at the result. Its drops are recorded like the weekly ones, so Monday's job won't notify you about them again. The Monday check is unchanged: it still compares with the week before, so slow slides that no single refresh catches still alert. A second press within 5 minutes reuses the last refresh instead of fetching again.

How it works:

- `scripts/price-alerts.mjs` (`npm run alerts`) runs right after the price refresh in the same workflow. It compares each card's new price with the latest `price_history` price at least 6 days older, records new drops in `price_drops` (once per card per week), and sends Web Push notifications to the devices in `push_subscriptions`. Each notification only covers that account's empty pockets, read from `ownership` (read-only). `--dry-run` reports what it would do without writing or sending.
- The Refresh button calls the Supabase Edge Function `supabase/functions/refresh-prices`. It checks that the caller is signed in, then does what the weekly job does (same scrape, price fields only), compares against `cards.price_usd` (the last refresh's price), records drops in `price_drops` and logs the run in `price_refreshes`. `POST {"dry": true}` does everything except write. Deploy changes with `npm run deploy:function` (Management API; needs `SUPABASE_ACCESS_TOKEN` and `SUPABASE_URL`).
- The scrape and the thresholds (`MIN_PRICE` / `MIN_DROP`) live in `supabase/functions/_shared/prices.mjs`, shared by the weekly scripts (Node) and the function (Deno). The app's wording is in `src/components/PriceDrops.tsx`.
- Keys: a VAPID key pair. The public half is the repo variable `VAPID_PUBLIC_KEY` (built into the site); the private half is the secret `VAPID_PRIVATE_KEY`, used only by the alerts step. If you replace them, every device has to turn alerts on again.
- **Test notification**: Actions → Refresh prices → Run workflow, and tick "Also send a test notification".
- The service worker's push handling is `public/push-sw.js`, pulled into the generated worker via `workbox.importScripts`.

## Hosting

GitHub Pages, deployed by `.github/workflows/deploy.yml` on every push to `main`.

## Sync (Supabase)

Project **PokeBinder** (us-west-2). The GitHub repo secrets `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are set. The site gets the URL and anon key at build time; only the Actions jobs use the service key.

- Tables: `supabase/schema.sql` (safe to re-run). Older databases need the migrations in `supabase/migrations/` once each, in date order: `2026-11-07-binders.sql` (per-binder ownership; `cards.dex` optional) and `2026-11-08-price-alerts.sql` (`price_drops`, `push_subscriptions`) and `2026-12-03-refresh-button.sql` (`price_refreshes`).
- Catalog: loaded by the "Seed Supabase catalog" workflow (insert-only). Re-run it after adding cards. It also checks that the per-binder migration is in place, without writing anything to `ownership`.
- Sign-in: email + password. The free tier can't customise email templates, so emailed codes aren't possible, and magic links open in Safari instead of the home-screen app. Email confirmation is off. New sign-ups are turned off once the owner's account exists.
- First sign-in copies Gen 1 owned cards into Supabase, using the device's "This device only" records if it has any, otherwise the catalog export. That step is insert-only, so it never overwrites anything already there.

For local development with sync, `.env.local` (gitignored) holds the URL and anon key.

## Prices

`.github/workflows/refresh-prices.yml` runs every Monday (or from the Actions tab). It reads the Limitless list view (one search for Gen 1 Pokémon, one per tracked set) and updates English `price_usd`/`price_date` in Supabase, plus a `price_history` row per card. Each run is logged in `price_refreshes`. Before Supabase is set up, it's a dry run that only reports changes. Run it locally with `npm run prices -- --dry-run`. Japanese prices are not refreshed. The app's Refresh button runs the same refresh on demand (see Price drops).

GitHub pauses scheduled workflows after 60 days with no commits. If that happens, re-enable the workflow from the Actions tab.

## Where data lives

| Data | Table | Written by |
|---|---|---|
| Catalog, prices, price drops, refresh log | `cards`, `price_history`, `price_drops`, `price_refreshes` | `npm run seed`, the price-refresh and alerts jobs, the `refresh-prices` function (service key) |
| Owned, paid (per binder), Gen 1 binder pick | `ownership`, `binder_picks` | the app only, as you (row-level security) |
| Devices with price alerts on | `push_subscriptions` | the app only, as you; the alerts job reads them and removes expired ones |

A price refresh can't overwrite your owned or paid fields, because they're in tables it never writes to.

## Scripts

- `npm run images`: downloads card images once (TCGplayer CDN, checked against Limitless; Limitless image as fallback) into `public/cards/{sm,lg}/*.webp`. Skips existing files; `--force` redoes them all.
- `npm run icons`: regenerates app icons.
- `npm run seed`: seeds `cards` in Supabase (same as the "Seed Supabase catalog" workflow).
- `npm run prices`: price refresh (see above).
- `npm run alerts`: price-drop alerts (see Price drops).
- `npm run deploy:function`: deploys the Refresh button's Edge Function (see Price drops).
