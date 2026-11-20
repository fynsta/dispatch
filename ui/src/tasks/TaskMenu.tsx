import { ContextMenu } from '../components/ContextMenu'
import type { Command } from '../components/Palette'
import { t } from '../i18n'
import { useKey } from '../keys'
import { canHave, snoozes } from './tasks'
import type { TaskActions } from './taskActions'
import type { Task, TaskList } from '../../../server/api/tasks.js'

/** Task context menu (right-click or `.`) wherever a task appears (Tasks, calendar, day panel, conversation strip), each item with its key. `onOpen` shows the task in Tasks from elsewhere. */
export function TaskMenu({ task, lists, actions, x, y, onOpen, onClose }: { task: Task; lists: TaskList[]; actions: TaskActions; x: number; y: number; onOpen?: () => void; onClose: () => void }) {
  const key = useKey()
  const item = (id: string, label: string, run: () => void, keyOf?: string, group = 'Task'): Command => ({ id, label, group, keys: keyOf && key(keyOf), run })
  const items: Command[] = [
    ...(onOpen ? [item('task-show', t('Open in Tasks'), onOpen)] : []),
    item('task-done', task.done ? t('Not done') : t('Done'), () => actions.toggleDone(task), 'task-done'),
    ...(task.done ? [] : snoozes(new Date()).filter((s) => s.due !== task.due).map((s) => item(`task-snooze-${s.label}`, s.label, () => actions.setDue([task], s.due), undefined, 'Snooze'))),
    item('task-due', t('Another day…'), () => actions.pickDue(task), 'task-due', 'Snooze'),
    ...(canHave(task, lists, 'reminder') ? [item('task-remind', t('Remind…'), () => actions.pickRemind(task), 'task-remind')] : []),
    ...(canHave(task, lists, 'repeat') ? [item('task-repeat', t('Repeat…'), () => actions.pickRepeat(task), 'task-repeat')] : []),
    ...(canHave(task, lists, 'important') ? [item('task-important', task.important ? t('Unstar') : t('Star'), () => actions.star([task], !task.important), 'task-important')] : []),
    ...(!task.parent && actions.pickList ? [item('task-list', t('Move to another list…'), () => actions.pickList!([task]), 'task-list')] : []),
    ...(task.mail && actions.openMail ? [item('task-mail', t('Open the conversation'), () => actions.openMail!(task.mail!), 'task-mail')] : []),
    { ...item('task-delete', t('Delete'), () => actions.remove(task), 'task-delete'), danger: true },
  ]
  return <ContextMenu x={x} y={y} items={items} withKeys onClose={onClose} />
}
