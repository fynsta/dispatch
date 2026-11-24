import { useRef } from 'react'
import { t } from '../i18n'
import { EventDetail } from '../calendar/EventDetail'
import { useCalendarLooks } from '../calendar/grid'
import { TaskPage } from '../tasks/TaskPage'
import { displayName } from '../../../server/text/addresses.ts'
import type { Entry } from './entries'
import type { AppScope } from '../app/scope'

/**
 * Beside a list, the event or task selected in it as its own section shows it, so it can be read and changed where
 * it was found; for a person, how to open them in People.
 */
export function EntryPreview({ entry, calendar, tasks, accounts, kb, onPerson, onClose }: { entry: Entry; onPerson: (address: string) => void; onClose: () => void } & Pick<AppScope, 'calendar' | 'tasks' | 'accounts' | 'kb'>) {
  const titleField = useRef<HTMLInputElement>(null)
  const { colors } = useCalendarLooks(calendar.calendars, accounts)
  if (entry.kind === 'event')
    return (
      <div className="result-preview">
        <EventDetail key={entry.event.id} id={entry.event.id} occurrence={entry.event} color={colors(entry.event)} version={calendar.calendarVersion} renamed={calendar.renamed} actions={calendar.dialogs.actions} onClose={onClose} onPerson={onPerson} onOpenMail={tasks.openTaskMail} />
      </div>
    )
  const data = tasks.taskData
  const task = entry.kind === 'task' ? data?.tasks.find((x) => x.id === entry.task.id) : undefined
  if (task && data)
    return (
      <div className="result-preview">
        <TaskPage key={task.id} task={task} all={data.tasks} lists={data.lists} accounts={accounts} actions={tasks.actions} titleField={titleField} onOpenMail={tasks.openTaskMail} onPickList={tasks.chooseTaskList} onPerson={onPerson} />
      </div>
    )
  return (
    <div className="empty">
      {entry.kind === 'person' && <span>{kb('open')} {t('Open {name} in People', { name: displayName(entry.person) })}</span>}
    </div>
  )
}
