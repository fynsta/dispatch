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

/*
 * Task grouping and display helpers (see TASKS.md): which tasks each view mode shows and how, and how a task's due day,
 * list and color are presented. Shared by the Tasks view and the mail side.
 */

/** The Tasks view modes, in the order of their keys, ⇧⌘1 to ⇧⌘6, whose shortcuts (`tasks-<mode>`) name them. */
export type TaskMode = 'today' | 'upcoming' | 'anytime' | 'starred' | 'done' | 'lists'
/** What a list whose server can't be reached says. */
export const WAITING = phrase('What you change in it waits until its server can be reached.')

export const TASK_MODES: { mode: TaskMode }[] = [{ mode: 'today' }, { mode: 'upcoming' }, { mode: 'anytime' }, { mode: 'starred' }, { mode: 'done' }, { mode: 'lists' }]

/** A heading with its tasks: `late` marks the overdue group, `done` holds completed tasks folded away, `later` those without a day to plan in. */
export type TaskGroup = { key: string; label: string; detail?: string; late?: boolean; list?: TaskList; tasks: Task[]; done?: Task[]; later?: Task[] }

/** Midnight of the due day, or null. */
export const dueDay = (task: Pick<Task, 'due'>) => (task.due ? startOfDay(new Date(msOf(task.due))) : null)
/** The day a task's repeats count from: its due day, else today. */
export const repeatStart = (task: Pick<Task, 'due'>) => dueDay(task) ?? startOfDay(new Date())

/** How a task repeats in words, counted from its due day as its picker counts them. */
export const repeatsOf = (task: Pick<Task, 'due'>, rule: string) => repeatText(rule, { start: repeatStart(task) })

/** Whether a task is overdue: past its time, or past its due day. */
export function late(task: Pick<Task, 'due' | 'done'>, now = new Date()) {
  if (!task.due || task.done) return false
  return timed(task) ? msOf(task.due) < now.getTime() : dueDay(task)! < startOfDay(now)
}


/** A task's due day, with its time when it has one: "Tomorrow", "Today, 10:00". */
export function dueText(due: string, now = new Date(), { inSentence = false } = {}) {
  const at = new Date(msOf(due))
  return timed({ due }) ? describe(at, now, { inSentence }) : dayText(at, now, { inSentence })
}

/** Quick due-day choices: today, tomorrow, this weekend and next week, on the days snoozing takes them to. */
export function snoozes(now: Date) {
  const weekend = thisWeekend(now)
  return [
    { label: t('Today'), due: dayKey(now) },
    { label: t('Tomorrow'), due: dayKey(addDays(now, 1)) },
    ...(weekend ? [{ label: t('This weekend'), due: dayKey(weekend) }] : []),
    { label: t('Next week'), due: dayKey(nextWeek(now)) },
  ]
}

/** Quick reminder choices: when it is due (a time to come), that day's morning (to come), this evening, tomorrow morning, none. */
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

/** A task's stored `due`: YYYY-MM-DD for a day, an ISO instant for a time. */
export const dueOf = (line: Pick<TaskLine, 'due' | 'timed'>) => (!line.due ? null : line.timed ? line.due.toISOString() : dayKey(line.due))

/** Display name of a list: "account · list", "Reminders · list", or a local list's own name (the first is "On this Mac" until renamed). */
export function listName(list: TaskList | undefined, accounts: Account[]) {
  if (!list) return t('No list')
  if (list.source === 'local') return ownName(list)
  // Apple's default list is already called Reminders; don't repeat the word.
  if (list.kind === 'reminders') return [t('Reminders'), 'Reminders'].includes(list.name) ? list.name : `${t('Reminders')} · ${list.name}`
  const account = accounts.find((a) => a.id === list.source)
  return account ? `${accountName(account)} · ${list.name}` : list.name
}

/** Lists grouped for the sidebars, as calendars are: per account, local, and Reminders, each list under its own name. `id` is the key in `collapsed`. */
export function listGroups(lists: TaskList[], accounts: Account[]): { id: string; name: string; account?: Account; lists: TaskList[] }[] {
  return [
    ...accounts.map((account) => ({ id: `tasks:${account.id}`, name: accountName(account), account, lists: lists.filter((l) => l.source === account.id) })),
    { id: 'tasks:local', name: computer(t('On this Mac')), lists: lists.filter((l) => l.source === 'local') },
    { id: 'tasks:reminders', name: t('Reminders'), lists: lists.filter((l) => l.kind === 'reminders') },
  ].filter((g) => g.lists.length > 0)
}

/** A list's own name under its group heading. The default local list is stored as "On this Mac" but shown translated (and as "this computer" on Windows and Linux). */
export const ownName = (list: TaskList) => (list.source === 'local' && list.id === 'local' && list.name === 'On this Mac' ? computer(t('On this Mac')) : list.name)

