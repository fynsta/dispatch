import { useEffect, useMemo, useState } from 'react'
import { useNow } from '../useNow'
import { merged, othersOf, ranked, shows, type Found, type Other, type Scope } from './results'
import type { Listing } from '../app/listing'
import type { SearchOrder } from '../../../server/api/settings.js'

/** A row of the results: a conversation of the mail list, by its place there, or another result. */
type Item = { thread: number } | { other: Other }

/**
 * The results of a search as one list: the conversations found, in the mail list's order, with the events, tasks and
 * people found ranked in among them, each kind shown as `scope` says. One row is selected: a conversation is the mail
 * list's own selection, so what acts on conversations acts on it; another result is `other`, and then nothing does.
 */
export function useResults({ list, found, search, order, onOpen }: { list: Listing; found: Found; search: string; order: SearchOrder; onOpen: (other: Other) => void }) {
  const now = useNow()
  const [scope, setScope] = useState<Scope>('all')
  const [otherId, setOtherId] = useState<string | null>(null)
  useEffect(() => {
    setOtherId(null)
    if (!search) setScope('all')
  }, [search])

  const all = useMemo(() => (search ? ranked(othersOf(found), search, order, now) : []), [found, search, order, now])
  const others = useMemo(() => all.filter((o) => shows(scope, o.kind)), [all, scope])
  const mail = shows(scope, 'mail')
  const threads = mail ? list.threads : []
  const slots = useMemo(() => merged(threads, others, search, order, now), [threads, others, search, order, now])
  const items = useMemo(() => slots.flatMap((slot, i): Item[] => [...slot.map((other) => ({ other })), ...(i < threads.length ? [{ thread: i }] : [])]), [slots, threads.length])
  // Without conversations to select, the first other result is.
  const other = others.find((o) => o.id === otherId) ?? (threads.length ? null : (others[0] ?? null))
  const at = items.findIndex((item) => ('other' in item ? item.other === other : !other && item.thread === list.index))

  /** Selects the row `delta` rows on; from one conversation to the next the mail list steps, which loads more as it nears the end. */
  function step(delta: number) {
    const next = items[at + delta]
    if (!next) return void (delta > 0 && mail && !other && list.step(1))
    if ('other' in next) return setOtherId(next.other.id)
    setOtherId(null)
    if (!other && next.thread === list.index + delta) return list.step(delta)
    list.setSelectedId(threads[next.thread].latest.id)
  }

  const counts = { all: list.threads.length + all.length, mail: list.threads.length, ...Object.fromEntries((['calendar', 'tasks', 'people'] as const).map((s) => [s, all.filter((o) => shows(s, o.kind)).length])) } as Record<Scope, number>

  return {
    scope,
    setScope,
    counts,
    /** The results besides mail that come just before each conversation, and last those after them all. */
    slots,
    mail,
    other,
    select: (o: Other | null) => setOtherId(o?.id ?? null),
    /** Selects an event, task or person and opens it in its own section. */
    open: (o: Other) => (setOtherId(o.id), onOpen(o)),
    step,
  }
}
