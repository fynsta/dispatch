import { Check } from 'lucide-react'
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { commandRan } from '../focusBack'
import { ariaKey, shown } from '../keys'
import { stepOf, stepped } from '../listKeys'
import type { Command } from './Palette'

/**
 * Context menu at the pointer: ↑ ↓ move, ↵ picks, Esc or a click outside closes. `withKeys` shows each item's key at its
 * end; otherwise `keys` is only what the palette would show. A separator divides groups, and `about` what the menu
 * is about from them, below.
 */
export function ContextMenu({ x, y, items, about, withKeys = false, onClose }: { x: number; y: number; items: Command[]; about?: ReactNode; withKeys?: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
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
  const top = Math.max(0, Math.min(y, window.innerHeight - items.length * 32 - (about ? 72 : 0) - 24))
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
            {withKeys && item.keys && <kbd>{shown(item.keys)}</kbd>}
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

/** Fades out a non-interactive copy of the closed menu, the picked item still lit. Skipped unless the browser reports no reduced-motion preference (so also in tests). */
function fadeAway(menu: HTMLElement) {
  if (!window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches) return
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
