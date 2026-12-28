import { useState, type HTMLAttributes } from 'react'
import { menuPlace, type MenuPlace } from '../components/ContextMenu'
import { dueText, tasksOnDay } from './tasks'
import { colorOf } from '../placing'
import type { TaskActions, TaskData } from './taskActions'
import { TaskMenu } from './TaskMenu'
import { listStyle, Tick } from './TaskPage'
import type { Account } from '../../../server/api/accounts.ts'
import type { Task } from '../../../server/api/tasks.ts'
import type { Settings } from '../../../server/api/settings.ts'
import { dayKey, on } from '../../../server/text/dates.ts'
import { clock } from '../times'

export type CalendarTasks = { data: TaskData | null; actions: TaskActions; onOpen: (task: Task) => void }

export function shownInCalendar(data: TaskData, { calendarDoneHidden, calendarTasksHidden }: Pick<Settings, 'calendarDoneHidden' | 'calendarTasksHidden'>): TaskData {
  return { ...data, tasks: data.tasks.filter((task) => !calendarTasksHidden.includes(task.list) && !(calendarDoneHidden && task.done)) }
}

export const tasksOn =(tasks: CalendarTasks | undefined, day: Date, now = new Date()) => (tasks ? tasksOnDay(tasks.data?.tasks ?? [], day, now) : [])

const TASK_DRAGGED = 'application/x-dispatch-task'

export function takesTasks(day: Date, { data, actions }: CalendarTasks): Pick<HTMLAttributes<HTMLElement>, 'onDragOver' | 'onDrop'> {
  return {
    onDragOver: (e) => e.dataTransfer.types.includes(TASK_DRAGGED) && (e.preventDefault(), (e.dataTransfer.dropEffect = 'move')),
    onDrop: (e) => {
      const task = data?.tasks.find((t) => t.id === e.dataTransfer.getData(TASK_DRAGGED))
      if (!task) return
      e.preventDefault()
      e.stopPropagation()
      const at = task.isTimed() ? new Date(task.due!) : null
      const due = at ? on(day, 0, at.getHours(), at.getMinutes()).toISOString() : dayKey(day)
      if (due !== task.due) actions.setDue([task], due)
    },
  }
}

export function DayTasks({ day, tasks, accounts }: { day: Date; tasks: CalendarTasks; accounts: Account[] }) {
  const { data, actions, onOpen } = tasks
  const now = new Date()
  const [menu, setMenu] = useState<{ task: Task; at: MenuPlace } | null>(null)
  const shown = tasksOn(tasks, day, now)
  if (!shown.length) return null
  return (
    <>
      {menu && <TaskMenu {...menu.at} tasks={[menu.task]} lists={data?.lists ?? []} actions={actions} onOpen={() => onOpen(menu.task)} onClose={() => setMenu(null)} />}
      {shown.map((task) => (
        <div
          key={task.id}
          className="day-task"
          data-done={task.done ? '' : undefined}
          draggable={!task.done}
          onDragStart={(e) => (e.stopPropagation(), e.dataTransfer.setData(TASK_DRAGGED, task.id), (e.dataTransfer.effectAllowed = 'move'))}
          style={listStyle(colorOf(task.listIn(data?.lists ?? []), accounts))}
          onContextMenu={(e) => (e.preventDefault(), e.stopPropagation(), setMenu({ task, at: menuPlace(e) }))}
        >
          <Tick task={task} onToggle={() => actions.toggleDone(task)} size="step" />
          <button className={task.isLate(now) ? 'day-task-title late' : 'day-task-title'} title={task.due ? `${task.title} · ${dueText(task.due, now)}` : task.title} onClick={() => onOpen(task)}>
            {task.isTimed() && !task.isLate(now) && <span className="muted">{clock(new Date(task.due!))} </span>}
            {task.title}
          </button>
        </div>
      ))}
    </>
  )
}
