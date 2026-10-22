import { Fragment, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { shown } from './keys'
import type { Command } from './Palette'

/**
 * A menu at the pointer, as a right-click opens: ↑ and ↓ go through it, ↵ picks, esc or a click elsewhere closes it. With
 * `withKeys`, an item's key, where it has one, shows at its end, as a Mac's menus show them; else `keys` may be what the
 * palette shows beside it, such as a search. A line comes between one group's items and the next's.
 */
export function ContextMenu({ x, y, items, withKeys = false, onClose }: { x: number; y: number; items: Command[]; withKeys?: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    ref.current?.querySelector('button')?.focus()
    const away = (e: Event) => !ref.current?.contains(e.target as Node) && onClose()
    document.addEventListener('mousedown', away)
    window.addEventListener('blur', onClose)
    return () => {
      document.removeEventListener('mousedown', away)
      window.removeEventListener('blur', onClose)
    }
  }, [onClose])
  const step = (by: number) => {
    const buttons = [...(ref.current?.querySelectorAll('button') ?? [])]
    buttons[(buttons.indexOf(document.activeElement as HTMLButtonElement) + by + buttons.length) % buttons.length]?.focus()
  }
  // On the page itself, so no ancestor's transform or animation moves it away from the pointer.
  return createPortal(
    <div
      ref={ref}
      className="context-menu"
      role="menu"
      // Events of a portal still reach the components it was opened from, whose rows a click in the menu must not press.
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => (e.preventDefault(), e.stopPropagation())}
      style={{ left: Math.min(x, window.innerWidth - 260), top: Math.min(y, window.innerHeight - items.length * 32 - 24) }}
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
            role="menuitem"
            className={item.danger || item.id.endsWith('delete') || item.id === 'person-block' ? 'danger' : undefined}
            aria-keyshortcuts={withKeys ? item.keys : undefined}
            onMouseEnter={(e) => e.currentTarget.focus()}
            onClick={() => (onClose(), item.run())}
          >
            {item.label}
            {withKeys && item.keys && <kbd>{shown(item.keys)}</kbd>}
          </button>
        </Fragment>
      ))}
    </div>,
    document.body,
  )
}
