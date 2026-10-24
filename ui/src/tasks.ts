import { hueOf, shortName, type Account, type Task, type TaskList } from './api'
import { addDays, dayKey, msOf, sameDay, startOfDay } from './calendar'
import { locale, phrase, t } from './i18n'
import { computer } from './platform'
import { clock, type TaskLine } from './times'

/*
 * Tasks as the Tasks view shows them (see TASKS.md): what each of its four ways shows, grouped, and how a task's day,
 * list and color read. The view and the mail side share these.
 */

/** The ways the Tasks view shows them, ⌘1 to ⌘4. */
export type TaskMode = 'today' | 'upcoming' | 'anytime' | 'lists'
export const TASK_MODES: { mode: TaskMode; label: string }[] = [
  { mode: 'today', label: phrase('Today') },
  { mode: 'upcoming', label: phrase('Upcoming') },
  { mode: 'anytime', label: phrase('Anytime') },
  { mode: 'lists', label: phrase('Lists') },
]

/** A group of tasks under its heading: `late` for those overdue. Done tasks fold away under `done`. */
export type TaskGroup = { key: string; label: string; detail?: string; late?: boolean; list?: TaskList; tasks: Task[]; done?: Task[] }

/** The day a task is due, at its start, or null. */
export const dueDay = (task: Pick<Task, 'due'>) => (task.due ? startOfDay(new Date(msOf(task.due))) : null)
/** Whether a task is due at a time of day, rather than on a day. */
export const timed = (task: Pick<Task, 'due'>) => Boolean(task.due && task.due.length > 10)
/** Whether a task is overdue: its time has passed, or the day it was due. */
export function late(task: Pick<Task, 'due' | 'done'>, now = new Date()) {
  if (!task.due || task.done) return false
  return timed(task) ? msOf(task.due) < now.getTime() : dueDay(task)! < startOfDay(now)
}

const short = (date: Date, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale(), options).format(date)

/**
 * When a task is due, as a row says it: "10:00" today, "Today", "Tomorrow", "Fri" within the week, "Tue 20 Oct" otherwise,
 * with its time when it has one. `full` says "Today, 10:00" for one today too; `inSentence` "today" and "tomorrow", as
 * they read inside one, in English and in German alike.
 */
export function dueText(due: string, now = new Date(), { full = false, inSentence = false } = {}) {
  const at = new Date(msOf(due))
  const days = Math.round((startOfDay(at).getTime() - startOfDay(now).getTime()) / 86_400_000)
  const time = due.length > 10 ? clock(at) : null
  if (days === 0 && time && !full) return time
  const near = { 0: inSentence ? t('today') : t('Today'), 1: inSentence ? t('tomorrow') : t('Tomorrow'), [-1]: inSentence ? t('yesterday') : t('Yesterday') }[days]
  const day = near ?? (days > 1 && days < 7 ? short(at, { weekday: 'long' }) : short(at, { weekday: 'short', day: 'numeric', month: 'short', ...(at.getFullYear() !== now.getFullYear() && { year: 'numeric' }) }))
  return time ? t('{day}, {time}', { day, time }) : day
}

/** A day or time as a task keeps it: a day as YYYY-MM-DD, a time as an instant. */
export const dueOf = (line: Pick<TaskLine, 'due' | 'timed'>) => (!line.due ? null : line.timed ? line.due.toISOString() : dayKey(line.due))

/** Where a list keeps its tasks, as a sentence about a task says it. */
export function whereKept(list: TaskList | undefined, accounts: Account[]) {
  const account = accounts.find((a) => a.id === list?.source)
  if (!list || list.kind === 'local') return computer(t('Kept on this Mac, in Dispatch alone.'))
  const vars = { list: list.name, account: account?.email ?? '' }
  if (list.kind === 'google') return t('In {list} of {account}, in Google Tasks, where Gmail and your phone see it too.', vars)
  if (list.kind === 'microsoft') return t('In {list} of {account}, in Microsoft To Do, where Outlook and your phone see it too.', vars)
  if (list.kind === 'reminders') return t('In {list}, in Apple’s Reminders, where your iPhone and your other Macs see it too.', vars)
  return t('In {list} of {account}, on its server, where its other apps see it too.', vars)
}

/**
 * A list as the views name it: its account's short name and its own, Reminders and its own, or one on this Mac by its
 * name, the first "On this Mac" until it is given another.
 */
