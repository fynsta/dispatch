import { useEffect, type KeyboardEvent, type RefObject } from 'react'

type ListEnds = { wrap?: boolean; field?: boolean }

export function stepped(index: number, by: number, count: number, { wrap = false, field = false }: ListEnds = {}) {
  const first = field ? -1 : 0
  const next = index + by
  if (next > count - 1) return wrap ? first : count - 1
  if (next < first) return wrap ? count - 1 : first
  return next
}

export const stepOf = (e: Pick<KeyboardEvent, 'key'>) => (e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0)
export const sideStepOf = (e: Pick<KeyboardEvent, 'key'>) => (e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0)

export function stepFocus(elements: Iterable<HTMLElement>, by: number, ends?: ListEnds) {
  const all = [...elements]
  all[stepped(all.indexOf(document.activeElement as HTMLElement), by, all.length, ends)]?.focus()
}

export function useSelectedInView(list: RefObject<HTMLElement | null>, index: unknown) {
  useEffect(() => {
    list.current?.querySelector('[data-selected]')?.scrollIntoView({ block: 'nearest' })
  }, [index])
}

export function useListKeys({ count, index, onIndex, list, ...ends }: { count: number; index: number; onIndex: (index: number) => void; list?: RefObject<HTMLElement | null> } & ListEnds) {
  useSelectedInView(list ?? { current: null }, index)
  return (e: Pick<KeyboardEvent, 'key'>) => {
    const by = stepOf(e)
    if (!by || !count) return false
    onIndex(stepped(index, by, count, ends))
    return true
  }
}
