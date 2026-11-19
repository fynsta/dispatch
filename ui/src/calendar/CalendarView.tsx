import { ChevronLeft, ChevronRight } from 'lucide-react'
import { forwardRef, useEffect, type ComponentProps, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type HTMLAttributes, type MouseEvent, type ReactNode } from 'react'
import { useCalled } from '../useCalled'
import { daysOf, useWeekStart, eventAfter, eventStyle, HOUR, HOUR_LINES, isAllDay, keyOf, movableIn, msOf, onDay, sameDay, shiftedBy, spanOf, startOfDay, stateOf, step, titleOf, whenOf, withStayTimes, zoneName, type Mode, type ZoneHours } from './calendar'
import { useZoneHours } from './zones'
import { calendarName, colorOf } from './Calendars'
import { EventName } from './EventName'
import { dayDraft, rangeDraft, slotDraft, writableOf, type Pending } from './eventDrafts'
import type { EventActions } from './Events'
import { locale, t } from '../i18n'
import { clock } from '../times'
import { Empty } from '../components/EmptyArt'
import { Sash } from '../components/Sash'
import { SectionHead } from '../components/SectionHead'
import { titled, useKey } from '../keys'
import { tasksOnDay } from '../tasks/tasks'
import { DayTasks, takesTasks, type TaskActions, type TaskData } from '../tasks/TasksView'
import { DayColumn } from './DayColumn'
import { EventDetail, useEventMenus, type EmptyMenu } from './EventDetail'
import type { Account } from '../../../server/api/accounts.js'
import type { CalendarInfo, Occurrence } from '../../../server/api/calendar.js'
import type { Task, TaskMail } from '../../../server/api/tasks.js'
import { phrase } from '../../../server/text/i18n.ts'

// The grid scrolls to the hour before now, but no later than this hour.
const OPENS_AT = 8

const MODES: Record<Mode, string> = { day: phrase('Day'), week: phrase('Week'), month: phrase('Month'), agenda: phrase('Agenda') }

/** Loads the occurrences of the visible calendars in a span, reloading when `version` changes. A span loaded before
 * shows what it held then until it has loaded again. */
