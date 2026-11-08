import { useEffect, useMemo, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { buildSlots, collectionById, collections, computeStats, pageOfSeq, withPrices, type CollectionId, type Slot } from './catalog'
import { localBackend, supabase, supabaseBackend, type Backend } from './store'
import { useCollection } from './useCollection'
import { ProgressHeader } from './components/ProgressHeader'
import { Binder } from './components/Binder'
import { Pager } from './components/Pager'
import { DetailSheet } from './components/DetailSheet'
import { JumpTo } from './components/JumpTo'
import { Planner } from './components/Planner'
import { CollectionMenu, type CollectionView } from './components/CollectionMenu'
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
// The Gen 1 key predates other binders; keep it so the saved page survives the update.
const pageKey = (col: CollectionId) => (col === 'gen1' ? 'gen1-binder:page' : `gen1-binder:page:${col}`)

function BinderApp({ backend }: { backend: Backend }) {
  const data = useCollection(backend)
  const [colId, setColId] = useState<CollectionId>(() => collectionById(readStored(COLLECTION_KEY) ?? '')?.id ?? 'gen1')

  useEffect(() => writeStored(COLLECTION_KEY, colId), [colId])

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

  // Remount per binder so page, open sheets and modes start fresh for each.
  return <BinderView key={colId} views={views} colId={colId} onSwitch={setColId} backend={backend} data={data} />
}

interface ViewProps {
  views: CollectionView[]
  colId: CollectionId
  onSwitch: (id: CollectionId) => void
  backend: Backend
  data: ReturnType<typeof useCollection>
}

function BinderView({ views, colId, onSwitch, backend, data }: ViewProps) {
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
      if (openSeq != null || jumpOpen || planOpen || menuOpen || (e.target as HTMLElement).closest('input, textarea')) return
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
        onSwitch={() => setMenuOpen(true)}
        onMark={() => setMarking((m) => !m)}
        onPlan={() => setPlanOpen(true)}
        onSearch={() => setJumpOpen(true)}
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
        onClose={() => setOpenSeq(null)}
        onOwned={(id, v) => data.setOwned(colId, id, v)}
        onPaid={(id, v) => data.setPaid(colId, id, v)}
        onPick={(seq, id) => data.setPick(colId, seq, id)}
      />
      <JumpTo open={jumpOpen} collection={col} slots={slots} onClose={() => setJumpOpen(false)} onPick={jumpTo} />
      <Planner open={planOpen} collection={col} slots={slots} onClose={() => setPlanOpen(false)} onSetOwned={(ids, v) => data.setOwnedMany(colId, ids, v)} />
      <CollectionMenu open={menuOpen} views={views} current={colId} onClose={() => setMenuOpen(false)} onPick={onSwitch} />
    </div>
  )
}
