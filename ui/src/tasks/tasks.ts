import { hueOf, shortName, type Account, type Task, type TaskList } from '../api'
import { has } from '../../../server/fold.js'
import { addDays, dayKey, msOf, sameDay, startOfDay } from '../calendar/calendar'
import { language, locale, phrase, t, tn } from '../i18n'
import { computer } from '../platform'
import { clock, type TaskLine } from '../times'

/*
 * Tasks as the Tasks view shows them (see TASKS.md): what each of its four ways shows, grouped, and how a task's day,
 * list and color read. The view and the mail side share these.
 */

/** The ways the Tasks view shows them, ⌘1 to ⌘6. */
export type TaskMode = 'today' | 'upcoming' | 'anytime' | 'lists' | 'starred' | 'done'
export const TASK_MODES: { mode: TaskMode; label: string }[] = [
  { mode: 'today', label: phrase('Today') },
  { mode: 'upcoming', label: phrase('Upcoming') },
  { mode: 'anytime', label: phrase('Anytime') },
  { mode: 'lists', label: phrase('Lists') },
  { mode: 'starred', label: phrase('Starred') },
  { mode: 'done', label: phrase('Done') },
]

/** A group of tasks under its heading: `late` for those overdue. Done tasks fold away under `done`, those to plan in under `later`. */
export type TaskGroup = { key: string; label: string; detail?: string; late?: boolean; list?: TaskList; tasks: Task[]; done?: Task[]; later?: Task[] }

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

/** The days a task is given at once: today, tomorrow, the weekend coming, next week's Monday. */
export function snoozes(now: Date) {
  const today = startOfDay(now)
  return [
    { label: t('Today'), due: dayKey(today) },
    { label: t('Tomorrow'), due: dayKey(addDays(today, 1)) },
    { label: t('This weekend'), due: dayKey(addDays(today, (6 - today.getDay() + 7) % 7 || 7)) },
    { label: t('Next week'), due: dayKey(addDays(today, (1 - today.getDay() + 7) % 7 || 7)) },
  ]
}

/** A day or time as a task keeps it: a day as YYYY-MM-DD, a time as an instant. */
export const dueOf = (line: Pick<TaskLine, 'due' | 'timed'>) => (!line.due ? null : line.timed ? line.due.toISOString() : dayKey(line.due))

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

/**
 * The lists as the sidebars show them, under a head each as calendars are: an account's, those on this Mac, and those
 * of Reminders; each list by its own name under it. `id` is what `collapsed` keeps for a group folded away.
 */
export function listGroups(lists: TaskList[], accounts: Account[]): { id: string; name: string; account?: Account; lists: TaskList[] }[] {
  return [
    ...accounts.map((account) => ({ id: `tasks:${account.id}`, name: shortName(account, accounts), account, lists: lists.filter((l) => l.source === account.id) })),
    { id: 'tasks:local', name: computer(t('On this Mac')), lists: lists.filter((l) => l.source === 'local') },
    { id: 'tasks:reminders', name: t('Reminders'), lists: lists.filter((l) => l.kind === 'reminders') },
  ].filter((g) => g.lists.length > 0)
}

/** A list's name under its group's head: the list on this Mac named in the language shown, any other as it is. */
export const ownName = (list: TaskList) => (list.source === 'local' && list.id === 'local' && list.name === 'On this Mac' ? computer(t('On this Mac')) : list.name)

/** Whether a group holds only a list of its own name, as "On this Mac" alone on this Mac, which shows as that row without a head. */
export const soleList = (group: { name: string; account?: Account; lists: TaskList[] }) => !group.account && group.lists.length === 1 && ownName(group.lists[0]) === group.name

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