export function useOccurrences(from: Date, to: Date, version: number, renamed?: Record<string, string>, declinedHidden = false) {
  const spans = useRef(new Map<string, Occurrence[]>())
  const [last, setLast] = useState<Occurrence[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const span = `${from.toISOString()} ${to.toISOString()}`
  const loaded = (list: Occurrence[]) => {
    spans.current.set(span, list)
    setLast(list)
    setError(null)
  }
  useCalled('GET /api/occurrences', [{ from: from.toISOString(), to: to.toISOString() }], [span, version], loaded, { failed: (e) => setError(e.message) })
  const found = spans.current.get(span) ?? last
  // Until the reload finishes, list events under the IDs the server has since assigned.
  const occurrences = useMemo(
    () => (found ? withStayTimes(found.filter((o) => !(declinedHidden && o.answer === 'declined')).map((o) => (renamed?.[o.id] ? { ...o, id: renamed[o.id] } : o))) : null),
    [found, renamed, declinedHidden],
  )
  return { occurrences, error }
}

/** Applies server-assigned IDs (`renamed`) to the view's event state (`follow`) in the same render, so an open event never closes. */
export function useFollow(renamed: Record<string, string> | undefined, follow: (renamed: Record<string, string>) => void) {
  const [followed, setFollowed] = useState(renamed)
  if (followed !== renamed) {
    setFollowed(renamed)
    if (renamed) follow(renamed)
  }
}

/** Calls `onSettled` once the new event has loaded at its time, so its placeholder can be removed. */
export function useSettled(list: Occurrence[], pending: Pending | null | undefined, onSettled?: () => void) {
  useEffect(() => {
    if (pending?.made && list.some((o) => msOf(o.start) === msOf(pending.start) && msOf(o.end) === msOf(pending.end))) onSettled?.()
  }, [list, pending?.made])
}

/** The hour labels down the side of the grid, with the second time zone's clock (Settings → Calendars) when one is set. */
export function Hours({ second }: { second: ZoneHours | null }) {
  const label = new Intl.DateTimeFormat(locale(), { hour: 'numeric' })
  return (
    <div className="hours" style={{ height: 24 * HOUR }}>
      {HOUR_LINES.map((h, i) => (
        <span key={h} style={{ top: h * HOUR }}>
          {label.format(new Date(2000, 0, 1, h))}
          {second && <small title={zoneName(second.zone)}>{second.shared[i]}</small>}
        </span>
      ))}
    </div>
  )
}

/** Scrolls the grid to the hour before now, or to 8:00 if that is earlier. */
function useOpenAt(ref: React.RefObject<HTMLDivElement | null>, key: string) {
  useLayoutEffect(() => {
    const hour = new Date().getHours()
    // Slightly above the hour line so its label, centred on the line, isn't clipped by the header.
    if (ref.current) ref.current.scrollTop = Math.max(0, Math.min(hour - 1, OPENS_AT) * HOUR - HOUR / 4)
  }, [key])
}

/** A right-click on a day's own space, not on what it holds, opens `onEmptyMenu` for the day. */
const emptyMenuOn = (day: Date, onEmptyMenu?: EmptyMenu) => (e: MouseEvent) => {
  if (!onEmptyMenu || e.target !== e.currentTarget) return
  e.preventDefault()
  onEmptyMenu(day, null, e.clientX, e.clientY)
}

/** The all-day row above a day's hours. */
export function AllDay({
  day,
  occurrences,
  colors,
  selected,
  onOpen,
  onNew,
  onMenu,
  onEmptyMenu,
  drag,
  extra,
}: {
  day: Date
  occurrences: Occurrence[]
  colors: (o: Occurrence) => string
  selected: string | null
  onOpen: (o: Occurrence) => void
  onNew?: (day: Date) => void
  onMenu?: (o: Occurrence, x: number, y: number) => void
  onEmptyMenu?: EmptyMenu
  /** Makes an event draggable to another day (see `useDayDrag`). */
  drag?: (o: Occurrence) => HTMLAttributes<HTMLElement>
  /** Extra content for the row, such as the day's tasks. */
  extra?: ReactNode
}) {
  return (
    <div className="all-day" onDoubleClick={(e) => e.target === e.currentTarget && onNew?.(day)} onContextMenu={emptyMenuOn(day, onEmptyMenu)}>
      {extra}
      {occurrences
        .filter((o) => onDay(o, day) && isAllDay(o, day))
        .map((o) => (
          <button key={o.id} className={['event', 'all-day-event', o.id === selected && 'selected', ...stateOf(o)].filter(Boolean).join(' ')} style={eventStyle(colors(o))} title={o.summary} {...drag?.(o)} onClick={() => onOpen(o)} onContextMenu={onMenu && ((e) => (e.preventDefault(), onMenu(o, e.clientX, e.clientY)))}>
            <EventName o={o} />
          </button>
        ))}
    </div>
  )
}

// Heights in pixels of one item row and of the date header in a month cell; the rest of the cell's height fits whole rows.
const MONTH_ROW = 20
const MONTH_DATE = 28
const DRAGGED = 'application/x-dispatch-event'

/**
 * Dragging events from day to day, as the month grid and the week's all-day row do: `from` makes an event on a day
 * draggable, `onto` lets a day take it (and tasks, with `tasks`), moving it by as many days, and `over` is the day it
 * is over.
 */
function useDayDrag(occurrences: Occurrence[], movable: (o: Occurrence) => boolean, move: EventActions['move'], tasks?: CalendarTasks) {
  const [over, setOver] = useState<number | null>(null)
  const taken = useRef<{ id: string; day: Date } | null>(null)
  const done = () => ((taken.current = null), setOver(null))

  function drop(day: Date) {
    const was = taken.current
    done()
    const o = was && occurrences.find((x) => x.id === was.id)
    const by = o ? Math.round((startOfDay(day).getTime() - startOfDay(was.day).getTime()) / 86_400_000) : 0
    if (!o || !by) return
    const shift = (at: string) => shiftedBy(new Date(msOf(at)), by)
    void move(o, shift(o.start), shift(o.end), o.allDay)
  }

  return {
    over: (day: Date) => over === day.getTime(),
    from: (o: Occurrence, day: Date): HTMLAttributes<HTMLElement> => ({
      draggable: movable(o),
      onDragStart: (e) => {
        taken.current = { id: o.id, day }
        e.dataTransfer.setData(DRAGGED, o.id)
        e.dataTransfer.effectAllowed = 'move'
      },
      onDragEnd: done,
    }),
    onto: (day: Date): HTMLAttributes<HTMLElement> => {
      const forTasks = tasks && takesTasks(day, tasks.data, tasks.actions)
      return {
        onDragOver: (e) => {
          forTasks?.onDragOver?.(e)
          if (!taken.current && !e.defaultPrevented) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'move'
          setOver(day.getTime())
        },
        onDragLeave: (e) => e.currentTarget === e.target && setOver((at) => (at === day.getTime() ? null : at)),
        onDrop: (e) => {
          forTasks?.onDrop?.(e)
          if (e.defaultPrevented) return setOver(null)
          e.preventDefault()
          drop(day)
        },
      }
    },
  }
}
type DayDrag = ReturnType<typeof useDayDrag>

/**
 * The month grid: whole weeks, including days of the neighbouring months. Each day lists as many items as fit (all-day
 * events and tasks first) and a "more" row that opens the day. Dragging an event moves it to another day at the same
 * time; double-clicking a day creates an event on it.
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
  drag,
  onMenu,
  onEmptyMenu,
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
  drag: DayDrag
  onMenu: (o: Occurrence, x: number, y: number) => void
  onEmptyMenu?: EmptyMenu
  tasks?: CalendarTasks
  accounts: Account[]
}) {
  const grid = useRef<HTMLDivElement>(null)
  const [rows, setRows] = useState(3)
  const weeks = days.length / 7
  useLayoutEffect(() => {
    const element = grid.current
    if (!element) return
    // Not laid out yet (no height): keep the current rows.
    const fit = () => element.clientHeight && setRows(Math.max(1, Math.floor((element.clientHeight / weeks - MONTH_DATE) / MONTH_ROW)))
    fit()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(fit)
    observer.observe(element)
    return () => observer.disconnect()
  }, [weeks])
  const now = new Date()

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
          // When items overflow, the last row becomes the "more" row.
          const room = Math.max(0, rows - dayTasks)
          const shown = events.length > room ? events.slice(0, Math.max(0, room - 1)) : events
          return (
            <div
              key={day.getTime()}
              className={['month-day', day.getMonth() !== month && 'other', sameDay(day, now) && 'today', drag.over(day) && 'over'].filter(Boolean).join(' ')}
              onDoubleClick={(e) => e.target === e.currentTarget && onNew?.(day)}
              onContextMenu={emptyMenuOn(day, onEmptyMenu)}
              {...drag.onto(day)}
            >
              <button className="month-date" aria-label={new Intl.DateTimeFormat(locale(), { weekday: 'long', day: 'numeric', month: 'long' }).format(day)} onClick={() => onShowDay(day)}>
                {day.getDate()}
              </button>
              {tasks && <DayTasks day={day} data={tasks.data} accounts={accounts} actions={tasks.actions} onOpen={tasks.onOpen} />}
              {shown.map((o) => {
                const allDay = isAllDay(o, day)
                return (
                  <button
                    key={keyOf(o)}
                    className={['event', 'month-event', allDay ? 'all-day-event' : 'timed', o.id === selected && 'selected', ...stateOf(o)]
                      .filter(Boolean)
                      .join(' ')}
                    style={eventStyle(colors(o))}
                    title={[o.summary || t('Untitled event'), whenOf(o, day), o.location].filter(Boolean).join('\n')}
                    {...drag.from(o, day)}
                    onClick={() => onOpen(o)}
                    onContextMenu={(e) => (e.preventDefault(), onMenu(o, e.clientX, e.clientY))}
                  >
                    {!allDay && <span className="event-when">{clock(new Date(Math.max(msOf(o.start), startOfDay(day).getTime())))}</span>}
                    <span className="event-title">
                      <EventName o={o} />
                    </span>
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

export type CalendarHandle = {
  /** Runs a calendar shortcut by ID (see keys.ts); returns whether it did anything. */
  act: (id: string) => boolean
  today: () => void
  /** Shows a day and opens an event in it, found by occurrence `id` or by iCalendar `uid` (which an invitation message carries). */
  show: (day: Date, id?: string, uid?: string) => void
}

