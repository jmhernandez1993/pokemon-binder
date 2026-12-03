import { useEffect, useMemo, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { buildSlots, collectionById, collections, computeStats, pageOfSeq, withPrices, type CollectionId, type PriceDrop, type Slot } from './catalog'
import { localBackend, supabase, supabaseBackend, type Backend } from './store'
import { useCollection } from './useCollection'
import { resyncPush } from './push'
import { ProgressHeader } from './components/ProgressHeader'
import { Binder } from './components/Binder'
import { Pager } from './components/Pager'
import { DetailSheet } from './components/DetailSheet'
import { JumpTo } from './components/JumpTo'
import { Planner } from './components/Planner'
import { CollectionMenu, type CollectionView } from './components/CollectionMenu'
import { PriceDrops, type DropItem } from './components/PriceDrops'
import { SignIn } from './components/SignIn'

export default function App() {
  const [session, setSession] = useState<Session | null | undefined>(supabase ? undefined : null)

  useEffect(() => {
    if (!supabase) return
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s))
    return () => data.subscription.unsubscribe()
  }, [])

  const backend = useMemo<Backend | null>(() => {
    if (!supabase) return localBackend()
    return session ? supabaseBackend(supabase, session) : null
  }, [session?.user.id]) // eslint-disable-line react-hooks/exhaustive-deps

  if (supabase && session === undefined) return null // restoring session
  if (supabase && !session) return <SignIn db={supabase} />
  return <BinderApp key={backend!.kind} backend={backend!} />
}

function readStored(key: string) {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
function writeStored(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* non-fatal */
  }
}

const COLLECTION_KEY = 'gen1-binder:collection'
/** Price drops already looked at, so the bell only shows a dot for new ones. Each drop by card, day and price:
 *  the Refresh button can record several in a day, or lower one already recorded. */
const DROPS_SEEN_KEY = 'gen1-binder:drops-seen:v2'
/** Before that, the date of the newest drop looked at: anything up to it counts as seen. */
const DROPS_SEEN_BEFORE_KEY = 'gen1-binder:drops-seen'
const dropKey = (d: PriceDrop) => `${d.card_id}|${d.drop_date}|${d.to_usd}`
function readSeen() {
  try {
    return new Set<string>(JSON.parse(readStored(DROPS_SEEN_KEY) ?? '[]'))
  } catch {
    return new Set<string>()
  }
}
// The Gen 1 key predates other binders; keep it so the saved page survives the update.
const pageKey = (col: CollectionId) => (col === 'gen1' ? 'gen1-binder:page' : `gen1-binder:page:${col}`)

/** Something to open: a card in a binder (from the drops list), or the drops list (from a notification). */
interface Link {
  col?: CollectionId
  card?: string
  drops?: boolean
}

/** A price-alert notification opens the app at "?drops=1" (scripts/price-alerts.mjs). */
const parseLink = (search: string): Link | null => (new URLSearchParams(search).has('drops') ? { drops: true } : null)

