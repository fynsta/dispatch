import { Check } from 'lucide-react'
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { motionAllowed } from '../appearance'
import { commandRan } from '../focusBack'
import { ariaKey } from '../keys'
import { stepOf, stepped } from '../listKeys'
import { clamp } from '../../../server/numbers.ts'
import { Kbd } from './Kbd'
import type { Command } from './Palette'

/** Where a menu opens: at `x`, `y`, or where it doesn't fit below that, ending at `above` (the top of what opened it). */
export type MenuPlace = { x: number; y: number; above?: number }

/**
 * Context menu at the pointer: ↑ ↓ move, ↵ picks, Esc or a click outside closes. `withKeys` shows each item's key at its
 * end; otherwise `keys` is only what the palette would show. A separator divides groups, and `about` what the menu
 * is about from them, below.
 */
export function ContextMenu({ x, y, above, items, about, withKeys = false, onClose }: MenuPlace & { items: Command[]; about?: ReactNode; withKeys?: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [top, setTop] = useState(y)
  useLayoutEffect(() => {
    const height = ref.current?.offsetHeight ?? 0
    const room = window.innerHeight - 8
    if (y + height <= room) setTop(y)
    else setTop(above !== undefined && above - height >= 8 ? above - height : clamp(room - height, 0, y))
  }, [y, above, items.length, Boolean(about)])
  useLayoutEffect(() => {
    const menu = ref.current
    return () => {
      if (menu) fadeAway(menu)
    }
  }, [])
  // Callers pass a new onClose every render; a ref keeps the effect below from re-running and refocusing the first item.
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    ref.current?.querySelector('button')?.focus()
    const away = (e: Event) => !ref.current?.contains(e.target as Node) && close.current()
    const blur = () => close.current()
    document.addEventListener('mousedown', away)
    window.addEventListener('blur', blur)
    return () => {
      document.removeEventListener('mousedown', away)
      window.removeEventListener('blur', blur)
    }
  }, [])
  const step = (by: number) => {
    const buttons = [...(ref.current?.querySelectorAll('button') ?? [])]
    buttons[stepped(buttons.indexOf(document.activeElement as HTMLButtonElement), by, buttons.length, { wrap: true })]?.focus()
  }
  // If any item is checkable, all reserve room for the tick so names line up.
  const ticks = items.some((item) => item.checked !== undefined)
  const left = Math.min(x, window.innerWidth - 260)
  // Portalled to body so no ancestor's transform or animation displaces it from the pointer.
  return createPortal(
    <div
      ref={ref}
      className="context-menu"
      role="menu"
      // React portal events bubble to the opener's ancestors, whose row handlers must not fire on a menu click.
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => (e.preventDefault(), e.stopPropagation())}
      // The open animation grows from the pointer even when the menu was shifted to fit the window.
      style={{ left, top, transformOrigin: `${x - left}px ${y - top}px` }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose()
        else if (stepOf(e)) step(stepOf(e))
        // Other keys never reach the app's shortcuts; ↵ is left to the focused button.
        else return e.stopPropagation()
        e.preventDefault()
        e.stopPropagation()
      }}
    >
      {items.map((item, i) => (
        <Fragment key={item.id}>
          {i > 0 && item.group !== items[i - 1].group && <hr role="separator" />}
          <button
            role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
            aria-checked={item.checked === undefined ? undefined : item.checked === true}
            className={item.danger ? 'danger' : undefined}
            aria-keyshortcuts={withKeys && item.keys ? ariaKey(item.keys) : undefined}
            onMouseEnter={(e) => e.currentTarget.focus()}
            onClick={(e) => (commandRan(e.currentTarget), onClose(), item.run())}
          >
            {ticks && <span className="context-menu-tick">{item.checked === true && <Check size={13} strokeWidth={3} />}</span>}
            {item.shown ?? item.label}
            {withKeys && item.keys && <Kbd keys={item.keys} />}
          </button>
        </Fragment>
      ))}
      {about && (
        <>
          <hr role="separator" />
          <div className="context-menu-about">{about}</div>
        </>
      )}
    </div>,
    document.body,
  )
}

/**
 * A right-click menu for what is under the pointer: `open` shows `items` there, and keeps the right-click from opening
 * the menu of what holds it as well; with no items it lets the right-click go on. `openAt` shows them at a point (from
 * a mail frame, or a key), with `about` below them. `menu` renders it while open, with each item's key when `withKeys`.
 */
export function useContextMenu({ withKeys = false } = {}) {
  const [at, setAt] = useState<{ x: number; y: number; items: Command[]; about?: ReactNode } | null>(null)
  const openAt = (x: number, y: number, items: Command[], about?: ReactNode) => items.length > 0 && setAt({ x, y, items, about })
  const open = (e: MouseEvent, items: Command[]) => {
    if (!items.length) return
    e.preventDefault()
    e.stopPropagation()
    openAt(e.clientX, e.clientY, items)
  }
  return { open, openAt, menu: at && <ContextMenu {...at} withKeys={withKeys} onClose={() => setAt(null)} /> }
}

/** Where a menu opened from `element` (a button, a row) goes: just below it, or above it where there is no room below. */
export function below(element: Element): MenuPlace {
  const box = element.getBoundingClientRect()
  return { x: box.left, y: box.bottom + 4, above: box.top - 4 }
}

/** Where the menu `e` opens goes: at the pointer for a right-click, else below what was clicked. */
export const menuPlace = (e: MouseEvent): MenuPlace => (e.type === 'contextmenu' ? { x: e.clientX, y: e.clientY } : below(e.currentTarget as Element))

/** Fades out a non-interactive copy of the closed menu, the picked item still lit. */
function fadeAway(menu: HTMLElement) {
  if (!motionAllowed()) return
  const ghost = menu.cloneNode(true) as HTMLElement
  const picked = [...menu.querySelectorAll('button')].indexOf(document.activeElement as HTMLButtonElement)
  ghost.querySelectorAll('button')[picked]?.classList.add('picked')
  ghost.classList.add('leaving')
  ghost.removeAttribute('role')
  ghost.setAttribute('aria-hidden', 'true')
  ghost.inert = true
  document.body.append(ghost)
  setTimeout(() => ghost.remove(), 200)
}
