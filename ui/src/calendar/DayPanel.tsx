import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Account, CalendarInfo, TaskMail } from '../api'
import { addDays, HOUR, isAllDay, onDay, sameDay, startOfDay, type Occurrence } from './calendar'
import { colorOf } from './Calendars'
import { rangeDraft, slotDraft, writableOf, type Pending } from './eventDrafts'
import type { EventActions } from './Events'
import { Hours, useFollow, useOccurrences, useSettled, type CalendarTasks } from './CalendarView'
import { locale, t } from '../i18n'
import { tasksOnDay } from '../tasks/tasks'
import { DayTasks } from '../tasks/TasksView'
import { shown, titled, useKey } from '../keys'
import { DayColumn } from './DayColumn'
import { EventDetail } from './EventDetail'
import { EventName } from './EventName'

/**
 * A day of the calendars beside the mail, where the person panel otherwise is: today, or the day of the invitation being
 * read, with its time drawn over what is already there.
 */
export function DayPanel({
  day,
  proposed,
  calendars,
  accounts,
  version,
  renamed,
  actions,
  pending,
  onSettled,
  onDay: setDay,
  onClose,
  tasks,
  onPerson,
  onOpenMail,
}: {
  day: Date
  proposed: { start: string; end: string; summary: string } | null
  calendars: CalendarInfo[]
  accounts: Account[]
  version: number
  /** The IDs events made had while their server made them, and those they have now (`renamed` in CalendarView). */
  renamed?: Record<string, string>
  actions: EventActions
  pending?: Pending | null
  onSettled?: () => void
  onDay: (day: Date) => void
  onClose: () => void
  /** The day's tasks, shown above its hours. */
  tasks?: CalendarTasks
  /** A guest of an event, shown in People. */
  onPerson?: (address: string) => void
  /** The mail an event came from, opened. */
  onOpenMail?: (mail: TaskMail) => void
}) {
  const key = useKey()
  const [open, setOpen] = useState<Occurrence | null>(null)
  useFollow(renamed, (to) => setOpen((o) => (o && to[o.id] ? { ...o, id: to[o.id] } : o)))
  const from = startOfDay(day)
  const to = addDays(day, 1)
  const { occurrences } = useOccurrences(from, to, version, renamed)
  const byId = useMemo(() => new Map(calendars.map((c) => [c.id, c])), [calendars])
  const colors = (o: Occurrence) => colorOf(byId.get(o.calendar), accounts)
  const list = occurrences ?? []
  const allDay = list.filter((o) => onDay(o, day) && isAllDay(o, day))
  const hours = useRef<HTMLDivElement>(null)
  const writable = new Set(writableOf(calendars).map((c) => c.id))
  useSettled(list, pending, onSettled)

  // Opens at the invitation's time, or the hour before now.
  useLayoutEffect(() => {
    const at = proposed ? new Date(proposed.start) : sameDay(day, new Date()) ? new Date() : new Date(from.getTime() + 8 * 3600_000)
    if (hours.current) hours.current.scrollTop = Math.max(0, at.getHours() - 1) * HOUR
  }, [from.getTime(), proposed?.start])

  return (
    <aside className="day-panel" aria-label={t('Day')}>
      <div className="day-panel-head">
        <h2 className="day-panel-title">{sameDay(day, new Date()) ? t('Today') : new Intl.DateTimeFormat(locale(), { weekday: 'short', day: 'numeric', month: 'short' }).format(day)}</h2>
        <span className="spacer" />
        <button className="icon" aria-label={t('Day before')} title={t('Day before')} onClick={() => setDay(addDays(day, -1))}>
          <ChevronLeft size={16} />
        </button>
        <button className="icon" aria-label={t('Day after')} title={t('Day after')} onClick={() => setDay(addDays(day, 1))}>
          <ChevronRight size={16} />
        </button>
        <button className="icon" aria-label={t('Hide the day')} title={titled(t('Hide the day'), key('day-panel'))} onClick={onClose}>
          <X size={16} />
        </button>
      </div>
      {open ? (
        <EventDetail id={open.id} renamed={renamed} color={colors(open)} version={version} actions={actions} onClose={() => setOpen(null)} onPerson={onPerson} onOpenMail={onOpenMail} />
      ) : (
        <>
          {!calendars.length && <p className="muted small day-panel-note">{shown(t('No calendars yet: ⌘K → Manage calendars sets them up.'))}</p>}
          {(allDay.length > 0 || (tasks && tasksOnDay(tasks.data?.tasks ?? [], day).length > 0)) && (
            <div className="all-day">
              {tasks && <DayTasks day={day} data={tasks.data} accounts={accounts} actions={tasks.actions} onOpen={tasks.onOpen} />}
              {allDay.map((o) => (
                <button key={o.id} className="event all-day-event" style={{ '--event': colors(o) } as React.CSSProperties} onClick={() => setOpen(o)}>
                  <EventName o={o} />
                </button>
              ))}
            </div>
          )}
          <div className="day-panel-hours" ref={hours}>
            <Hours />
            <DayColumn
              day={day}
              occurrences={list}
              colors={colors}
              proposed={proposed && onDay({ ...proposed, allDay: false } as Occurrence, day) ? proposed : null}
              onOpen={setOpen}
              onMove={actions.move}
              onCopy={actions.copy}
              movable={(o) => writable.has(o.calendar) && o.mine && o.status !== 'cancelled'}
              onSlot={(at) => actions.create(slotDraft(at), true)}
              pending={pending}
              onRange={writable.size ? (start, end) => actions.create(rangeDraft(start, end), true) : undefined}
            />
          </div>
        </>
      )}
    </aside>
  )
}