export function listName(list: TaskList | undefined, accounts: Account[]) {
  if (!list) return t('No list')
  // The first list on this Mac is named by Dispatch, in the language shown, and as Windows and Linux say it; what it is
  // stored as stays.
  if (list.source === 'local') return list.id === 'local' && list.name === 'On this Mac' ? computer(t('On this Mac')) : list.name
  // Reminders' own list, which Reminders names so, is named once.
  if (list.kind === 'reminders') return [t('Reminders'), 'Reminders'].includes(list.name) ? list.name : `${t('Reminders')} · ${list.name}`
  const account = accounts.find((a) => a.id === list.source)
  return account ? `${shortName(account, accounts)} · ${list.name}` : list.name
}

/** A list's color: the server's, else its account's, else the accent for the list on this Mac. */
export function listColor(list: TaskList | undefined, accounts: Account[]) {
  if (list?.color) return list.color
  const account = accounts.find((a) => a.id === list?.source)
  return account ? `hsl(${hueOf(account)} 55% 55%)` : 'var(--accent)'
}

/** The list a new task goes in: the account's own for mail from it, else the one last used, else the first. */
export function listFor(lists: TaskList[], { accountId, last }: { accountId?: string | null; last?: string | null } = {}) {
  const writable = lists.filter((l) => l.writable && !l.hidden)
  return (accountId && writable.find((l) => l.source === accountId)) || writable.find((l) => l.id === last) || writable[0] || null
}

/** In the order the user gave them, those never put in order after, as they were made. */
export const byOrder = (a: Task, b: Task) => (a.position ?? Infinity) - (b.position ?? Infinity) || a.created.localeCompare(b.created)

/** The steps of a task, in their order. */
export const stepsOf = (tasks: Task[], id: string) => tasks.filter((t) => t.parent === id).sort(byOrder)

/** Tasks that are steps of no task there is: those that stand alone in the lists, by when they are due, then made. */
export function topLevel(tasks: Task[]) {
  const ids = new Set(tasks.map((t) => t.id))
  return tasks.filter((t) => !t.parent || !ids.has(t.parent))
}

/** By the day each is due, those without last; on a day, those due at a time first, by it; then in their order. */
const byDue = (a: Task, b: Task) => (a.due && b.due ? dueDay(a)!.getTime() - dueDay(b)!.getTime() || Number(timed(b)) - Number(timed(a)) || msOf(a.due) - msOf(b.due) : a.due ? -1 : b.due ? 1 : 0) || byOrder(a, b)

/** Where a task's day puts it among others: tasks with the same can be put in another order where tasks go by their day. */
export const slotOf = (task: Pick<Task, 'due'>) => (!task.due ? '' : timed(task) ? task.due : dayKey(dueDay(task)!))

/** Whether the views show `mode`'s groups by when their tasks are due, so that only tasks of the same day change places. */
export const byDay = (mode: TaskMode) => mode === 'today' || mode === 'upcoming'

/**
 * The tasks a task moved `by` places in its group puts in another order, in their new order, for the server to give
 * their places among themselves; null where it can't go, at either end, or past a task of another day where tasks go by
 * their day. `to` moves it to that task's place instead, as dropping it there does.
 */
export function reordered(group: Task[], id: string, { by, to }: { by?: number; to?: string }, mode: TaskMode): string[] | null {
  const from = group.findIndex((t) => t.id === id)
  const target = to ? group.findIndex((t) => t.id === to) : from + (by ?? 0)
  if (from < 0 || target < 0 || target >= group.length || target === from) return null
  const [low, high] = [Math.min(from, target), Math.max(from, target)]
  if (byDay(mode) && group.slice(low, high + 1).some((t) => slotOf(t) !== slotOf(group[from]))) return null
  const moved = group.slice(low, high + 1).filter((t) => t.id !== id)
  // Down, it goes after the task it passes; dropped on a task, before it, where that is above.
  moved.splice(target < from ? 0 : moved.length, 0, group[from])
  return moved.map((t) => t.id)
}

/**
 * The tasks with `ids` put in that order among themselves, as the server does it: every task given a place first, those
 * never put in order after the rest as they were made, then these taking the places they had in the new order.
 */
export function withOrder(tasks: Task[], ids: string[]) {
  let last = Math.max(0, ...tasks.map((t) => t.position ?? 0))
  const placed = new Map(tasks.filter((t) => t.position != null).map((t) => [t.id, t.position!]))
  for (const t of tasks.filter((t) => t.position == null).sort(byOrder)) placed.set(t.id, ++last)
  const places = ids.map((id) => placed.get(id)!).sort((a, b) => a - b)
  ids.forEach((id, i) => placed.set(id, places[i]))
  return tasks.map((t) => ({ ...t, position: placed.get(t.id)! }))
}

