import { AlignLeft, CalendarClock, CalendarDays, ChevronLeft, ChevronRight, MapPin, Pencil, Plus, Repeat, Settings2, Trash2, UserRound, Users, Video, X } from 'lucide-react'
import { forwardRef, Fragment, useEffect, type ComponentProps,useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { api, query, type Account, type CalendarEvent, type CalendarInfo, type Task } from '../api'
import { addDays, daysOf, isAllDay, layoutDay, meetingName, minuteOn, minutesOfDay, msOf, onDay, ruleText, sameDay, spanOf, startOfDay, step, titleOf, whenOf, type Mode, type Occurrence } from './calendar'
import { colorOf } from './Calendars'
import { dayDraft, rangeDraft, slotDraft, writableOf, type EventActions, type Pending } from './Events'
import { locale, phrase, t, tn } from '../i18n'
import { ContextMenu } from '../components/ContextMenu'
import { Sash } from '../components/Sash'
import { named } from '../components/Palette'
import { titled, useKey } from '../keys'
import { tasksOnDay } from '../tasks/tasks'
import { DayTasks, type TaskActions, type TaskData } from '../tasks/TasksView'
import { linkify } from '../mail/MessageBody'

// An hour of the grid is this tall, in pixels; the grid opens at the hour before now, or at eight.
const HOUR = 48
const OPENS_AT = 8

const ANSWERS: Record<string, string> = { accepted: phrase('Going'), tentative: phrase('Maybe'), declined: phrase('Not going'), 'needs-action': phrase('Not answered yet') }

// The views' names, by their modes.
const MODES: Record<Mode, string> = { day: phrase('Day'), week: phrase('Week'), month: phrase('Month'), agenda: phrase('Agenda') }

/** The occurrences of the calendars shown in a span, loaded again when `version` says something changed. */
export function useOccurrences(from: Date, to: Date, version: number) {
  const [found, setFound] = useState<Occurrence[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const span = `${from.toISOString()} ${to.toISOString()}`
  useEffect(() => {
    let current = true
    api<Occurrence[]>(`occurrences?${query({ from: from.toISOString(), to: to.toISOString() })}`)
      .then((list) => current && (setFound(list), setError(null)))
      .catch((e) => current && setError(e.message))
    return () => {
      current = false
    }
  }, [span, version])
  return { occurrences: found, error }
}

const eventStyle = (color: string): CSSProperties => ({ '--event': color }) as CSSProperties

// Events move and change length by quarter hours.
const SNAP = 15
const DRAGS_AFTER = 4

/** An event dragged: by its bottom edge to change how long it is, or to move it, or with ⌥ to copy it. */
type Drag = {
  id: string
  resize: boolean
  copy: boolean
  x: number
  y: number
  dx: number
  minutes: number
  days: number
  moved: boolean
  // Let go, it stays where it was dragged to until the calendar has it there (`done`), or goes back if it is not.
  settling?: boolean
  done?: boolean
}
/** Empty time dragged over for a new event, as minutes of the day where it began and where the pointer is. */
type Making = { from: number; to: number; moved: boolean }

const snapped = (minutes: number) => Math.max(0, Math.min(24 * 60, Math.round(minutes / SNAP) * SNAP))
const clockOf = (d: Date) =>
  new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  }).format(d)

/** When an event dragged would be, moved or made longer or shorter as `drag` says. */
function dragged(o: Occurrence, drag: Drag): [Date, Date] {
  const [start, end] = [new Date(msOf(o.start)), new Date(msOf(o.end))]
  if (drag.resize) return [start, new Date(Math.max(end.getTime() + drag.minutes * 60_000, start.getTime() + SNAP * 60_000))]
  const shift = (d: Date) => {
    const moved = addDays(d, drag.days)
    moved.setHours(d.getHours(), d.getMinutes() + drag.minutes, 0, 0)
    return moved
  }
  return [shift(start), shift(end)]
}

/**
 * A day as a column of hours, its events where they happen, the time now across it today, and `proposed` drawn over it.
 * With `onMove`, an event that `movable` allows is dragged to another time, or another day of the week beside it, its
 * bottom edge changes how long it is, and with ⌥ held it is copied there (`onCopy`); the time it would have shows as it
 * goes, and Esc calls the drag off. Dragging over empty time asks `onRange` for a new event then, and double-clicking an
 * empty hour `onSlot`; a right-click on an event `onMenu`.
 */