function BinderApp({ backend }: { backend: Backend }) {
  const data = useCollection(backend)
  const [link, setLink] = useState<Link | null>(() => parseLink(location.search))
  const [colId, setColId] = useState<CollectionId>(() => collectionById(readStored(COLLECTION_KEY) ?? '')?.id ?? 'gen1')
  const [dropsSeen, setDropsSeen] = useState(readSeen)
  const [seenBefore] = useState(() => readStored(DROPS_SEEN_BEFORE_KEY) ?? '')

  useEffect(() => writeStored(COLLECTION_KEY, colId), [colId])

  const follow = (l: Link) => {
    if (l.col) setColId(l.col)
    setLink(l)
  }

  useEffect(() => {
    // The app was opened from a notification: the link is handled once, so tidy the address.
    if (location.search) history.replaceState(null, '', location.pathname + location.hash)
    if (backend.kind === 'supabase') void resyncPush()
    // A notification tapped while the app is already open arrives as a message from the service worker.
    const sw = 'serviceWorker' in navigator ? navigator.serviceWorker : null
    const onMessage = (e: MessageEvent<{ type?: string; url?: string }>) => {
      const l = e.data?.type === 'open-link' && e.data.url ? parseLink(new URL(e.data.url).search) : null
      if (l) follow(l)
    }
    sw?.addEventListener('message', onMessage)
    return () => sw?.removeEventListener('message', onMessage)
  }, [backend])

  // Every binder's slots and totals: the switcher shows each one's progress.
  const views = useMemo<CollectionView[]>(
    () =>
      collections.map((col) => {
        const cards = withPrices(col, data.prices)
        const slots = buildSlots(col, cards, data.owns[col.id])
        return { col, slots, stats: computeStats(slots, cards, data.owns[col.id]) }
      }),
    [data.prices, data.owns],
  )

  // Recent drops on cards still missing somewhere: newest first, then the biggest saving. A card that
  // fills an empty pocket in two binders (e.g. a Classic Collection Magikarp) is listed once, for both.
  const drops = useMemo(() => {
    const byCard = new Map<string, PriceDrop>()
    for (const d of data.drops) if (!byCard.has(d.card_id)) byCard.set(d.card_id, d) // newest first
    const items: DropItem[] = []
    for (const drop of byCard.values()) {
      const item: DropItem = { drop, card: null!, cols: [] }
      for (const { col, slots } of views) {
        const slot = slots.find((s) => s.state === 'missing' && s.options.some((c) => c.id === drop.card_id && c.pickable))
        if (!slot) continue
        // The binder on screen first: tapping the row opens the card there.
        if (col.id === colId) item.cols.unshift(col)
        else item.cols.push(col)
        if (!item.card || col.id === colId) item.card = slot.options.find((c) => c.id === drop.card_id)!
      }
      if (item.cols.length) items.push(item)
    }
    const saving = (d: PriceDrop) => d.from_usd - d.to_usd
    items.sort((a, b) => b.drop.drop_date.localeCompare(a.drop.drop_date) || saving(b.drop) - saving(a.drop))
    return { byCard, items, unseen: items.filter((it) => it.drop.drop_date > seenBefore && !dropsSeen.has(dropKey(it.drop))).length }
  }, [data.drops, views, colId, dropsSeen, seenBefore])

  const markDropsSeen = () => {
    if (!drops.unseen) return
    // Only what's listed now, so drops older than the list's four weeks fall out.
    const keys = drops.items.map((it) => dropKey(it.drop))
    setDropsSeen(new Set(keys))
    writeStored(DROPS_SEEN_KEY, JSON.stringify(keys))
  }

  // Remount per binder so page, open sheets and modes start fresh for each.
  return (
    <BinderView
      key={colId}
      views={views}
      colId={colId}
      onSwitch={setColId}
      backend={backend}
      data={data}
      drops={drops}
      onDropsSeen={markDropsSeen}
      link={link}
      onFollow={follow}
      onLinkDone={() => setLink(null)}
    />
  )
}

interface ViewProps {
  views: CollectionView[]
  colId: CollectionId
  onSwitch: (id: CollectionId) => void
  backend: Backend
  data: ReturnType<typeof useCollection>
  drops: { byCard: Map<string, PriceDrop>; items: DropItem[]; unseen: number }
  onDropsSeen: () => void
  /** A pending link for this binder (or for no binder in particular) to open. */
  link: Link | null
  onFollow: (link: Link) => void
  onLinkDone: () => void
}

