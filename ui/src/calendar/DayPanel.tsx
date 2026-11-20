import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { isAllDay, movableIn, onDay } from './calendar'
import { addDays, sameDay, startOfDay } from '../../../server/text/dates.ts'
import { dayDraft, rangeDraft, slotDraft, writableOf, type Pending } from './eventDrafts'
import type { EventActions } from './Events'
import { AllDay, Hours, useCalendarLooks, useFollow, useOccurrences, useScrolledTo, useSettled } from './grid'
import { locale, t } from '../i18n'
import { tasksOnDay } from '../tasks/tasks'
import { DayTasks, type CalendarTasks } from '../tasks/DayTasks'
import { shown, titled, useKey } from '../keys'
import { DayColumn } from './DayColumn'
import { EventDetail, useEventMenus } from './EventDetail'
import { useZoneHours } from './zones'
import type { Account } from '../../../server/api/accounts.js'
import type { CalendarInfo, Occurrence } from '../../../server/api/calendar.js'
import type { TaskMail } from '../../../server/api/tasks.js'

/** A day's calendar beside the mail, in place of the person panel: today, or the day of the invitation being read, with its proposed time drawn over existing events. */
export function DayPanel({
  day,
  proposed,
  calendars,
  accounts,
  version,
  renamed,
  declinedHidden,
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
  /** See `renamed` in CalendarView. */
  renamed?: Record<string, string>
  /** See `declinedHidden` in CalendarView. */
  declinedHidden?: boolean
  actions: EventActions
  pending?: Pending | null
  onSettled?: () => void
  onDay: (day: Date) => void
  onClose: () => void
  /** The day's tasks, shown above its hours. */
  tasks?: CalendarTasks
  /** Shows an event guest in People. */
  onPerson?: (address: string) => void
  /** Opens the mail an event came from. */
  onOpenMail?: (mail: TaskMail) => void
}) {
  const key = useKey()
  const [open, setOpen] = useState<Occurrence | null>(null)
  useFollow(renamed, (to) => setOpen((o) => (o && to[o.id] ? { ...o, id: to[o.id] } : o)))
  const from = startOfDay(day)
  const to = addDays(day, 1)
  const { occurrences } = useOccurrences(from, to, version, renamed, declinedHidden)
  const { colors, named } = useCalendarLooks(calendars, accounts)
  const list = occurrences ?? []
  const allDay = list.filter((o) => onDay(o, day) && isAllDay(o, day))
  const hours = useRef<HTMLDivElement>(null)
  const second = useZoneHours([day])
  const writable = new Set(writableOf(calendars).map((c) => c.id))
  useSettled(list, pending, onSettled)
  const { onMenu, onEmptyMenu, menus } = useEventMenus({ writable, actions, onOpen: setOpen })

  // The hour before the invitation's time, or before now (8:00 on other days).
  const opensAt = proposed ? new Date(proposed.start).getHours() : sameDay(day, new Date()) ? new Date().getHours() : 8
  useScrolledTo(hours, Math.max(0, opensAt - 1), [from.getTime(), proposed?.start])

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
        <EventDetail id={open.id} occurrence={open} renamed={renamed} color={colors(open)} calendar={named(open)} version={version} actions={actions} onClose={() => setOpen(null)} onPerson={onPerson} onOpenMail={onOpenMail} />
      ) : (
        <>
          {!calendars.length && <p className="muted small day-panel-note">{shown(t('No calendars yet: ⌘K → Manage calendars sets them up.'))}</p>}
          {(allDay.length > 0 || (tasks && tasksOnDay(tasks.data?.tasks ?? [], day).length > 0)) && (
            <AllDay
              day={day}
              occurrences={allDay}
              colors={colors}
              selected={null}
              onOpen={setOpen}
              onNew={writable.size ? (d) => actions.create(dayDraft(d), true) : undefined}
              onMenu={onMenu}
              onEmptyMenu={onEmptyMenu}
              extra={tasks && <DayTasks day={day} tasks={tasks} accounts={accounts} />}
            />
          )}
          <div className="day-panel-hours" ref={hours}>
            <Hours second={second} />
            <DayColumn
              day={day}
              occurrences={list}
              colors={colors}
              proposed={proposed && onDay({ ...proposed, allDay: false } as Occurrence, day) ? proposed : null}
              onOpen={setOpen}
              actions={actions}
              movable={movableIn(writable)}
              onSlot={(at) => actions.create(slotDraft(at), true)}
              pending={pending}
              onMenu={onMenu}
              onEmptyMenu={onEmptyMenu}
              onRange={writable.size ? (start, end) => actions.create(rangeDraft(start, end), true) : undefined}
            />
          </div>
          {menus}
        </>
      )}
    </aside>
  )
}
