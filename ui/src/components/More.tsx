import { Ellipsis } from 'lucide-react'
import { useState, type MouseEvent } from 'react'
import { t } from '../i18n'
import { titled, untitled } from '../keys'
import { ContextMenu } from './ContextMenu'
import type { Command } from './Palette'

/**
 * The ⋯ at the end of a row of icons short of room: `of` finds, from it, the buttons the row left out, which its menu
 * holds with their keys, one pressed ticked. A divider in the row is a line in the menu.
 */
export function More({ of, size, className }: { of: (more: HTMLElement) => HTMLButtonElement[]; size: number; className: string }) {
  const [menu, setMenu] = useState<{ x: number; y: number; items: Command[] } | null>(null)
  const open = (e: MouseEvent<HTMLButtonElement>) => {
    const at = e.currentTarget.getBoundingClientRect()
    const groups = new Map<Element | null, string>()
    const items = of(e.currentTarget).map((button, i): Command => {
      const group = button.closest('.group, .actions')
      if (!groups.has(group)) groups.set(group, String(groups.size))
      const pressed = button.getAttribute('aria-pressed')
      return {
        id: `more-${i}`,
        label: button.getAttribute('aria-label')!,
        keys: untitled(button.title),
        group: groups.get(group)!,
        checked: pressed === null ? undefined : pressed === 'true',
        run: () => button.click(),
      }
    })
    // Below the ⋯ in the window's head, above it at the foot of a message.
    const below = at.bottom < window.innerHeight / 2
    setMenu({ x: at.left, y: below ? at.bottom + 4 : at.top - 4 - items.length * 32 - 8, items })
  }
  return (
    <>
      <button className={`icon ${className}`} title={titled(t('More'), undefined)} aria-label={t('More')} aria-haspopup="menu" onClick={open}>
        <Ellipsis size={size} />
      </button>
      {menu && <ContextMenu {...menu} withKeys onClose={() => setMenu(null)} />}
    </>
  )
}

/**
 * A row of icons' ref that keeps it to one line: those marked `spills` it has no room for go, the last first, into the
 * ⋯ (`spilled`), which shows only while it holds some.
 */
export function spilling(row: HTMLElement | null) {
  if (!row || typeof ResizeObserver === 'undefined') return
  const fit = () => {
    const spills = [...row.querySelectorAll<HTMLElement>(':scope > .spills')]
    for (const button of spills) delete button.dataset.spilled
    row.toggleAttribute('data-more', false)
    while (row.scrollWidth > row.clientWidth) {
      const last = spills.findLast((button) => button.dataset.spilled === undefined)
      if (!last) break
      last.dataset.spilled = ''
      row.toggleAttribute('data-more', true)
    }
  }
  fit()
  const resized = new ResizeObserver(fit)
  resized.observe(row)
  const changed = new MutationObserver(fit)
  changed.observe(row, { childList: true })
  return () => (resized.disconnect(), changed.disconnect())
}

/** What `spilling` put in the ⋯ beside `more`. */
export const spilled = (more: HTMLElement) => [...(more.parentElement?.querySelectorAll<HTMLButtonElement>(':scope > [data-spilled]') ?? [])]