function BinderView({ views, colId, onSwitch, backend, data, drops, onDropsSeen, link, onFollow, onLinkDone }: ViewProps) {
  const { owns, status, error, dismissError } = data
  const { col, slots, stats } = views.find((v) => v.col.id === colId)!
  const own = owns[colId]

  const [page, setPage] = useState(() => {
    const n = Number(readStored(pageKey(colId)))
    return Number.isInteger(n) && n >= 0 && n < col.pageCount ? n : 0
  })
  const [target, setTarget] = useState({ page, seq: 0, smooth: false })
  const [openSeq, setOpenSeq] = useState<number | null>(null)
  const [jumpOpen, setJumpOpen] = useState(false)
  const [planOpen, setPlanOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [dropsOpen, setDropsOpen] = useState(false)
  const [marking, setMarking] = useState(false)
  const [flashSeq, setFlashSeq] = useState<number | null>(null)

  useEffect(() => writeStored(pageKey(colId), String(page)), [colId, page])

  const goTo = (p: number, smooth = true) => {
    const clamped = Math.max(0, Math.min(col.pageCount - 1, p))
    setPage(clamped)
    setTarget((t) => ({ page: clamped, seq: t.seq + 1, smooth }))
  }

  // Arrow keys page through the binder on the Mac.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (openSeq != null || jumpOpen || planOpen || menuOpen || dropsOpen || (e.target as HTMLElement).closest('input, textarea')) return
      if (e.key === 'ArrowRight') goTo(page + 1)
      if (e.key === 'ArrowLeft') goTo(page - 1)
      if (e.key === 'Escape' && marking) setMarking(false)
      if (e.key === '/') {
        e.preventDefault()
        setJumpOpen(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const jumpTo = (seq: number) => {
    goTo(pageOfSeq(seq), Math.abs(pageOfSeq(seq) - page) <= 2)
    setFlashSeq(seq)
    window.setTimeout(() => setFlashSeq((s) => (s === seq ? null : s)), 1800)
  }

  // Including drops that arrive while the list is open (the Refresh button): they're on screen.
  useEffect(() => {
    if (dropsOpen) onDropsSeen()
  }, [dropsOpen, drops.items]) // eslint-disable-line react-hooks/exhaustive-deps

  // Open what a notification (or the drops list) points at, once this binder is showing.
  useEffect(() => {
    if (!link || (link.col && link.col !== colId)) return
    setPlanOpen(false)
    setJumpOpen(false)
    setMenuOpen(false)
    setMarking(false)
    const slot = link.card ? slots.find((s) => s.options.some((c) => c.id === link.card)) : undefined
    if (slot) {
      jumpTo(slot.entry.seq)
      setOpenSeq(slot.entry.seq)
    }
    setDropsOpen(!!link.drops)
    onLinkDone()
  }, [link]) // eslint-disable-line react-hooks/exhaustive-deps

  /** Quick-mark mode: a one-card pocket toggles; a pocket with a choice of cards opens its sheet. */
  const quickMark = (slot: Slot) => {
    if (slot.options.length !== 1) return setOpenSeq(slot.entry.seq)
    const id = slot.options[0].id
    void data.setOwned(colId, id, !own.owned[id])
  }

  /** Other binders that hold their own copy of a card (cards like 30C Articuno sit in two binders). */
  const elsewhere = (cardId: string) => views.filter((v) => v.col.id !== colId && owns[v.col.id].owned[cardId]).map((v) => v.col.name)

  return (
    <div className="app">
      <ProgressHeader
        collection={col}
        stats={stats}
        status={status}
        localOnly={backend.kind === 'local'}
        marking={marking}
        drops={backend.kind === 'supabase' ? { count: drops.unseen, unseen: drops.unseen > 0 } : null}
        onSwitch={() => setMenuOpen(true)}
        onMark={() => setMarking((m) => !m)}
        onPlan={() => setPlanOpen(true)}
        onSearch={() => setJumpOpen(true)}
        onDrops={() => setDropsOpen(true)}
      />
      {error && (
        <div className="toast" role="alert">
          {error}
          <button className="btn btn-link" onClick={dismissError}>
            Dismiss
          </button>
        </div>
      )}
      <Binder
        collection={col}
        slots={slots}
        page={page}
        target={target}
        flashSeq={flashSeq}
        marking={marking}
        onPageChange={setPage}
        onOpen={setOpenSeq}
        onQuickMark={quickMark}
      />
      {marking && (
        <div className="mark-bar" role="status">
          <span>Tap cards to mark them owned or not.</span>
          <button className="btn btn-link" onClick={() => setMarking(false)}>
            Done
          </button>
        </div>
      )}
      <Pager collection={col} page={page} onGo={(p) => goTo(p)} />
      <DetailSheet
        collection={col}
        slot={openSeq == null ? null : slots[openSeq - 1]}
        own={own}
        elsewhere={elsewhere}
        drops={drops.byCard}
        onClose={() => setOpenSeq(null)}
        onOwned={(id, v) => data.setOwned(colId, id, v)}
        onPaid={(id, v) => data.setPaid(colId, id, v)}
        onPick={(seq, id) => data.setPick(colId, seq, id)}
      />
      <JumpTo open={jumpOpen} collection={col} slots={slots} onClose={() => setJumpOpen(false)} onPick={jumpTo} />
      <Planner open={planOpen} collection={col} slots={slots} onClose={() => setPlanOpen(false)} onSetOwned={(ids, v) => data.setOwnedMany(colId, ids, v)} />
      <PriceDrops
        open={dropsOpen}
        items={drops.items}
        refresh={data.refreshPrices && { at: data.refreshedAt, run: data.refreshPrices }}
        onClose={() => setDropsOpen(false)}
        onPick={(it) => onFollow({ col: it.cols[0].id, card: it.card.id })}
      />
      <CollectionMenu open={menuOpen} views={views} current={colId} onClose={() => setMenuOpen(false)} onPick={onSwitch} />
    </div>
  )
}
