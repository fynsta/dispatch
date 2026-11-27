import { accountName } from '../../../server/accounts/names.ts'
import { matchesTask } from '../../../server/query.ts'
import { isDueBy, timed } from '../../../server/tasks/due.ts'
import { addDays, dayKey, daysBetween, MORNING, msOf, on, sameDay, startOfDay } from '../../../server/text/dates.ts'
import { t } from '../i18n'
import { phrase } from '../../../server/text/i18n.ts'
import { repeatText } from '../calendar/repeat'
import { placeFor } from '../placing'
import { computer } from '../platform'
import { store, stored } from '../stored'
import { dayText, describe, fixedDay, monthText, nextWeek, thisEvening, thisWeekend } from '../times'
import type { TaskLine } from '../typedTimes'
import type { Account } from '../../../server/api/accounts.js'
import type { Task, TaskList } from '../../../server/api/tasks.js'

export const TASK_MODES = ['today', 'upcoming', 'anytime', 'starred', 'done', 'lists'] as const
export type TaskMode = (typeof TASK_MODES)[number]
export const isTaskMode = (text: string | undefined): text is TaskMode => (TASK_MODES as readonly string[]).includes(text ?? '')

export const WAITING = phrase('Your changes go through once its server can be reached.')

export type TaskGroup = { key: string; label: string; detail?: string; late?: boolean; list?: TaskList; tasks: Task[]; done?: Task[]; later?: Task[] }
type ListGroup = { id: string; name: string; account?: Account; lists: TaskList[] }

export const dueDay = (task: Pick<Task, 'due'>) => (task.due ? startOfDay(new Date(msOf(task.due))) : null)
export const repeatStart = (task: Pick<Task, 'due'>) => dueDay(task) ?? startOfDay(new Date())

export const repeatsOf = (task: Pick<Task, 'due'>, rule: string) => repeatText(rule, { start: repeatStart(task) })

export function late(task: Pick<Task, 'due' | 'done'>, now = new Date()) {
  if (!task.due || task.done) return false
  return timed(task) ? msOf(task.due) < now.getTime() : dueDay(task)! < startOfDay(now)
}

