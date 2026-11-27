import { useRef, useState } from 'react'
import { classes } from '../classes'
import { useMeasured } from '../useMeasured'
import { eventClass, isAllDay, keyOf } from './calendar'
import { msOf, onDay, sameDay, startOfDay } from '../../../server/text/dates.ts'
import { emptyMenuOn, eventTip, menuOn, newOn, type ShownEvents } from './grid'
import { EventName } from './EventName'
import type { EmptyMenu } from './EventMenu'
import type { DayDrag } from './useDayDrag'
import { t } from '../i18n'
import { clock, fixedDay, shortWeekday } from '../times'
import { DayTasks, tasksOn, type CalendarTasks } from '../tasks/DayTasks'
import type { Account } from '../../../server/api/accounts.js'
import type { Occurrence } from '../../../server/api/calendar.js'

const ROW = 20
const DATE = 28

const rowsFitting = (height: number, weeks: number) => Math.max(1, Math.floor((height / weeks - DATE) / ROW))

const allDayFirst = (day: Date) => (a: Occurrence, b: Occurrence) => Number(isAllDay(b, day)) - Number(isAllDay(a, day))

const fitting = (events: Occurrence[], room: number) => (events.length > room ? events.slice(0, Math.max(0, room - 1)) : events)

const startOn = (o: Occurrence, day: Date) => new Date(Math.max(msOf(o.start), startOfDay(day).getTime()))

export function MonthView({
  days,
  month,
  occurrences,
  styleOf,
  selected,
  onOpen,
  onMenu,
  onShowDay,
  onNew,
  drag,
  onEmptyMenu,
  tasks,
  accounts,
}: ShownEvents & {
  days: Date[]
  month: number
  onShowDay: (day: Date) => void
  onNew?: (day: Date) => void
  drag: DayDrag
  onEmptyMenu?: EmptyMenu
  tasks?: CalendarTasks
  accounts: Account[]
}) {
  const grid = useRef<HTMLDivElement>(null)
  const [rows, setRows] = useState(3)
  const weeks = days.length / 7
  useMeasured(grid, (element) => element.clientHeight && setRows(rowsFitting(element.clientHeight, weeks)), [weeks])
  const now = new Date()

  return (
    <div className="month">
      <div className="month-head">
        {days.slice(0, 7).map((day) => (
          <span key={day.getDay()}>{shortWeekday(day)}</span>
        ))}
      </div>
      <div className="month-grid" ref={grid} style={{ gridTemplateRows: `repeat(${weeks}, minmax(0, 1fr))` }}>
        {days.map((day) => {
          const events = occurrences.filter((o) => onDay(o, day)).sort(allDayFirst(day))
          const shown = fitting(events, Math.max(0, rows - tasksOn(tasks, day, now).length))
          return (
            <div
              key={day.getTime()}
              className={classes('month-day', day.getMonth() !== month && 'other', sameDay(day, now) && 'today', drag.over(day) && 'over')}
              onDoubleClick={newOn(day, onNew)}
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
                    className={eventClass(o, selected, 'event', 'month-event', allDay ? 'all-day-event' : 'timed')}
                    style={styleOf(o)}
                    title={eventTip(o)}
                    {...drag.from(o, day)}
                    onClick={() => onOpen(o)}
                    onContextMenu={menuOn(o, onMenu)}
                  >
                    {!allDay && <span className="event-when">{clock(startOn(o, day))}</span>}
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
