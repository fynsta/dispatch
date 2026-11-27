import type { RefObject } from 'react'
import { classes } from '../classes'
import { shortWeekday } from '../times'
import { zoneName } from '../dates'
import { sameDay } from '../../../server/text/dates.ts'
import { AllDay, HourHeight, Hours, type ShownEvents } from './grid'
import { useZoneHours } from './zones'
import { DayColumn } from './DayColumn'
import type { Pending } from './eventDrafts'
import type { EventActions } from './Events'
import type { EmptyMenu } from './EventMenu'
import type { DayDrag } from './useDayDrag'
import { DayTasks, type CalendarTasks } from '../tasks/DayTasks'
import type { Account } from '../../../server/api/accounts.js'
import type { Occurrence } from '../../../server/api/calendar.js'

export function WeekView({
  days,
  hours,
  hourHeight,
  drag,
  onNew,
  onEmptyMenu,
  tasks,
  accounts,
  actions,
  movable,
  onSlot,
  onRange,
  pending,
  ...shown
}: ShownEvents & {
  days: Date[]
  hours: RefObject<HTMLDivElement | null>
  hourHeight: number
  drag: DayDrag
  onNew?: (day: Date) => void
  onEmptyMenu?: EmptyMenu
  tasks?: CalendarTasks
  accounts: Account[]
  actions: EventActions
  movable: (o: Occurrence) => boolean
  onSlot: (at: Date) => void
  onRange?: (start: Date, end: Date) => void
  pending?: Pending | null
}) {
  const second = useZoneHours(days)
  return (
    <div className={`week days-${days.length}`}>
      <div className="week-head">
        <span className="gutter">{second && <small>{zoneName(second.zone)}</small>}</span>
        {days.map((day) => (
          <div key={day.getTime()} className={classes('week-day', sameDay(day, new Date()) && 'today', drag.over(day) && 'over')} {...drag.onto(day)}>
            <span className="weekday">{shortWeekday(day)}</span>
            <span className="week-day-date">{day.getDate()}</span>
            <AllDay
              {...shown}
              day={day}
              onNew={onNew}
              onEmptyMenu={onEmptyMenu}
              drag={(o) => drag.from(o, day)}
              extra={tasks && <DayTasks day={day} tasks={tasks} accounts={accounts} />}
            />
          </div>
        ))}
      </div>
      <div className="week-grid" ref={hours}>
        <HourHeight value={hourHeight}>
          <Hours second={second} />
          {days.map((day, i) => (
            <DayColumn
              {...shown}
              key={day.getTime()}
              day={day}
              zoneHours={second?.apart[i]}
              actions={actions}
              movable={movable}
              onSlot={onSlot}
              onRange={onRange}
              onEmptyMenu={onEmptyMenu}
              pending={pending}
            />
          ))}
        </HourHeight>
      </div>
    </div>
  )
}
