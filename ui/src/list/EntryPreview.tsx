import { useRef } from 'react'
import { EventDetail } from '../calendar/EventDetail'
import { useCalendarLooks } from '../calendar/calendar'
import { TaskPage } from '../tasks/TaskPage'
import type { Entry } from './entries'
import type { AppScope } from '../app/scope'

export function EntryPreview({ entry, calendar, tasks, accounts, onPerson, onClose }: { entry: Entry; onPerson: (address: string) => void; onClose: () => void } & Pick<AppScope, 'calendar' | 'tasks' | 'accounts'>) {
  const titleField = useRef<HTMLInputElement>(null)
  const { styleOf } = useCalendarLooks(calendar.calendars, accounts)
  if (entry.kind === 'event')
    return (
      <div className="result-preview">
        <EventDetail key={entry.event.id} id={entry.event.id} occurrence={entry.event} style={styleOf(entry.event)} version={calendar.calendarVersion} renamed={calendar.renamed} actions={calendar.dialogs.actions} onClose={onClose} onPerson={onPerson} onOpenMail={tasks.openTaskMail} />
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
  return <div className="empty" />
}
