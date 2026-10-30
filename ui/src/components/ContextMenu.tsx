import { Check } from 'lucide-react'
import { Fragment, useEffect, useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { commandRan } from '../focusBack'
import { ariaKey, shown } from '../keys'
import type { Command } from './Palette'

/**
 * A menu at the pointer, as a right-click opens: ↑ and ↓ go through it, ↵ picks, esc or a click elsewhere closes it. With
 * `withKeys`, an item's key, where it has one, shows at its end, as a Mac's menus show them; else `keys` may be what the
 * palette shows beside it, such as a search. A line comes between one group's items and the next's.
 */
export function ContextMenu({ x, y, items, withKeys = false, onClose }: { x: number; y: number; items: Command[]; withKeys?: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const menu = ref.current
    return () => {
      if (menu) fadeAway(menu)
    }
  }, [])
  // Callers pass a new onClose each time they draw, which must not take focus back to the first item.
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
    buttons[(buttons.indexOf(document.activeElement as HTMLButtonElement) + by + buttons.length) % buttons.length]?.focus()
  }
  // Where one item can be on, every item keeps the tick's room, so their names line up.
  const ticks = items.some((item) => item.checked !== undefined)
  const left = Math.min(x, window.innerWidth - 260)
  const top = Math.max(0, Math.min(y, window.innerHeight - items.length * 32 - 24))
  // On the page itself, so no ancestor's transform or animation moves it away from the pointer.
  return createPortal(
    <div
      ref={ref}
      className="context-menu"
      role="menu"
      // Events of a portal still reach the components it was opened from, whose rows a click in the menu must not press.
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => (e.preventDefault(), e.stopPropagation())}
      // It grows out of the pointer, wherever the window's edge put the menu.
      style={{ left, top, transformOrigin: `${x - left}px ${y - top}px` }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose()
        else if (e.key === 'ArrowDown') step(1)
        else if (e.key === 'ArrowUp') step(-1)
        // Other keys are the menu's, not the app's shortcuts; ↵ presses the focused item.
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
            className={item.danger || item.id.endsWith('delete') || item.id === 'person-block' ? 'danger' : undefined}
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
    </div>,
    document.body,
  )
}

/**
 * A closed menu fades where it was, as a Mac's do, the item picked still lit: a copy of it that nothing can reach, gone
 * when it has faded. Not where motion is to be reduced, or where nothing says (the tests).
 */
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
