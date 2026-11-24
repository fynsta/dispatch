import { Ellipsis } from 'lucide-react'
import { useState, type MouseEvent } from 'react'
import { t } from '../i18n'
import { untitled } from '../keys'
import { Action } from './Action'
import { below, ContextMenu, type MenuPlace } from './ContextMenu'
import type { Command } from './Palette'

/**
 * The ⋯ button at the end of an icon row that ran out of room. `of` returns the buttons the row left out; the menu lists
 * them with their keys and ticks pressed ones. A divider in the row becomes a separator.
 */
export function More({ of, size, className }: { of: (more: HTMLElement) => HTMLButtonElement[]; size: number; className: string }) {
  const [menu, setMenu] = useState<(MenuPlace & { items: Command[] }) | null>(null)
  const open = (e: MouseEvent<HTMLButtonElement>) => {
    const groups = new Map<Element | null, string>()
    const items = of(e.currentTarget).map((button, i): Command => {
      const group = button.closest('.group, .actions')
      if (!groups.has(group)) groups.set(group, String(groups.size))
      const pressed = button.getAttribute('aria-pressed')
      return {
        id: `more-${i}`,
        label: button.getAttribute('aria-label')!,
        keys: untitled(button.title)[1],
        group: groups.get(group)!,
        checked: pressed === null ? undefined : pressed === 'true',
        run: () => button.click(),
      }
    })
    setMenu({ ...below(e.currentTarget), items })
  }
  return (
    <>
      <Action className={className} icon={<Ellipsis size={size} />} label={t('More')} aria-haspopup="menu" onClick={open} />
      {menu && <ContextMenu {...menu} withKeys onClose={() => setMenu(null)} />}
    </>
  )
}

/**
 * Keeps a row of buttons fitting as it resizes or `watch`ed changes come: `reset` shows everything, then `hideOne` hides
 * one more while the row `overflows`, until it answers that nothing is left to hide. Returns the ref callback's cleanup.
 */
export function fitRow(
  row: HTMLElement | null,
  { reset, hideOne, overflows, watch = { childList: true } }: { reset: () => void; hideOne: () => boolean; overflows?: () => boolean; watch?: MutationObserverInit },
) {
  if (!row || typeof ResizeObserver === 'undefined') return
  const over = overflows ?? (() => row.scrollWidth > row.clientWidth)
  const fit = () => {
    reset()
    while (over() && hideOne());
  }
  fit()
  const resized = new ResizeObserver(fit)
  resized.observe(row)
  const changed = new MutationObserver(fit)
  changed.observe(row, watch)
  return () => (resized.disconnect(), changed.disconnect())
}

/**
 * Ref callback that keeps an icon row on one line: while it overflows, `.spills` buttons are marked data-spilled, last
 * first, for the ⋯ menu (`spilled`), which shows only while it holds some.
 */
export function spilling(row: HTMLElement | null) {
  const spills = () => [...row!.querySelectorAll<HTMLElement>(':scope > .spills')]
  return fitRow(row, {
    reset: () => {
      for (const button of spills()) delete button.dataset.spilled
      row!.toggleAttribute('data-more', false)
    },
    hideOne: () => {
      const last = spills().findLast((button) => button.dataset.spilled === undefined)
      if (!last) return false
      last.dataset.spilled = ''
      row!.toggleAttribute('data-more', true)
      return true
    },
  })
}

/** The buttons `spilling` moved into the ⋯ next to `more`. */
export const spilled = (more: HTMLElement) => [...(more.parentElement?.querySelectorAll<HTMLButtonElement>(':scope > [data-spilled]') ?? [])]
