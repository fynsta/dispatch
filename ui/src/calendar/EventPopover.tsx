import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { classes } from '../classes'
import { placeBeside, type Beside } from '../components/beside'

function placeIn(calendar: HTMLElement, card: HTMLElement): Beside {
  const event = calendar.querySelector('.selected')
  return placeBeside(calendar.getBoundingClientRect(), event?.getBoundingClientRect() ?? null, { width: card.offsetWidth, height: card.offsetHeight })
}

const samePlace = (a: Beside | null, b: Beside) => a?.left === b.left && a.top === b.top && a.side === b.side

const calendarOf = (card: HTMLElement) => card.parentElement!

const KEEPS_IT_OPEN = '.event, .popover, [role="dialog"]'

export function EventPopover({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const card = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState<Beside | null>(null)
  const close = useRef(onClose)
  close.current = onClose
  const placeAgain = () => {
    if (!card.current) return
    const next = placeIn(calendarOf(card.current), card.current)
    setPlace((was) => (samePlace(was, next) ? was : next))
  }
  useLayoutEffect(placeAgain)

  useEffect(() => {
    const shown = card.current!
    const calendar = calendarOf(shown)
    const resized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(placeAgain)
    resized?.observe(calendar)
    resized?.observe(shown)
    calendar.addEventListener('scroll', placeAgain, true)
    const closeOutside = (e: MouseEvent) => {
      const target = e.target as Element
      if (!shown.contains(target) && !target.closest(KEEPS_IT_OPEN)) close.current()
    }
    document.addEventListener('mousedown', closeOutside)
    return () => {
      resized?.disconnect()
      calendar.removeEventListener('scroll', placeAgain, true)
      document.removeEventListener('mousedown', closeOutside)
    }
  }, [])

  return (
    <div ref={card} className={classes('event-popover', place && 'popover')} data-side={place?.side} style={place ? { left: place.left, top: place.top } : { visibility: 'hidden' }}>
      {children}
    </div>
  )
}
