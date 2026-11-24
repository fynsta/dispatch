import { useEffect, useMemo, useState } from 'react'
import { useNow } from '../useNow'
import { mailEntry, ranked, type Entry } from '../list/entries'
import { foundEntries, SCOPES, shows, type SearchFound } from './results'
import type { Listing } from '../app/listing'
import { useView } from '../app/view'
import type { SearchOrder, SearchScope } from '../../../server/api/settings.js'

/**
 * The results of a search as one list of entries, each kind shown as the scope says: the conversations found, which
 * the mail list ranks in the same order, with the events, tasks and people found ranked in among them. The entry
 * selected is a conversation as the mail list selects it, so what acts on conversations acts on it, or one of the
 * others, and then what acts on conversations has none.
 */
export function useResults({ list, found, search, order, onOpen }: { list: Listing; found: SearchFound; search: string; order: SearchOrder; onOpen: (entry: Entry) => void }) {
  const now = useNow()
  const { scope, setScope } = useView()
  const [chosenId, setChosenId] = useState<string | null>(null)
  useEffect(() => setChosenId(null), [search])

  const all = useMemo(() => (search ? [...list.threads.map(mailEntry), ...foundEntries(found)] : []), [list.threads, found, search])
  const entries = useMemo(() => ranked(all.filter((e) => shows(scope, e.kind)), search, order, now), [all, scope, search, order, now])
  const current = list.threads.at(list.index)
  const chosen = entries.find((e) => e.id === chosenId && e.kind !== 'mail')
  // Without a conversation to select, the first entry is.
  const selected = chosen ?? entries.find((e) => (current ? e.id === mailEntry(current).id : e.kind !== 'mail')) ?? entries[0] ?? null
  const at = selected ? entries.indexOf(selected) : -1

  /** Selects the entry `delta` on; from one conversation to the next the mail list steps, which loads more as it nears the end. */
  function step(delta: number) {
    const next = entries[at + delta]
    if (!next) return void (delta > 0 && selected?.kind === 'mail' && list.step(1))
    if (next.kind !== 'mail') return setChosenId(next.id)
    setChosenId(null)
    if (selected?.kind === 'mail' && list.threads[list.index + delta] === next.thread) return list.step(delta)
    list.setSelectedId(next.thread.latest.id)
  }

  const counts = Object.fromEntries(SCOPES.map((s) => [s, all.filter((e) => shows(s, e.kind)).length])) as Record<SearchScope, number>

  return {
    scope,
    setScope,
    counts,
    entries,
    mailShown: shows(scope, 'mail'),
    selected,
    /** The event, task or person selected, if one is. */
    chosen: chosen ?? (selected?.kind === 'mail' ? null : selected),
    deselect: () => setChosenId(null),
    /** Selects an entry; a conversation as the mail list does. */
    select: (entry: Entry) => (entry.kind === 'mail' ? (setChosenId(null), list.setSelectedId(entry.thread.latest.id)) : setChosenId(entry.id)),
    /** Selects an event, task or person and opens it in its own section. */
    open: (entry: Entry) => (setChosenId(entry.id), onOpen(entry)),
    step,
  }
}
