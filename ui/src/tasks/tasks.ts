import { accountName } from '../../../server/accounts/names.ts'
import { matchesTask } from '../../../server/query.ts'
import { dueDay, timed } from '../../../server/tasks/due.ts'
import { addDays, dayKey, daysBetween, msOf, on, sameDay, startOfDay } from '../../../server/text/dates.ts'
import { t } from '../i18n'
import { phrase } from '../../../server/text/i18n.ts'
import { repeatText } from '../calendar/repeat'
import { placeFor } from '../placing'
import { computer } from '../platform'
import { store, stored } from '../stored'
import { dayText, describe, fixedDay, monthText, nextWeek, thisEvening, thisWeekend } from '../times'
import { morning } from '../morning'
import type { TaskLine } from '../../../server/text/typedTimes.ts'
import type { Account } from '../../../server/api/accounts.ts'
import { Task, type TaskList } from '../../../server/api/tasks.ts'

export const TASK_MODES = ['today', 'upcoming', 'anytime', 'starred', 'done', 'lists'] as const
export type TaskMode = (typeof TASK_MODES)[number]
export const isTaskMode = (text: string | undefined): text is TaskMode => (TASK_MODES as readonly string[]).includes(text ?? '')

export const WAITING = phrase('Your changes wait until its server is back.')

export type TaskGroup = { key: string; label: string; detail?: string; late?: boolean; list?: TaskList; tasks: Task[]; done?: Task[]; later?: Task[] }
type ListGroup = { id: string; name: string; account?: Account; lists: TaskList[] }

export const repeatStart = (due: string | null) => dueDay(due) ?? startOfDay(new Date())

export const repeatsOf = (due: string | null, rule: string) => repeatText(rule, { start: repeatStart(due) })

export function dueText(due: string, now = new Date(), { inSentence = false } = {}) {
  const at = new Date(msOf(due))
  return timed(due) ? describe(at, now, { inSentence }) : dayText(at, now, { inSentence })
}

export function snoozes(now: Date) {
  const weekend = thisWeekend(now)
  return [
    { label: t('Today'), due: dayKey(now) },
    { label: t('Tomorrow'), due: dayKey(addDays(now, 1)) },
    ...(weekend ? [{ label: t('This weekend'), due: dayKey(weekend) }] : []),
    { label: t('Next week'), due: dayKey(nextWeek(now)) },
  ]
}

export function remindTimes(task: Task, now: Date) {
  const day = task.dueDay()
  const thatMorning = day && on(day, 0, morning())
  const evening = thisEvening(now)
  return [
    ...(task.isTimed() && msOf(task.due!) > now.getTime() ? [{ label: t('When it is due'), remind: task.due }] : []),
    ...(thatMorning && thatMorning > now ? [{ label: t('That morning'), remind: thatMorning.toISOString() }] : []),
    ...(evening ? [{ label: t('This evening'), remind: evening.toISOString() }] : []),
    { label: t('Tomorrow morning'), remind: on(now, 1, morning()).toISOString() },
    { label: t('No reminder'), remind: null },
  ]
}

export const dueOf = (line: Pick<TaskLine, 'due' | 'timed'>) => (!line.due ? null : line.timed ? line.due.toISOString() : dayKey(line.due))

export function listName(list: TaskList | undefined, accounts: Account[]) {
  if (!list) return t('No list')
  if (list.isLocal()) return `${onThisMac()} · ${ownName(list)}`
  if (list.isReminders()) return [t('Reminders'), 'Reminders'].includes(list.name) ? list.name : `${t('Reminders')} · ${list.name}`
  const account = accounts.find((a) => a.id === list.source)
  return account ? `${accountName(account)} · ${list.name}` : list.name
}

export function listGroups(lists: TaskList[], accounts: Account[]): ListGroup[] {
  return [
    ...accounts.map((account) => ({ id: `tasks:${account.id}`, name: accountName(account), account, lists: lists.filter((l) => l.source === account.id) })),
    { id: 'tasks:local', name: onThisMac(), lists: lists.filter((l) => l.isLocal()) },
    { id: 'tasks:reminders', name: t('Reminders'), lists: lists.filter((l) => l.isReminders()) },
  ].filter((g) => g.lists.length > 0)
}

export const onThisMac = () => computer(t('On this Mac'))

export const ownName = (list: TaskList) => (list.isDefault() ? t('Tasks') : list.name)

export const soleList = (group: Omit<ListGroup, 'id'>) => !group.account && group.lists.length === 1 && ownName(group.lists[0]) === group.name

export const listFor = (lists: TaskList[], { accountId, last }: { accountId?: string | null; last?: string | null } = {}) =>
  placeFor(
    lists.filter((l) => l.writable),
    (l) => Boolean(accountId) && l.source === accountId,
    last,
  )

const LAST_LIST = 'tasks.list'
export const lastList = () => stored<string>(LAST_LIST)
export const rememberList = (id: string) => store(LAST_LIST, id)

export const starrable = (tasks: Task[], lists: TaskList[]) => tasks.length > 0 && tasks.every((task) => task.canHave(lists, 'important'))

export function topLevel(tasks: Task[]) {
  const ids = new Set(tasks.map((t) => t.id))
  return tasks.filter((t) => !t.isStep() || !ids.has(t.parent!))
}

const ordersByDue = (mode: TaskMode) => mode === 'today' || mode === 'upcoming'

