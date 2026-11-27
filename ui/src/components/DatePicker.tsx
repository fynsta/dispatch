import { ChevronLeft, ChevronRight } from 'lucide-react'
import { classes } from '../classes'
import { useEffect, useRef, useState, type HTMLAttributes, type KeyboardEvent, type Ref, type RefObject } from 'react'
import { fadesOut } from '../fadesOut'
import { useWeekStart } from '../weekStart'
import { locale, t } from '../i18n'
import { dayText } from '../times'
import { Action } from './Action'
import { addDays, addMonths, dayKey, dayOf, monthWeeks, sameDay } from '../../../server/text/dates.ts'

export function DatePicker({ label, value, min, onChange }: { label: string; value: string; min?: string; onChange: (day: string) => void }) {
  const [open, setOpen] = useState(false)
  const [focus, setFocus] = useState(() => dayOf(value))
  const root = useRef<HTMLSpanElement>(null)
  const grid = useRef<HTMLDivElement>(null)
  const day = dayOf(value)
  const allowed = (d: Date) => !min || dayKey(d) >= min

  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => !root.current?.contains(e.target as Node) && setOpen(false)
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [open])
  useEffect(() => {
    if (open) grid.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus()
  }, [open, focus])

  function toggle() {
    setFocus(day)
    setOpen((o) => !o)
  }
  function close() {
    setOpen(false)
    root.current?.querySelector('button')?.focus()
  }
  function pick(d: Date) {
    onChange(dayKey(d))
    close()
  }

  return (
    <span className="date-picker" ref={root}>
      <button type="button" className="date-picker-value" aria-label={label} aria-haspopup="dialog" aria-expanded={open} data-value={value} onClick={toggle}>
        {dayText(day)}
      </button>
      {open && (
        <MonthGrid
          ref={fadesOut}
          className="date-picker-month popover"
          role="dialog"
          aria-label={label}
          chosen={day}
          focus={focus}
          onFocus={setFocus}
          onPick={pick}
          allowed={allowed}
          onEscape={close}
          grid={grid}
        />
      )}
    </span>
  )
}

export function MonthGrid({
  chosen,
  marked = [],
  focus,
  onFocus,
  onPick,
  allowed = () => true,
  onEscape,
  grid,
  className,
  ref,
  ...rest
}: {
  chosen: Date
  marked?: Date[]
  focus: Date
  onFocus: (day: Date) => void
  onPick: (day: Date) => void
  allowed?: (day: Date) => boolean
  onEscape?: () => void
  grid?: RefObject<HTMLDivElement | null>
  ref?: Ref<HTMLDivElement>
} & Omit<HTMLAttributes<HTMLDivElement>, 'onFocus'>) {
  const choose = (d: Date) => allowed(d) && onPick(d)
  function onKeyDown(e: KeyboardEvent) {
    const moves: Record<string, () => Date> = {
      ArrowLeft: () => addDays(focus, -1),
      ArrowRight: () => addDays(focus, 1),
      ArrowUp: () => addDays(focus, -7),
      ArrowDown: () => addDays(focus, 7),
      PageUp: () => addMonths(focus, -1),
      PageDown: () => addMonths(focus, 1),
    }
    if (moves[e.key]) onFocus(moves[e.key]())
    else if (e.key === 'Enter' || e.key === ' ') choose(focus)
    else if (e.key === 'Escape' && onEscape) onEscape()
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  const first = new Date(focus.getFullYear(), focus.getMonth(), 1)
  const days = monthWeeks(first, useWeekStart())
  const weekday = new Intl.DateTimeFormat(locale(), { weekday: 'narrow' })
  const today = new Date()
  const isMarked = (d: Date) => marked.some((m) => sameDay(m, d))
  return (
    <div ref={ref} className={classes('date-picker-panel', className)} {...rest} onKeyDown={onKeyDown}>
      <div className="date-picker-head">
        <Action icon={<ChevronLeft size={15} />} label={t('Month before')} keys="PageUp" onClick={() => onFocus(addMonths(focus, -1))} />
        <b>{first.toLocaleDateString(locale(), { month: 'long', year: 'numeric' })}</b>
        <Action icon={<ChevronRight size={15} />} label={t('Month after')} keys="PageDown" onClick={() => onFocus(addMonths(focus, 1))} />
      </div>
      <div className="date-picker-grid" role="grid" ref={grid}>
        {days.slice(0, 7).map((d) => (
          <span key={`w${d.getDay()}`} className="date-picker-weekday" aria-hidden>
            {weekday.format(d)}
          </span>
        ))}
        {days.map((d) => (
          <button
            key={dayKey(d)}
            type="button"
            role="gridcell"
            tabIndex={sameDay(d, focus) ? 0 : -1}
            disabled={!allowed(d)}
            aria-selected={sameDay(d, chosen)}
            aria-label={d.toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
            className={classes(
              'date-picker-day',
              d.getMonth() !== first.getMonth() && 'date-picker-other',
              sameDay(d, today) && 'date-picker-today',
              sameDay(d, chosen) && 'date-picker-chosen',
              isMarked(d) && 'date-picker-marked',
              isMarked(d) && !isMarked(addDays(d, -1)) && 'date-picker-marked-first',
              isMarked(d) && !isMarked(addDays(d, 1)) && 'date-picker-marked-last',
            )}
            onClick={() => choose(d)}
          >
            {d.getDate()}
          </button>
        ))}
      </div>
    </div>
  )
}
