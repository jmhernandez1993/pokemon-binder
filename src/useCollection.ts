import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { collections, seedOwnership, type CollectionId, type Ownership, type PriceDrop, type Prices } from './catalog'
import { readCache, writeCache, type Backend, type Owns, type RefreshResult } from './store'

export type SyncStatus = 'loading' | 'synced' | 'saving' | 'offline' | 'error'

const seedOwns = () => Object.fromEntries(collections.map((c) => [c.id, seedOwnership(c)])) as Owns

/** The user's records for every binder, plus card prices. Writes go to one binder at a time. */
export function useCollection(backend: Backend) {
  const cached = backend.kind === 'supabase' ? readCache() : null
  const [owns, setOwns] = useState<Owns>(cached?.owns ?? seedOwns())
  const [prices, setPrices] = useState<Prices | null>(cached?.prices ?? null)
  const [drops, setDrops] = useState<PriceDrop[]>(cached?.drops ?? [])
  const [refreshedAt, setRefreshedAt] = useState<string | null>(cached?.refreshedAt ?? null)
  const [status, setStatus] = useState<SyncStatus>('loading')
  const [error, setError] = useState<string | null>(null)
  const pending = useRef(0)

  const reload = useCallback(async () => {
    if (pending.current > 0) return // don't clobber optimistic edits mid-save
    try {
      const data = await backend.load()
      setOwns(data.owns)
      setPrices(data.prices)
      setDrops(data.drops)
      setRefreshedAt(data.refreshedAt)
      setStatus('synced')
      setError(null)
    } catch (e) {
      setStatus(navigator.onLine ? 'error' : 'offline')
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [backend])

  useEffect(() => {
    void reload()
    // Pick up edits made on the other device when the app comes back to the foreground.
    const onVisible = () => document.visibilityState === 'visible' && void reload()
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', reload)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', reload)
    }
  }, [reload])

  // Mirror of `owns` so a failed save can roll back to exactly what was on screen before it.
  const ownsRef = useRef(owns)
  useEffect(() => {
    ownsRef.current = owns
  }, [owns])

  useEffect(() => {
    if (backend.kind === 'supabase' && status === 'synced') writeCache({ owns, prices, drops, refreshedAt })
  }, [backend, owns, prices, drops, refreshedAt, status])

  /** Apply locally first, then persist; roll back if the save fails. Resolves to whether it saved. */
  const mutate = useCallback(
    async (col: CollectionId, apply: (o: Ownership) => Ownership, save: () => Promise<void>): Promise<boolean> => {
      const before = ownsRef.current
      const next = { ...before, [col]: apply(before[col]) }
      ownsRef.current = next
      setOwns(next)
      pending.current++
      setStatus('saving')
      try {
        await save()
        setStatus('synced')
        setError(null)
        return true
      } catch (e) {
        // Only undo this binder's change; another binder may have saved in the meantime.
        const rolled = { ...ownsRef.current, [col]: before[col] }
        ownsRef.current = rolled
        setOwns(rolled)
        setStatus('error')
        setError(`Couldn't save: ${e instanceof Error ? e.message : String(e)}`)
        return false
      } finally {
        pending.current--
      }
    },
    [],
  )

  const setOwnedMany = (col: CollectionId, ids: string[], owned: boolean) =>
    mutate(
      col,
      (o) => {
        const next = { ...o.owned }
        for (const id of ids) {
          if (owned) next[id] = true
          else delete next[id]
        }
        return { ...o, owned: next }
      },
      () => (ids.length === 1 ? backend.setOwned(col, ids[0], owned) : backend.setOwnedMany(col, ids, owned)),
    )

  const setOwned = (col: CollectionId, id: string, owned: boolean) => setOwnedMany(col, [id], owned)

  const setPaid = (col: CollectionId, id: string, paid: number | null) =>
    mutate(
      col,
      (o) => {
        const next = { ...o.paid }
        if (paid == null) delete next[id]
        else next[id] = paid
        return { ...o, paid: next }
      },
      () => backend.setPaid(col, id, paid),
    )

  const setPick = (col: CollectionId, seq: number, id: string | null) =>
    mutate(
      col,
      (o) => {
        const next = { ...o.picks }
        if (id) next[seq] = id
        else delete next[seq]
        return { ...o, picks: next }
      },
      () => backend.setPick(col, seq, id),
    )

  /** Fetch current prices now, then load them (and any drops it found). Null when this copy can't. */
  const refreshPrices = useMemo(
    () =>
      backend.refreshPrices
        ? async (): Promise<RefreshResult> => {
            const result = await backend.refreshPrices!()
            await reload()
            return result
          }
        : null,
    [backend, reload],
  )

  return { owns, prices, drops, refreshedAt, refreshPrices, status, error, dismissError: () => setError(null), setOwned, setOwnedMany, setPaid, setPick }
}
