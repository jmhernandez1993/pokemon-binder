// The app's Refresh button. Refreshes prices now, like the weekly job, and returns the cards that dropped
// MIN_DROP or more (from MIN_PRICE up) since the last refresh, weekly or manual. Those are recorded in
// price_drops like the weekly ones, so the weekly job won't notify about them again. It sends no
// notification itself: the app that asked shows them.
//
// Writes only cards.price_usd / price_date / price_source, price_history, price_drops and price_refreshes;
// never ownership. Callers must be signed in. POST {"dry": true} does everything except write.
//
// Deployed with verify_jwt off: the caller's session is checked here instead (see README, "Refresh button").

import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { MIN_COVERAGE, PRICE_SOURCE, cents, isDrop, limitlessKey, scrape } from '../_shared/prices.mjs'

const UA = 'Mozilla/5.0 (gen1-binder price refresh; personal use, on demand)'
/** A refresh this recent is still current: TCGplayer market prices move about once a day. */
const COOLDOWN_MS = 5 * 60_000

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

interface CardRow {
  id: string
  set_code: string
  number: string
  price_usd: number | string | null
  price_date: string | null
}
interface Drop {
  card_id: string
  drop_date: string
  from_date: string
  from_usd: number
  to_usd: number
}

/** Every row of a query, 1,000 at a time (PostgREST's page size). The query must have a stable order. */
async function all<T>(query: () => { range: (a: number, b: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }> }) {
  const rows: T[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await query().range(from, from + 999)
    if (error) throw new Error(error.message)
    rows.push(...(data ?? []))
    if ((data ?? []).length < 1000) return rows
  }
}

const must = <T extends { error: { message: string } | null }>(what: string, res: T) => {
  if (res.error) throw new Error(`${what}: ${res.error.message}`)
  return res
}

async function refresh(db: SupabaseClient, dry: boolean) {
  const last = must('Reading the last refresh', await db.from('price_refreshes').select('at').order('at', { ascending: false }).limit(1))
  const since: string | null = last.data?.[0]?.at ?? null
  if (!dry && since && Date.now() - Date.parse(since) < COOLDOWN_MS) return { status: 'recent', at: since }

  const cards = await all<CardRow>(() => db.from('cards').select('id, set_code, number, price_usd, price_date').eq('language', 'EN').order('id'))
  const { prices } = await scrape(UA)
  const today = new Date().toISOString().slice(0, 10)

  const matched: { card: CardRow; price: number }[] = []
  for (const card of cards) {
    const price = prices.get(limitlessKey(card.set_code, card.number))
    if (price != null) matched.push({ card, price })
  }
  if (matched.length < cards.length * MIN_COVERAGE) {
    throw new Error(`Limitless had prices for only ${matched.length} of ${cards.length} cards, so nothing was changed. Its pages may have changed.`)
  }

  // Compared with each card's price as of the last refresh, which is what the cards table holds.
  const drops: Drop[] = matched
    .filter(({ card, price }) => card.price_usd != null && isDrop(card.price_usd, price))
    .map(({ card, price }) => ({ card_id: card.id, drop_date: today, from_date: card.price_date ?? today, from_usd: cents(card.price_usd) / 100, to_usd: price }))
  if (drops.length) {
    // Down again after an earlier drop today (the weekly job or another refresh): keep that one's starting price.
    const earlier = must('Reading drops already recorded today', await db.from('price_drops').select('card_id, from_date, from_usd').eq('drop_date', today).in('card_id', drops.map((d) => d.card_id)))
    for (const e of earlier.data ?? []) {
      const d = drops.find((x) => x.card_id === e.card_id)!
      d.from_date = e.from_date
      d.from_usd = Number(e.from_usd)
    }
  }
  if (dry) return { status: 'dry', since, updated: matched.length, drops }

  // Price fields only. Row-by-row update() never inserts and never touches any other column.
  for (let i = 0; i < matched.length; i += 25) {
    const results = await Promise.all(
      matched.slice(i, i + 25).map(({ card, price }) => db.from('cards').update({ price_usd: price, price_date: today, price_source: PRICE_SOURCE }).eq('id', card.id)),
    )
    for (const r of results) must('Updating prices', r)
  }
  must(
    'Writing price history',
    await db.from('price_history').upsert(matched.map(({ card, price }) => ({ card_id: card.id, price_date: today, price_usd: price })), { onConflict: 'card_id,price_date' }),
  )
  if (drops.length) must('Recording drops', await db.from('price_drops').upsert(drops, { onConflict: 'card_id,drop_date' }))
  const logged = must('Logging the refresh', await db.from('price_refreshes').insert({ kind: 'manual', cards: matched.length }).select('at').single())

  console.log(`Refreshed ${matched.length}/${cards.length} prices; ${drops.length} drop(s) since ${since ?? 'the start'}.`)
  return { status: 'done', at: logged.data!.at, since, updated: matched.length, drops }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors })
  if (req.method !== 'POST') return json({ error: 'Use POST.' }, 405)

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
  // Only a signed-in user may run it (sign-ups are off, so that's you). The public anon key isn't a user.
  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '') ?? ''
  const { data } = token ? await db.auth.getUser(token) : { data: null }
  if (!data?.user) return json({ error: 'Sign in to refresh prices.' }, 401)

  const body = await req.json().catch(() => ({}))
  try {
    return json(await refresh(db, body?.dry === true))
  } catch (err) {
    console.error(err)
    return json({ error: err instanceof Error ? err.message : String(err) }, 500)
  }
})
