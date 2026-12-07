import { useEffect, type RefObject } from 'react'
import { flushSync } from 'react-dom'

export function resizeAround(box: HTMLElement, content: HTMLElement, x: number, y: number, resize: () => void) {
  const before = content.getBoundingClientRect()
  const across = (x - before.left) / before.width
  const down = (y - before.top) / before.height
  flushSync(resize)
  const after = content.getBoundingClientRect()
  box.scrollLeft += after.left + across * after.width - x
  box.scrollTop += after.top + down * after.height - y
}

export function usePinch(box: RefObject<HTMLElement | null>, pinched: (by: number, x: number, y: number) => void) {
  useEffect(() => {
    const scroller = box.current
    if (!scroller) return
    const pinch = (e: WheelEvent) => {
      if (!e.ctrlKey) return
      e.preventDefault()
      pinched(Math.exp(-e.deltaY / 100), e.clientX, e.clientY)
    }
    scroller.addEventListener('wheel', pinch, { passive: false })
    return () => scroller.removeEventListener('wheel', pinch)
  }, [box, pinched])
}
