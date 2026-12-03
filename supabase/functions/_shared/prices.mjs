// Prices from limitlesstcg.com card search (list view, USD = TCGplayer market) and the price-drop rule.
//
// Shared by the weekly job (scripts/refresh-prices.mjs and scripts/price-alerts.mjs, on Node) and the app's
// Refresh button (supabase/functions/refresh-prices, on Deno). Plain JavaScript with no imports, so both load it.

// One search per binder: Gen 1 Pokémon across all sets, then each tracked set in full
// (it also has trainers and non-Gen 1 Pokémon).
export const QUERIES = ['dex<=151 lang:en o:pokedex d:l show:all', 'set:30C lang:en d:l show:all']
export const PRICE_SOURCE = 'TCGplayer market via Limitless'
export const MIN_COVERAGE = 0.8 // abort without writing if Limitless suddenly matches far fewer cards

// A drop worth an alert. Keep in step with the rule the app describes (src/components/PriceDrops.tsx).
export const MIN_PRICE = 15 // the earlier price, USD
export const MIN_DROP = 0.15

export const cents = (usd) => Math.round(Number(usd) * 100)

/** From MIN_PRICE up, down MIN_DROP or more. In whole cents so a drop of exactly MIN_DROP counts. */
export function isDrop(fromUsd, toUsd) {
  const from = cents(fromUsd)
  return from >= MIN_PRICE * 100 && cents(toUsd) * 100 <= from * (100 - MIN_DROP * 100)
}

/**
 * Normalises set code + number to Limitless's form:
 * no leading zeros (TG3, 44), SWSH promos (SP) drop "SWSH", XY promos (XYP) drop "XY".
 */
export function limitlessKey(setCode, number) {
  let n = String(number).trim().toUpperCase()
  if (setCode === 'SP') n = n.replace(/^SWSH/, '')
  if (setCode === 'XYP') n = n.replace(/^XY/, '')
  n = n.replace(/^([A-Z]*)0+(?=\d)/, '$1')
  return `${setCode}|${n}`
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function fetchPage(query, page, userAgent) {
  const url = new URL('https://limitlesstcg.com/cards')
  url.searchParams.set('q', query)
  if (page > 1) url.searchParams.set('page', String(page))
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': userAgent } })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return await res.text()
    } catch (err) {
      if (attempt >= 3) throw new Error(`Limitless page ${page}: ${err.message}`)
      await sleep(2000 * attempt)
    }
  }
}

/** Adds a page's prices to `prices`; returns how many pages the search has. */
export function parsePage(html, prices) {
  const table = html.slice(html.indexOf('card-list'))
  for (const row of table.split('<tr').slice(1)) {
    const link = row.match(/href="\/cards\/en\/([^/"]+)\/([^"]+)"/)
    const usd = row.match(/class="card-price usd"[^>]*>\s*\$([\d,]+\.\d{2})/)
    if (!link || !usd) continue // no USD price listed: keep the last known price
    prices.set(limitlessKey(link[1], decodeURIComponent(link[2])), Number(usd[1].replace(/,/g, '')))
  }
  const max = html.match(/class="pagination"[^>]*data-max="(\d+)"/)
  return max ? Number(max[1]) : 1
}

/** Every priced English card the searches find, keyed by limitlessKey(). About 10 seconds, one page at a time. */
export async function scrape(userAgent) {
  const prices = new Map()
  let pages = 0
  for (const query of QUERIES) {
    if (pages) await sleep(1500)
    const max = parsePage(await fetchPage(query, 1, userAgent), prices)
    for (let p = 2; p <= max; p++) {
      await sleep(1500)
      parsePage(await fetchPage(query, p, userAgent), prices)
    }
    pages += max
  }
  return { prices, pages }
}
