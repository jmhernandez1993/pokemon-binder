import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js'
import { collectionById, collections, emptyOwnership, seedOwnership, type CollectionId, type Ownership, type PriceDrop, type Prices } from './catalog'

/** The user's records for every binder, keyed by collection. Each binder tracks its own copies. */
export type Owns = Record<CollectionId, Ownership>

export interface Loaded {
  owns: Owns
  prices: Prices | null
  /** Recent price drops (last four weeks), newest first. Empty without Supabase. */
  drops: PriceDrop[]
  /** When prices were last refreshed (weekly job or the Refresh button); null if unknown. */
  refreshedAt: string | null
}

/** What a press of Refresh did (supabase/functions/refresh-prices). */
export interface RefreshResult {
  /** 'recent': prices were refreshed minutes ago, so they weren't fetched again. */
  status: 'done' | 'recent'
  /** When prices were refreshed: just now, or that recent refresh. */
  at: string
  /** The refresh this one was compared with. */
  since?: string | null
  /** Cards that dropped since then, on any card (the app shows the ones still needed). */
  drops?: PriceDrop[]
}

/**
 * Where the user's records live. Two implementations:
 *  - supabase: synced between phone and Mac (used when VITE_SUPABASE_URL/ANON_KEY are set)
 *  - local: this browser only, for trying the app before Supabase is set up
 * Both only ever write owned / paid / picks. Prices are read-only here.
 */
export interface Backend {
  kind: 'supabase' | 'local'
  load(): Promise<Loaded>
  setOwned(col: CollectionId, cardId: string, owned: boolean): Promise<void>
  setOwnedMany(col: CollectionId, cardIds: string[], owned: boolean): Promise<void>
  setPaid(col: CollectionId, cardId: string, paid: number | null): Promise<void>
  setPick(col: CollectionId, seq: number, cardId: string | null): Promise<void>
  /** Fetch current prices now. Synced copies only: prices live in Supabase. */
  refreshPrices?(): Promise<RefreshResult>
}

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined
export const supabase: SupabaseClient | null = url && anonKey ? createClient(url, anonKey) : null

// The Gen 1 key predates other binders; keep it so existing local records still load.
const localKey = (col: CollectionId) => (col === 'gen1' ? 'gen1-binder:ownership:v1' : `gen1-binder:ownership:${col}:v1`)
const CACHE_KEY = 'gen1-binder:cache:v2'

function readJSON<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : null
  } catch {
    return null
  }
}
function writeJSON(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* storage unavailable (private mode etc.): non-fatal */
  }
}

const allOwns = (make: (id: CollectionId) => Ownership) => Object.fromEntries(collections.map((c) => [c.id, make(c.id)])) as Owns

/** Last successful load, so the binder paints instantly before the network answers. */
export function readCache(): Loaded | null {
  const c = readJSON<{ owns: Partial<Owns>; prices: Prices | null; drops?: PriceDrop[]; refreshedAt?: string | null }>(CACHE_KEY)
  return c && { owns: allOwns((id) => c.owns[id] ?? emptyOwnership()), prices: c.prices, drops: c.drops ?? [], refreshedAt: c.refreshedAt ?? null }
}
export const writeCache = (v: Loaded) => writeJSON(CACHE_KEY, v)

/** Amounts arrive as strings (Postgres numeric). */
const numericDrop = (r: PriceDrop): PriceDrop => ({ card_id: r.card_id, drop_date: r.drop_date, from_usd: Number(r.from_usd), to_usd: Number(r.to_usd) })

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10)

export function localBackend(): Backend {
  const get = (col: CollectionId) => readJSON<Ownership>(localKey(col)) ?? seedOwnership(collectionById(col)!)
  const update = (col: CollectionId, fn: (o: Ownership) => void) => {
    const o = get(col)
    fn(o)
    writeJSON(localKey(col), o)
  }
  return {
    kind: 'local',
    async load() {
      const owns = allOwns(get)
      for (const c of collections) writeJSON(localKey(c.id), owns[c.id])
      return { owns, prices: null, drops: [], refreshedAt: null }
    },
    async setOwned(col, id, owned) {
      update(col, (o) => {
        if (owned) o.owned[id] = true
        else delete o.owned[id]
      })
    },
    async setOwnedMany(col, ids, owned) {
      update(col, (o) => {
        for (const id of ids) {
          if (owned) o.owned[id] = true
          else delete o.owned[id]
        }
      })
    },
    async setPaid(col, id, paid) {
      update(col, (o) => {
        if (paid == null) delete o.paid[id]
        else o.paid[id] = paid
      })
    },
    async setPick(col, seq, id) {
      update(col, (o) => {
        if (id) o.picks[seq] = id
        else delete o.picks[seq]
      })
    },
  }
}

