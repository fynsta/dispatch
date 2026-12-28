import { useLayoutEffect, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { inAnotherDialog } from '../components/Dialog'
import { zoomOf } from '../keys'

const KEY_STEP = 1.25

export function resizeAround(box: HTMLElement, content: HTMLElement, x: number, y: number, resize: () => void) {
  const before = content.getBoundingClientRect()
  const across = (x - before.left) / before.width
  const down = (y - before.top) / before.height
  flushSync(resize)
  const after = content.getBoundingClientRect()
  box.scrollLeft += after.left + across * after.width - x
  box.scrollTop += after.top + down * after.height - y
}

export function useZoom(box: RefObject<HTMLElement | null>, zoomed: (by: number | null, x: number, y: number) => void) {
  useLayoutEffect(() => {
    const scroller = box.current
    if (!scroller) return
    const pinch = (e: WheelEvent) => {
      if (!e.ctrlKey) return
      e.preventDefault()
      zoomed(Math.exp(-e.deltaY / 100), e.clientX, e.clientY)
    }
    const keys = (e: KeyboardEvent) => {
      const step = zoomOf(e)
      if (step === undefined || inAnotherDialog(e.target, scroller)) return
      e.preventDefault()
      const { left, top, width, height } = scroller.getBoundingClientRect()
      zoomed(step ? KEY_STEP ** step : null, left + width / 2, top + height / 2)
    }
    scroller.addEventListener('wheel', pinch, { passive: false })
    window.addEventListener('keydown', keys, true)
    return () => {
      scroller.removeEventListener('wheel', pinch)
      window.removeEventListener('keydown', keys, true)
    }
  }, [box, zoomed])
}
