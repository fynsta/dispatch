import { Check, Minus } from 'lucide-react'
import { fitRow, More } from './More'
import { t } from '../i18n'
import { titled, useKey } from '../keys'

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

const LEAVING = ['optional', 'dispensable', 'occasional', 'main-label']
const SEARCH_ROOM = 240

export function fitting(top: HTMLElement | null) {
  const overflows = () => {
    const search = top!.querySelector<HTMLElement>(':scope > .search-field, .section-head-search > .search-field')
    return (
      top!.scrollWidth > top!.clientWidth ||
      [...top!.querySelectorAll<HTMLElement>('.actions, .section-head-heading, .section-head-controls')].some((a) => a.scrollWidth > a.clientWidth) ||
      Boolean(search && search.clientWidth < SEARCH_ROOM)
    )
  }
  let crowded = 0
  const crowd = (by: number) => {
    top!.dataset.crowded = String(by)
    top!.toggleAttribute('data-more', leftOut(top!).length > 0)
  }
  return fitRow(top, {
    overflows,
    reset: () => crowd((crowded = 0)),
    hideOne: () => crowded < LEAVING.length && (crowd(++crowded), true),
    watch: { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['disabled'] },
  })
}

function leftOut(top: HTMLElement) {
  const leaving = LEAVING.slice(0, Number(top.dataset.crowded ?? 0)).map((name) => `.${name}`).join(', ')
  if (!leaving) return []
  return [...top.querySelectorAll<HTMLButtonElement>(`:is(${leaving}) button[aria-label], button:is(${leaving})[aria-label]`)].filter(
    (button) => !button.disabled && !button.closest('.segmented'),
  )
}

export const HeadMore = () => <More className="top-more" size={18} of={(more) => leftOut(more.closest<HTMLElement>('.top')!)} />

