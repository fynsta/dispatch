import { ContextMenu } from '../components/ContextMenu'
import type { Command } from '../components/Palette'
import { t } from '../i18n'
import { useKey } from '../keys'
import { canHave, snoozes, starrable } from './tasks'
import type { TaskActions } from './taskActions'
import type { Task, TaskList } from '../../../server/api/tasks.js'

export type TaskActionId = 'task-done' | 'task-due' | 'task-remind' | 'task-repeat' | 'task-important' | 'task-list' | 'task-mail' | 'task-delete'
type OnTasks = { label: string; available: boolean; run: () => void; why?: string }

/** What may be done to `tasks`, by shortcut ID: their keys, the buttons above their page and their menu all take it from here. */
export function onTasks(tasks: Task[], lists: TaskList[], actions: TaskActions): Record<TaskActionId, OnTasks> {
  const one = tasks.length === 1 ? tasks[0] : undefined
  const some = tasks.length > 0
  const step = tasks.some((task) => task.parent)
  const notOne = some && !one ? t('Pick one task for that.') : undefined
  const keeps = (what: 'reminder' | 'repeat', none: string) => ({ available: Boolean(one && canHave(one, lists, what)), why: notOne ?? (one && (one.parent ? t('A step goes with its task.') : none)) })
  const done = some && tasks.every((task) => task.done)
  const starred = some && tasks.every((task) => task.important)
  return {
    'task-done': { label: done ? t('Not done') : t('Done'), available: some, run: () => actions.toggleDone(tasks) },
    'task-due': { label: t('Another day…'), available: some, run: () => actions.pickDue(tasks) },
    'task-remind': { label: t('Remind…'), ...keeps('reminder', t('Its list keeps no reminders.')), run: () => one && actions.pickRemind(one) },
    'task-repeat': { label: t('Repeat…'), ...keeps('repeat', t('Its list keeps no repeats.')), run: () => one && actions.pickRepeat(one) },
    'task-important': {
      label: starred ? t('Unstar') : t('Star'),
      available: starrable(tasks, lists),
      why: step ? t('A step goes with its task.') : t('Its list keeps no stars.'),
      run: () => actions.star(tasks, !starred),
    },
    'task-list': { label: t('Move to another list…'), available: some && !step && Boolean(actions.pickList), why: step ? t('A step goes with its task.') : undefined, run: () => actions.pickList?.(tasks) },
    'task-mail': { label: t('Open the conversation'), available: Boolean(one?.mail && actions.openMail), run: () => one?.mail && actions.openMail?.(one.mail) },
    'task-delete': { label: t('Delete'), available: some, run: () => actions.remove(tasks) },
  }
}

/**
 * Task context menu (right-click or `.`) wherever a task appears (Tasks, calendar, day panel, conversation strip), on
 * `tasks`, those picked. `onOpen` shows them in Tasks from elsewhere, where Tasks' keys do other things, so the menu
 * shows them only in Tasks.
 */
export function TaskMenu({ tasks, lists, actions, x, y, onOpen, onClose }: { tasks: Task[]; lists: TaskList[]; actions: TaskActions; x: number; y: number; onOpen?: () => void; onClose: () => void }) {
  const key = useKey()
  const on = onTasks(tasks, lists, actions)
  const item = (id: TaskActionId, group = 'Task', more: Partial<Command> = {}): Command[] =>
    on[id].available ? [{ id, label: on[id].label, group, keys: onOpen ? undefined : key(id), run: on[id].run, ...more }] : []
  const one = tasks.length === 1 ? tasks[0] : undefined
  const items: Command[] = [
    ...(onOpen ? [{ id: 'task-show', label: t('Open in Tasks'), group: 'Task', run: onOpen }] : []),
    ...item('task-done'),
    ...(tasks.some((task) => task.done) ? [] : snoozes(new Date()).filter((s) => s.due !== one?.due).map((s) => ({ id: `task-snooze-${s.label}`, label: s.label, group: 'Snooze', run: () => actions.setDue(tasks, s.due) }))),
    ...item('task-due', 'Snooze'),
    ...item('task-remind'),
    ...item('task-repeat'),
    ...item('task-important'),
    ...item('task-list'),
    ...item('task-mail'),
    ...item('task-delete', 'Task', { danger: true }),
  ]
  return <ContextMenu x={x} y={y} items={items} withKeys={!onOpen} onClose={onClose} />
}