export function supabaseBackend(db: SupabaseClient, session: Session): Backend {
  const user_id = session.user.id
  const check = ({ error }: { error: { message: string } | null }) => {
    if (error) throw new Error(error.message)
  }
  const OWN_KEY = 'user_id,collection,card_id'
  const ownCols = 'collection, card_id, owned, paid_usd'

  return {
    kind: 'supabase',
    async load() {
      const [ownRes, picksRes, cardsRes, dropsRes, refreshRes] = await Promise.all([
        db.from('ownership').select(ownCols),
        db.from('binder_picks').select('dex, card_id'),
        db.from('cards').select('id, price_usd, price_date'),
        db.from('price_drops').select('card_id, drop_date, from_usd, to_usd').gte('drop_date', daysAgo(28)).order('drop_date', { ascending: false }),
        db.from('price_refreshes').select('at').order('at', { ascending: false }).limit(1),
      ])
      check(ownRes)
      check(picksRes)

      let ownRows = ownRes.data ?? []
      let pickRows = picksRes.data ?? []
      if (!ownRows.some((r) => r.collection === 'gen1')) {
        // First sign-in: copy this device's "This device only" Gen 1 records if it has any, otherwise
        // the seed export. Insert-only, so it can never overwrite anything already recorded
        // (e.g. from another device signing in first).
        const start = readJSON<Ownership>(localKey('gen1')) ?? seedOwnership(collectionById('gen1')!)
        const ids = new Set([...Object.keys(start.owned), ...Object.keys(start.paid)])
        const rows = [...ids].map((card_id) => ({ user_id, collection: 'gen1', card_id, owned: !!start.owned[card_id], paid_usd: start.paid[card_id] ?? null }))
        if (rows.length) check(await db.from('ownership').upsert(rows, { onConflict: OWN_KEY, ignoreDuplicates: true }))
        const picks = Object.entries(start.picks).map(([dex, card_id]) => ({ user_id, dex: Number(dex), card_id }))
        if (picks.length) check(await db.from('binder_picks').upsert(picks, { onConflict: 'user_id,dex', ignoreDuplicates: true }))
        const [again, againPicks] = await Promise.all([db.from('ownership').select(ownCols), db.from('binder_picks').select('dex, card_id')])
        check(again)
        check(againPicks)
        ownRows = again.data ?? []
        pickRows = againPicks.data ?? []
      }

      const owns = allOwns(emptyOwnership)
      for (const r of ownRows) {
        const own = owns[r.collection as CollectionId]
        if (!own) continue // a binder this version of the app doesn't know yet
        if (r.owned) own.owned[r.card_id] = true
        if (r.paid_usd != null) own.paid[r.card_id] = Number(r.paid_usd)
      }
      // Picks only exist in the Gen 1 binder: set pockets hold exactly one card.
      for (const r of pickRows) owns.gen1.picks[r.dex] = r.card_id

      // Prices: fall back to the bundled seed if the cards table isn't seeded yet.
      let prices: Prices | null = null
      if (!cardsRes.error && cardsRes.data?.length) {
        prices = {}
        for (const r of cardsRes.data) prices[r.id] = { price_usd: r.price_usd == null ? null : Number(r.price_usd), price_date: r.price_date }
      }
      // Drops are extra: a database without the price-alerts migration just has none.
      const drops = (dropsRes.data ?? []).map(numericDrop)
      return { owns, prices, drops, refreshedAt: refreshRes.data?.[0]?.at ?? null }
    },
    async refreshPrices() {
      const { data, error } = await db.functions.invoke<RefreshResult>('refresh-prices', { body: {} })
      if (error) {
        // The function explains itself in the body (e.g. "Limitless had prices for only…"); a network failure doesn't.
        const res: unknown = error.context
        const body = res instanceof Response ? await res.json().catch(() => null) : null
        throw new Error(body?.error ?? (navigator.onLine ? "Couldn't refresh prices. Try again in a bit." : "You're offline."))
      }
      return { ...data!, drops: (data!.drops ?? []).map(numericDrop) }
    },
    // Each write names only the column it changes, so an upsert never clobbers the other field.
    async setOwned(collection, card_id, owned) {
      check(await db.from('ownership').upsert({ user_id, collection, card_id, owned }, { onConflict: OWN_KEY }))
    },
    async setOwnedMany(collection, ids, owned) {
      const rows = ids.map((card_id) => ({ user_id, collection, card_id, owned }))
      if (rows.length) check(await db.from('ownership').upsert(rows, { onConflict: OWN_KEY }))
    },
    async setPaid(collection, card_id, paid_usd) {
      check(await db.from('ownership').upsert({ user_id, collection, card_id, paid_usd }, { onConflict: OWN_KEY }))
    },
    async setPick(collection, dex, card_id) {
      if (collection !== 'gen1') throw new Error('Only the Gen 1 binder has a choice of cards per pocket')
      if (card_id) check(await db.from('binder_picks').upsert({ user_id, dex, card_id }, { onConflict: 'user_id,dex' }))
      else check(await db.from('binder_picks').delete().eq('dex', dex))
    },
  }
}