/** Whether a task matches what is typed to find it: every word in its title or notes. */
export function matches(task: Task, text: string) {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean)
  const said = `${task.title} ${task.notes}`.toLowerCase()
  return words.every((w) => said.includes(w))
}

/**
 * The groups a way of showing tasks has. Today: those overdue, then today's, and those done today folded under them.
 * Upcoming: from tomorrow, by day for a week, then by month. Anytime: those without a day. Lists: each list's, in the
 * order the user gave them, those done folded at its foot. Steps are in their task, not here.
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
      { key: 'today', label: t('Today'), tasks: due, done },
    ]
  }
  if (mode === 'anytime') return [{ key: 'anytime', label: t('No day'), tasks: open.filter((t) => !t.due) }]
  if (mode === 'upcoming') {
    const groups = new Map<string, TaskGroup>()
    for (const task of open.filter((t) => t.due && dueDay(t)! > today)) {
      const day = dueDay(task)!
      const days = Math.round((day.getTime() - today.getTime()) / 86_400_000)
      const group: Omit<TaskGroup, 'tasks'> =
        days < 8
          ? { key: dayKey(day), label: days === 1 ? t('Tomorrow') : short(day, { weekday: 'long' }), detail: short(day, { weekday: days === 1 ? 'short' : undefined, day: 'numeric', month: 'short' }) }
          : { key: `${day.getFullYear()}-${day.getMonth()}`, label: short(day, { month: 'long', ...(day.getFullYear() !== now.getFullYear() && { year: 'numeric' }) }) }
      if (!groups.has(group.key)) groups.set(group.key, { ...group, tasks: [] })
      groups.get(group.key)!.tasks.push(task)
    }
    return [...groups.values()]
  }
  return lists.filter((l) => !l.hidden).map((list) => ({
    key: list.id,
    label: list.name,
    list,
    // From the tasks as the server gives them, not by their day, so that those made at once keep the order the server's places have.
    tasks: tasks.filter((t) => !t.done && t.list === list.id).sort(byOrder),
    done: tasks.filter((t) => t.done && t.list === list.id).sort((a, b) => b.done!.localeCompare(a.done!)),
  }))
}

/** How many tasks are overdue or due today, for the sidebar. */
export const dueCount = (tasks: Task[], now = new Date()) => topLevel(tasks).filter((t) => !t.done && t.due && dueDay(t)! < addDays(startOfDay(now), 1)).length

/** The open tasks made from mail, by the Message-ID of the mail, for the list's mark and the reader's strip. */
export function tasksByMail(tasks: Task[]) {
  const found = new Map<string, Task>()
  for (const task of tasks) if (task.mail && !task.done && !found.has(task.mail.messageId)) found.set(task.mail.messageId, task)
  return found
}

/** How a task repeats, as people say it: "Every week", "Every 2 days". */
export function repeatText(rule: string) {
  const [, freq, interval = '1'] = rule.match(/^FREQ=(\w+)(?:;INTERVAL=(\d+))?/) ?? []
  const n = Number(interval)
  if (freq === 'DAILY') return n > 1 ? t('Every {n} days', { n }) : t('Every day')
  if (freq === 'WEEKLY') return n > 1 ? t('Every {n} weeks', { n }) : t('Every week')
  if (freq === 'MONTHLY') return n > 1 ? t('Every {n} months', { n }) : t('Every month')
  return n > 1 ? t('Every {n} years', { n }) : t('Every year')
}

/** What a conversation's task is, for its mark in the list. */
export const taskMark = (task: Task) => (task.due ? t('Task: {title}, due {when}', { title: task.title, when: dueText(task.due, new Date(), { full: true, inSentence: true }) }) : t('Task: {title}', { title: task.title }))

/**
 * The tasks a day shows in the calendar: those due that day, but steps, those due at a time first. Those overdue and not
 * done show on today, not on the day gone.
 */
export function tasksOnDay(tasks: Task[], day: Date, now = new Date()) {
  const today = startOfDay(now)
  const overdue = (t: Task) => !t.done && dueDay(t)! < today
  return topLevel(tasks)
    .filter((t) => t.due && (sameDay(day, now) ? sameDay(dueDay(t)!, day) || overdue(t) : sameDay(dueDay(t)!, day) && !overdue(t)))
    .sort(byDue)
}
