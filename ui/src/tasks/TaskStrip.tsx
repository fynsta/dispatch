import { useState } from 'react'
import { menuPlace, type MenuPlace } from '../components/ContextMenu'
import { t } from '../i18n'
import { titled, useKey } from '../keys'
import { dueText } from './tasks'
import type { TaskActions } from './taskActions'
import { TaskMenu } from './TaskMenu'
import { Tick } from './TaskPage'
import type { Task, TaskList } from '../../../server/api/tasks.ts'

export function TaskStrip({ task, lists, actions, onOpen }: { task: Task; lists: TaskList[]; actions: TaskActions; onOpen: () => void }) {
  const key = useKey()
  const now = new Date()
  const [menu, setMenu] = useState<MenuPlace | null>(null)
  return (
    <div className="task-strip" role="note" aria-label={t('Task: {title}', { title: task.title })} onContextMenu={(e) => (e.preventDefault(), setMenu(menuPlace(e)))}>
      {menu && <TaskMenu tasks={[task]} lists={lists} actions={actions} {...menu} onOpen={onOpen} onClose={() => setMenu(null)} />}
      <Tick task={task} onToggle={() => actions.toggleDone(task)} />
      <span className="what">
        <strong>{task.title}</strong>
        {task.due && <span className={task.isLate(now) ? 'due late' : 'due'}>{t('due {when}', { when: dueText(task.due, now, { inSentence: true }) })}</span>}
      </span>
      <button className="ghost" title={titled(t('Open in Tasks'), key('tasks'))} onClick={onOpen}>
        {t('Open in Tasks')}
      </button>
    </div>
  )
}