/** Whether a group holds a single list with the group's own name (the lone "On this Mac" list), shown as one row without a heading. */
export const soleList = (group: { name: string; account?: Account; lists: TaskList[] }) => !group.account && group.lists.length === 1 && ownName(group.lists[0]) === group.name


/** The list for a new task (see placeFor): the mail account's own list, else the last used. */
export const listFor = (lists: TaskList[], { accountId, last }: { accountId?: string | null; last?: string | null } = {}) =>
  placeFor(
    lists.filter((l) => l.writable),
    (l) => Boolean(accountId) && l.source === accountId,
    last,
  )

const LAST_LIST = 'tasks.list'
/** The list a task was last made in, which a new one goes to by default. */
export const lastList = () => stored<string>(LAST_LIST)
export const rememberList = (id: string) => store(LAST_LIST, id)

/** Whether a task, not a step, can have `what`: its list keeps it. */
export const canHave = (task: Pick<Task, 'list' | 'parent'>, lists: TaskList[], what: keyof TaskList['keeps']) => !task.parent && lists.find((l) => l.id === task.list)?.keeps[what] !== false

/** Whether `tasks` can be moved into `list`: one shown that takes changes and isn't theirs already, and no step, which goes with its task. */
export const movableTo = (tasks: Task[], list: TaskList) =>
  list.writable && !list.hidden && tasks.length > 0 && tasks.every((task) => !task.parent) && tasks.some((task) => task.list !== list.id)

/** Whether all the tasks can be starred. */
export const starrable = (tasks: Task[], lists: TaskList[]) => tasks.length > 0 && tasks.every((task) => canHave(task, lists, 'important'))

/** User-defined order; tasks never reordered come last, by creation time. */
export const byOrder = (a: Task, b: Task) => (a.position ?? Infinity) - (b.position ?? Infinity) || a.created.localeCompare(b.created)

/** A task's steps (subtasks), in order. */
export const stepsOf = (tasks: Task[], id: string) => tasks.filter((t) => t.parent === id).sort(byOrder)

/** Tasks that aren't steps of another task, ordered by due date, then creation. */
export function topLevel(tasks: Task[]) {
  const ids = new Set(tasks.map((t) => t.id))
  return tasks.filter((t) => !t.parent || !ids.has(t.parent))
}

/** Sort by due day (undated last); within a day, timed tasks first by time; then by user order. */
const byDue = (a: Task, b: Task) => (a.due && b.due ? dueDay(a)!.getTime() - dueDay(b)!.getTime() || Number(timed(b)) - Number(timed(a)) || msOf(a.due) - msOf(b.due) : a.due ? -1 : b.due ? 1 : 0) || byOrder(a, b)

/** Key of a task's due slot: tasks with the same slot can be reordered among themselves in day-ordered views. */
export const slotOf = (task: Pick<Task, 'due'>) => (!task.due ? '' : timed(task) ? task.due : dayKey(dueDay(task)!))

/** Whether `mode` orders tasks by due day, so only tasks in the same slot can swap places. */
export const byDay = (mode: TaskMode) => mode === 'today' || mode === 'upcoming'

/**
 * IDs of the tasks affected by moving task `id` `by` places in its group, in their new order, for the server to reassign
 * their positions among themselves. null when the move is impossible: past either end, or past a task of another day in
 * day-ordered modes. `to` moves it to that task's place instead (a drop).
 */
export function reordered(group: Task[], id: string, { by, to }: { by?: number; to?: string }, mode: TaskMode): string[] | null {
  const from = group.findIndex((task) => task.id === id)
  const target = to ? group.findIndex((task) => task.id === to) : from + (by ?? 0)
  if (from < 0 || target < 0 || target >= group.length || target === from) return null
  const [low, high] = [Math.min(from, target), Math.max(from, target)]
  if (byDay(mode) && group.slice(low, high + 1).some((task) => slotOf(task) !== slotOf(group[from]))) return null
  const moved = group.slice(low, high + 1).filter((task) => task.id !== id)
  // Moving down puts it after the task it passes; moving up (or dropping on a task above) puts it first.
  moved.splice(target < from ? 0 : moved.length, 0, group[from])
  return moved.map((task) => task.id)
}

/**
 * Applies a new order for `ids` among themselves, mirroring the server: first every task gets a position (unordered ones
 * after the rest, by creation), then `ids` take the positions they held, in the new order.
 */
export function withOrder(tasks: Task[], ids: string[]) {
  let last = Math.max(0, ...tasks.map((task) => task.position ?? 0))
  const placed = new Map(tasks.filter((task) => task.position != null).map((task) => [task.id, task.position!]))
  for (const task of tasks.filter((task) => task.position == null).sort(byOrder)) placed.set(task.id, ++last)
  const places = ids.map((id) => placed.get(id)!).sort((a, b) => a - b)
  ids.forEach((id, i) => placed.set(id, places[i]))
  return tasks.map((task) => ({ ...task, position: placed.get(task.id)! }))
}

