import { Check, Minus } from 'lucide-react'
import type { MouseEvent, ReactNode } from 'react'
import { More } from '../components/More'
import { t } from '../i18n'
import { titled, useKey } from '../keys'

/** A button in the toolbar: an icon, named with its key in the tooltip; `label` comes in the language shown. */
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

/** The box that picks every conversation in the list, or with some picked clears them, as Gmail's does. */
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

// What the toolbar leaves out as room runs short, in turn: the replies, which have their place below the conversation;
// what has a place of its own besides (the position, the person panel, Commands, Compose's word); then what is done
// now and then. Keys, ⌘K and the ⋯ still do them all.
const LEAVING = ['optional', 'dispensable', 'occasional']
// The search field keeps this much before buttons give way to it.
const SEARCH_ROOM = 240

/** The toolbar's ref, which fits it in its width: `data-crowded` on it says how many of LEAVING's groups to leave out. */
export function fitting(top: HTMLElement | null) {
  if (!top || typeof ResizeObserver === 'undefined') return
  const overflows = () => {
    const search = top.querySelector<HTMLElement>(':scope > .search-field, .section-head-search > .search-field')
    return (
      top.scrollWidth > top.clientWidth ||
      // A section's title cut short, or its controls, count as the buttons do.
      [...top.querySelectorAll<HTMLElement>('.actions, .section-head-heading, .section-head-controls')].some((a) => a.scrollWidth > a.clientWidth) ||
      Boolean(search && search.clientWidth < SEARCH_ROOM)
    )
  }
  // The ⋯ shows only while it has something in it, and takes its room as the buttons it holds give theirs up.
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
  // Buttons coming and going, and the position's numbers, change what fits as much as the width does.
  const changed = new MutationObserver(fit)
  changed.observe(top, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['disabled'] })
  return () => (resized.disconnect(), changed.disconnect())
}

/** The buttons the toolbar leaves out now, but those that do nothing now and the views that a menu of their own holds. */
function leftOut(top: HTMLElement) {
  const leaving = LEAVING.slice(0, Number(top.dataset.crowded ?? 0)).map((name) => `.${name}`).join(', ')
  if (!leaving) return []
  return [...top.querySelectorAll<HTMLButtonElement>(`:is(${leaving}) button[aria-label], button:is(${leaving})[aria-label]`)].filter(
    (button) => !button.disabled && !button.closest('.segmented'),
  )
}

/** The ⋯ at the toolbar's end, once it is short of room, with what it left out. */
export const HeadMore = () => <More className="top-more" size={18} of={(more) => leftOut(more.closest<HTMLElement>('.top')!)} />

