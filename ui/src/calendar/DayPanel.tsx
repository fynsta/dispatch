import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { isAllDay } from './calendar'
import { addDays, onDay, sameDay, startOfDay } from '../../../server/text/dates.ts'
import type { Pending } from './eventDrafts'
import type { EventActions } from './Events'
import { AllDay, Hours, useDayGrid, useFollow, useScrolledTo } from './grid'
import { t } from '../i18n'
import { dayText } from '../times'
import { tasksOnDay } from '../tasks/tasks'
import { DayTasks, type CalendarTasks } from '../tasks/DayTasks'
import { shown, useKey } from '../keys'
import { Action } from '../components/Action'
import { DayColumn } from './DayColumn'
import { EventDetail } from './EventDetail'
import { useEventMenus } from './EventMenu'
import { useZoneHours } from './zones'
import type { Account } from '../../../server/api/accounts.js'
import type { CalendarInfo, Occurrence } from '../../../server/api/calendar.js'
import type { TaskMail } from '../../../server/api/tasks.js'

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
  renamed?: Record<string, string>
  declinedHidden?: boolean
  actions: EventActions
  pending?: Pending | null
  onSettled?: () => void
  onDay: (day: Date) => void
  onClose: () => void
  tasks?: CalendarTasks
  onPerson?: (address: string) => void
  onOpenMail?: (mail: TaskMail) => void
}) {
  const key = useKey()
  const [open, setOpen] = useState<Occurrence | null>(null)
  useFollow(renamed, (to) => setOpen((o) => (o && to[o.id] ? { ...o, id: to[o.id] } : o)))
  const from = startOfDay(day)
  const { list, styleOf, named, writable, movable, onNew, onSlot, onRange } = useDayGrid({ from, to: addDays(day, 1), calendars, accounts, version, renamed, declinedHidden, actions, pending, onSettled })
  const allDay = list.filter((o) => onDay(o, day) && isAllDay(o, day))
  const hours = useRef<HTMLDivElement>(null)
  const second = useZoneHours([day])
  const { onMenu, onEmptyMenu, menus } = useEventMenus({ writable, actions, onOpen: setOpen })

  const opensAt = proposed ? new Date(proposed.start).getHours() : sameDay(day, new Date()) ? new Date().getHours() : 8
  useScrolledTo(hours, Math.max(0, opensAt - 1), [from.getTime(), proposed?.start])

  return (
    <aside className="day-panel" aria-label={t('Day')}>
      <div className="day-panel-head">
        <h2 className="day-panel-title">{dayText(day)}</h2>
        <span className="spacer" />
        <Action icon={<ChevronLeft size={16} />} label={t('Day before')} onClick={() => setDay(addDays(day, -1))} />
        <Action icon={<ChevronRight size={16} />} label={t('Day after')} onClick={() => setDay(addDays(day, 1))} />
        <Action icon={<X size={16} />} label={t('Hide the day')} keys={key('day-panel')} onClick={onClose} />
      </div>
      {open ? (
        <EventDetail id={open.id} occurrence={open} renamed={renamed} style={styleOf(open)} calendar={named(open)} version={version} actions={actions} onClose={() => setOpen(null)} onPerson={onPerson} onOpenMail={onOpenMail} />
      ) : (
        <>
          {!calendars.length && <p className="muted small day-panel-note">{shown(t('No calendars yet. Set them up in ⌘K → Manage calendars.'))}</p>}
          {(allDay.length > 0 || (tasks && tasksOnDay(tasks.data?.tasks ?? [], day).length > 0)) && (
            <AllDay
              day={day}
              occurrences={allDay}
              styleOf={styleOf}
              selected={null}
              onOpen={setOpen}
              onNew={onNew}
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
              styleOf={styleOf}
              proposed={proposed && onDay(proposed, day) ? proposed : null}
              onOpen={setOpen}
              actions={actions}
              movable={movable}
              onSlot={onSlot}
              pending={pending}
              onMenu={onMenu}
              onEmptyMenu={onEmptyMenu}
              onRange={onRange}
            />
          </div>
          {menus}
        </>
      )}
    </aside>
  )
}
