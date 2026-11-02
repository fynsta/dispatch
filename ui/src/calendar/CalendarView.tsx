import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'
import { forwardRef, useEffect, type ComponentProps, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { call, type Account, type CalendarInfo, type Task, type TaskMail } from '../api'
import { addDays, daysOf, eventStyle, HOUR, isAllDay, keyOf, movableIn, msOf, onDay, sameDay, spanOf, startOfDay, stateOf, step, titleOf, whenOf, withStayTimes, zoneName, type Mode, type Occurrence } from './calendar'
import { useGutterZone } from './zones'
import { colorOf } from './Calendars'
import { EventName } from './EventName'
import { dayDraft, rangeDraft, slotDraft, writableOf, type Pending } from './eventDrafts'
import type { EventActions } from './Events'
import { locale, phrase, t } from '../i18n'
import { Sash } from '../components/Sash'
import { SectionHead } from '../components/SectionHead'
import { titled, useKey } from '../keys'
import { tasksOnDay } from '../tasks/tasks'
import { DayTasks, takesTasks, type TaskActions, type TaskData } from '../tasks/TasksView'
import { DayColumn } from './DayColumn'
import { EventDetail, EventMenu } from './EventDetail'

// The grid opens at the hour before now, or at eight.
const OPENS_AT = 8

// The views' names, by their modes.
const MODES: Record<Mode, string> = { day: phrase('Day'), week: phrase('Week'), month: phrase('Month'), agenda: phrase('Agenda') }

/** The occurrences of the calendars shown in a span, loaded again when `version` says something changed. */
export function useOccurrences(from: Date, to: Date, version: number, renamed?: Record<string, string>, declinedHidden = false) {
  const [found, setFound] = useState<Occurrence[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const span = `${from.toISOString()} ${to.toISOString()}`
  useEffect(() => {
    let current = true
    call('GET /api/occurrences', { from: from.toISOString(), to: to.toISOString() })
      .then((list) => current && (setFound(list), setError(null)))
      .catch((e) => current && setError(e.message))
    return () => {
      current = false
    }
  }, [span, version])
  // Until the calendar has loaded again, its events listed under the IDs their server has since given them.
  const occurrences = useMemo(
    () => (found ? withStayTimes(found.filter((o) => !(declinedHidden && o.answer === 'declined')).map((o) => (renamed?.[o.id] ? { ...o, id: renamed[o.id] } : o))) : null),
    [found, renamed, declinedHidden],
  )
  return { occurrences, error }
}

/** Has what a view holds of an event (`follow`) take the IDs its server gave events, in the render they come in, so it never closes. */
export function useFollow(renamed: Record<string, string> | undefined, follow: (renamed: Record<string, string>) => void) {
  const [followed, setFollowed] = useState(renamed)
  if (followed !== renamed) {
    setFollowed(renamed)
    if (renamed) follow(renamed)
  }
}

/** Says, once a new event just made has loaded at its time, that the time drawn for it can go. */
export function useSettled(list: Occurrence[], pending: Pending | null | undefined, onSettled?: () => void) {
  useEffect(() => {
    if (pending?.made && list.some((o) => msOf(o.start) === msOf(pending.start) && msOf(o.end) === msOf(pending.end))) onSettled?.()
  }, [list, pending?.made])
}

/** The hours down the side of the grid, with what the clock in the second zone (Settings → Calendars) shows at each, if one is set. */
export function Hours({ day = new Date() }: { day?: Date }) {
  const label = new Intl.DateTimeFormat(locale(), { hour: 'numeric' })
  const second = useGutterZone()
  const there = second && new Intl.DateTimeFormat(locale(), { hour: 'numeric', timeZone: second })
  return (
    <div className="hours" style={{ height: 24 * HOUR }}>
      {Array.from({ length: 23 }, (_, h) => (
        <span key={h} style={{ top: (h + 1) * HOUR }}>
          {label.format(new Date(2000, 0, 1, h + 1))}
          {there && <small title={zoneName(second)}>{there.format(new Date(day.getFullYear(), day.getMonth(), day.getDate(), h + 1))}</small>}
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
export function AllDay({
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
          <button key={o.id} className={['event', 'all-day-event', o.id === selected && 'selected', ...stateOf(o)].filter(Boolean).join(' ')} style={eventStyle(colors(o))} title={o.summary} onClick={() => onOpen(o)}>
            <EventName o={o} />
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
                tasks && takesTasks(day, tasks.data, tasks.actions).onDragOver?.(e)
                if (!from.current && !e.defaultPrevented) return
                e.preventDefault()
                e.dataTransfer.dropEffect = 'move'
                setOver(i)
              }}
              onDragLeave={(e) => e.currentTarget === e.target && setOver((o) => (o === i ? null : o))}
              onDrop={(e) => {
                tasks && takesTasks(day, tasks.data, tasks.actions).onDrop?.(e)
                if (e.defaultPrevented) return setOver(null)
                e.preventDefault()
                drop(day)
              }}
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
    /** The IDs events made had until their server made them, and those they have now, which one open or picked follows. */
    renamed?: Record<string, string>
    /** Whether events you declined are left out, as Settings has it. */
    declinedHidden?: boolean
    actions: EventActions
    /** A new event's time, drawn until it shows (see useEventActions), which `onSettled` says. */
    pending?: Pending | null
    onSettled?: () => void
    /** Adds a calendar, where there is none yet. */
    onManage: () => void
    /** The tasks shown on their days, unless Settings leaves them out. */
    tasks?: CalendarTasks
    /** What sizes the event opened beside the calendar by its edge (see `sash` in App). */
    eventSash?: Pick<ComponentProps<typeof Sash>, 'min' | 'max' | 'onSize' | 'onDone'>
    /** A guest of an event, shown in People. */
    onPerson?: (address: string) => void
    /** The mail an event came from, opened. */
    onOpenMail?: (mail: TaskMail) => void
  }
>(function CalendarView({ calendars, accounts, version, renamed, declinedHidden, actions, pending, onSettled, onManage, tasks, eventSash, onPerson, onOpenMail }, ref) {
  const [mode, setMode] = useState<Mode>(() => {
    try {
      return (localStorage.getItem('calendar-mode') as Mode) || 'week'
    } catch {
      return 'week'
    }
  })
  const gutterZone = useGutterZone()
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
  useFollow(renamed, (to) => {
    setOpen((id) => (id && to[id]) ?? id)
    setSelected((id) => (id && to[id]) ?? id)
  })
  const [menu, setMenu] = useState<{
    occurrence: Occurrence
    x: number
    y: number
  } | null>(null)
  const days = useMemo(() => daysOf(mode, anchor), [mode, anchor.getTime()])
  const { from, to } = spanOf(days)
  const { occurrences, error } = useOccurrences(from, to, version, renamed, declinedHidden)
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
  const movable = movableIn(writable)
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
        case 'calendar-yes-quietly':
        case 'calendar-maybe-quietly':
        case 'calendar-no-quietly': {
          // Only an invitation is answered.
          if (!chosen?.answer) return false
          const [, which, quietly] = id.match(/^calendar-(yes|maybe|no)(-quietly)?$/)!
          actions.answer(chosen, which === 'yes' ? 'accepted' : which === 'maybe' ? 'tentative' : 'declined', !quietly)
          return true
        }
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
            <button key={m} aria-pressed={mode === m} title={titled(t(MODES[m]), key(`calendar-${m}`))} onClick={() => changeMode(m)}>
              {t(MODES[m])}
            </button>
          ))}
        </div>
        {/* Where the head has no room for the row of views, the one shown, as a menu. */}
        <select className="calendar-mode-menu" aria-label={t('View')} value={mode} onChange={(e) => changeMode(e.target.value as Mode)}>
          {(['day', 'week', 'month', 'agenda'] as Mode[]).map((m) => (
            <option key={m} value={m}>
              {t(MODES[m])}
            </option>
          ))}
        </select>
      </SectionHead>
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
                        onContextMenu={(e) => (e.preventDefault(), setSelected(o.id), setMenu({ occurrence: o, x: e.clientX, y: e.clientY }))}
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
                <span className="gutter">{gutterZone && <small>{zoneName(gutterZone)}</small>}</span>
                {days.map((day) => (
                  <div key={day.getTime()} className={sameDay(day, new Date()) ? 'week-day today' : 'week-day'} {...(tasks && takesTasks(day, tasks.data, tasks.actions))}>
                    <span className="weekday">{new Intl.DateTimeFormat(locale(), { weekday: 'short' }).format(day)}</span>
                    <span className="week-day-date">{day.getDate()}</span>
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
                <Hours day={days[0]} />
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
          {opened && <EventDetail id={opened.id} renamed={renamed} color={colors(opened)} version={version} actions={actions} onClose={() => setOpen(null)} onPerson={onPerson} onOpenMail={onOpenMail} />}
        </div>
      )}
      {calendars.length > 0 && !shown.length && <p className="muted small calendar-note">{t('Every calendar is hidden; Manage calendars shows them.')}</p>}
    </div>
  )
})
