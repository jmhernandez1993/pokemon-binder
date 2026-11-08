import { useEffect, useRef } from 'react'
import { POCKETS_PER_PAGE, pageLabel, type Collection, type Slot } from '../catalog'
import { Pocket } from './Pocket'

interface Props {
  collection: Collection
  slots: Slot[]
  page: number
  /** Changing `seq` scrolls to `page` (used for jump-to, arrows and dots). */
  target: { page: number; seq: number; smooth: boolean }
  flashSeq: number | null
  marking: boolean
  onPageChange: (page: number) => void
  onOpen: (seq: number) => void
  onQuickMark: (slot: Slot) => void
}

export function Binder({ collection, slots, page, target, flashSeq, marking, onPageChange, onOpen, onQuickMark }: Props) {
  const scroller = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = scroller.current
    if (!el) return
    el.scrollTo({ left: target.page * el.clientWidth, behavior: target.smooth ? 'smooth' : 'instant' })
  }, [target])

  // Keep the current page in view when the width changes (rotation, Mac window resize).
  const pageRef = useRef(page)
  useEffect(() => {
    pageRef.current = page
  }, [page])
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    let width = el.clientWidth
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === width) return
      width = el.clientWidth
      el.scrollTo({ left: pageRef.current * width, behavior: 'instant' })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const onScroll = () => {
    const el = scroller.current
    if (!el) return
    const p = Math.round(el.scrollLeft / el.clientWidth)
    if (p !== page && p >= 0 && p < collection.pageCount) onPageChange(p)
  }

  return (
    <div className={`binder${marking ? ' marking' : ''}`} ref={scroller} onScroll={onScroll}>
      {Array.from({ length: collection.pageCount }, (_, i) => {
        const pageSlots = slots.slice(i * POCKETS_PER_PAGE, (i + 1) * POCKETS_PER_PAGE)
        // Only mount images on nearby pages; far pages render empty sleeves until approached.
        const near = Math.abs(i - page) <= 1
        return (
          <section className="page" key={i} aria-label={`Page ${i + 1}, ${pageLabel(collection, i)}`} aria-hidden={i !== page}>
            <div className="grid">
              {pageSlots.map((s) =>
                near ? (
                  <Pocket key={s.entry.seq} slot={s} flash={flashSeq === s.entry.seq} marking={marking} onOpen={onOpen} onQuickMark={onQuickMark} />
                ) : (
                  <div key={s.entry.seq} className="pocket pocket-placeholder">
                    <div className="sleeve" />
                    <div className="pocket-label" />
                  </div>
                ),
              )}
            </div>
          </section>
        )
      })}
    </div>
  )
}