/** Whether a task matches a search (`matchesTask`), its list going by the name the sidebar shows. */
export function matches(task: Task, text: string, lists: TaskList[]) {
  const list = lists.find((l) => l.id === task.list)
  return matchesTask(text, { ...task, list: list && ownName(list) })
}

/**
 * The groups of each view mode. Today: overdue, then today's, with tasks done today and undated tasks (to plan) folded
 * under them. Upcoming: from tomorrow, by day for a week, then by month. Anytime: undated tasks. Lists: each list's
 * tasks in user order, done ones folded at the foot. Steps belong to their task and aren't listed separately.
 */
export function groupsOf(mode: TaskMode, all: Task[], lists: TaskList[], now = new Date()): TaskGroup[] {
  const tasks = topLevel(all)
  const open = tasks.filter((t) => !t.done).sort(byDue)
  const today = startOfDay(now)
  if (mode === 'today') {
    const overdue = open.filter((t) => late(t, now))
    const due = open.filter((t) => !late(t, now) && t.due && sameDay(dueDay(t)!, today))
    const done = tasks.filter((t) => t.done && sameDay(new Date(t.done), now)).sort((a, b) => a.done!.localeCompare(b.done!))
    return [
      ...(overdue.length ? [{ key: 'overdue', label: t('Overdue'), late: true, tasks: overdue }] : []),
      { key: 'today', label: t('Today'), tasks: due, done, later: open.filter((t) => !t.due) },
    ]
  }
  if (mode === 'anytime') return [{ key: 'anytime', label: t('No day'), tasks: open.filter((t) => !t.due) }]
  if (mode === 'starred') return [{ key: 'starred', label: t('Starred'), tasks: open.filter((t) => t.important) }]
  if (mode === 'done') {
    const groups = new Map<string, TaskGroup>()
    for (const task of tasks.filter((t) => t.done).sort((a, b) => b.done!.localeCompare(a.done!))) {
      const day = startOfDay(new Date(task.done!))
      const key = dayKey(day)
      if (!groups.has(key)) groups.set(key, { key, label: dueText(key, now), tasks: [] })
      groups.get(key)!.tasks.push(task)
    }
    return [...groups.values()]
  }
  if (mode === 'upcoming') {
    const groups = new Map<string, TaskGroup>()
    for (const task of open.filter((t) => t.due && dueDay(t)! > today)) {
      const day = dueDay(task)!
      const days = daysBetween(today, day)
      const group: Omit<TaskGroup, 'tasks'> =
        days < 8
          ? { key: dayKey(day), label: dayText(day, now), ...(days < 7 && { detail: fixedDay(day, now) }) }
          : { key: `${day.getFullYear()}-${day.getMonth()}`, label: monthText(day, now) }
      if (!groups.has(group.key)) groups.set(group.key, { ...group, tasks: [] })
      groups.get(group.key)!.tasks.push(task)
    }
    return [...groups.values()]
  }
  return lists.filter((l) => !l.hidden).map((list) => ({
    key: list.id,
    label: list.name,
    list,
    // Sorted by position, not by day, so tasks created together keep the server's order.
    tasks: tasks.filter((t) => !t.done && t.list === list.id).sort(byOrder),
    done: tasks.filter((t) => t.done && t.list === list.id).sort((a, b) => b.done!.localeCompare(a.done!)),
  }))
}

/** Count of overdue and due-today open tasks, for the sidebar and the rail; the morning notification counts the same. */
export const dueCount = (tasks: Task[], now = new Date()) => tasks.filter((t) => isDueBy(t, dayKey(now))).length

/** Open tasks created from mail, keyed by the mail's Message-ID, for the list mark and the reader strip. */
export function tasksByMail(tasks: Task[]) {
  const found = new Map<string, Task>()
  for (const task of tasks) if (task.mail && !task.done && !found.has(task.mail.messageId)) found.set(task.mail.messageId, task)
  return found
}

/** Label of a conversation's task, for its mark in the list. */
export const taskMark = (task: Task) => (task.due ? t('Task: {title}, due {when}', { title: task.title, when: dueText(task.due, new Date(), { inSentence: true }) }) : t('Task: {title}', { title: task.title }))

/** Tasks the calendar shows on a day: those due that day, excluding steps, timed ones first. Overdue open tasks show on today, not on their due day. */
export function tasksOnDay(tasks: Task[], day: Date, now = new Date()) {
  const today = startOfDay(now)
  const overdue = (t: Task) => !t.done && dueDay(t)! < today
  return topLevel(tasks)
    .filter((t) => t.due && (sameDay(day, now) ? sameDay(dueDay(t)!, day) || overdue(t) : sameDay(dueDay(t)!, day) && !overdue(t)))
    .sort(byDue)
}