export function DayColumn({
  day,
  occurrences,
  colors,
  selected,
  proposed,
  onOpen,
  onMove,
  onCopy,
  onSlot,
  onRange,
  onMenu,
  movable,
  pending,
}: {
  day: Date
  occurrences: Occurrence[]
  colors: (o: Occurrence) => string
  selected?: string | null
  proposed?: { start: string; end: string; summary: string } | null
  onOpen: (o: Occurrence) => void
  onMove?: (o: Occurrence, start: Date, end: Date) => Promise<boolean> | void
  onCopy?: (o: Occurrence, start: Date, end: Date) => Promise<boolean> | void
  onSlot?: (at: Date) => void
  onRange?: (start: Date, end: Date) => void
  onMenu?: (o: Occurrence, x: number, y: number) => void
  movable?: (o: Occurrence) => boolean
  pending?: Pending | null
}) {
  const now = new Date()
  const placed = layoutDay(occurrences, day)
  const proposedAt =
    proposed &&
    layoutDay(
      [
        {
          id: 'proposed',
          calendar: '',
          uid: '',
          start: proposed.start,
          end: proposed.end,
          allDay: false,
          summary: proposed.summary,
          location: '',
          status: '',
          busy: true,
          answer: null,
          repeats: false,
          mine: true,
        },
      ],
      day,
    )[0]
  const [drag, setDrag] = useState<Drag | null>(null)
  const [making, setMaking] = useState<Making | null>(null)
  // The events as they were, to know when they have loaded again after a move.
  const shown = useRef(occurrences)
  useEffect(() => {
    shown.current = occurrences
    if (drag?.settling && drag.done) setDrag(null)
  }, [occurrences])
  // A drag ends in a click, which is not to open the event.
  const justDragged = useRef(false)
  const swallowClick = () => {
    // The click that follows letting go comes before this.
    justDragged.current = true
    setTimeout(() => (justDragged.current = false))
  }
  const at = (minutes: number) => {
    const d = startOfDay(day)
    d.setMinutes(minutes)
    return d
  }

  // Esc calls a drag off, before it reaches the calendar's own Esc, which closes the event open.
  useEffect(() => {
    if ((!drag?.moved || drag.settling) && !making?.moved) return
    const cancel = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopImmediatePropagation()
      setDrag(null)
      setMaking(null)
      swallowClick()
    }
    window.addEventListener('keydown', cancel, true)
    return () => window.removeEventListener('keydown', cancel, true)
  }, [drag?.moved, making?.moved])

  const capture = (e: ReactPointerEvent) => {
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // A pointer that is not the Mac's own, as a script's, cannot be captured, and moves over the element anyway.
    }
  }

  function down(e: ReactPointerEvent, o: Occurrence) {
    // An event that cannot be moved can still be copied, with ⌥.
    if (drag?.settling || e.button !== 0 || !onMove || !(movable?.(o) || (e.altKey && onCopy))) return
    e.stopPropagation()
    capture(e)
    setDrag({
      id: o.id,
      resize: (e.target as HTMLElement).classList.contains('event-resize'),
      copy: e.altKey,
      x: e.clientX,
      y: e.clientY,
      dx: 0,
      minutes: 0,
      days: 0,
      moved: false,
    })
  }

  function moveTo(e: ReactPointerEvent) {
    if (!drag || drag.settling) return
    const [dx, dy] = [e.clientX - drag.x, e.clientY - drag.y]
    if (!drag.moved && Math.hypot(dx, dy) < DRAGS_AFTER) return
    const minutes = Math.round(((dy / HOUR) * 60) / SNAP) * SNAP
    // The day under the pointer, in a week; a day alone keeps its day.
    const column = document.elementsFromPoint(e.clientX, e.clientY).find((el) => el.classList.contains('day-column')) as HTMLElement | undefined
    const over = column?.dataset.day ? Math.round((new Date(column.dataset.day).getTime() - startOfDay(day).getTime()) / 86_400_000) : drag.days
    const width = (e.currentTarget.closest('.day-column') as HTMLElement | null)?.clientWidth ?? 0
    setDrag({
      ...drag,
      copy: !drag.resize && e.altKey,
      dx: drag.resize ? 0 : over * width,
      minutes,
      days: drag.resize ? 0 : over,
      moved: true,
    })
  }

  function up(o: Occurrence) {
    if (!drag || drag.settling) return
    const copying = drag.copy && onCopy
    if (!drag.moved || (!drag.minutes && !drag.days) || (!copying && !movable?.(o))) return setDrag(null)
    swallowClick()
    const [start, end] = dragged(o, drag)
    const before = shown.current
    setDrag({ ...drag, settling: true })
    Promise.resolve(copying ? onCopy(o, start, end) : onMove!(o, start, end)).then((ok) => {
      // Not moved, or the calendar already loaded again with it moved.
      if (!ok || shown.current !== before) setDrag(null)
      else setDrag((d) => d && { ...d, done: true })
    })
  }

  // Dragging over empty time: from the quarter hour it began at to the one the pointer is at, either way.
  const minutesAt = (e: ReactPointerEvent) => ((e.clientY - e.currentTarget.getBoundingClientRect().top) / HOUR) * 60
  function makeFrom(e: ReactPointerEvent<HTMLDivElement>) {
    if (!onRange || e.button !== 0 || e.target !== e.currentTarget) return
    capture(e)
    const from = Math.floor(minutesAt(e) / SNAP) * SNAP
    setMaking({ from, to: from + SNAP, moved: false })
  }
  function makeTo(e: ReactPointerEvent<HTMLDivElement>) {
    if (!making) return
    const to = snapped(minutesAt(e))
    if (!making.moved && Math.abs(to - making.from) < SNAP) return
    setMaking({
      ...making,
      to: to === making.from ? making.from + SNAP : to,
      moved: true,
    })
  }
  function made() {
    if (!making) return
    setMaking(null)
    if (!making.moved) return
    const [from, to] = [Math.min(making.from, making.to), Math.max(making.from, making.to)]
    onRange!(at(from), at(Math.max(to, from + SNAP)))
  }
  // What is dragged over, or else the time of a new event in the editor, or just made, until it shows.
  const pendingSpan = (() => {
    if (!pending) return null
    const [from, to] = [minuteOn(day, msOf(pending.start)), minuteOn(day, msOf(pending.end))]
    return to > 0 && from < 24 * 60 ? [from, to] : null
  })()
  const makingSpan = making?.moved ? [Math.min(making.from, making.to), Math.max(making.from, making.to)] : pendingSpan

  function slot(e: React.MouseEvent<HTMLDivElement>) {
    if (!onSlot || e.target !== e.currentTarget) return
    onSlot(at(Math.floor(((e.nativeEvent.offsetY / HOUR) * 60) / 30) * 30))
  }

  return (
    <div
      className={making?.moved ? 'day-column making' : 'day-column'}
      data-day={startOfDay(day).toISOString()}
      style={{ height: 24 * HOUR }}
      onDoubleClick={slot}
      onPointerDown={makeFrom}
      onPointerMove={makeTo}
      onPointerUp={made}
      onPointerCancel={() => setMaking(null)}
    >
      {placed.map(({ occurrence: o, top, height, column, columns }) => {
        const moving = drag?.id === o.id && drag.moved ? drag : null
        const shownHeight = moving?.resize ? Math.max(SNAP, height + moving.minutes) : height
        const box = {
          top: (top / 60) * HOUR,
          left: `${(column / columns) * 100}%`,
          width: `calc(${100 / columns}% - 4px)`,
        }
        const when = moving ? dragged(o, moving) : null
        return (
          <Fragment key={o.id}>
            <button
              className={[
                'event',
                o.id === selected && 'selected',
                o.answer === 'declined' && 'declined',
                o.answer === 'tentative' && 'tentative',
                o.status === 'cancelled' && 'cancelled',
                shownHeight < 30 && 'short',
                moving?.resize && 'dragging',
                moving && !moving.resize && !moving.copy && 'dragged-from',
                onMove && movable?.(o) && 'movable',
              ]
                .filter(Boolean)
                .join(' ')}
              style={{ ...eventStyle(colors(o)), ...box, height: (shownHeight / 60) * HOUR - 2 }}
              title={[o.summary || t('Untitled event'), whenOf(o), o.location].filter(Boolean).join('\n')}
              onPointerDown={(e) => down(e, o)}
              onPointerMove={moveTo}
              onPointerUp={() => up(o)}
              onPointerCancel={() => setDrag(null)}
              onClick={() => (justDragged.current ? (justDragged.current = false) : onOpen(o))}
              onContextMenu={onMenu && ((e) => (e.preventDefault(), onMenu(o, e.clientX, e.clientY)))}
            >
              <span className="event-title">{o.summary || t('Untitled event')}</span>
              {shownHeight >= 45 && <span className="event-when">{when && moving?.resize ? `${clockOf(when[0])} – ${clockOf(when[1])}` : whenOf(o, day)}</span>}
              {onMove && movable?.(o) && <span className="event-resize" aria-hidden />}
            </button>
            {moving && !moving.resize && when && (
              // Where it goes, and when that is, while the event stays where it was until let go.
              <div
                className={moving.copy ? 'event ghost copying' : 'event ghost'}
                aria-hidden
                style={{ ...eventStyle(colors(o)), ...box, height: (height / 60) * HOUR - 2, transform: `translate(${moving.dx}px, ${(moving.minutes / 60) * HOUR}px)` }}
              >
                <span className="event-title">
                  {moving.copy ? '+ ' : ''}
                  {o.summary || t('Untitled event')}
                </span>
                <span className="event-when">
                  {clockOf(when[0])} – {clockOf(when[1])}
                </span>
              </div>
            )}
          </Fragment>
        )
      })}
      {makingSpan && (
        <div
          className="event making-event"
          aria-hidden
          style={{
            top: (makingSpan[0] / 60) * HOUR,
            height: ((makingSpan[1] - makingSpan[0]) / 60) * HOUR - 2,
          }}
        >
          <span className="event-title">{t('New event')}</span>
          <span className="event-when">
            {clockOf(at(makingSpan[0]))} – {clockOf(at(makingSpan[1]))}
          </span>
        </div>
      )}
      {proposedAt && (
        <div className="event proposed" style={{ top: (proposedAt.top / 60) * HOUR, height: (proposedAt.height / 60) * HOUR - 2 }} aria-label={t('Invitation: {summary}', { summary: proposed!.summary })}>
          <span className="event-title">{proposed!.summary || t('Invitation')}</span>
        </div>
      )}
      {sameDay(day, now) && <div className="now-line" style={{ top: (minutesOfDay(now) / 60) * HOUR }} />}
    </div>
  )
}

