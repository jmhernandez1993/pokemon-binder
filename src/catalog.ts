import gen1Seed from './data/catalog.json'
import set30c from './data/sets/30c.json'

export interface Card {
  id: string
  /** National dex number for Gen 1 binder cards; null in set binders. */
  dex: number | null
  pokemon: string
  card: string
  set_name: string
  set_code: string
  number: string
  tier: string
  language: 'EN' | 'JP'
  price_usd: number | null
  price_source: string | null
  price_date: string | null
  tcgplayer_url: string | null
  tcgplayer_product_id: number | null
  limitless_url: string | null
  pickable: boolean
}

/** One pocket: a Pokémon in the Gen 1 binder, a card number in a set binder. */
export interface Entry {
  /** 1-based position in the binder. */
  seq: number
  /** Pocket label: "#025" in the Gen 1 binder, "023" or "CC1" in a set. */
  code: string
  name: string
  /** Cards that can fill this pocket, cheapest first. A set pocket has exactly one. */
  option_ids: string[]
}

export type CollectionId = 'gen1' | '30c'

export interface Collection {
  id: CollectionId
  name: string
  /** binder: any one of several cards fills a pocket. set: every card is its own pocket. */
  kind: 'binder' | 'set'
  entries: Entry[]
  cards: Card[]
  pageCount: number
}

/** The user's own records for one binder. Never derived from, or overwritten by, catalog/price data. */
export interface Ownership {
  owned: Record<string, boolean>
  paid: Record<string, number | null>
  /** pocket seq → card id chosen for the binder when several options are owned */
  picks: Record<number, string>
}

export type Prices = Record<string, { price_usd: number | null; price_date: string | null }>

/** A week-over-week price drop found by the weekly job (scripts/price-alerts.mjs). */
export interface PriceDrop {
  card_id: string
  /** The refresh that saw the lower price. */
  drop_date: string
  from_usd: number
  to_usd: number
}

export const POCKETS_PER_PAGE = 9

const pad3 = (n: number | string) => String(n).padStart(3, '0')

function collection(c: Omit<Collection, 'pageCount'>): Collection {
  return { ...c, pageCount: Math.ceil(c.entries.length / POCKETS_PER_PAGE) }
}

export const collections: Collection[] = [
  collection({
    id: 'gen1',
    name: 'Gen 1 Binder',
    kind: 'binder',
    entries: gen1Seed.pokemon.map((p) => ({ seq: p.dex, code: `#${pad3(p.dex)}`, name: p.name, option_ids: p.option_ids })),
    cards: gen1Seed.options as Card[],
  }),
  collection({
    id: '30c',
    name: '30th Celebration',
    kind: 'set',
    entries: set30c.cards.map((c, i) => ({
      seq: i + 1,
      code: /^\d+$/.test(c.number) ? pad3(c.number) : c.number,
      name: c.card,
      option_ids: [c.id],
    })),
    cards: set30c.cards as Card[],
  }),
]

export const collectionById = (id: string) => collections.find((c) => c.id === id)

/** Owned/paid exactly as recorded in a collection's seed file, used once to initialise a fresh store. */
export function seedOwnership(col: Collection): Ownership {
  const owned: Record<string, boolean> = {}
  const paid: Record<string, number | null> = {}
  for (const c of col.cards as (Card & { owned?: boolean; paid_usd?: number | null })[]) {
    if (c.owned) owned[c.id] = true
    if (c.paid_usd != null) paid[c.id] = c.paid_usd
  }
  return { owned, paid, picks: {} }
}

export const emptyOwnership = (): Ownership => ({ owned: {}, paid: {}, picks: {} })

/** A collection's cards with any fresher prices laid over them. Only price fields are taken from `prices`. */
export function withPrices(col: Collection, prices: Prices | null): Map<string, Card> {
  const map = new Map<string, Card>()
  for (const c of col.cards) {
    const p = prices?.[c.id]
    map.set(c.id, p ? { ...c, price_usd: p.price_usd, price_date: p.price_date } : c)
  }
  return map
}

export type SlotState = 'collected' | 'missing' | 'empty'

