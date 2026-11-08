import { useEffect, useMemo, useRef, useState } from 'react'
import type { Collection, Slot } from '../catalog'

interface Props {
  open: boolean
  collection: Collection
  slots: Slot[]
  onClose: () => void
  onPick: (seq: number) => void
}

const normalize = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '') // Nidoran♀ / Flabébé-style accents
    .replace(/[^a-z0-9]/g, '')

/** "#025" → "25", "007" → "7", "CC12" → "cc12": how a pocket number is typed. */
const codeKey = (code: string) => code.replace(/^#/, '').replace(/^0+(?=\d)/, '').toLowerCase()

export function JumpTo({ open, collection, slots, onClose, onPick }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [q, setQ] = useState('')

  useEffect(() => {
    const d = dialog.current
    if (!d) return
    if (open && !d.open) {
      setQ('')
      d.showModal()
    }
    if (!open && d.open) d.close()
  }, [open])

  const results = useMemo(() => {
    const raw = q.trim()
    if (!raw) return []
    if (/^#?\d+$|^cc\d*$/i.test(raw)) {
      const k = codeKey(raw)
      const exact = slots.filter((s) => codeKey(s.entry.code) === k)
      return [...exact, ...slots.filter((s) => !exact.includes(s) && codeKey(s.entry.code).startsWith(k))].slice(0, 12)
    }
    const nq = normalize(raw)
    const starts = slots.filter((s) => normalize(s.entry.name).startsWith(nq))
    const contains = slots.filter((s) => !starts.includes(s) && normalize(s.entry.name).includes(nq))
    return [...starts, ...contains].slice(0, 40)
  }, [q, slots])

  const choose = (dex: number) => {
    onPick(dex)
    dialog.current?.close()
  }

  return (
    <dialog ref={dialog} className="jump" onClose={onClose} onClick={(e) => e.target === dialog.current && dialog.current.close()}>
      <form
        method="dialog"
        onSubmit={(e) => {
          e.preventDefault()
          if (results[0]) choose(results[0].entry.seq)
        }}
      >
        <input
          type="search"
          autoFocus
          placeholder={collection.kind === 'set' ? 'Name or number, e.g. Mew or 151' : 'Name or number, e.g. Pikachu or 25'}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label={collection.kind === 'set' ? 'Jump to a card' : 'Jump to a Pokémon'}
          enterKeyHint="go"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
        />
      </form>
      <ul className="jump-results">
        {results.map((s) => (
          <li key={s.entry.seq}>
            <button onClick={() => choose(s.entry.seq)}>
              <span className="dex">{s.entry.code}</span>
              <span className="name">{s.entry.name}</span>
              <span className={`badge state-${s.state}`}>{s.state === 'collected' ? 'Collected' : s.state === 'missing' ? 'Missing' : 'None yet'}</span>
            </button>
          </li>
        ))}
        {q.trim() && results.length === 0 && <li className="muted jump-empty">No match</li>}
      </ul>
    </dialog>
  )
}
