import { useState, type HTMLAttributes } from 'react'
import { dueText, late, tasksOnDay } from './tasks'
import { colorOf } from '../calendar/calendar'
import { timed } from '../../../server/tasks/due.ts'
import type { TaskActions, TaskData } from './taskActions'
import { TaskMenu } from './TaskMenu'
import { listStyle, Tick } from './TaskPage'
import type { Account } from '../../../server/api/accounts.js'
import type { Task } from '../../../server/api/tasks.js'
import { dayKey } from '../../../server/text/dates.ts'
import { clock } from '../times'

/** Tasks drawn on their days in the calendar: the data, the actions that change them, and opening one in Tasks. */
export type CalendarTasks = { data: TaskData | null; actions: TaskActions; onOpen: (task: Task) => void }

/** Drag data type carrying a task's ID, for a calendar day to accept the drop. */
const TASK_DRAGGED = 'application/x-dispatch-task'

/** Drop handlers for a calendar day: a dropped task becomes due that day, keeping its time of day. */
export function takesTasks(day: Date, { data, actions }: CalendarTasks): Pick<HTMLAttributes<HTMLElement>, 'onDragOver' | 'onDrop'> {
  return {
    onDragOver: (e) => e.dataTransfer.types.includes(TASK_DRAGGED) && (e.preventDefault(), (e.dataTransfer.dropEffect = 'move')),
    onDrop: (e) => {
      const task = data?.tasks.find((t) => t.id === e.dataTransfer.getData(TASK_DRAGGED))
      if (!task) return
      e.preventDefault()
      e.stopPropagation()
      const at = timed(task) ? new Date(task.due!) : null
      const due = at ? new Date(day.getFullYear(), day.getMonth(), day.getDate(), at.getHours(), at.getMinutes()).toISOString() : dayKey(day)
      if (due !== task.due) actions.setDue([task], due)
    },
  }
}

/** A day's tasks in the calendar or the day panel, above the hours next to the all-day events: each has a tick ring, a click shows it in Tasks, and dragging it to another day (see `takesTasks`) makes it due then. */
export function DayTasks({ day, tasks: { data, actions, onOpen }, accounts }: { day: Date; tasks: CalendarTasks; accounts: Account[] }) {
  const now = new Date()
  const [menu, setMenu] = useState<{ task: Task; x: number; y: number } | null>(null)
  const shown = tasksOnDay(data?.tasks ?? [], day, now)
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
