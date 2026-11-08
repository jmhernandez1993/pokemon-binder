// Seeds the Supabase `cards` table from every binder's catalog (src/data/catalog.json + src/data/sets/).
// Insert-only: cards that already exist are left untouched (prices belong to the refresh job),
// and this script never writes ownership (it only checks that table's shape). Your owned/paid records
// are seeded by the app itself on first sign-in, also insert-only.
//
// Usage: SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... npm run seed

import { createClient } from '@supabase/supabase-js'
import { allCatalogCards } from './lib/catalogs.mjs'

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (Project Settings → API).')
  process.exit(1)
}

const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })

// The app needs per-binder ownership (supabase/migrations/2026-11-07-binders.sql). Check without writing:
// an upsert keyed on (user_id, collection, card_id) for a user that doesn't exist fails on the user
// reference (23503) when that key exists, and on the key itself (42P10) when it doesn't.
const MIGRATION = 'Run supabase/migrations/2026-11-07-binders.sql in the Supabase SQL editor first.'
const cols = await db.from('ownership').select('collection').limit(1)
if (cols.error) throw new Error(`ownership.collection is missing (${cols.error.message}). ${MIGRATION}`)
const probe = await db
  .from('ownership')
  .upsert({ user_id: '00000000-0000-0000-0000-000000000000', collection: 'gen1', card_id: 'schema-check', owned: false }, { onConflict: 'user_id,collection,card_id' })
if (probe.error?.code !== '23503') throw new Error(`Ownership key isn't (user_id, collection, card_id): ${probe.error?.message ?? 'probe was accepted'}. ${MIGRATION}`)
console.log('Schema OK: ownership is per binder.')

const cardColumns = [
  'id', 'dex', 'pokemon', 'card', 'set_name', 'set_code', 'number', 'tier', 'language', 'pickable',
  'price_usd', 'price_source', 'price_date', 'tcgplayer_url', 'tcgplayer_product_id', 'limitless_url',
]
const rows = (await allCatalogCards()).map((o) => Object.fromEntries(cardColumns.map((k) => [k, o[k]])))

const { error, count } = await db
  .from('cards')
  .upsert(rows, { onConflict: 'id', ignoreDuplicates: true, count: 'exact' })
if (error) throw error

const history = rows
  .filter((r) => r.price_usd != null && r.price_date)
  .map((r) => ({ card_id: r.id, price_date: r.price_date, price_usd: r.price_usd }))
const h = await db.from('price_history').upsert(history, { onConflict: 'card_id,price_date', ignoreDuplicates: true })
if (h.error) throw h.error

console.log(`Inserted ${count ?? 0} new cards (of ${rows.length}); seeded ${history.length} price-history points.`)
