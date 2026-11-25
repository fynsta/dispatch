import { useLayoutEffect, useRef, useState } from 'react'
import { clamp } from '../../../server/numbers.ts'
import { idsNow, type Entry } from './entries'

export type Selection = ReturnType<typeof useEntries>

/**
 * Which of a list's entries is selected and which are checked, by id, so they stay with their entries as others come,
 * go and move. When the selected one leaves, the one now in its place is selected, and it again if it comes back while
 * that one still is. `unlisted` is an id that stays selected though the list doesn't hold it; `renamed` gives the id
 * an entry has from now on, as a task just made gets the server's.
 */
export function useEntries(entries: Entry[], { unlisted, renamed }: { unlisted?: string; renamed?: Record<string, string> } = {}) {
  const [selectedId, select] = useState<string | null>(null)
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set())
  const anchor = useRef<string | null>(null)
  const lastAt = useRef(0)
  const at = entries.findIndex((e) => e.id === selectedId)
  const index = at >= 0 ? at : clamp(lastAt.current, 0, Math.max(0, entries.length - 1))
  if (at >= 0) lastAt.current = at
  const selected: Entry | undefined = selectedId !== null && selectedId === unlisted ? undefined : entries[index]
  // When the selected entry last left the list and the one in its place was selected; keys that act once wait a moment after.
  const selectedLeftAt = useRef(0)

  const listed = useRef(entries)
  // The entry shown selected when the list last drew, which nothing selected yet is the first.
  const shown = useRef<string | null>(null)
  const left = useRef<{ gone: string; instead: string } | null>(null)
  // Before paint, so no frame shows the selection on the wrong entry.
  useLayoutEffect(() => {
    const before = listed.current
    listed.current = entries
    const idNow = idsNow(before, entries)
    const heir = (id: string) => idNow(id) ?? (renamed?.[id] ? idNow(renamed[id]) : undefined)
    const current = selectedId ?? shown.current
    const back = left.current
    // The entry that left, when the one in its place is still selected, comes back as it is listed again or renamed.
    const was = back && current === back.instead ? back.gone : null
    const again = was !== null && was !== current ? heir(was) : undefined
    if (again) return (left.current = null), select(again)
    if (before === entries && !renamed?.[current ?? '']) return
    setChecked((c) => {
      const next = new Set([...c].flatMap((id) => heir(id) ?? []))
      return next.size === c.size && [...next].every((id) => c.has(id)) ? c : next
    })
    if (!entries.length || (current !== null && (current === unlisted || entries.some((e) => e.id === current)))) return void (current !== selectedId && select(current))
    const following = current === null ? undefined : heir(current)
    if (following) return select(following)
    const instead = entries[index].id
    if (current !== null) (left.current = { gone: current, instead }), (selectedLeftAt.current = Date.now())
    select(instead)
  }, [entries, renamed])
  useLayoutEffect(() => void (shown.current = selectedId === unlisted ? selectedId : (selected?.id ?? null)))

  /** The entries from the last one checked to `id`. */
  function span(id: string) {
    const ends = [entries.findIndex((e) => e.id === anchor.current), entries.findIndex((e) => e.id === id)].sort((a, b) => a - b)
    return ends[0] < 0 ? [id] : entries.slice(ends[0], ends[1] + 1).map((e) => e.id)
  }

  /** Checks `id`, or unchecks it; with `range`, checks every entry from the last one checked to it. */
  function check(id: string, range = false) {
    const ids = range ? span(id) : null
    setChecked((c) => {
      const next = new Set(c)
      if (ids) ids.forEach((i) => next.add(i))
      else if (!next.delete(id)) next.add(id)
      return next
    })
    anchor.current = id
  }

  /** Selects the entry `delta` on, of those `among` takes, staying at the ends; returns it, or undefined past an end. */
  function step(delta: number, among: (entry: Entry) => boolean = () => true) {
    const ahead = delta > 0 ? entries.slice(index + 1) : entries.slice(0, index).toReversed()
    const next = ahead.filter(among)[Math.abs(delta) - 1]
    if (next) select(next.id)
    return next
  }

  /** ⇧J and ⇧K: checks the selected entry and the next one, growing the checked ones as they go. */
  function extend(delta: number) {
    const here = entries[index]
    if (!here) return
    const next = entries[index + delta] ?? here
    setChecked((c) => new Set(c).add(here.id).add(next.id))
    select(next.id)
    anchor.current = next.id
  }

  const checkedEntries = entries.filter((e) => checked.has(e.id))
  return {
    entries,
    selectedId,
    select,
    selected,
    index,
    checked,
    setChecked,
    /** The checked entries in the list's order. */
    checkedEntries,
    /** What an action acts on: the checked entries, else the selected one. */
    actedOn: checkedEntries.length ? checkedEntries : selected ? [selected] : [],
    check,
    step,
    extend,
    checkAll: () => setChecked(new Set(entries.map((e) => e.id))),
    uncheckAll: () => setChecked(new Set()),
    /** Starts again at the top with nothing checked, as for another list. */
    reset() {
      select(null)
      setChecked(new Set())
      lastAt.current = 0
      left.current = null
      shown.current = null
    },
    selectedLeftAt,
  }
}
