import { useState, type HTMLAttributes } from 'react'
import { dueText, late, tasksOnDay } from './tasks'
import { colorOf } from '../placing'
import { timed } from '../../../server/tasks/due.ts'
import type { TaskActions, TaskData } from './taskActions'
import { TaskMenu } from './TaskMenu'
import { listStyle, Tick } from './TaskPage'
import type { Account } from '../../../server/api/accounts.js'
import type { Task } from '../../../server/api/tasks.js'
import type { Settings } from '../../../server/api/settings.js'
import { dayKey, on } from '../../../server/text/dates.ts'
import { clock } from '../times'

export type CalendarTasks = { data: TaskData | null; actions: TaskActions; onOpen: (task: Task) => void }

export const doneHiddenIn = (settings: Pick<Settings, 'calendarDoneHidden'>) => settings.calendarDoneHidden !== false

export function shownInCalendar(data: TaskData, settings: Pick<Settings, 'calendarDoneHidden' | 'calendarTasksHidden'>): TaskData {
  const hiddenLists = settings.calendarTasksHidden ?? []
  const doneHidden = doneHiddenIn(settings)
  return { ...data, tasks: data.tasks.filter((task) => !hiddenLists.includes(task.list) && !(doneHidden && task.done)) }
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
      const at = timed(task) ? new Date(task.due!) : null
      const due = at ? on(day, 0, at.getHours(), at.getMinutes()).toISOString() : dayKey(day)
      if (due !== task.due) actions.setDue([task], due)
    },
  }
}

export function DayTasks({ day, tasks, accounts }: { day: Date; tasks: CalendarTasks; accounts: Account[] }) {
  const { data, actions, onOpen } = tasks
  const now = new Date()
  const [menu, setMenu] = useState<{ task: Task; x: number; y: number } | null>(null)
  const shown = tasksOn(tasks, day, now)
  if (!shown.length) return null
  return (
    <>
      {menu && <TaskMenu tasks={[menu.task]} x={menu.x} y={menu.y} lists={data?.lists ?? []} actions={actions} onOpen={() => onOpen(menu.task)} onClose={() => setMenu(null)} />}
      {shown.map((task) => (
        <div
          key={task.id}
          className="day-task"
          data-done={task.done ? '' : undefined}
          draggable={!task.done}
          onDragStart={(e) => (e.stopPropagation(), e.dataTransfer.setData(TASK_DRAGGED, task.id), (e.dataTransfer.effectAllowed = 'move'))}
          style={listStyle(colorOf(data?.lists.find((l) => l.id === task.list), accounts))}
          onContextMenu={(e) => (e.preventDefault(), e.stopPropagation(), setMenu({ task, x: e.clientX, y: e.clientY }))}
        >
          <Tick task={task} onToggle={() => actions.toggleDone(task)} size="step" />
          <button className={late(task, now) ? 'day-task-title late' : 'day-task-title'} title={task.due ? `${task.title} · ${dueText(task.due, now)}` : task.title} onClick={() => onOpen(task)}>
            {timed(task) && !late(task, now) && <span className="muted">{clock(new Date(task.due!))} </span>}
            {task.title}
          </button>
        </div>
      ))}
    </>
  )
}
