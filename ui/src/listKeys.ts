import { useEffect, type KeyboardEvent, type RefObject } from 'react'

/**
 * How ↑ and ↓ move through a list. Pickers (the palette, `Choose`, People, Ask's sources) stop at the ends; suggestions
 * under a field wrap around. `field` adds −1 as a stop: the field itself, with nothing picked, for lists that start so.
 */
export type ListEnds = { wrap?: boolean; field?: boolean }

/** Where ↑ (`by` −1) or ↓ goes from `index` in a list of `count`. */
export function stepped(index: number, by: number, count: number, { wrap = false, field = false }: ListEnds = {}) {
  const first = field ? -1 : 0
  const next = index + by
  if (next > count - 1) return wrap ? first : count - 1
  if (next < first) return wrap ? count - 1 : first
  return next
}

/** The step ↑ or ↓ asks for, 0 for another key. */
export const stepOf = (e: Pick<KeyboardEvent, 'key'>) => (e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0)

/** Keeps the row picked (`data-selected`) in `list` in view as `index` moves. */
export function useSelectedInView(list: RefObject<HTMLElement | null>, index: unknown) {
  useEffect(() => {
    list.current?.querySelector('[data-selected]')?.scrollIntoView({ block: 'nearest' })
  }, [index])
}

/**
 * ↑ and ↓ through a list of `count` as `ends` says, and its picked row kept in view in `list`: the key handler it
 * returns moves `index` by `onIndex` and says whether it took the key.
 */
export function useListKeys({ count, index, onIndex, list, ...ends }: { count: number; index: number; onIndex: (index: number) => void; list?: RefObject<HTMLElement | null> } & ListEnds) {
  useSelectedInView(list ?? { current: null }, index)
  return (e: Pick<KeyboardEvent, 'key'>) => {
    const by = stepOf(e)
    if (!by || !count) return false
    onIndex(stepped(index, by, count, ends))
    return true
  }
}
