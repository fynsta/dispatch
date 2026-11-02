import { Check, Minus } from 'lucide-react'
import type { MouseEvent, ReactNode } from 'react'
import { More } from '../components/More'
import { t } from '../i18n'
import { titled, useKey } from '../keys'

/** An icon button in the toolbar; the tooltip shows the label and shortcut. */
export function Action({
  icon,
  label,
  keys,
  disabled,
  className,
  onClick,
}: {
  icon: ReactNode
  label: string
  keys?: string
  disabled?: boolean
  className?: string
  onClick: (e: MouseEvent<HTMLButtonElement>) => void
}) {
  return (
    <button className={className ? `icon ${className}` : 'icon'} title={titled(label, keys)} aria-label={label} disabled={disabled} onClick={onClick}>
      {icon}
    </button>
  )
}

/** Checkbox that selects every conversation in the list, or clears the selection when some are selected. */
export function PickAll({ picked, total, onPick, onClear }: { picked: number; total: number; onPick: () => void; onClear: () => void }) {
  const all = total > 0 && picked === total
  const key = useKey()
  return (
    <button
      className="pick-all"
      role="checkbox"
      aria-checked={all ? true : picked ? 'mixed' : false}
      aria-label={t('Select all')}
      title={picked ? titled(t('Clear'), 'Esc') : titled(t('Select all'), key('select-all'))}
      disabled={!total}
      onClick={picked ? onClear : onPick}
    >
      <span className="box">{all ? <Check size={11} strokeWidth={3} /> : picked ? <Minus size={11} strokeWidth={3} /> : null}</span>
    </button>
  )
}

// Button groups the toolbar drops, in order, as room runs short: the reply buttons (which also appear below the
// conversation); then buttons available elsewhere (position, person panel, Commands, Compose's label); then
// occasional ones. Shortcuts, ⌘K and the ⋯ menu still reach all of them.
const LEAVING = ['optional', 'dispensable', 'occasional']
// Minimum width in px kept for the search field before buttons are dropped.
const SEARCH_ROOM = 240

/** Ref callback that fits the toolbar to its width: it sets `data-crowded` to how many LEAVING groups to hide. */
export function fitting(top: HTMLElement | null) {
  if (!top || typeof ResizeObserver === 'undefined') return
  const overflows = () => {
    const search = top.querySelector<HTMLElement>(':scope > .search-field, .section-head-search > .search-field')
    return (
      top.scrollWidth > top.clientWidth ||
      // A truncated section title or its controls count as overflow like the buttons.
      [...top.querySelectorAll<HTMLElement>('.actions, .section-head-heading, .section-head-controls')].some((a) => a.scrollWidth > a.clientWidth) ||
      Boolean(search && search.clientWidth < SEARCH_ROOM)
    )
  }
  // The ⋯ shows only while it holds something, taking the room freed by the hidden buttons.
  const crowd = (crowded: number) => {
    top.dataset.crowded = String(crowded)
    top.toggleAttribute('data-more', leftOut(top).length > 0)
  }
  const fit = () => {
    let crowded = 0
    crowd(0)
    while (crowded < LEAVING.length && overflows()) crowd(++crowded)
  }
  fit()
  const resized = new ResizeObserver(fit)
  resized.observe(top)
  // Buttons appearing or disappearing and the position counter change what fits, just as width changes do.
  const changed = new MutationObserver(fit)
  changed.observe(top, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['disabled'] })
  return () => (resized.disconnect(), changed.disconnect())
}

/** Buttons currently hidden by the toolbar, excluding disabled ones and the segmented view switcher (which has its own menu). */
function leftOut(top: HTMLElement) {
  const leaving = LEAVING.slice(0, Number(top.dataset.crowded ?? 0)).map((name) => `.${name}`).join(', ')
  if (!leaving) return []
  return [...top.querySelectorAll<HTMLButtonElement>(`:is(${leaving}) button[aria-label], button:is(${leaving})[aria-label]`)].filter(
    (button) => !button.disabled && !button.closest('.segmented'),
  )
}

/** The ⋯ menu at the toolbar's end, listing the buttons hidden for lack of room. */
export const HeadMore = () => <More className="top-more" size={18} of={(more) => leftOut(more.closest<HTMLElement>('.top')!)} />