export interface Slot {
  entry: Entry
  options: Card[]
  state: SlotState
  /** Card shown in the pocket: the binder card when collected, the cheapest buyable option when missing. */
  shown: Card | null
  ownedCards: Card[]
}

const price = (c: Card) => c.price_usd ?? 0

/** Cheapest pickable option with a known price. Ties keep catalog order. */
export function cheapestPickable(options: Card[]): Card | null {
  let best: Card | null = null
  for (const c of options) {
    if (!c.pickable || c.price_usd == null) continue
    if (!best || c.price_usd < best.price_usd!) best = c
  }
  return best
}

export function buildSlots(col: Collection, cards: Map<string, Card>, own: Ownership): Slot[] {
  return col.entries.map((entry) => {
    const options = entry.option_ids.map((id) => cards.get(id)!).filter(Boolean)
    const ownedCards = options.filter((c) => own.owned[c.id])
    if (options.length === 0) return { entry, options, state: 'empty', shown: null, ownedCards }
    if (ownedCards.length > 0) {
      const pick = ownedCards.find((c) => c.id === own.picks[entry.seq])
      const shown = pick ?? ownedCards.reduce((a, b) => (price(b) > price(a) ? b : a))
      return { entry, options, state: 'collected', shown, ownedCards }
    }
    return { entry, options, state: 'missing', shown: cheapestPickable(options), ownedCards }
  })
}

export interface Stats {
  slotsTotal: number
  slotsWithCard: number
  collected: number
  ownedValue: number
  costToComplete: number
  /** missing slots that have no buyable (pickable, priced) option */
  unbuyable: number
  paidTotal: number
  paidCount: number
}

export function computeStats(slots: Slot[], cards: Map<string, Card>, own: Ownership): Stats {
  let ownedValue = 0
  let paidTotal = 0
  let paidCount = 0
  for (const [id, isOwned] of Object.entries(own.owned)) {
    const c = cards.get(id)
    if (!isOwned || !c) continue
    ownedValue += price(c)
    const paid = own.paid[id]
    if (paid != null) {
      paidTotal += paid
      paidCount++
    }
  }
  let costToComplete = 0
  let unbuyable = 0
  for (const s of slots) {
    if (s.state !== 'missing') continue
    if (s.shown?.price_usd != null) costToComplete += s.shown.price_usd
    else unbuyable++
  }
  return {
    slotsTotal: slots.length,
    slotsWithCard: slots.filter((s) => s.state !== 'empty').length,
    collected: slots.filter((s) => s.state === 'collected').length,
    ownedValue: round2(ownedValue),
    costToComplete: round2(costToComplete),
    unbuyable,
    paidTotal: round2(paidTotal),
    paidCount,
  }
}

const round2 = (n: number) => Math.round(n * 100) / 100

export const usd = (n: number | null | undefined, digits = 2) =>
  n == null
    ? '—'
    : n.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: digits, maximumFractionDigits: digits })

/** "#19–27" in the Gen 1 binder (dex numbers), "145–153" or "CC4–CC12" in a set. */
export function pageLabel(col: Collection, page: number) {
  const first = col.entries[page * POCKETS_PER_PAGE]
  const last = col.entries[Math.min((page + 1) * POCKETS_PER_PAGE, col.entries.length) - 1]
  return col.kind === 'binder' ? `#${first.seq}–${last.seq}` : `${first.code}–${last.code}`
}

export const pageOfSeq = (seq: number) => Math.floor((seq - 1) / POCKETS_PER_PAGE)

/** Where tapping "buy" goes. JP prints have no TCGplayer listing, so they go to Limitless. */
export function buyUrl(c: Card): { href: string; label: string } {
  if (c.tcgplayer_url) return { href: c.tcgplayer_url, label: 'Buy on TCGplayer' }
  if (c.language === 'JP' && c.limitless_url) return { href: c.limitless_url, label: 'View on Limitless' }
  const q = encodeURIComponent(`${c.card.replace(/\s*\(Japanese\)$/, '')} ${c.number}`)
  return { href: `https://www.tcgplayer.com/search/pokemon/product?q=${q}`, label: 'Search TCGplayer' }
}

export const imageUrl = (id: string, size: 'sm' | 'lg') => `${import.meta.env.BASE_URL}cards/${size}/${encodeURIComponent(id)}.webp`
