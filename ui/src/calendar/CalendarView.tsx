import { ChevronLeft, ChevronRight } from 'lucide-react'
import { forwardRef, useEffect, type ComponentProps, useImperativeHandle, useMemo, useRef, useState, type CSSProperties, type HTMLAttributes } from 'react'
import { useWeekStart } from '../weekStart'
import { useMeasured } from '../useMeasured'
import { daysOf, eventAfter, isAllDay, keyOf, spanOf, stateOf, step, titleOf, type Mode } from './calendar'
import { zoneName } from '../dates'
import { daysBetween, msOf, onDay, sameDay, shiftedBy, startOfDay } from '../../../server/text/dates.ts'
import { AllDay, emptyMenuOn, eventTip, Hours, useDayGrid, useFollow, useScrolledTo } from './grid'
import { useZoneHours } from './zones'
import { ANSWERS } from './answers'
import { EventName } from './EventName'
import type { Pending } from './eventDrafts'
import type { EventActions } from './Events'
import { locale, t } from '../i18n'
import { clock, dayText, fixedDay, spanText } from '../times'
import { Action } from '../components/Action'
import { below } from '../components/ContextMenu'
import { Empty } from '../components/EmptyArt'
import { Sash } from '../components/Sash'
import { SectionHead } from '../components/SectionHead'
import { labelOf, titled, useKey } from '../keys'
import { tasksOnDay } from '../tasks/tasks'
import { DayTasks, takesTasks, type CalendarTasks } from '../tasks/DayTasks'
import { DayColumn } from './DayColumn'
import { EventDetail } from './EventDetail'
import { useEventMenus, type EmptyMenu } from './EventMenu'
import type { Account } from '../../../server/api/accounts.js'
import type { CalendarInfo, Occurrence } from '../../../server/api/calendar.js'
import type { TaskMail } from '../../../server/api/tasks.js'

const OPENS_AT = 8

const VIEWS: Mode[] = ['day', 'week', 'month', 'agenda']

const MONTH_ROW = 20
const MONTH_DATE = 28
const DRAGGED = 'application/x-dispatch-event'