/** The first line of a task's notes, as it reads without its Markdown, for its row. */
export const notesLine = (notes: string) =>
  notes
    .split('\n')
    .map((line) =>
      line
        .replace(/^\s*(?:[-*+>]|#{1,3}|\d+\.)\s+/, '')
        .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/(\*\*|__|~~|`)/g, '')
        .trim(),
    )
    .find(Boolean) ?? ''

/** Whether a task matches what is typed to find it: every word in its title or notes. */
export function matches(task: Task, text: string) {
  const words = text.split(/\s+/).filter(Boolean)
  const said = `${task.title} ${task.notes}`
  return words.every((w) => has(said, w))
}

/**
 * The groups a way of showing tasks has. Today: those overdue, then today's, and those done today and those without a
 * day, to plan in, folded under them.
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

// iCalendar's weekdays, Sunday first as Date's are.
const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']
const WORKDAYS = 'FR,MO,TH,TU,WE'

/** A weekday by its iCalendar name, as the language shown writes it: "Monday", or "Mon" short ("Mo" in German). */
function weekdayName(day: string, short = false) {
  const at = new Date(2026, 0, 4 + WEEKDAYS.indexOf(day))
  return at.toLocaleDateString(language(), { weekday: short ? 'short' : 'long' }).replace(/\.$/, '')
}

/** A day of the month counted, "15th" or "15." in German; or from its end, "last". */
const ordinal = (n: number) => {
  if (n === -1) return t('last')
  if (language() === 'de') return `${n}.`
  const tens = n % 100
  return `${n}${tens > 10 && tens < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`
}

/**
 * How a task repeats, as people say it, its whole rule: "Every week", "Every 2 days", "Every Mon, Wed, Fri", "Every
 * weekday, 20 times", "Every month on the last day", "Every month on the 1st Monday", "Every year on March 15, until Dec 31".
 */
export function repeatText(rule: string, now = new Date()) {
  const parts = Object.fromEntries(rule.split(';').map((p) => p.toUpperCase().split('=') as [string, string]))
  const freq = parts.FREQ
  const n = Number(parts.INTERVAL ?? 1)
  let how =
    freq === 'DAILY' ? (n > 1 ? t('Every {n} days', { n }) : t('Every day'))
    : freq === 'WEEKLY' ? (n > 1 ? t('Every {n} weeks', { n }) : t('Every week'))
    : freq === 'MONTHLY' ? (n > 1 ? t('Every {n} months', { n }) : t('Every month'))
    : n > 1 ? t('Every {n} years', { n }) : t('Every year')
  const byday = (parts.BYDAY ?? '').split(',').filter(Boolean).map((d) => d.match(/^([+-]?\d+)?([A-Z]{2})$/)).filter((m) => m && WEEKDAYS.includes(m[2])) as RegExpMatchArray[]
  const days = byday.map((m) => m[2])
  // Where in the month or year its days fall: "1MO" or BYSETPOS=1, the first; -1 the last.
  const position = byday.find((m) => m[1])?.[1] ?? (parts.BYSETPOS && !parts.BYSETPOS.includes(',') ? parts.BYSETPOS : undefined)
  const sorted = [...new Set(days)].sort().join(',')
  // The days a position counts: any day, a weekday, or one day by its name.
  const kind = sorted === [...WEEKDAYS].sort().join(',') ? t('day') : sorted === WORKDAYS ? t('weekday') : days.length === 1 ? weekdayName(days[0]) : null
  const month = parts.BYMONTH && /^\d+$/.test(parts.BYMONTH) ? Number(parts.BYMONTH) : null
  let monthDays = (parts.BYMONTHDAY ?? '').split(',').filter(Boolean).map(Number).filter((d) => Number.isInteger(d) && d !== 0)
  // A task due on the 29th or 30th (or 29 February) repeats by the last of the days from the 28th to it, which keeps it in
  // a month too short (server/tasks/tasks.js, anchored): that is the plain "every month" (or year) it was, said as before.
  const keeps = parts.BYSETPOS === '-1' && !days.length && monthDays.length > 1 && monthDays.every((d, i) => d === 28 + i)
  if (keeps) monthDays = []

  if (freq === 'YEARLY' && keeps) {
    // Said as the plain "every year", whatever its month.
  } else if (freq === 'YEARLY' && month && monthDays.length === 1 && monthDays[0] > 0 && !days.length) {
    how = t('{how} on {date}', { how, date: new Date(2026, month - 1, monthDays[0]).toLocaleDateString(language(), { month: 'long', day: 'numeric' }) })
  } else {
    if (freq === 'YEARLY' && month) how = t('{how} in {month}', { how, month: new Date(2026, month - 1, 1).toLocaleDateString(language(), { month: 'long' }) })
    if (days.length && !position) {
      if (sorted === WORKDAYS && n === 1 && (freq === 'DAILY' || freq === 'WEEKLY')) how = t('Every weekday')
      else {
        const names = days.length === 1 ? weekdayName(days[0]) : days.map((d) => weekdayName(d, true)).join(', ')
        how = n === 1 && (freq === 'DAILY' || freq === 'WEEKLY') ? t('Every {days}', { days: names }) : t('{how} on {days}', { how, days: names })
      }
    } else if (days.length && position && kind) {
      const at = Number(position)
      how = t('{how} on the {which}', { how, which: at === -1 ? t('last {day}', { day: kind }) : `${ordinal(at)} ${kind}` })
    } else if (monthDays.length) {
      how = t('{how} on the {which}', { how, which: monthDays.includes(-1) && monthDays.length === 1 ? t('last {day}', { day: t('day') }) : monthDays.map(ordinal).join(', ') })
    }
  }

  if (parts.COUNT && /^\d+$/.test(parts.COUNT)) how = tn(Number(parts.COUNT), '{how}, once', '{how}, {n} times', { how })
  const until = parts.UNTIL?.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z?))?$/)
  if (until) {
    const [, y, mo, d, h = '0', mi = '0', s = '0', utc] = until
    const at = utc ? new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +s)) : new Date(+y, +mo - 1, +d, +h, +mi, +s)
    const day = at.toLocaleDateString(language(), { month: 'short', day: 'numeric', ...(at.getFullYear() !== now.getFullYear() && { year: 'numeric' }) })
    how = t('{how}, until {day}', { how, day })
  }
  return how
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
