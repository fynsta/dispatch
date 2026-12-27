import { useRef } from 'react'
import { EventDetail } from '../calendar/EventDetail'
import { useCalendarLooks } from '../calendar/calendar'
import { FilePreview } from '../mail/FilePreview'
import { TaskPage } from '../tasks/TaskPage'
import type { Entry } from '../list/entries'
import type { AppScope } from './scope'

export function EntryPreview({ entry, calendar, tasks, accounts, largeFiles, onPerson, onClose }: { entry: Entry; onPerson: (address: string) => void; onClose: () => void } & Pick<AppScope, 'calendar' | 'tasks' | 'accounts' | 'largeFiles'>) {
  const titleField = useRef<HTMLInputElement>(null)
  const { cardOf } = useCalendarLooks(calendar.calendars, accounts)
  if (entry.kind === 'event')
    return (
      <div className="result-preview">
        <EventDetail key={entry.event.id} id={entry.event.id} occurrence={entry.event} {...cardOf(entry.event)} version={calendar.calendarVersion} renamed={calendar.renamed} actions={calendar.dialogs.actions} onClose={onClose} onPerson={onPerson} onOpenMail={tasks.openTaskMail} />
      </div>
    )
  if (entry.kind === 'file') return <FilePreview entry={entry} open={largeFiles.open} openMessage={largeFiles.openMessage} />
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
