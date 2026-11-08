// Price-drop alerts. Runs right after the weekly price refresh (refresh-prices.mjs):
//
//  1. Finds cards whose price fell MIN_DROP or more in a week, from MIN_PRICE or more (price_history).
//  2. Records each in price_drops, at most once a week per card. The app lists these.
//  3. Sends every device with alerts on a single notification when there are new drops on cards its user
//     still needs, however many there are (a market-wide dip can move dozens at once). It opens the list.
//
// Reads ownership only to know which cards each user still needs; it never writes ownership.
//
// Env: SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY (required). VAPID_PUBLIC_KEY + VAPID_PRIVATE_KEY to send
// notifications (without them drops are still recorded). TEST_ALERT=true (or --test) also sends every
// device a test notification. --dry-run reports what it would do and writes and sends nothing.

import { writeFile, mkdir } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { createClient } from '@supabase/supabase-js'
import * as webpush from 'web-push'
import { allBinders, allCatalogCards } from './lib/catalogs.mjs'

// Keep in step with the rule the app describes (src/components/PriceDrops.tsx).
export const MIN_PRICE = 15 // last week's price, USD
export const MIN_DROP = 0.15
// Compare with the latest price at least this many days older: a week, with slack for a late run.
const WEEK_DAYS = 6

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, GITHUB_REPOSITORY } = process.env
const dryRun = process.argv.includes('--dry-run')
const test = process.env.TEST_ALERT === 'true' || process.argv.includes('--test')

const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
const cents = (usd) => Math.round(Number(usd) * 100)
const usd = (n) => `$${Number(n).toFixed(2)}`
const pct = (d) => Math.round((1 - d.to_usd / d.from_usd) * 100)

/** Cards priced on `date` that are MIN_DROP or more below their price a week earlier, from MIN_PRICE up. */
export function findDrops(history, date) {
  const byCard = new Map()
  for (const h of history) {
    if (!byCard.has(h.card_id)) byCard.set(h.card_id, [])
    byCard.get(h.card_id).push(h)
  }
  const cutoff = addDays(date, -WEEK_DAYS)
  const drops = []
  for (const [card_id, points] of byCard) {
    const now = points.find((p) => p.price_date === date)
    const before = points.filter((p) => p.price_date <= cutoff).sort((a, b) => b.price_date.localeCompare(a.price_date))[0]
    if (!now || !before) continue
    const from = cents(before.price_usd)
    const to = cents(now.price_usd)
    // In whole cents so a drop of exactly MIN_DROP counts.
    if (from >= MIN_PRICE * 100 && to * 100 <= from * (100 - MIN_DROP * 100)) {
      drops.push({ card_id, drop_date: date, from_date: before.price_date, from_usd: from / 100, to_usd: to / 100 })
    }
  }
  return drops
}

/**
 * Cards a user still needs: every buyable card of every pocket they haven't filled, in any binder, as the
 * app's binders show them. `owned` holds "collection|card_id" keys.
 */
export function neededCards(binders, cards, owned) {
  const need = new Set()
  for (const b of binders) {
    for (const pocket of b.pockets) {
      if (pocket.some((id) => owned.has(`${b.id}|${id}`))) continue
      for (const id of pocket) if (cards.get(id)?.pickable) need.add(id)
    }
  }
  return need
}

/**
 * The one notification a user gets for a run, however many cards dropped: it never names cards, and tapping
 * it opens the list in the app. A fixed tag means a newer one replaces an unread older one instead of stacking.
 */
export function message(drops) {
  const n = drops.length
  return {
    title: n === 1 ? 'A card you need dropped in price' : 'Cards you need dropped in price',
    body: `${n === 1 ? '1 card is' : `${n} cards are`} ${MIN_DROP * 100}% or more cheaper than a week ago. Tap to see ${n === 1 ? 'it' : 'them'}.`,
    url: '?drops=1',
    tag: 'price-drops',
  }
}

export const TEST_MESSAGE = {
  title: 'Price alerts are on',
  body: `You'll get a notification here when a card you still need drops ${MIN_DROP * 100}% or more in a week (cards from $${MIN_PRICE}).`,
  url: '?drops=1',
  tag: 'price-alerts-test',
}

/** 'sent', 'gone' (the device unsubscribed or the subscription expired) or 'failed'. Never logs the endpoint. */
export async function send(device, payload) {
  try {
    await webpush.sendNotification({ endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } }, JSON.stringify(payload), {
      TTL: 3 * 86_400, // still worth showing if the phone is off for a couple of days
      urgency: 'normal',
    })
    return 'sent'
  } catch (err) {
    if (err.statusCode === 404 || err.statusCode === 410) return 'gone'
    console.error(`  A push failed: ${err.statusCode ? `HTTP ${err.statusCode} ${String(err.body ?? '').slice(0, 120)}` : err.message}`)
    return 'failed'
  }
}