/** Tasks drawn on their days in the calendar: the data, the actions that change them, and opening one in Tasks. */
export type CalendarTasks = { data: TaskData | null; actions: TaskActions; onOpen: (task: Task) => void }

/** The calendar: a day, week, month or agenda of the visible calendars, with the selected event open beside it. */
export const CalendarView = forwardRef<
  CalendarHandle,
  {
    calendars: CalendarInfo[]
    accounts: Account[]
    version: number
    /** Maps the temporary IDs of just-created events to their server IDs, so an open or selected event follows the change. */
    renamed?: Record<string, string>
    /** Whether declined events are hidden (Settings). */
    declinedHidden?: boolean
    actions: EventActions
    /** Time drawn for a new event until it loads (see useEventActions); `onSettled` reports that it has. */
    pending?: Pending | null
    mode: Mode
    onMode: (mode: Mode) => void
    onSettled?: () => void
    /** Opens the calendar settings to add a calendar when there is none. */
    onManage: () => void
    /** Tasks drawn on their days, unless Settings hides them. */
    tasks?: CalendarTasks
    /** Resizes the event pane beside the calendar (see `sash` in App). */
    eventSash?: Pick<ComponentProps<typeof Sash>, 'min' | 'max' | 'onSize' | 'onDone'>
    /** Shows an event guest in People. */
    onPerson?: (address: string) => void
    /** Opens the mail an event came from. */
    onOpenMail?: (mail: TaskMail) => void
    /** Tells the day the view is at, as it moves, for the sidebar's month. */
    onViewDay?: (day: Date) => void
  }
