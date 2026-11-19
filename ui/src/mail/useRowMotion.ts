import { useLayoutEffect, useRef, type RefObject } from 'react'

const GLIDE: KeyframeAnimationOptions = { duration: 180, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }

type Placed = { row: HTMLElement; top: number }

const moves = () => typeof Element.prototype.animate === 'function' && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/**
 * Rows that leave `rows` (its children with a `data-id`) slide away from where they were, in `ghosts`, rows that stay
 * glide to their new place, and a few that come in fade in. Nothing moves when most of the list is new, as when another
 * folder opens.
 */
export function useRowMotion(rows: RefObject<HTMLElement | null>, ghosts: RefObject<HTMLElement | null>, list: unknown) {
  const placed = useRef(new Map<string, Placed>())
  const listed = useRef(list)

  // Measured after every render, as rows open out or the window narrows between changes to the list.
  useLayoutEffect(() => {
    const before = placed.current
    placed.current = new Map([...(rows.current?.querySelectorAll<HTMLElement>(':scope > [data-id]') ?? [])].map((row) => [row.dataset.id!, { row, top: row.offsetTop }]))
    if (listed.current === list) return
    listed.current = list
    const now = placed.current
    const kept = [...now.keys()].filter((id) => before.has(id)).length
    if (!rows.current || !kept || kept < now.size / 2 || !moves()) return
    const shown = onScreen(rows.current)
    for (const [id, { row, top }] of now) {
      const was = before.get(id)
      if (was && was.top !== top && (shown(was.top) || shown(top))) row.animate([{ translate: `0 ${was.top - top}px` }, { translate: 'none' }], GLIDE)
    }
    const arrived = [...now].filter(([id, { top }]) => !before.has(id) && shown(top))
    if (arrived.length <= 5) for (const [, { row }] of arrived) row.animate([{ opacity: 0 }, { opacity: 1 }], GLIDE)
    for (const [id, gone] of before) if (!now.has(id) && shown(gone.top)) slideAway(gone, ghosts.current)
  })
}

/** Whether a row at `top` within `rows` is in the window. */
function onScreen(rows: HTMLElement) {
  const { top } = rows.getBoundingClientRect()
  return (at: number) => top + at < window.innerHeight && top + at > -100
}

function slideAway({ row, top }: Placed, ghosts: HTMLElement | null) {
  if (!ghosts) return
  const ghost = row.cloneNode(true) as HTMLElement
  ghost.removeAttribute('data-id')
  ghost.style.top = `${top}px`
  ghosts.append(ghost)
  ghost.animate([{ opacity: 1 }, { opacity: 0, translate: '-32px 0' }], GLIDE).onfinish = () => ghost.remove()
}
