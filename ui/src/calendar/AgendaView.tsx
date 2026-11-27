import { eventClass, isAllDay, keyOf } from './calendar'
import { onDay, sameDay } from '../../../server/text/dates.ts'
import { menuOn, type ShownEvents } from './grid'
import { EventName } from './EventName'
import { t } from '../i18n'
import { dayText, spanWithinDay } from '../times'
import { DayTasks, takesTasks, tasksOn, type CalendarTasks } from '../tasks/DayTasks'
import type { Account } from '../../../server/api/accounts.js'

export function AgendaView({ days, occurrences, styleOf, selected, onOpen, onMenu, tasks, accounts }: ShownEvents & { days: Date[]; tasks?: CalendarTasks; accounts: Account[] }) {
  return (
    <div className="agenda" role="list">
      {days.map((day) => {
        const events = occurrences.filter((o) => onDay(o, day))
        const nothing = events.length === 0 && tasksOn(tasks, day).length === 0
        return (
          <section key={day.getTime()} className={sameDay(day, new Date()) ? 'agenda-day today' : 'agenda-day'} {...(tasks && takesTasks(day, tasks))}>
            <h3>{dayText(day)}</h3>
            {tasks && (
              <div className="agenda-tasks">
                <DayTasks day={day} tasks={tasks} accounts={accounts} />
              </div>
            )}
            {nothing && <p className="muted small">{t('Nothing')}</p>}
            {events.map((o) => (
              <button key={keyOf(o)} role="listitem" className={eventClass(o, selected, 'agenda-row')} style={styleOf(o)} onClick={() => onOpen(o)} onContextMenu={menuOn(o, onMenu)}>
                <span className="calendar-dot" />
                <span className="agenda-when">{isAllDay(o, day) ? t('All day') : spanWithinDay(o)}</span>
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
  )
}