export function dueText(due: string, now = new Date(), { inSentence = false } = {}) {
  const at = new Date(msOf(due))
  return timed({ due }) ? describe(at, now, { inSentence }) : dayText(at, now, { inSentence })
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

export function remindTimes(task: Pick<Task, 'due'>, now: Date) {
  const day = dueDay(task)
  const morning = day && on(day, 0, MORNING)
  const evening = thisEvening(now)
  return [
    ...(timed(task) && msOf(task.due!) > now.getTime() ? [{ label: t('When it is due'), remind: task.due }] : []),
    ...(morning && morning > now ? [{ label: t('That morning'), remind: morning.toISOString() }] : []),
    ...(evening ? [{ label: t('This evening'), remind: evening.toISOString() }] : []),
    { label: t('Tomorrow morning'), remind: on(now, 1, MORNING).toISOString() },
    { label: t('No reminder'), remind: null },
  ]
}

export const dueOf = (line: Pick<TaskLine, 'due' | 'timed'>) => (!line.due ? null : line.timed ? line.due.toISOString() : dayKey(line.due))

export function listName(list: TaskList | undefined, accounts: Account[]) {
  if (!list) return t('No list')
  if (list.source === 'local') return `${onThisMac()} · ${ownName(list)}`
  if (list.kind === 'reminders') return [t('Reminders'), 'Reminders'].includes(list.name) ? list.name : `${t('Reminders')} · ${list.name}`
  const account = accounts.find((a) => a.id === list.source)
  return account ? `${accountName(account)} · ${list.name}` : list.name
}

export function listGroups(lists: TaskList[], accounts: Account[]): ListGroup[] {
  return [
    ...accounts.map((account) => ({ id: `tasks:${account.id}`, name: accountName(account), account, lists: lists.filter((l) => l.source === account.id) })),
    { id: 'tasks:local', name: onThisMac(), lists: lists.filter((l) => l.source === 'local') },
    { id: 'tasks:reminders', name: t('Reminders'), lists: lists.filter((l) => l.kind === 'reminders') },
  ].filter((g) => g.lists.length > 0)
}

export const onThisMac = () => computer(t('On this Mac'))

export const ownName = (list: TaskList) => (list.source === 'local' && list.id === 'local' && list.name === 'Tasks' ? t('Tasks') : list.name)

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

export const canHave = (task: Pick<Task, 'list' | 'parent'>, lists: TaskList[], what: keyof TaskList['keeps']) => !task.parent && lists.find((l) => l.id === task.list)?.keeps[what] !== false

export const movableTo = (tasks: Task[], list: TaskList) =>
  list.writable && !list.hidden && tasks.length > 0 && tasks.every((task) => !task.parent) && tasks.some((task) => task.list !== list.id)

export const starrable = (tasks: Task[], lists: TaskList[]) => tasks.length > 0 && tasks.every((task) => canHave(task, lists, 'important'))

export const byOrder = (a: Task, b: Task) => (a.position ?? Infinity) - (b.position ?? Infinity) || a.created.localeCompare(b.created)

export const stepsOf = (tasks: Task[], id: string) => tasks.filter((t) => t.parent === id).sort(byOrder)

export function topLevel(tasks: Task[]) {
  const ids = new Set(tasks.map((t) => t.id))
  return tasks.filter((t) => !t.parent || !ids.has(t.parent))
}

function byDue(a: Task, b: Task) {
  if (!a.due || !b.due) return Number(!a.due) - Number(!b.due) || byOrder(a, b)
  return dueDay(a)!.getTime() - dueDay(b)!.getTime() || Number(timed(b)) - Number(timed(a)) || msOf(a.due) - msOf(b.due) || byOrder(a, b)
}

const oldestDoneFirst = (a: Task, b: Task) => a.done!.localeCompare(b.done!)
const newestDoneFirst = (a: Task, b: Task) => oldestDoneFirst(b, a)

const slotOf = (task: Pick<Task, 'due'>) => (!task.due ? '' : timed(task) ? task.due : dayKey(dueDay(task)!))

const ordersByDue = (mode: TaskMode) => mode === 'today' || mode === 'upcoming'

export function reordered(group: Task[], id: string, { by, to }: { by?: number; to?: string }, mode: TaskMode): string[] | null {
  const from = group.findIndex((task) => task.id === id)
  const target = to ? group.findIndex((task) => task.id === to) : from + (by ?? 0)
  if (from < 0 || target < 0 || target >= group.length || target === from) return null
  const [low, high] = [Math.min(from, target), Math.max(from, target)]
  if (ordersByDue(mode) && group.slice(low, high + 1).some((task) => slotOf(task) !== slotOf(group[from]))) return null
  const moved = group.slice(low, high + 1).filter((task) => task.id !== id)
  moved.splice(target < from ? 0 : moved.length, 0, group[from])
  return moved.map((task) => task.id)
}

export function withOrder(tasks: Task[], ids: string[]) {
  let last = Math.max(0, ...tasks.map((task) => task.position ?? 0))
  const placed = new Map(tasks.filter((task) => task.position != null).map((task) => [task.id, task.position!]))
  for (const task of tasks.filter((task) => task.position == null).sort(byOrder)) placed.set(task.id, ++last)
  const places = ids.map((id) => placed.get(id)!).sort((a, b) => a - b)
  ids.forEach((id, i) => placed.set(id, places[i]))
  return tasks.map((task) => ({ ...task, position: placed.get(task.id)! }))
}

export function matches(task: Task, text: string, lists: TaskList[]) {
  const list = lists.find((l) => l.id === task.list)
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
  const overdue = open.filter((t) => late(t, now))
  const due = open.filter((t) => !late(t, now) && t.due && sameDay(dueDay(t)!, now))
  const done = tasks.filter((t) => t.done && sameDay(new Date(t.done), now)).sort(oldestDoneFirst)
  return [
    ...(overdue.length ? [{ key: 'overdue', label: t('Overdue'), late: true, tasks: overdue }] : []),
    { key: 'today', label: t('Today'), tasks: due, done, later: open.filter((t) => !t.due) },
  ]
}

function upcomingGroups(open: Task[], now: Date): TaskGroup[] {
  const today = startOfDay(now)
  return groupedBy(open.filter((t) => t.due && dueDay(t)! > today), (task) => {
    const day = dueDay(task)!
    const days = daysBetween(today, day)
    return days < 8
      ? { key: dayKey(day), label: dayText(day, now), ...(days < 7 && { detail: fixedDay(day, now) }) }
      : { key: `${day.getFullYear()}-${day.getMonth()}`, label: monthText(day, now) }
  })
}

const doneGroups = (tasks: Task[], now: Date) =>
  groupedBy(tasks.filter((t) => t.done).sort(newestDoneFirst), (task) => {
    const key = dayKey(new Date(task.done!))
    return { key, label: dueText(key, now) }
  })

const groupsByList = (tasks: Task[], lists: TaskList[]): TaskGroup[] =>
  lists.filter((l) => !l.hidden).map((list) => ({
    key: list.id,
    label: list.name,
    list,
    tasks: tasks.filter((t) => !t.done && t.list === list.id).sort(byOrder),
    done: tasks.filter((t) => t.done && t.list === list.id).sort(newestDoneFirst),
  }))

export function groupsOf(mode: TaskMode, all: Task[], lists: TaskList[], now = new Date()): TaskGroup[] {
  const tasks = topLevel(all)
  const open = tasks.filter((t) => !t.done).sort(byDue)
  if (mode === 'today') return todayGroups(tasks, open, now)
  if (mode === 'upcoming') return upcomingGroups(open, now)
  if (mode === 'anytime') return [{ key: 'anytime', label: t('No day'), tasks: open.filter((t) => !t.due) }]
  if (mode === 'starred') return [{ key: 'starred', label: t('Starred'), tasks: open.filter((t) => t.important) }]
  if (mode === 'done') return doneGroups(tasks, now)
  return groupsByList(tasks, lists)
}

export const dueCount = (tasks: Task[], now = new Date()) => tasks.filter((t) => isDueBy(t, dayKey(now))).length

export function tasksByMail(tasks: Task[]) {
  const found = new Map<string, Task>()
  for (const task of tasks) if (task.mail && !task.done && !found.has(task.mail.messageId)) found.set(task.mail.messageId, task)
  return found
}

export const taskMark = (task: Task) => (task.due ? t('Task: {title}, due {when}', { title: task.title, when: dueText(task.due, new Date(), { inSentence: true }) }) : t('Task: {title}', { title: task.title }))

export function tasksOnDay(tasks: Task[], day: Date, now = new Date()) {
  const today = startOfDay(now)
  const overdue = (t: Task) => !t.done && dueDay(t)! < today
  const dueThatDay = (t: Task) => sameDay(dueDay(t)!, day)
  return topLevel(tasks)
    .filter((t) => t.due && (sameDay(day, now) ? dueThatDay(t) || overdue(t) : dueThatDay(t) && !overdue(t)))
    .sort(byDue)
}
