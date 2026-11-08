import { usd, type Collection, type Stats } from '../catalog'
import type { SyncStatus } from '../useCollection'

interface Props {
  collection: Collection
  stats: Stats
  status: SyncStatus
  localOnly: boolean
  marking: boolean
  /** Price drops on cards still needed; null hides the button (no synced prices on this device). */
  drops: { count: number; unseen: boolean } | null
  onSwitch: () => void
  onMark: () => void
  onPlan: () => void
  onSearch: () => void
  onDrops: () => void
}

const statusText: Record<SyncStatus, string> = {
  loading: 'Loading…',
  synced: 'Synced',
  saving: 'Saving…',
  offline: 'Offline',
  error: 'Sync error',
}

export function ProgressHeader({ collection, stats, status, localOnly, marking, drops, onSwitch, onMark, onPlan, onSearch, onDrops }: Props) {
  const pct = stats.slotsWithCard ? stats.collected / stats.slotsWithCard : 0
  const pctAll = stats.collected / stats.slotsTotal
  const complete = stats.ownedValue + stats.costToComplete
  const isSet = collection.kind === 'set'
  const syncText = localOnly ? 'This device only' : statusText[status]

  return (
    <header className="header">
      <div className="header-top">
        <h1>
          <button className="title-btn" onClick={onSwitch} aria-haspopup="dialog" aria-label={`${collection.name}. Switch binder`}>
            <span className="title-text">{collection.name}</span>
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
              <path d="m6 9 6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </h1>
        {/* Only "something's happening" states take up room; synced (and local) shows just the dot. */}
        <span className={`sync sync-${localOnly ? 'local' : status}`} title={localOnly ? 'Saved on this device only' : syncText}>
          <span className={localOnly || status === 'synced' ? 'visually-hidden' : undefined}>{syncText}</span>
        </span>
        <button className={`icon-btn${marking ? ' active' : ''}`} onClick={onMark} aria-label="Quick mark owned" aria-pressed={marking}>
          <svg viewBox="0 0 24 24" width="21" height="21" aria-hidden="true">
            <rect x="3.5" y="3.5" width="17" height="17" rx="4" fill="none" stroke="currentColor" strokeWidth="2" />
            <path d="m8 12.5 2.8 2.8L16.5 9" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        <button className="icon-btn" onClick={onPlan} aria-label="Budget planner">
          <svg viewBox="0 0 24 24" width="21" height="21" aria-hidden="true">
            <path
              d="M2.5 3.5h2.6l2.3 11a1.5 1.5 0 0 0 1.5 1.2h8.6a1.5 1.5 0 0 0 1.5-1.1L21 7.5H6"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx="9.5" cy="20" r="1.5" fill="currentColor" />
            <circle cx="17.5" cy="20" r="1.5" fill="currentColor" />
          </svg>
        </button>
        {drops && (
          <button
            className="icon-btn has-dot"
            onClick={onDrops}
            aria-label={drops.unseen ? `Price drops, ${drops.count} new` : 'Price drops'}
          >
            <svg viewBox="0 0 24 24" width="21" height="21" aria-hidden="true">
              <path
                d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15zM10 21h4"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            {drops.unseen && <span className="dot" aria-hidden="true" />}
          </button>
        )}
        <button className="icon-btn" onClick={onSearch} aria-label={isSet ? 'Jump to a card' : 'Jump to a Pokémon'}>
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
            <circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" strokeWidth="2" />
            <path d="M15.5 15.5 21 21" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </button>
      </div>

      <div className="progress" aria-label={`${stats.collected} of ${stats.slotsWithCard} ${isSet ? 'cards' : 'slots'} collected`}>
        <div className="progress-text">
          <span>
            <strong>{stats.collected}</strong>/{stats.slotsWithCard} {isSet ? 'cards' : 'slots'} · {Math.round(pct * 100)}%
          </span>
          <span className="muted">{isSet ? `${stats.slotsWithCard - stats.collected} to go` : `${Math.round(pctAll * 100)}% of all 151`}</span>
        </div>
        <div className="bar" role="progressbar" aria-valuemin={0} aria-valuemax={stats.slotsWithCard} aria-valuenow={stats.collected}>
          <div className="bar-fill" style={{ width: `${pct * 100}%` }} />
        </div>
      </div>

      <dl className="tiles">
        <div>
          <dt>Owned value</dt>
          <dd>{usd(stats.ownedValue)}</dd>
        </div>
        <div>
          <dt>To complete</dt>
          <dd>{usd(stats.costToComplete)}</dd>
        </div>
        <div>
          <dt>{isSet ? 'Full set' : 'Full binder'}</dt>
          <dd>{usd(complete)}</dd>
        </div>
      </dl>
      {(stats.paidCount > 0 || stats.unbuyable > 0) && (
        <p className="header-note muted">
          {stats.paidCount > 0 && (
            <>
              Paid {usd(stats.paidTotal)} for {stats.paidCount} card{stats.paidCount === 1 ? '' : 's'}
            </>
          )}
          {stats.paidCount > 0 && stats.unbuyable > 0 && ' · '}
          {stats.unbuyable > 0 && `${stats.unbuyable} missing ${isSet ? 'card' : 'slot'}${stats.unbuyable === 1 ? ' has' : 's have'} ${isSet ? 'no price' : 'no priced English card'}`}
        </p>
      )}
    </header>
  )
}
