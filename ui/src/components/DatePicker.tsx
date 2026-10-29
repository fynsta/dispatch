import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useEffect, useRef, useState, type HTMLAttributes, type KeyboardEvent, type RefObject } from 'react'
import { addDays, dayKey, daysOf, sameDay } from '../calendar/calendar'
import { locale, t } from '../i18n'

const dateOf = (key: string) => new Date(`${key}T00:00:00`)

/** A day, 'YYYY-MM-DD', shown as words and picked from a month: arrows move by a day or a week, Page Up and Down by a month. */
export function DatePicker({ label, value, min, onChange }: { label: string; value: string; min?: string; onChange: (day: string) => void }) {
  const [open, setOpen] = useState(false)
  const [focus, setFocus] = useState(() => dateOf(value))
  const root = useRef<HTMLSpanElement>(null)
  const grid = useRef<HTMLDivElement>(null)
  const day = dateOf(value)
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
  function pick(d: Date) {
    if (!allowed(d)) return
    onChange(dayKey(d))
    setOpen(false)
    root.current?.querySelector('button')?.focus()
  }

  return (
    <span className="date-picker" ref={root}>
      <button type="button" className="date-picker-value" aria-label={label} aria-haspopup="dialog" aria-expanded={open} data-value={value} onClick={toggle}>
        {day.toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}
      </button>
      {open && (
        <MonthGrid
          className="date-picker-month"
          role="dialog"
          aria-label={label}
          chosen={day}
          focus={focus}
          onFocus={setFocus}
          onPick={pick}
          allowed={allowed}
          onEscape={() => (setOpen(false), root.current?.querySelector('button')?.focus())}
          grid={grid}
        />
      )}
    </span>
  )
}

/** A month to pick a day from, with the months before and after: arrows move by a day or a week, Page Up and Down by a month. */
export function MonthGrid({
  chosen,
  focus,
  onFocus,
  onPick,
  allowed = () => true,
  onEscape,
  grid,
  className,
  ...rest
}: {
  /** The day picked, which shows filled. */
  chosen: Date
  /** The day the keys are at, whose month shows. */
  focus: Date
  onFocus: (day: Date) => void
  onPick: (day: Date) => void
  allowed?: (day: Date) => boolean
  onEscape?: () => void
  grid?: RefObject<HTMLDivElement | null>
} & Omit<HTMLAttributes<HTMLDivElement>, 'onFocus'>) {
  function onKeyDown(e: KeyboardEvent) {
    const moves: Record<string, () => Date> = {
      ArrowLeft: () => addDays(focus, -1),
      ArrowRight: () => addDays(focus, 1),
      ArrowUp: () => addDays(focus, -7),
      ArrowDown: () => addDays(focus, 7),
      PageUp: () => month(focus, -1),
      PageDown: () => month(focus, 1),
    }
    if (moves[e.key]) onFocus(moves[e.key]())
    else if (e.key === 'Enter' || e.key === ' ') allowed(focus) && onPick(focus)
    else if (e.key === 'Escape' && onEscape) onEscape()
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  const first = new Date(focus.getFullYear(), focus.getMonth(), 1)
  const days = daysOf('month', first)
  const weekday = new Intl.DateTimeFormat(locale(), { weekday: 'narrow' })
  const today = new Date()
  return (
    <div className={['date-picker-panel', className].filter(Boolean).join(' ')} {...rest} onKeyDown={onKeyDown}>
      <div className="date-picker-head">
        <button type="button" className="icon" aria-label={t('Month before')} onClick={() => onFocus(month(focus, -1))}>
          <ChevronLeft size={15} />
        </button>
        <b>{first.toLocaleDateString(locale(), { month: 'long', year: 'numeric' })}</b>
        <button type="button" className="icon" aria-label={t('Month after')} onClick={() => onFocus(month(focus, 1))}>
          <ChevronRight size={15} />
        </button>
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
            className={['date-picker-day', d.getMonth() !== first.getMonth() && 'date-picker-other', sameDay(d, today) && 'date-picker-today', sameDay(d, chosen) && 'date-picker-chosen'].filter(Boolean).join(' ')}
            onClick={() => allowed(d) && onPick(d)}
          >
            {d.getDate()}
          </button>
        ))}
      </div>
    </div>
  )
}

/** The same day of the month `by` months on, or its last day where that month is shorter. */
function month(d: Date, by: number) {
  const moved = new Date(d.getFullYear(), d.getMonth() + by, 1)
  return new Date(moved.getFullYear(), moved.getMonth(), Math.min(d.getDate(), new Date(moved.getFullYear(), moved.getMonth() + 1, 0).getDate()))
}
