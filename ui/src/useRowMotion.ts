import { useLayoutEffect, useRef, type RefObject } from 'react'
import { motionAllowed } from './appearance'

const GLIDE: KeyframeAnimationOptions = { duration: 180, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }

type Placed = { row: HTMLElement; top: number; left: number; width: number }

const moves = () => typeof Element.prototype.animate === 'function' && motionAllowed()

export function fadeIn(row: HTMLElement) {
  if (moves()) row.animate([{ opacity: 0 }, { opacity: 1 }], GLIDE)
}

export function useRowMotion(box: RefObject<HTMLElement | null>, ghosts: RefObject<HTMLElement | null>, list: unknown) {
  const drawn = useRef(list)
  // React runs no hook between rendering and changing the page, so where the rows were is read while rendering
  const before = box.current && drawn.current !== list && moves() ? placesIn(box.current) : null

  useLayoutEffect(() => {
    drawn.current = list
    if (!before || !box.current) return
    const now = placesIn(box.current)
    const kept = [...now.keys()].filter((id) => before.has(id)).length
    if (!kept || kept < now.size / 2) return
    const shown = onScreen(box.current)
    for (const [id, { row, top }] of now) {
      const was = before.get(id)
      if (was && Math.abs(was.top - top) >= 1 && (shown(was.top) || shown(top))) row.animate([{ translate: `0 ${was.top - top + gliding(row).y}px` }, { translate: 'none' }], GLIDE)
    }
    const arrived = [...now].filter(([id, { top }]) => !before.has(id) && shown(top))
    if (arrived.length <= 5) for (const [, { row }] of arrived) fadeIn(row)
    for (const [id, gone] of before) if (!now.has(id) && shown(gone.top)) slideAway(gone, ghosts.current)
  }, [list])
}

function placesIn(box: HTMLElement) {
  const at = box.getBoundingClientRect()
  return new Map(
    [...box.querySelectorAll<HTMLElement>('[data-id]')].map((row) => {
      const { top, left, width } = row.getBoundingClientRect()
      const { x, y } = gliding(row)
      return [row.dataset.id!, { row, top: top - y - at.top + box.scrollTop, left: left - x - at.left + box.scrollLeft, width }]
    }),
  )
}

function gliding(row: HTMLElement) {
  const [x = 0, y = 0] = getComputedStyle(row).translate.split(' ').map(parseFloat).filter((n) => !isNaN(n))
  return { x, y }
}

function onScreen(box: HTMLElement) {
  const top = box.getBoundingClientRect().top - box.scrollTop
  return (at: number) => top + at < window.innerHeight && top + at > -100
}

function slideAway({ row, top, left, width }: Placed, ghosts: HTMLElement | null) {
  if (!ghosts) return
  const ghost = row.cloneNode(true) as HTMLElement
  ghost.removeAttribute('data-id')
  Object.assign(ghost.style, { top: `${top}px`, left: `${left}px`, width: `${width}px` })
  ghosts.append(ghost)
  ghost.animate([{ opacity: 1 }, { opacity: 0, translate: '-32px 0' }], GLIDE).onfinish = () => ghost.remove()
}