function useDayDrag(occurrences: Occurrence[], movable: (o: Occurrence) => boolean, move: EventActions['move'], tasks?: CalendarTasks) {
  const [over, setOver] = useState<number | null>(null)
  const taken = useRef<{ id: string; day: Date } | null>(null)
  const done = () => ((taken.current = null), setOver(null))

  function drop(day: Date) {
    const was = taken.current
    done()
    const o = was && occurrences.find((x) => x.id === was.id)
    const by = o ? daysBetween(was.day, day) : 0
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
      const forTasks = tasks && takesTasks(day, tasks)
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

function MonthGrid({
  days,
  month,
  occurrences,
  styleOf,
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
  styleOf: (o: Occurrence) => CSSProperties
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
  useMeasured(grid, (element) => element.clientHeight && setRows(Math.max(1, Math.floor((element.clientHeight / weeks - MONTH_DATE) / MONTH_ROW))), [weeks])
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
              <button className="month-date" aria-label={fixedDay(day)} onClick={() => onShowDay(day)}>
                {day.getDate()}
              </button>
              {tasks && <DayTasks day={day} tasks={tasks} accounts={accounts} />}
              {shown.map((o) => {
                const allDay = isAllDay(o, day)
                return (
                  <button
                    key={keyOf(o)}
                    className={['event', 'month-event', allDay ? 'all-day-event' : 'timed', o.id === selected && 'selected', ...stateOf(o)]
                      .filter(Boolean)
                      .join(' ')}
                    style={styleOf(o)}
                    title={eventTip(o)}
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
  act: (id: string) => boolean
  today: () => void
  show: (day: Date, id?: string, uid?: string) => void
}

export const CalendarView = forwardRef<
  CalendarHandle,
  {
    calendars: CalendarInfo[]
    accounts: Account[]
    version: number
    renamed?: Record<string, string>
    declinedHidden?: boolean
    actions: EventActions
    pending?: Pending | null
    mode: Mode
    onMode: (mode: Mode) => void
    onSettled?: () => void
    onManage: () => void
    tasks?: CalendarTasks
    eventSash?: Pick<ComponentProps<typeof Sash>, 'min' | 'max' | 'onSize' | 'onDone'>
    onPerson?: (address: string) => void
    onOpenMail?: (mail: TaskMail) => void
    onViewDay?: (day: Date) => void
  }
>(function CalendarView({ calendars, accounts, version, renamed, declinedHidden, actions, pending, mode, onMode: setMode, onSettled, onManage, tasks, eventSash, onPerson, onOpenMail, onViewDay }, ref) {
  const [anchor, setAnchorOnly] = useState(() => startOfDay(new Date()))
  useEffect(() => onViewDay?.(anchor), [anchor.getTime()])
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
  const { list, loaded, error, styleOf, named, writable, movable, onNew, onSlot, onRange } = useDayGrid({ from, to, calendars, accounts, version, renamed, declinedHidden, actions, pending, onSettled })
  const [wanted, setWanted] = useState<{ uid: string; day: number } | null>(null)
  useEffect(() => {
    if (!wanted || !loaded) return
    const found = list.find((o) => o.uid === wanted.uid && onDay(o, new Date(wanted.day)))
    if (found) (setSelected(found.id), setOpen(found.id), setWanted(null))
  }, [list, wanted])
  useEffect(() => {
    if (!wanted) return
    const timer = setTimeout(() => setWanted(null), 5000)
    return () => clearTimeout(timer)
  }, [wanted])
  const grid = useRef<HTMLDivElement>(null)
  useScrolledTo(grid, Math.min(new Date().getHours() - 1, OPENS_AT), [mode])

  const drag = useDayDrag(list, movable, actions.move, tasks)
  const chosen = list.find((o) => o.id === (open ?? selected))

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
        case 'calendar-move':
          if (chosen) actions.moveTo(chosen.id)
          return Boolean(chosen)
        case 'calendar-color':
          if (chosen) actions.colorTo(chosen.id)
          return Boolean(chosen)
        case 'calendar-menu': {
          const shown = document.querySelector('.calendar .selected')
          const { x, y } = shown ? below(shown) : { x: 0, y: 0 }
          if (chosen) onMenu(chosen, x, y)
          return Boolean(chosen)
        }
        default: {
          const said = ANSWERS.find(({ key }) => id === key || id === `${key}-quietly`)
          if (!said || !chosen?.answer) return false
          actions.answer(chosen, said.answer, !id.endsWith('-quietly'))
          return true
        }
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
  const { onMenu, onEmptyMenu, menus } = useEventMenus({ writable, keyed: true, actions, onOpen: openOne, onPick: (o) => setSelected(o.id) })
  const opened = open ? list.find((o) => o.id === open) : null
  const shown = calendars.filter((c) => !c.hidden)

  return (
    <div className="calendar">
      <SectionHead title={titleOf(mode, days)}>
        <div className="calendar-nav">
          <Action icon={<ChevronLeft size={16} />} label={t('Back')} keys={key('calendar-back')} onClick={() => stepBy(-1)} />
          <button className="ghost" title={titled(t('Today'), key('calendar-today'))} onClick={() => setAnchor(startOfDay(new Date()))}>
            {t('Today')}
          </button>
          <Action icon={<ChevronRight size={16} />} label={t('Ahead')} keys={key('calendar-ahead')} onClick={() => stepBy(1)} />
        </div>
        <div className="segmented occasional" role="group" aria-label={t('View')}>
          {VIEWS.map((m) => (
            <button key={m} aria-pressed={mode === m} title={titled(labelOf(`calendar-${m}`), key(`calendar-${m}`))} onClick={() => setMode(m)}>
              {labelOf(`calendar-${m}`)}
            </button>
          ))}
        </div>
        <select className="calendar-mode-menu" aria-label={t('View')} value={mode} onChange={(e) => setMode(e.target.value as Mode)}>
          {VIEWS.map((m) => (
            <option key={m} value={m}>
              {labelOf(`calendar-${m}`)}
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
              styleOf={styleOf}
              selected={selected}
              onOpen={openOne}
              onShowDay={(day) => (setAnchor(startOfDay(day)), setMode('day'))}
              onNew={onNew}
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
                  <section key={day.getTime()} className={sameDay(day, new Date()) ? 'agenda-day today' : 'agenda-day'} {...(tasks && takesTasks(day, tasks))}>
                    <h3>{dayText(day)}</h3>
                    {tasks && (
                      <div className="agenda-tasks">
                        <DayTasks day={day} tasks={tasks} accounts={accounts} />
                      </div>
                    )}
                    {events.length === 0 && !(tasks && tasksOnDay(tasks.data?.tasks ?? [], day).length) && <p className="muted small">{t('Nothing')}</p>}
                    {events.map((o) => (
                      <button
                        key={keyOf(o)}
                        role="listitem"
                        className={['agenda-row', o.id === selected && 'selected', ...stateOf(o)].filter(Boolean).join(' ')}
                        style={styleOf(o)}
                        onClick={() => openOne(o)}
                        onContextMenu={(e) => (e.preventDefault(), onMenu(o, e.clientX, e.clientY))}
                      >
                        <span className="calendar-dot" />
                        <span className="agenda-when">{isAllDay(o, day) ? t('All day') : spanText(o, { within: true })}</span>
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
                      styleOf={styleOf}
                      selected={selected}
                      onOpen={openOne}
                      onNew={onNew}
                      onMenu={onMenu}
                      onEmptyMenu={onEmptyMenu}
                      drag={(o) => drag.from(o, day)}
                      extra={tasks && <DayTasks day={day} tasks={tasks} accounts={accounts} />}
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
                    styleOf={styleOf}
                    selected={selected}
                    onOpen={openOne}
                    actions={actions}
                    movable={movable}
                    onSlot={onSlot}
                    onRange={onRange}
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
          {opened && <EventDetail id={opened.id} occurrence={opened} renamed={renamed} style={styleOf(opened)} calendar={named(opened)} version={version} actions={actions} keyed onClose={() => setOpen(null)} onPerson={onPerson} onOpenMail={onOpenMail} />}
        </div>
      )}
      {calendars.length > 0 && !shown.length && <p className="muted small calendar-note">{t('Every calendar is hidden. Show them in Manage calendars.')}</p>}
    </div>
  )
})
