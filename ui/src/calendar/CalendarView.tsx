import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'
import { forwardRef, useEffect, type ComponentProps, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { call, type Account, type CalendarInfo, type Task, type TaskMail } from '../api'
import { addDays, daysOf, eventStyle, HOUR, hourIn, isAllDay, keyOf, movableIn, msOf, onDay, sameDay, spanOf, startOfDay, stateOf, step, titleOf, whenOf, withStayTimes, zoneName, type Mode, type Occurrence } from './calendar'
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

// The grid scrolls to the hour before now, but no later than this hour.
const OPENS_AT = 8

const MODES: Record<Mode, string> = { day: phrase('Day'), week: phrase('Week'), month: phrase('Month'), agenda: phrase('Agenda') }

/** Loads the occurrences of the visible calendars in a span, reloading when `version` changes. */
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
export function Hours({ day = new Date() }: { day?: Date }) {
  const label = new Intl.DateTimeFormat(locale(), { hour: 'numeric' })
  const second = useGutterZone()
  return (
    <div className="hours" style={{ height: 24 * HOUR }}>
      {Array.from({ length: 23 }, (_, h) => (
        <span key={h} style={{ top: (h + 1) * HOUR }}>
          {label.format(new Date(2000, 0, 1, h + 1))}
          {second && <small title={zoneName(second)}>{hourIn(new Date(day.getFullYear(), day.getMonth(), day.getDate(), h + 1), second)}</small>}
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

/** The all-day row above a day's hours. */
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
  /** Extra content for the row, such as the day's tasks. */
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

// Heights in pixels of one item row and of the date header in a month cell; the rest of the cell's height fits whole rows.
const MONTH_ROW = 20
const MONTH_DATE = 28
const DRAGGED = 'application/x-dispatch-event'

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
  // The day a dragged event started on, to work out how many days it moves.
  const from = useRef<{ id: string; day: Date } | null>(null)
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
          // When items overflow, the last row becomes the "more" row.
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
  /** Runs a calendar shortcut by ID (see keys.ts); returns whether it did anything. */
  act: (id: string) => boolean
  setMode: (mode: Mode) => void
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
  const [menu, setMenu] = useState<{
    occurrence: Occurrence
    x: number
    y: number
  } | null>(null)
  const days = useMemo(() => daysOf(mode, anchor), [mode, anchor.getTime()])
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
  const list = occurrences ?? []
  const writable = new Set(writableOf(calendars).map((c) => c.id))
  // Only the organizer can move an event; an invitation can only be answered, or copied with ⌥.
  const movable = movableIn(writable)
  const chosen = list.find((o) => o.id === (open ?? selected))
  useSettled(list, pending, onSettled)

  function changeMode(next: Mode) {
    setMode(next)
    try {
      localStorage.setItem('calendar-mode', next)
    } catch {
      // Storage unavailable; the mode just isn't remembered.
    }
  }

  // J and K step through events in chronological order, starting from the first that hasn't ended.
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
        {/* Collapses the row of view buttons into a menu when the head is too narrow. */}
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
