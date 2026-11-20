import { useState } from 'react'
import { t } from '../i18n'
import { titled, useKey } from '../keys'
import { dueText, late } from './tasks'
import type { TaskActions } from './taskActions'
import { TaskMenu } from './TaskMenu'
import { Tick } from './TaskPage'
import type { Task, TaskList } from '../../../server/api/tasks.js'

/** Strip above a conversation that has a task: tick ring, the task with its due date, and a link to it in Tasks. */
export function TaskStrip({ task, lists, actions, onOpen }: { task: Task; lists: TaskList[]; actions: TaskActions; onOpen: () => void }) {
  const key = useKey()
  const now = new Date()
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  return (
    <div className="task-strip" role="note" aria-label={t('Task: {title}', { title: task.title })} onContextMenu={(e) => (e.preventDefault(), setMenu({ x: e.clientX, y: e.clientY }))}>
      {menu && <TaskMenu task={task} lists={lists} actions={actions} {...menu} onOpen={onOpen} onClose={() => setMenu(null)} />}
      <Tick task={task} onToggle={() => actions.toggleDone(task)} />
      <span className="what">
        <strong>{task.title}</strong>
        {task.due && <span className={late(task, now) ? 'due late' : 'due'}>{t('due {when}', { when: dueText(task.due, now, { full: true, inSentence: true }) })}</span>}
      </span>
      <button className="ghost" title={titled(t('Open in Tasks'), key('tasks'))} onClick={onOpen}>
        {t('Open in Tasks')}
      </button>
    </div>
  )
}