/** Says, once a new event just made has loaded at its time, that the time drawn for it can go. */
export function useSettled(list: Occurrence[], pending: Pending | null | undefined, onSettled?: () => void) {
  useEffect(() => {
    if (pending?.made && list.some((o) => msOf(o.start) === msOf(pending.start) && msOf(o.end) === msOf(pending.end))) onSettled?.()
  }, [list, pending?.made])
}

/** The hours down the side of the grid. */
export function Hours() {
  const label = new Intl.DateTimeFormat(locale(), { hour: 'numeric' })
  return (
    <div className="hours" style={{ height: 24 * HOUR }}>
      {Array.from({ length: 23 }, (_, h) => (
        <span key={h} style={{ top: (h + 1) * HOUR }}>
          {label.format(new Date(2000, 0, 1, h + 1))}
        </span>
      ))}
    </div>
  )
}

/** Opens the grid near now, or at eight. */
function useOpenAt(ref: React.RefObject<HTMLDivElement | null>, key: string) {
  useLayoutEffect(() => {
    const hour = new Date().getHours()
    // A little above that hour's line, so its label, which is centred on the line, isn't cut off by the header.
    if (ref.current) ref.current.scrollTop = Math.max(0, Math.min(hour - 1, OPENS_AT) * HOUR - HOUR / 4)
  }, [key])
}

/** All-day events above a day's hours. */
function AllDay({
  day,
  occurrences,
  colors,
  selected,
  onOpen,
  onNew,
  extra,
}: {
  day: Date
  occurrences: Occurrence[]
  colors: (o: Occurrence) => string
  selected: string | null
  onOpen: (o: Occurrence) => void
  onNew?: (day: Date) => void
  /** What else the day has above its hours, such as its tasks. */
  extra?: ReactNode
}) {
  return (
    <div className="all-day" onDoubleClick={(e) => e.target === e.currentTarget && onNew?.(day)}>
      {extra}
      {occurrences
        .filter((o) => onDay(o, day) && isAllDay(o, day))
        .map((o) => (
          <button key={o.id} className={['event', 'all-day-event', o.id === selected && 'selected', o.status === 'cancelled' && 'cancelled'].filter(Boolean).join(' ')} style={eventStyle(colors(o))} title={o.summary} onClick={() => onOpen(o)}>
            {o.summary || t('Untitled event')}
          </button>
        ))}
    </div>
  )
}