export function reordered(group: Task[], id: string, { by, to }: { by?: number; to?: string }, mode: TaskMode): string[] | null {
  const from = group.findIndex((task) => task.id === id)
  const target = to ? group.findIndex((task) => task.id === to) : from + (by ?? 0)
  if (from < 0 || target < 0 || target >= group.length || target === from) return null
  const [low, high] = [Math.min(from, target), Math.max(from, target)]
  if (ordersByDue(mode) && group.slice(low, high + 1).some((task) => task.dueSlot() !== group[from].dueSlot())) return null
  const moved = group.slice(low, high + 1).filter((task) => task.id !== id)
  moved.splice(target < from ? 0 : moved.length, 0, group[from])
  return moved.map((task) => task.id)
}

export function withOrder(tasks: Task[], ids: string[]) {
  let last = Math.max(0, ...tasks.map((task) => task.position ?? 0))
  const placed = new Map(tasks.filter((task) => task.position != null).map((task) => [task.id, task.position!]))
  for (const task of tasks.filter((task) => task.position == null).sort(Task.byOrder)) placed.set(task.id, ++last)
  const places = ids.map((id) => placed.get(id)!).sort((a, b) => a - b)
  ids.forEach((id, i) => placed.set(id, places[i]))
  return tasks.map((task) => task.with({ position: placed.get(task.id)! }))
}

export function matches(task: Task, text: string, lists: TaskList[]) {
  const list = task.listIn(lists)
  return matchesTask(text, { ...task, list: list && ownName(list) })
}

function groupedBy(tasks: Task[], groupOf: (task: Task) => Omit<TaskGroup, 'tasks'>): TaskGroup[] {
  const groups = new Map<string, TaskGroup>()
  for (const task of tasks) {
    const group = groupOf(task)
    if (!groups.has(group.key)) groups.set(group.key, { ...group, tasks: [] })
    groups.get(group.key)!.tasks.push(task)
  }
  return [...groups.values()]
}

function todayGroups(tasks: Task[], open: Task[], now: Date): TaskGroup[] {
  const overdue = open.filter((t) => t.isLate(now))
  const due = open.filter((t) => !t.isLate(now) && t.due && sameDay(t.dueDay()!, now))
  const done = tasks.filter((t) => t.done && sameDay(new Date(t.done), now)).sort(Task.oldestDoneFirst)
  return [
    ...(overdue.length ? [{ key: 'overdue', label: t('Overdue'), late: true, tasks: overdue }] : []),
    { key: 'today', label: t('Today'), tasks: due, done, later: open.filter((t) => !t.due) },
  ]
}

function upcomingGroups(open: Task[], now: Date): TaskGroup[] {
  const today = startOfDay(now)
  return groupedBy(open.filter((t) => t.due && t.dueDay()! > today), (task) => {
    const day = task.dueDay()!
    const days = daysBetween(today, day)
    return days < 8
      ? { key: dayKey(day), label: dayText(day, now), ...(days < 7 && { detail: fixedDay(day, now) }) }
      : { key: `${day.getFullYear()}-${day.getMonth()}`, label: monthText(day, now) }
  })
}

const doneGroups = (tasks: Task[], now: Date) =>
  groupedBy(tasks.filter((t) => t.done).sort(Task.newestDoneFirst), (task) => {
    const key = dayKey(new Date(task.done!))
    return { key, label: dueText(key, now) }
  })

const groupsByList = (tasks: Task[], lists: TaskList[]): TaskGroup[] =>
  lists.filter((l) => !l.hidden).map((list) => ({
    key: list.id,
    label: list.name,
    list,
    tasks: tasks.filter((t) => !t.done && t.list === list.id).sort(Task.byOrder),
    done: tasks.filter((t) => t.done && t.list === list.id).sort(Task.newestDoneFirst),
  }))

export function groupsOf(mode: TaskMode, all: Task[], lists: TaskList[], now = new Date()): TaskGroup[] {
  const tasks = topLevel(all)
  const open = tasks.filter((t) => !t.done).sort(Task.byDue)
  if (mode === 'today') return todayGroups(tasks, open, now)
  if (mode === 'upcoming') return upcomingGroups(open, now)
  if (mode === 'anytime') return [{ key: 'anytime', label: t('No day'), tasks: open.filter((t) => !t.due) }]
  if (mode === 'starred') return [{ key: 'starred', label: t('Starred'), tasks: open.filter((t) => t.important) }]
  if (mode === 'done') return doneGroups(tasks, now)
  return groupsByList(tasks, lists)
}

export function tasksByMail(tasks: Task[]) {
  const found = new Map<string, Task>()
  for (const task of tasks) if (task.mail && !task.done && !found.has(task.mail.messageId)) found.set(task.mail.messageId, task)
  return found
}

export const taskMark = (task: Task) => (task.due ? t('Task: {title}, due {when}', { title: task.title, when: dueText(task.due, new Date(), { inSentence: true }) }) : t('Task: {title}', { title: task.title }))

export function tasksOnDay(tasks: Task[], day: Date, now = new Date()) {
  const dueThatDay = (t: Task) => sameDay(t.dueDay()!, day)
  return topLevel(tasks)
    .filter((t) => t.due && (sameDay(day, now) ? dueThatDay(t) || t.isLate(now) : dueThatDay(t) && !t.isLate(now)))
    .sort(Task.byDue)
}
