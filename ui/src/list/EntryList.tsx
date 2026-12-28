import { Check } from 'lucide-react'
import { Fragment, useEffect, useRef, type HTMLAttributes, type ReactNode, type RefObject } from 'react'
import { menuPlace, type MenuPlace } from '../components/ContextMenu'
import { t } from '../i18n'
import { commandHeld, titled, useKey } from '../keys'
import { useSelectedInView } from '../listKeys'
import { useRowMotion } from '../useRowMotion'
import type { Entry } from './entries'

export type Between = { key: string; between: ReactNode }

export function EntryList({
  items,
  row,
  selectedId,
  label,
  className,
  multiselectable,
  banner,
  announce,
  more,
  listRef,
  motion = items,
  children,
}: {
  items: (Entry | Between)[]
  row: (entry: Entry) => ReactNode
  selectedId: string | null | undefined
  label: string
  className: string
  multiselectable?: boolean
  banner?: ReactNode
  announce?: string
  more?: { has: boolean; load: () => void }
  listRef?: RefObject<HTMLDivElement | null>
  motion?: unknown
  children?: ReactNode
}) {
  const own = useRef<HTMLDivElement>(null)
  const list = listRef ?? own
  const rows = useRef<HTMLDivElement>(null)
  const ghosts = useRef<HTMLDivElement>(null)
  const end = useRef<HTMLDivElement>(null)
  useSelectedInView(list, selectedId)
  useRowMotion(rows, ghosts, motion)

  // A root margin on the window would stop at its edge, so the root is the scrolling element.
  useEffect(() => {
    if (!end.current || !more?.has) return
    const observer = new IntersectionObserver(([e]) => e.isIntersecting && more.load(), { root: scrollerOf(end.current), rootMargin: '0px 0px 300% 0px' })
    observer.observe(end.current)
    return () => observer.disconnect()
  }, [more?.has, more?.load])

  return (
    <div className={className} ref={list}>
      {banner}
      <div className="rows" ref={rows} role="listbox" aria-label={label} aria-multiselectable={multiselectable || undefined}>
        <div className="row-ghosts" ref={ghosts} aria-hidden />
        {items.map((item) => ('between' in item ? <Fragment key={item.key}>{item.between}</Fragment> : <Fragment key={item.id}>{row(item)}</Fragment>))}
      </div>
      {announce !== undefined && (
        <div className="visually-hidden announce" aria-live="polite" aria-atomic="true">
          {announce}
        </div>
      )}
      {children}
      {more && (
        <div ref={end} className="end">
          {more.has && <span className="spinner" />}
        </div>
      )}
    </div>
  )
}

function scrollerOf(element: Element): Element | null {
  for (let at = element.parentElement; at; at = at.parentElement) if (/auto|scroll/.test(getComputedStyle(at).overflowY)) return at
  return null
}

type RowProps = {
  id: string
  selected: boolean
  checked?: boolean
  selecting?: boolean
  onClick: () => void
  onCheck?: (range: boolean) => void
  onMenu?: (at: MenuPlace) => void
  pick?: { key: string; label?: string }
  children: ReactNode
} & Omit<HTMLAttributes<HTMLDivElement>, 'id' | 'onClick' | 'role'>

export function ListRow({ id, selected, checked = false, selecting, onClick, onCheck, onMenu, pick, children, ...rest }: RowProps) {
  const key = useKey()
  return (
    <div
      data-id={id}
      role="option"
      aria-selected={selected}
      aria-checked={selecting ? checked : undefined}
      data-selected={selected || undefined}
      data-checked={checked || undefined}
      onClick={(e) => (onCheck && (commandHeld(e) || e.shiftKey) ? onCheck(e.shiftKey) : onClick())}
      onContextMenu={onMenu && ((e) => (e.preventDefault(), onMenu(menuPlace(e))))}
      {...rest}
    >
      {pick && onCheck && (
        <button className="pick" title={titled(t('Select'), key(pick.key))} aria-label={pick.label ?? t('Select')} onClick={(e) => (e.stopPropagation(), onCheck(e.shiftKey))}>
          <span className="dot" />
          <span className="box">{checked && <Check size={11} strokeWidth={3} />}</span>
        </button>
      )}
      {children}
    </div>
  )
}
