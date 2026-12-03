import { useEffect, useRef, useState } from 'react'
import { imageUrl, usd, type Card, type Collection, type PriceDrop } from '../catalog'
import { disablePush, enablePush, isIOS, pushState, type PushState } from '../push'
import type { RefreshResult } from '../store'

/** A recent drop on a card that's still missing from one or more binders. */
export interface DropItem {
  drop: PriceDrop
  card: Card
  /** Binders with an empty pocket this card fills, the one on screen first. */
  cols: Collection[]
}

interface Props {
  open: boolean
  items: DropItem[]
  /** When prices were last refreshed, and the Refresh button's action; null hides both (no synced prices). */
  refresh: { at: string | null; run: () => Promise<RefreshResult> } | null
  onClose: () => void
  onPick: (item: DropItem) => void
}

// The rule in supabase/functions/_shared/prices.mjs (MIN_DROP, MIN_PRICE). Keep the two in step.
const MIN_DROP_PCT = 15
const MIN_PRICE = 15

const pct = (d: PriceDrop) => Math.round((1 - d.to_usd / d.from_usd) * 100)
// "Magikarp (Classic Collection reprint of PAL 203)" → "Magikarp": the set line already says it.
const shortName = (c: Card) => c.card.replace(/\s*\((?:Classic Collection )?reprint of [^)]*\)$/, '')
/** "Pokemon 151 198 · Gen 1 Binder"; a binder the set name already implies (30th Celebration) isn't repeated. */
const where = (it: DropItem) =>
  [`${it.card.set_name} ${it.card.number}`, ...it.cols.filter((c) => !it.card.set_name.startsWith(c.name)).map((c) => `for ${c.name}`)].join(' · ')
const fmtDate = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

/** "just now", "12 min ago", "today at 3:54 PM", "yesterday at 9:10 AM", "Dec 1 at 3:54 AM". */
function stamp(iso: string) {
  const t = new Date(iso)
  const mins = Math.floor((Date.now() - t.getTime()) / 60_000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins} min ago`
  const time = t.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  if (t.toDateString() === new Date().toDateString()) return `today at ${time}`
  if (t.toDateString() === new Date(Date.now() - 86_400_000).toDateString()) return `yesterday at ${time}`
  return `${t.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} at ${time}`
}

export function PriceDrops({ open, items, refresh, onClose, onPick }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<RefreshResult | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const d = dialog.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])

  const runRefresh = async () => {
    setBusy(true)
    setResult(null)
    setError(null)
    try {
      setResult(await refresh!.run())
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  // What this refresh found among the cards still needed: marked "New" in the list.
  const fresh = new Set(result?.status === 'done' ? (result.drops ?? []).map((d) => d.card_id) : [])
  const found = items.filter((it) => fresh.has(it.card.id)).length
  const since = result?.since ? `the last refresh (${stamp(result.since)})` : 'the last refresh'
  const summary = !result
    ? null
    : result.status === 'recent'
      ? `Prices were refreshed ${stamp(result.at)}, so they're already current.`
      : found
        ? `${found === 1 ? '1 card' : `${found} cards`} you need dropped ${MIN_DROP_PCT}% or more since ${since}. ${found === 1 ? "It's" : "They're"} marked New below.`
        : `No cards you need dropped ${MIN_DROP_PCT}% or more since ${since}.`

  const close = () => {
    setResult(null)
    setError(null)
    onClose()
  }

  return (
    <dialog ref={dialog} className="sheet drops" aria-labelledby="drops-title" onClose={close} onClick={(e) => e.target === dialog.current && dialog.current.close()}>
      <div className="sheet-body">
        <div className="sheet-head">
          <div>
            <h2 id="drops-title">Price drops</h2>
          </div>
          <button className="icon-btn" onClick={() => dialog.current?.close()} aria-label="Close" autoFocus>
            ✕
          </button>
        </div>
        {refresh && (
          <div className="refresh">
            <div className="refresh-row">
              <span className="muted small">{busy ? 'Getting current prices, about 15 seconds…' : refresh.at ? `Prices updated ${stamp(refresh.at)}` : 'Prices update every Monday.'}</span>
              <button className="btn btn-soft" onClick={() => void runRefresh()} disabled={busy}>
                <svg className={busy ? 'spin' : undefined} viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
                  <path d="M20 12a8 8 0 1 1-2.3-5.7M20 4v4.5h-4.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                {busy ? 'Refreshing' : 'Refresh'}
              </button>
            </div>
            {summary && (
              <p className={`refresh-result${found ? ' found' : ''}`} role="alert">
                {summary}
              </p>
            )}
            {error && (
              <p className="small error-text" role="alert">
                {error}
              </p>
            )}
          </div>
        )}
        <p className="muted small drops-rule">
          Cards you still need that dropped {MIN_DROP_PCT}% or more, from {usd(MIN_PRICE, 0)} up: checked every Monday against the week before, and when you
          refresh, against the last refresh.
        </p>

        {open && <Alerts />}

        {items.length === 0 ? (
          <p className="muted drops-empty">No drops on cards you still need in the last four weeks.</p>
        ) : (
          <ul className="drop-list">
            {items.map((it) => (
              <li key={`${it.card.id}|${it.drop.drop_date}`}>
                <button onClick={() => onPick(it)}>
                  <img src={imageUrl(it.card.id, 'sm')} alt="" loading="lazy" />
                  <span className="drop-info">
                    <span className="drop-name">
                      {shortName(it.card)} <span className="tag tag-good">−{pct(it.drop)}%</span>
                      {fresh.has(it.card.id) && <span className="tag tag-accent">New</span>}
                    </span>
                    <span className="muted small">{where(it)}</span>
                  </span>
                  <span className="drop-price">
                    <span className="price">{usd(it.drop.to_usd)}</span>
                    <span className="muted tiny">
                      was {usd(it.drop.from_usd)} · {fmtDate(it.drop.drop_date)}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </dialog>
  )
}

/** The on/off switch for this device, or why there isn't one. */
function Alerts() {
  const [state, setState] = useState<PushState>('checking')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void pushState().then(setState)
  }, [])

  const toggle = async (on: boolean) => {
    setBusy(true)
    setError(null)
    try {
      setState(await (on ? enablePush() : disablePush()))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setState(await pushState())
    } finally {
      setBusy(false)
    }
  }

  if (state === 'checking') return <div className="alert-box" aria-busy="true" />
  if (state === 'unavailable') return null

  let note: string | null = null
  if (state === 'install') note = 'To get these as notifications, add the Binder to your Home Screen (Share → Add to Home Screen), open it from there and turn alerts on.'
  if (state === 'unsupported') note = "This browser can't show notifications from web apps."
  if (state === 'denied')
    note = isIOS()
      ? 'Notifications are off for the Binder. Turn them on in Settings → Notifications → Binder, then come back here.'
      : "Notifications are blocked for this site. Allow them in your browser's site settings, then come back here."

  return (
    <div className="alert-box">
      {note ? (
        <p className="small">{note}</p>
      ) : (
        <>
          <label className="switch">
            <input type="checkbox" checked={state === 'on'} disabled={busy} onChange={(e) => void toggle(e.target.checked)} />
            <span className="switch-track" aria-hidden="true" />
            Notify me on this device
          </label>
          <p className="muted small">{state === 'on' ? "You'll get one notification per weekly refresh that finds new drops." : 'Off: drops only show here.'}</p>
        </>
      )}
      {error && (
        <p className="small error-text" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
