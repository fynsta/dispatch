import { useLayoutEffect, type RefObject } from 'react'

export function useMeasured<E extends HTMLElement>(box: RefObject<E | null>, measure: (box: E) => void, deps: unknown[]) {
  useLayoutEffect(() => {
    const element = box.current
    if (!element) return
    measure(element)
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => measure(element))
    observer.observe(element)
    return () => observer.disconnect()
  }, deps)
}