/** Every row of a query, 1,000 at a time (PostgREST's page size). The query must have a stable order. */
async function all(query) {
  const rows = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await query().range(from, from + 999)
    if (error) throw new Error(error.message)
    rows.push(...data)
    if (data.length < 1000) return rows
  }
}

async function main() {
  // Like the price refresh, a copy without the secrets (a fork) has nothing to check.
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) return console.log('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY to check for price drops.')
  const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
  const canSend = !!(VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY)
  if (canSend) webpush.setVapidDetails(`https://github.com/${GITHUB_REPOSITORY ?? ''}`, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY)

  const latest = await db.from('price_history').select('price_date').order('price_date', { ascending: false }).limit(1)
  if (latest.error) throw new Error(latest.error.message)
  const date = latest.data[0]?.price_date
  if (!date) return console.log('No price history yet.')

  const history = await all(() =>
    db.from('price_history').select('card_id, price_date, price_usd').gte('price_date', addDays(date, -35)).order('card_id').order('price_date'),
  )
  const found = findDrops(history, date)
  // A card already recorded this week (an earlier run today, or a mid-week run) isn't news.
  const recent = await all(() => db.from('price_drops').select('card_id').gt('drop_date', addDays(date, -7)).order('card_id').order('drop_date'))
  const seen = new Set(recent.map((r) => r.card_id))
  const fresh = found.filter((d) => !seen.has(d.card_id))

  const cards = new Map((await allCatalogCards()).map((c) => [c.id, c]))
  console.log(`Prices of ${date} vs a week earlier: ${found.length} card(s) of ${usd(MIN_PRICE)}+ dropped ${MIN_DROP * 100}% or more; ${fresh.length} new this week.`)
  for (const d of fresh) console.log(`  ${d.card_id.padEnd(12)} ${(cards.get(d.card_id)?.card ?? '').slice(0, 26).padEnd(26)} ${usd(d.from_usd)} (${d.from_date}) → ${usd(d.to_usd)}  −${pct(d)}%`)

  await mkdir(new URL('output/', import.meta.url), { recursive: true })
  await writeFile(new URL(`output/drops-${date}.json`, import.meta.url), JSON.stringify({ date, found, fresh }, null, 2))

  if (fresh.length && !dryRun) {
    const { error } = await db.from('price_drops').upsert(fresh, { onConflict: 'card_id,drop_date', ignoreDuplicates: true })
    if (error) throw new Error(`Recording drops: ${error.message}`)
  }

  if (!fresh.length && !test) return console.log('Nothing to send.')
  const devices = await all(() => db.from('push_subscriptions').select('user_id, endpoint, p256dh, auth').order('user_id').order('endpoint'))
  if (!devices.length) return console.log('No devices have alerts on.')
  if (!canSend && !dryRun) return console.log('VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY not set: drops recorded, no notifications sent.')

  const ownedBy = new Map()
  if (fresh.length) {
    const rows = await all(() => db.from('ownership').select('user_id, collection, card_id').eq('owned', true).order('user_id').order('collection').order('card_id'))
    for (const r of rows) {
      if (!ownedBy.has(r.user_id)) ownedBy.set(r.user_id, new Set())
      ownedBy.get(r.user_id).add(`${r.collection}|${r.card_id}`)
    }
  }
  const binders = await allBinders()

  const tally = { sent: 0, gone: 0, failed: 0, dry: 0 }
  for (const user of new Set(devices.map((d) => d.user_id))) {
    const payloads = test ? [TEST_MESSAGE] : []
    if (fresh.length) {
      const need = neededCards(binders, cards, ownedBy.get(user) ?? new Set())
      const mine = fresh.filter((d) => need.has(d.card_id))
      if (mine.length) payloads.push(message(mine))
    }
    for (const payload of payloads) {
      if (dryRun) console.log(`  Would send: ${payload.title} — ${payload.body}`)
      for (const device of devices.filter((d) => d.user_id === user)) {
        const result = dryRun ? 'dry' : await send(device, payload)
        tally[result]++
        if (result === 'gone') await db.from('push_subscriptions').delete().eq('user_id', user).eq('endpoint', device.endpoint)
      }
    }
  }
  console.log(
    dryRun
      ? `Dry run: would send ${tally.dry} notification(s). Nothing written or sent.`
      : `Sent ${tally.sent} notification(s); ${tally.failed} failed; removed ${tally.gone} device(s) that turned alerts off.`,
  )
  if (tally.failed) process.exitCode = 1
}

// Run only as a script, so the helpers above can be imported by tests.
if (import.meta.url === pathToFileURL(process.argv[1]).href) await main()
