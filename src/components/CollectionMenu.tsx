import { useEffect, useRef } from 'react'
import { usd, type Collection, type CollectionId, type Slot, type Stats } from '../catalog'

export interface CollectionView {
  col: Collection
  slots: Slot[]
  stats: Stats
}

interface Props {
  open: boolean
  views: CollectionView[]
  current: CollectionId
  onClose: () => void
  onPick: (id: CollectionId) => void
}

/** Switch between binders. Each row shows that binder's progress and what's left to buy. */
export function CollectionMenu({ open, views, current, onClose, onPick }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const d = dialog.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])

  const choose = (id: CollectionId) => {
    dialog.current?.close()
    if (id !== current) onPick(id)
  }

  return (
    <dialog ref={dialog} className="menu" aria-label="Binders" onClose={onClose} onClick={(e) => e.target === dialog.current && dialog.current.close()}>
      <ul>
        {views.map(({ col, stats }) => {
          const pct = stats.slotsWithCard ? Math.round((stats.collected / stats.slotsWithCard) * 100) : 0
          return (
            <li key={col.id}>
              <button onClick={() => choose(col.id)} aria-current={col.id === current} autoFocus={col.id === current}>
                <span className="menu-main">
                  <span className="menu-name">{col.name}</span>
                  <span className="muted small">
                    {stats.collected}/{stats.slotsWithCard} {col.kind === 'set' ? 'cards' : 'slots'} · {pct}% · {usd(stats.costToComplete)} to complete
                  </span>
                </span>
                <span className="menu-check" aria-hidden="true">
                  {col.id === current ? '✓' : ''}
                </span>
              </button>
              <div className="bar" aria-hidden="true">
                <div className="bar-fill" style={{ width: `${pct}%` }} />
              </div>
            </li>
          )
        })}
      </ul>
    </dialog>
  )
}