>(function CalendarView({ calendars, accounts, version, renamed, declinedHidden, actions, pending, mode, onMode: setMode, onSettled, onManage, tasks, eventSash, onPerson, onOpenMail, onViewDay }, ref) {
  const [anchor, setAnchorOnly] = useState(() => startOfDay(new Date()))
  useEffect(() => onViewDay?.(anchor), [anchor.getTime()])
  // Day of month the user last chose; month stepping returns to it after a shorter month.
  const began = useRef(anchor.getDate())
  const setAnchor = (to: Date) => {
    began.current = to.getDate()
    setAnchorOnly(to)
  }
  const stepBy = (by: number) => setAnchorOnly((a) => step(mode, a, by, began.current))
  const [selected, setSelected] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  useFollow(renamed, (to) => {
    setOpen((id) => (id && to[id]) ?? id)
    setSelected((id) => (id && to[id]) ?? id)
  })
  const weekStart = useWeekStart()
  const days = useMemo(() => daysOf(mode, anchor, weekStart), [mode, anchor.getTime(), weekStart])
  const second = useZoneHours(days)
  const { from, to } = spanOf(days)
  const { occurrences, error } = useOccurrences(from, to, version, renamed, declinedHidden)
  // Event requested by uid (`show`), opened once its day has loaded; for a repeating event, the occurrence on that day.
  const [wanted, setWanted] = useState<{ uid: string; day: number } | null>(null)
  useEffect(() => {
    if (!wanted || !occurrences) return
    const found = occurrences.find((o) => o.uid === wanted.uid && startOfDay(new Date(o.start)).getTime() <= wanted.day && wanted.day < Date.parse(o.end))
    if (found) (setSelected(found.id), setOpen(found.id), setWanted(null))
  }, [occurrences, wanted])
  // An event in no calendar (such as an unanswered invitation) only shows its day.
  useEffect(() => {
    if (!wanted) return
    const timer = setTimeout(() => setWanted(null), 5000)
    return () => clearTimeout(timer)
  }, [wanted])
  const grid = useRef<HTMLDivElement>(null)
  useOpenAt(grid, mode)

  const byId = useMemo(() => new Map(calendars.map((c) => [c.id, c])), [calendars])
  const colors = (o: Occurrence) => colorOf(byId.get(o.calendar), accounts)
  const named = (o: Occurrence) => {
    const calendar = byId.get(o.calendar)
    return calendar && calendarName(calendar, accounts)
  }
  const list = occurrences ?? []
  const writable = new Set(writableOf(calendars).map((c) => c.id))
  // Only the organizer can move an event; an invitation can only be answered, or copied with ⌥.
  const movable = movableIn(writable)
  const drag = useDayDrag(list, movable, actions.move, tasks)
  const chosen = list.find((o) => o.id === (open ?? selected))
  useSettled(list, pending, onSettled)

  function move(by: number) {
    const next = eventAfter(list, selected, by)
    if (!next) return
    setSelected(next)
    if (open) setOpen(next)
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
          setMode(id.slice('calendar-'.length) as Mode)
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
        case 'calendar-yes-quietly':
        case 'calendar-maybe-quietly':
        case 'calendar-no-quietly': {
          // Only invitations have an answer.
          if (!chosen?.answer) return false
          const [, which, quietly] = id.match(/^calendar-(yes|maybe|no)(-quietly)?$/)!
          actions.answer(chosen, which === 'yes' ? 'accepted' : which === 'maybe' ? 'tentative' : 'declined', !quietly)
          return true
        }
        default:
          return false
      }
    },
    today: () => setAnchor(startOfDay(new Date())),
    show: (day, id, uid) => {
      setAnchor(startOfDay(day))
      if (id) (setSelected(id), setOpen(id))
      else if (uid) setWanted({ uid, day: startOfDay(day).getTime() })
    },
  }))

  const key = useKey()
  const openOne = (o: Occurrence) => (setSelected(o.id), setOpen(o.id))
  const { onMenu, onEmptyMenu, menus } = useEventMenus({ writable, actions, onOpen: openOne, onPick: (o) => setSelected(o.id) })
  const opened = open ? list.find((o) => o.id === open) : null
  const shown = calendars.filter((c) => !c.hidden)

  return (
    <div className="calendar">
      <SectionHead title={titleOf(mode, days)}>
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
        <div className="segmented occasional" role="group" aria-label={t('View')}>
          {(['day', 'week', 'month', 'agenda'] as Mode[]).map((m) => (
            <button key={m} aria-pressed={mode === m} title={titled(t(MODES[m]), key(`calendar-${m}`))} onClick={() => setMode(m)}>
              {t(MODES[m])}
            </button>
          ))}
        </div>
        {/* Collapses the row of view buttons into a menu when the head is too narrow. */}
        <select className="calendar-mode-menu" aria-label={t('View')} value={mode} onChange={(e) => setMode(e.target.value as Mode)}>
          {(['day', 'week', 'month', 'agenda'] as Mode[]).map((m) => (
            <option key={m} value={m}>
              {t(MODES[m])}
            </option>
          ))}
        </select>
      </SectionHead>
      {error && <p className="error">{error}</p>}
      {!calendars.length ? (
        <Empty
          kind="calendar"
          detail={t('Show an IMAP account’s calendars, or subscribe to one by its address.')}
          action={
            <button className="ghost" onClick={onManage}>
              {t('Set up calendars')}
            </button>
          }
        >
          {t('No calendars yet.')}
        </Empty>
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
              onShowDay={(day) => (setAnchor(startOfDay(day)), setMode('day'))}
              onNew={writable.size ? (day) => actions.create(dayDraft(day), true) : undefined}
              drag={drag}
              onMenu={onMenu}
              onEmptyMenu={onEmptyMenu}
              tasks={tasks}
              accounts={accounts}
            />
          ) : mode === 'agenda' ? (
            <div className="agenda" role="list">
              {days.map((day) => {
                const events = list.filter((o) => onDay(o, day))
                return (
                  <section key={day.getTime()} className={sameDay(day, new Date()) ? 'agenda-day today' : 'agenda-day'} {...(tasks && takesTasks(day, tasks.data, tasks.actions))}>
                    <h3>{new Intl.DateTimeFormat(locale(), { weekday: 'long', day: 'numeric', month: 'long' }).format(day)}</h3>
                    {tasks && (
                      <div className="agenda-tasks">
                        <DayTasks day={day} data={tasks.data} accounts={accounts} actions={tasks.actions} onOpen={tasks.onOpen} />
                      </div>
                    )}
                    {events.length === 0 && !(tasks && tasksOnDay(tasks.data?.tasks ?? [], day).length) && <p className="muted small">{t('Nothing')}</p>}
                    {events.map((o) => (
                      <button
                        key={keyOf(o)}
                        role="listitem"
                        className={['agenda-row', o.id === selected && 'selected', ...stateOf(o)].filter(Boolean).join(' ')}
                        style={eventStyle(colors(o))}
                        onClick={() => openOne(o)}
                        onContextMenu={(e) => (e.preventDefault(), onMenu(o, e.clientX, e.clientY))}
                      >
                        <span className="dot" />
                        <span className="agenda-when">{isAllDay(o, day) ? t('All day') : whenOf(o, day)}</span>
                        <span className="agenda-what">
                          <EventName o={o} />
                        </span>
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
                <span className="gutter">{second && <small>{zoneName(second.zone)}</small>}</span>
                {days.map((day) => (
                  <div key={day.getTime()} className={['week-day', sameDay(day, new Date()) && 'today', drag.over(day) && 'over'].filter(Boolean).join(' ')} {...drag.onto(day)}>
                    <span className="weekday">{new Intl.DateTimeFormat(locale(), { weekday: 'short' }).format(day)}</span>
                    <span className="week-day-date">{day.getDate()}</span>
                    <AllDay
                      day={day}
                      occurrences={list}
                      colors={colors}
                      selected={selected}
                      onOpen={openOne}
                      onNew={(d) => actions.create(dayDraft(d), true)}
                      onMenu={onMenu}
                      onEmptyMenu={onEmptyMenu}
                      drag={(o) => drag.from(o, day)}
                      extra={tasks && <DayTasks day={day} data={tasks.data} accounts={accounts} actions={tasks.actions} onOpen={tasks.onOpen} />}
                    />
                  </div>
                ))}
              </div>
              <div className="week-grid" ref={grid}>
                <Hours second={second} />
                {days.map((day, i) => (
                  <DayColumn
                    key={day.getTime()}
                    day={day}
                    zoneHours={second?.apart[i]}
                    occurrences={list}
                    colors={colors}
                    selected={selected}
                    onOpen={openOne}
                    actions={actions}
                    movable={movable}
                    onSlot={(at) => actions.create(slotDraft(at), true)}
                    onRange={writable.size ? (start, end) => actions.create(rangeDraft(start, end), true) : undefined}
                    onMenu={onMenu}
                    onEmptyMenu={onEmptyMenu}
                    pending={pending}
                  />
                ))}
              </div>
            </div>
          )}
          {menus}
          {opened && eventSash && <Sash label="event" sizes="after" {...eventSash} />}
          {opened && <EventDetail id={opened.id} occurrence={opened} renamed={renamed} color={colors(opened)} calendar={named(opened)} version={version} actions={actions} onClose={() => setOpen(null)} onPerson={onPerson} onOpenMail={onOpenMail} />}
        </div>
      )}
      {calendars.length > 0 && !shown.length && <p className="muted small calendar-note">{t('Every calendar is hidden; Manage calendars shows them.')}</p>}
    </div>
  )
})
