import { useLayoutEffect, type RefObject } from 'react'

/** Runs `measure` on `box` before it paints, again whenever it resizes, and anew when `deps` change. */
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
