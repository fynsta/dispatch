import { useRef } from 'react'
import { t } from '../i18n'
import { EventDetail } from '../calendar/EventDetail'
import { useCalendarLooks } from '../calendar/grid'
import { TaskPage } from '../tasks/TaskPage'
import { displayName } from '../../../server/text/addresses.ts'
import type { Other } from './results'
import type { AppScope } from '../app/scope'

/**
 * Beside the results, the event or task selected among them as its own section shows it, so it can be read and
 * changed without leaving the search; for a person, how to open them in People.
 */
export function ResultPreview({ other, calendar, tasks, accounts, kb, onPerson, onClose }: { other: Other; onPerson: (address: string) => void; onClose: () => void } & Pick<AppScope, 'calendar' | 'tasks' | 'accounts' | 'kb'>) {
  const titleField = useRef<HTMLInputElement>(null)
  const { colors } = useCalendarLooks(calendar.calendars, accounts)
  if (other.kind === 'event')
    return (
      <div className="result-preview">
        <EventDetail key={other.event.id} id={other.event.id} occurrence={other.event} color={colors(other.event)} version={calendar.calendarVersion} renamed={calendar.renamed} actions={calendar.dialogs.actions} onClose={onClose} onPerson={onPerson} onOpenMail={tasks.openTaskMail} />
      </div>
    )
  const data = tasks.taskData
  const task = other.kind === 'task' ? data?.tasks.find((x) => x.id === other.task.id) : undefined
  if (task && data)
    return (
      <div className="result-preview">
        <TaskPage key={task.id} task={task} all={data.tasks} lists={data.lists} accounts={accounts} actions={tasks.actions} titleField={titleField} onOpenMail={tasks.openTaskMail} onPickList={tasks.chooseTaskList} onPerson={onPerson} />
      </div>
    )
  return (
    <div className="empty">
      {other.kind === 'person' && <span>{kb('open')} {t('Open {name} in People', { name: displayName(other.person) })}</span>}
    </div>
  )
}