// A month's day holds as many rows of what is on it as its height has room for, each this tall, under its date.
const MONTH_ROW = 20
const MONTH_DATE = 28
const DRAGGED = 'application/x-dispatch-event'

/**
 * A month as its weeks, the days that begin and end them from the months beside it: on each day what is on it, all-day
 * events and tasks first, as many as fit, and how many more, which open the day as its date does. An event is dragged to
 * another day, at the same time; double-clicking a day makes an event on it.
 */
function MonthGrid({
  days,
  month,
  occurrences,
  colors,
  selected,
  onOpen,
  onShowDay,
  onNew,
  onMove,
  onMenu,
  movable,
  tasks,
  accounts,
}: {
  days: Date[]
  month: number
  occurrences: Occurrence[]
  colors: (o: Occurrence) => string
  selected: string | null
  onOpen: (o: Occurrence) => void
  onShowDay: (day: Date) => void
  onNew?: (day: Date) => void
  onMove: (o: Occurrence, start: Date, end: Date, allDay: boolean) => void
  onMenu: (o: Occurrence, x: number, y: number) => void
  movable: (o: Occurrence) => boolean
  tasks?: CalendarTasks
  accounts: Account[]
}) {
  const grid = useRef<HTMLDivElement>(null)
  const [rows, setRows] = useState(3)
  const [over, setOver] = useState<number | null>(null)
  // The day an event was taken from, which says how many days on it goes.
  const from = useRef<{ id: string; day: Date } | null>(null)
  const weeks = days.length / 7
  useLayoutEffect(() => {
    const element = grid.current
    if (!element) return
    // Before it is laid out it has no height, and keeps the rows it had.
    const fit = () => element.clientHeight && setRows(Math.max(1, Math.floor((element.clientHeight / weeks - MONTH_DATE) / MONTH_ROW)))
    fit()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(fit)
    observer.observe(element)
    return () => observer.disconnect()
  }, [weeks])
  const now = new Date()
  const time = new Intl.DateTimeFormat(locale(), { hour: 'numeric', minute: '2-digit' })

  function drop(day: Date) {
    const taken = from.current
    from.current = null
    setOver(null)
    const o = taken && occurrences.find((x) => x.id === taken.id)
    const by = o ? Math.round((startOfDay(day).getTime() - startOfDay(taken.day).getTime()) / 86_400_000) : 0
    if (!o || !by) return
    const shift = (at: string) => {
      const d = new Date(msOf(at))
      const moved = addDays(d, by)
      moved.setHours(d.getHours(), d.getMinutes(), 0, 0)
      return moved
    }
    onMove(o, shift(o.start), shift(o.end), o.allDay)
  }

  return (
    <div className="month">
      <div className="month-head">
        {days.slice(0, 7).map((day) => (
          <span key={day.getDay()}>{new Intl.DateTimeFormat(locale(), { weekday: 'short' }).format(day)}</span>
        ))}
      </div>
      <div className="month-grid" ref={grid} style={{ gridTemplateRows: `repeat(${weeks}, minmax(0, 1fr))` }}>
        {days.map((day, i) => {
          const events = occurrences.filter((o) => onDay(o, day)).sort((a, b) => Number(isAllDay(b, day)) - Number(isAllDay(a, day)))
          const dayTasks = tasks ? tasksOnDay(tasks.data?.tasks ?? [], day, now).length : 0
          // With more than fit, the last row says how many more.
          const room = Math.max(0, rows - dayTasks)
          const shown = events.length > room ? events.slice(0, Math.max(0, room - 1)) : events
          return (
            <div
              key={day.getTime()}
              className={['month-day', day.getMonth() !== month && 'other', sameDay(day, now) && 'today', over === i && 'over'].filter(Boolean).join(' ')}
              onDoubleClick={(e) => e.target === e.currentTarget && onNew?.(day)}
              onDragOver={(e) => {
                if (!from.current) return
                e.preventDefault()
                e.dataTransfer.dropEffect = 'move'
                setOver(i)
              }}
              onDragLeave={(e) => e.currentTarget === e.target && setOver((o) => (o === i ? null : o))}
              onDrop={(e) => (e.preventDefault(), drop(day))}
            >
              <button className="month-date" aria-label={new Intl.DateTimeFormat(locale(), { weekday: 'long', day: 'numeric', month: 'long' }).format(day)} onClick={() => onShowDay(day)}>
                {day.getDate()}
              </button>
              {tasks && <DayTasks day={day} data={tasks.data} accounts={accounts} actions={tasks.actions} onOpen={tasks.onOpen} />}
              {shown.map((o) => {
                const allDay = isAllDay(o, day)
                return (
                  <button
                    key={o.id}
                    className={['event', 'month-event', allDay ? 'all-day-event' : 'timed', o.id === selected && 'selected', o.answer === 'declined' && 'declined', o.answer === 'tentative' && allDay && 'tentative', o.status === 'cancelled' && 'cancelled']
                      .filter(Boolean)
                      .join(' ')}
                    style={eventStyle(colors(o))}
                    title={[o.summary || t('Untitled event'), whenOf(o, day), o.location].filter(Boolean).join('\n')}
                    draggable={movable(o)}
                    onDragStart={(e) => {
                      from.current = { id: o.id, day }
                      e.dataTransfer.setData(DRAGGED, o.id)
                      e.dataTransfer.effectAllowed = 'move'
                    }}
                    onDragEnd={() => ((from.current = null), setOver(null))}
                    onClick={() => onOpen(o)}
                    onContextMenu={(e) => (e.preventDefault(), onMenu(o, e.clientX, e.clientY))}
                  >
                    {!allDay && <span className="event-when">{time.format(new Date(Math.max(msOf(o.start), startOfDay(day).getTime())))}</span>}
                    <span className="event-title">{o.summary || t('Untitled event')}</span>
                  </button>
                )
              })}
              {shown.length < events.length && (
                <button className="month-more" onClick={() => onShowDay(day)}>
                  {t('{n} more', { n: events.length - shown.length })}
                </button>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

/** One occurrence in full, beside the calendar or in the day panel. */
export function EventDetail({ id, color, version, actions, onClose }: { id: string; color: string; version?: number; actions?: EventActions; onClose: () => void }) {
  const [event, setEvent] = useState<CalendarEvent | null>(null)
  const [error, setError] = useState<string | null>(null)
  const key = useKey()
  useEffect(() => {
    setEvent(null)
    setError(null)
  }, [id])
  useEffect(() => {
    api<CalendarEvent>(`event?${query({ id })}`)
      .then((e) => (setEvent(e), setError(null)))
      .catch((e) => setError(e.message))
  }, [id, version])
  const invited = event && !event.mine && event.answer && event.writable && !event.cancelled
  const at = event && new Date(msOf(event.start))
  const guests = event?.attendees.filter((a) => a.address !== event.organizer?.address) ?? []
  const going = guests.filter((a) => a.status === 'accepted').length
  // The link given on a Join line is the Join button already.
  const notes = (event?.description ?? '')
    .split(/\r?\n/)
    .filter((line) => !(event?.meeting && line.trim() === `Join: ${event.meeting}`))
    .join('\n')
    .trim()
  return (
    <aside className="event-detail" aria-label={t('Event')} style={eventStyle(color)}>
      <div className="event-detail-tools">
        {actions && event?.writable && event.mine && (
          <button className="icon" aria-label={t('Edit')} title={titled(t('Edit'), key('calendar-edit'))} onClick={() => actions.edit(event.id)}>
            <Pencil size={15} />
          </button>
        )}
        {actions && event?.writable && (event.mine || event.cancelled) && (
          <button className="icon" aria-label={t('Delete')} title={titled(t('Delete'), key('calendar-delete'))} onClick={() => actions.remove(event)}>
            <Trash2 size={15} />
          </button>
        )}
        <button className="icon" aria-label={t('Close')} onClick={onClose} title={t('Close  Esc')}>
          <X size={16} />
        </button>
      </div>
      {error && <p className="error">{error}</p>}
      {!event && !error && <span className="spinner" />}
      {event && at && (
        <>
          <header className="event-detail-head">
            {event.cancelled && <p className="event-detail-state">{t('Cancelled')}</p>}
            <h2 className={event.cancelled ? 'cancelled' : undefined}>{event.summary || t('Untitled event')}</h2>
            <p className="event-detail-day">{new Intl.DateTimeFormat(locale(), { weekday: 'long', day: 'numeric', month: 'long' }).format(at)}</p>
            <p className="event-detail-time">
              {whenOf({ start: event.start, end: event.end ?? event.start, allDay: event.allDay }, at)}
              {event.repeats && (
                <span className="event-detail-repeats">
                  <Repeat size={12} /> {event.repeat ? ruleText(event.repeat, at, event.timeZone) : t('Repeats')}
                </span>
              )}
            </p>
            <p className="calendar-name">
              <span className="dot" /> {event.calendarName}
            </p>
          </header>
          {/* Called off, it is no meeting to join but one to remove, at once, as Outlook does. */}
          {actions && event.cancelled && event.writable && (
            <button className="ghost event-remove" onClick={() => actions.remove(event, { now: true })}>
              <Trash2 size={15} /> {t('Remove from calendar')}
            </button>
          )}
          {event.meeting && !event.cancelled && (
            <a className="button join" href={event.meeting} target="_blank" rel="noreferrer">
              <Video size={15} /> {t('Join {meeting}', { meeting: meetingName(event.meeting) })}
            </a>
          )}
          {actions && invited && (
            <div className="event-going">
              <span>{t('Going?')}</span>
              <div className="segmented" role="group" aria-label={t('Going?')}>
                {(
                  [
                    ['accepted', phrase('Yes'), 'calendar-yes'],
                    ['tentative', phrase('Maybe'), 'calendar-maybe'],
                    ['declined', phrase('No'), 'calendar-no'],
                  ] as const
                ).map(([value, label, shortcut]) => (
                  <button key={value} aria-pressed={event.answer === value} title={titled(t(label), key(shortcut))} onClick={() => actions.answer(event, value)}>
                    {t(label)}
                  </button>
                ))}
              </div>
            </div>
          )}
          <dl className="event-facts">
            {event.location && (
              <div>
                <dt aria-label={t('Where')}>
                  <MapPin size={15} />
                </dt>
                <dd>{linkify(event.location)}</dd>
              </div>
            )}
            {event.organizer && (
              <div>
                <dt aria-label={t('Organizer')}>
                  <UserRound size={15} />
                </dt>
                <dd>
                  {event.organizer.name || event.organizer.address}
                  <span className="muted"> · {t('Organizer')}</span>
                </dd>
              </div>
            )}
            {guests.length > 0 && (
              <div>
                <dt aria-label={t('Guests')}>
                  <Users size={15} />
                </dt>
                <dd>
                  <span className="event-guests-count">
                    {tn(guests.length, '{n} guest', '{n} guests')}
                    <span className="muted"> · {t('{n} going', { n: going })}</span>
                  </span>
                  <ul className="attendees">
                    {guests.map((a) => (
                      <li key={a.address} className={`answer-${a.status}`}>
                        <span className="initials" aria-hidden>
                          {initialsOf(a.name || a.address || '?')}
                        </span>
                        <span className="attendee-name">{a.name || a.address}</span>
                        <span className="attendee-answer">{ANSWERS[a.status] ? t(ANSWERS[a.status]) : a.status}</span>
                      </li>
                    ))}
                  </ul>
                </dd>
              </div>
            )}
            {notes && (
              <div>
                <dt aria-label={t('Notes')}>
                  <AlignLeft size={15} />
                </dt>
                <dd className="description">{linkify(notes)}</dd>
              </div>
            )}
          </dl>
        </>
      )}
    </aside>
  )
}

/** Up to two initials of a name, or an address's first letter. */
const initialsOf = (name: string) =>
  (name.includes('@')
    ? name[0]
    : name
        .split(/\s+/)
        .filter(Boolean)
        .map((w) => w[0])
        .slice(0, 2)
        .join('')
  ).toUpperCase()

/**
 * What to do with an event, as a right-click on it offers: open it, edit, duplicate or delete it, join its meeting, and
 * answer it when it is an invitation. What it offers waits for the event, which says whether it is one's own.
 */
export function EventMenu({
  occurrence,
  x,
  y,
  writable,
  actions,
  onOpen,
  onClose,
}: {
  occurrence: Occurrence
  x: number
  y: number
  writable: boolean
  actions: EventActions
  onOpen: (o: Occurrence) => void
  onClose: () => void
}) {
  const [event, setEvent] = useState<CalendarEvent | null>(null)
  useEffect(() => {
    api<CalendarEvent>(`event?${query({ id: occurrence.id })}`)
      .then(setEvent)
      .catch(onClose)
  }, [occurrence.id])
  if (!event) return null
  const items = [
    {
      id: 'event-open',
      label: t('Open'),
      group: 'Event',
      run: () => onOpen(occurrence),
    },
    ...(event.meeting
      ? [
          {
            id: 'event-join',
            ...named('Join {meeting}', { meeting: meetingName(event.meeting) }),
            group: 'Event',
            run: () => void window.open(event.meeting!, '_blank', 'noreferrer'),
          },
        ]
      : []),
    ...(writable && event.mine
      ? [
          {
            id: 'event-edit',
            label: t('Edit…'),
            group: 'Event',
            run: () => actions.edit(event.id),
          },
        ]
      : []),
    {
      id: 'event-duplicate',
      label: t('Duplicate…'),
      group: 'Event',
      run: () => actions.duplicate(event.id),
    },
    ...(writable && !event.mine && event.answer && !event.cancelled
      ? (
          [
            ['accepted', phrase('Going: Yes')],
            ['tentative', phrase('Going: Maybe')],
            ['declined', phrase('Going: No')],
          ] as const
        )
          .filter(([value]) => value !== event.answer)
          .map(([value, label]) => ({
            id: `event-${value}`,
            label: t(label),
            group: 'Event',
            run: () => actions.answer(event, value),
          }))
      : []),
    ...(writable && (event.mine || event.cancelled)
      ? [
          {
            id: 'event-delete',
            label: t('Delete…'),
            group: 'Event',
            run: () => actions.remove(event),
          },
        ]
      : []),
  ]
  return <ContextMenu x={x} y={y} items={items} onClose={onClose} />
}

export type CalendarHandle = {
  /** Runs one of the calendar's shortcuts, by its ID (see keys.ts); returns whether it did anything. */
  act: (id: string) => boolean
  setMode: (mode: Mode) => void
  today: () => void
  /**
   * Shows a day, and opens an event in it, as a reminder or a link asks: by its occurrence's `id`, or by its `uid`, as an
   * invitation in a message knows it, once it is in a calendar.
   */
  show: (day: Date, id?: string, uid?: string) => void
}

/**
 * The calendar: a week, a day, a month or a fortnight's agenda of the calendars shown, the one in the middle of the view's period
 * to move back and ahead from, and the event opened beside it.
 */
/** Tasks as the calendar shows them on their days: all of them, what changes them, and showing one in Tasks. */
export type CalendarTasks = { data: TaskData | null; actions: TaskActions; onOpen: (task: Task) => void }

export const CalendarView = forwardRef<
  CalendarHandle,
  {
    calendars: CalendarInfo[]
    accounts: Account[]
    version: number
    actions: EventActions
    /** A new event's time, drawn until it shows (see useEventActions), which `onSettled` says. */
    pending?: Pending | null
    onSettled?: () => void
    onManage: () => void
    /** Makes a booking link to send, from the times free in it; only with a Dispatch server people book through. */
    onBookingLink?: () => void
    /** The tasks shown on their days, unless Settings leaves them out. */
    tasks?: CalendarTasks
    /** What sizes the event opened beside the calendar by its edge (see `sash` in App). */
    eventSash?: Pick<ComponentProps<typeof Sash>, 'min' | 'max' | 'onSize' | 'onDone'>
  }
>(function CalendarView({ calendars, accounts, version, actions, pending, onSettled, onManage, onBookingLink, tasks, eventSash }, ref) {
  const [mode, setMode] = useState<Mode>(() => {
    try {
      return (localStorage.getItem('calendar-mode') as Mode) || 'week'
    } catch {
      return 'week'
    }
  })
  const [anchor, setAnchorOnly] = useState(() => startOfDay(new Date()))
  // The day of the month the view was put on, which stepping through months comes back to after a short one.
  const began = useRef(anchor.getDate())
  const setAnchor = (to: Date) => {
    began.current = to.getDate()
    setAnchorOnly(to)
  }
  const stepBy = (by: number) => setAnchorOnly((a) => step(mode, a, by, began.current))
  const [selected, setSelected] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [menu, setMenu] = useState<{
    occurrence: Occurrence
    x: number
    y: number
  } | null>(null)
  const days = useMemo(() => daysOf(mode, anchor), [mode, anchor.getTime()])
  const { from, to } = spanOf(days)
  const { occurrences, error } = useOccurrences(from, to, version)
  // An event asked for by its uid (`show`), opened once its day has come: the occurrence on that day, if it repeats.
  const [wanted, setWanted] = useState<{ uid: string; day: number } | null>(null)
  useEffect(() => {
    if (!wanted || !occurrences) return
    const found = occurrences.find((o) => o.uid === wanted.uid && startOfDay(new Date(o.start)).getTime() <= wanted.day && wanted.day < Date.parse(o.end))
    if (found) (setSelected(found.id), setOpen(found.id), setWanted(null))
  }, [occurrences, wanted])
  // One not in any calendar, such as an invitation not answered yet, leaves only its day shown.
  useEffect(() => {
    if (!wanted) return
    const timer = setTimeout(() => setWanted(null), 5000)
    return () => clearTimeout(timer)
  }, [wanted])
  const grid = useRef<HTMLDivElement>(null)
  useOpenAt(grid, mode)

  const byId = useMemo(() => new Map(calendars.map((c) => [c.id, c])), [calendars])
  const colors = (o: Occurrence) => colorOf(byId.get(o.calendar), accounts)
  const list = occurrences ?? []
  const writable = new Set(writableOf(calendars).map((c) => c.id))
  // Only its organizer changes an event, as in Google and Outlook; an invitation is answered, or copied with ⌥.
  const movable = (o: Occurrence) => writable.has(o.calendar) && o.mine && o.status !== 'cancelled'
  const chosen = list.find((o) => o.id === (open ?? selected))
  useSettled(list, pending, onSettled)

  function changeMode(next: Mode) {
    setMode(next)
    try {
      localStorage.setItem('calendar-mode', next)
    } catch {
      // Remembering the view is a convenience only.
    }
  }

  // J and K go from event to event, in the order they happen, from the first that has not ended.
  function move(by: number) {
    if (!list.length) return
    const at = list.findIndex((o) => o.id === selected)
    const next =
      at < 0
        ? Math.max(
            0,
            list.findIndex((o) => msOf(o.end) > Date.now()),
          )
        : Math.min(list.length - 1, Math.max(0, at + by))
    setSelected(list[next].id)
    if (open) setOpen(list[next].id)
    requestAnimationFrame(() => document.querySelector('.calendar .selected')?.scrollIntoView({ block: 'nearest' }))
  }

  useImperativeHandle(ref, () => ({
    act(id) {
      switch (id) {
        case 'calendar-back':
          stepBy(-1)
          return true
        case 'calendar-ahead':
          stepBy(1)
          return true
        case 'calendar-today':
          setAnchor(startOfDay(new Date()))
          return true
        case 'calendar-next':
          move(1)
          return true
        case 'calendar-previous':
          move(-1)
          return true
        case 'calendar-open':
          if (selected) setOpen(selected)
          return Boolean(selected)
        case 'calendar-close':
          if (!open) return false
          setOpen(null)
          return true
        case 'calendar-day':
        case 'calendar-week':
        case 'calendar-month':
        case 'calendar-agenda':
          changeMode(id.slice('calendar-'.length) as Mode)
          return true
        case 'calendar-new':
          actions.create()
          return true
        case 'calendar-edit':
          if (chosen) actions.edit(chosen.id)
          return Boolean(chosen)
        case 'calendar-delete':
          if (chosen) actions.remove(chosen)
          return Boolean(chosen)
        case 'calendar-duplicate':
          if (chosen) actions.duplicate(chosen.id)
          return Boolean(chosen)
        case 'calendar-yes':
        case 'calendar-maybe':
        case 'calendar-no':
          // Only an invitation is answered.
          if (!chosen?.answer) return false
          actions.answer(chosen, id === 'calendar-yes' ? 'accepted' : id === 'calendar-maybe' ? 'tentative' : 'declined')
          return true
        default:
          return false
      }
    },
    setMode: changeMode,
    today: () => setAnchor(startOfDay(new Date())),
    show: (day, id, uid) => {
      setAnchor(startOfDay(day))
      if (id) (setSelected(id), setOpen(id))
      else if (uid) setWanted({ uid, day: startOfDay(day).getTime() })
    },
  }))

  const key = useKey()
  const openOne = (o: Occurrence) => (setSelected(o.id), setOpen(o.id))
  const opened = open ? list.find((o) => o.id === open) : null
  const shown = calendars.filter((c) => !c.hidden)

  return (
    <div className="calendar">
      <div className="calendar-head">
        <h1>{titleOf(mode, days)}</h1>
        <div className="calendar-nav">
          <button className="icon" title={titled(t('Back'), key('calendar-back'))} aria-label={t('Back')} onClick={() => stepBy(-1)}>
            <ChevronLeft size={16} />
          </button>
          <button className="ghost" title={titled(t('Today'), key('calendar-today'))} onClick={() => setAnchor(startOfDay(new Date()))}>
            {t('Today')}
          </button>
          <button className="icon" title={titled(t('Ahead'), key('calendar-ahead'))} aria-label={t('Ahead')} onClick={() => stepBy(1)}>
            <ChevronRight size={16} />
          </button>
        </div>
        <div className="segmented" role="group" aria-label={t('View')}>
          {(['day', 'week', 'month', 'agenda'] as Mode[]).map((m) => (
            <button key={m} aria-pressed={mode === m} title={titled(t(MODES[m]), key(`calendar-${m}`))} onClick={() => changeMode(m)}>
              {t(MODES[m])}
            </button>
          ))}
        </div>
        <button className="icon" title={titled(t('New event'), key('calendar-new'))} aria-label={t('New event')} onClick={() => actions.create()}>
          <Plus size={16} />
        </button>
        {onBookingLink && (
          <button className="icon" title={t('Get a booking link')} aria-label={t('Get a booking link')} onClick={onBookingLink}>
            <CalendarClock size={16} />
          </button>
        )}
        <button className="icon" title={t('Manage calendars')} aria-label={t('Manage calendars')} onClick={onManage}>
          <Settings2 size={16} />
        </button>
      </div>
      {error && <p className="error">{error}</p>}
      {!calendars.length ? (
        <div className="calendar-empty">
          <CalendarDays size={28} />
          <p>{t('No calendars yet.')}</p>
          <p className="muted small">{t('Show an IMAP account’s calendars, or subscribe to one by its address.')}</p>
          <button className="ghost" onClick={onManage}>
            {t('Set up calendars')}
          </button>
        </div>
      ) : (
        <div className="calendar-body">
          {mode === 'month' ? (
            <MonthGrid
              days={days}
              month={anchor.getMonth()}
              occurrences={list}
              colors={colors}
              selected={selected}
              onOpen={openOne}
              onShowDay={(day) => (setAnchor(startOfDay(day)), changeMode('day'))}
              onNew={writable.size ? (day) => actions.create(dayDraft(day), true) : undefined}
              onMove={(o, start, end, allDay) => void actions.move(o, start, end, allDay)}
              onMenu={(o, x, y) => (setSelected(o.id), setMenu({ occurrence: o, x, y }))}
              movable={movable}
              tasks={tasks}
              accounts={accounts}
            />
          ) : mode === 'agenda' ? (
            <div className="agenda" role="list">
              {days.map((day) => {
                const events = list.filter((o) => onDay(o, day))
                return (
                  <section key={day.getTime()} className={sameDay(day, new Date()) ? 'agenda-day today' : 'agenda-day'}>
                    <h3>{new Intl.DateTimeFormat(locale(), { weekday: 'long', day: 'numeric', month: 'long' }).format(day)}</h3>
                    {tasks && (
                      <div className="agenda-tasks">
                        <DayTasks day={day} data={tasks.data} accounts={accounts} actions={tasks.actions} onOpen={tasks.onOpen} />
                      </div>
                    )}
                    {events.length === 0 && !(tasks && tasksOnDay(tasks.data?.tasks ?? [], day).length) && <p className="muted small">{t('Nothing')}</p>}
                    {events.map((o) => (
                      <button
                        key={o.id}
                        role="listitem"
                        className={['agenda-row', o.id === selected && 'selected', o.answer === 'declined' && 'declined', o.status === 'cancelled' && 'cancelled'].filter(Boolean).join(' ')}
                        style={eventStyle(colors(o))}
                        onClick={() => openOne(o)}
                        onContextMenu={(e) => (e.preventDefault(), setSelected(o.id), setMenu({ occurrence: o, x: e.clientX, y: e.clientY }))}
                      >
                        <span className="dot" />
                        <span className="agenda-when">{isAllDay(o, day) ? t('All day') : whenOf(o, day)}</span>
                        <span className="agenda-what">{o.summary || t('Untitled event')}</span>
                        {o.location && <span className="muted agenda-where">{o.location}</span>}
                      </button>
                    ))}
                  </section>
                )
              })}
            </div>
          ) : (
            <div className={`week days-${days.length}`}>
              <div className="week-head">
                <span className="gutter" />
                {days.map((day) => (
                  <div key={day.getTime()} className={sameDay(day, new Date()) ? 'week-day today' : 'week-day'}>
                    <span className="weekday">{new Intl.DateTimeFormat(locale(), { weekday: 'short' }).format(day)}</span>
                    <span className="date">{day.getDate()}</span>
                    <AllDay
                      day={day}
                      occurrences={list}
                      colors={colors}
                      selected={selected}
                      onOpen={openOne}
                      onNew={(d) => actions.create(dayDraft(d), true)}
                      extra={tasks && <DayTasks day={day} data={tasks.data} accounts={accounts} actions={tasks.actions} onOpen={tasks.onOpen} />}
                    />
                  </div>
                ))}
              </div>
              <div className="week-grid" ref={grid}>
                <Hours />
                {days.map((day) => (
                  <DayColumn
                    key={day.getTime()}
                    day={day}
                    occurrences={list}
                    colors={colors}
                    selected={selected}
                    onOpen={openOne}
                    onMove={actions.move}
                    onCopy={actions.copy}
                    movable={movable}
                    onSlot={(at) => actions.create(slotDraft(at), true)}
                    onRange={writable.size ? (start, end) => actions.create(rangeDraft(start, end), true) : undefined}
                    onMenu={(o, x, y) => (setSelected(o.id), setMenu({ occurrence: o, x, y }))}
                    pending={pending}
                  />
                ))}
              </div>
            </div>
          )}
          {menu && <EventMenu {...menu} writable={writable.has(menu.occurrence.calendar)} actions={actions} onOpen={openOne} onClose={() => setMenu(null)} />}
          {opened && eventSash && <Sash label="event" sizes="after" {...eventSash} />}
          {opened && <EventDetail id={opened.id} color={colors(opened)} version={version} actions={actions} onClose={() => setOpen(null)} />}
        </div>
      )}
      {calendars.length > 0 && !shown.length && <p className="muted small calendar-note">{t('Every calendar is hidden; Manage calendars shows them.')}</p>}
    </div>
  )
})
