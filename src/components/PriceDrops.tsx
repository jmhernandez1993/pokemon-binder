import { useEffect, useRef, useState } from 'react'
import { imageUrl, usd, type Card, type Collection, type PriceDrop } from '../catalog'
import { disablePush, enablePush, isIOS, pushState, type PushState } from '../push'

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
  onClose: () => void
  onPick: (item: DropItem) => void
}

// The rule scripts/price-alerts.mjs applies (MIN_DROP, MIN_PRICE). Keep the two in step.
const MIN_DROP_PCT = 15
const MIN_PRICE = 15

const pct = (d: PriceDrop) => Math.round((1 - d.to_usd / d.from_usd) * 100)
// "Magikarp (Classic Collection reprint of PAL 203)" → "Magikarp": the set line already says it.
const shortName = (c: Card) => c.card.replace(/\s*\((?:Classic Collection )?reprint of [^)]*\)$/, '')
/** "Pokemon 151 198 · Gen 1 Binder"; a binder the set name already implies (30th Celebration) isn't repeated. */
const where = (it: DropItem) =>
  [`${it.card.set_name} ${it.card.number}`, ...it.cols.filter((c) => !it.card.set_name.startsWith(c.name)).map((c) => `for ${c.name}`)].join(' · ')
const fmtDate = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

export function PriceDrops({ open, items, onClose, onPick }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const d = dialog.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])

  return (
    <dialog ref={dialog} className="sheet drops" aria-labelledby="drops-title" onClose={onClose} onClick={(e) => e.target === dialog.current && dialog.current.close()}>
      <div className="sheet-body">
        <div className="sheet-head">
          <div>
            <h2 id="drops-title">Price drops</h2>
          </div>
          <button className="icon-btn" onClick={() => dialog.current?.close()} aria-label="Close" autoFocus>
            ✕
          </button>
        </div>
        <p className="muted small drops-rule">
          Cards you still need that dropped {MIN_DROP_PCT}% or more in a week, from {usd(MIN_PRICE, 0)} up. Checked every Monday when prices refresh.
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
