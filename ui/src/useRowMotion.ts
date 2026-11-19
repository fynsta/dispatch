import { useLayoutEffect, useRef, type RefObject } from 'react'

const GLIDE: KeyframeAnimationOptions = { duration: 180, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }

/** A row and where it is within the box, which scrolls with it. */
type Placed = { row: HTMLElement; top: number; left: number; width: number }

const moves = () => typeof Element.prototype.animate === 'function' && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/**
 * Rows that leave `box` (the elements in it with a `data-id`) slide away from where they were, in `ghosts`, an empty
 * `.row-ghosts` in the box; rows that stay glide to their new place, and a few that come in fade in. Nothing moves when
 * most of the list is new, as when another folder opens.
 */
export function useRowMotion(box: RefObject<HTMLElement | null>, ghosts: RefObject<HTMLElement | null>, list: unknown) {
  const placed = useRef(new Map<string, Placed>())
  const listed = useRef(list)

  // Measured after every render, as rows open out or the window narrows between changes to the list.
  useLayoutEffect(() => {
    const before = placed.current
    placed.current = box.current ? placesIn(box.current) : new Map()
    if (listed.current === list) return
    listed.current = list
    const now = placed.current
    const kept = [...now.keys()].filter((id) => before.has(id)).length
    if (!box.current || !kept || kept < now.size / 2 || !moves()) return
    const shown = onScreen(box.current)
    for (const [id, { row, top }] of now) {
      const was = before.get(id)
      if (was && was.top !== top && (shown(was.top) || shown(top))) row.animate([{ translate: `0 ${was.top - top}px` }, { translate: 'none' }], GLIDE)
    }
    const arrived = [...now].filter(([id, { top }]) => !before.has(id) && shown(top))
    if (arrived.length <= 5) for (const [, { row }] of arrived) row.animate([{ opacity: 0 }, { opacity: 1 }], GLIDE)
    for (const [id, gone] of before) if (!now.has(id) && shown(gone.top)) slideAway(gone, ghosts.current)
  })
}

function placesIn(box: HTMLElement) {
  const at = box.getBoundingClientRect()
  return new Map(
    [...box.querySelectorAll<HTMLElement>('[data-id]')].map((row) => {
      const { top, left, width } = row.getBoundingClientRect()
      return [row.dataset.id!, { row, top: top - at.top + box.scrollTop, left: left - at.left + box.scrollLeft, width }]
    }),
  )
}

/** Whether a row at `top` within `box` is in the window. */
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
