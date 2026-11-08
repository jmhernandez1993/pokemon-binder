import { pageLabel, type Collection } from '../catalog'

interface Props {
  collection: Collection
  page: number
  onGo: (page: number) => void
}

export function Pager({ collection, page, onGo }: Props) {
  const pageCount = collection.pageCount
  return (
    <nav className="pager" aria-label="Binder pages">
      <button className="icon-btn" onClick={() => onGo(page - 1)} disabled={page === 0} aria-label="Previous page">
        ‹
      </button>
      <div className="pager-mid">
        <div className="pager-text">
          Page {page + 1} · {pageLabel(collection, page)}
        </div>
        <div className="dots">
          {Array.from({ length: pageCount }, (_, i) => (
            <button key={i} className={`dot${i === page ? ' on' : ''}`} onClick={() => onGo(i)} aria-label={`Page ${i + 1}`} aria-current={i === page} />
          ))}
        </div>
      </div>
      <button className="icon-btn" onClick={() => onGo(page + 1)} disabled={page === pageCount - 1} aria-label="Next page">
        ›
      </button>
    </nav>
  )
}
