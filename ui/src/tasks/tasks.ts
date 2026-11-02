import { shortName, type Account, type Task, type TaskList } from '../api'
import { listColor as colorOfList } from '../../../server/colors.ts'
import { has } from '../../../server/fold.ts'
import { isDueBy } from '../../../server/tasks/due.ts'
import { addDays, dayKey, msOf, sameDay, startOfDay } from '../calendar/calendar'
import { language, locale, phrase, t, tn } from '../i18n'
import { computer } from '../platform'
import { clock, type TaskLine } from '../times'

/*
 * Task grouping and display helpers (see TASKS.md): which tasks each view mode shows and how, and how a task's due day,
 * list and color are presented. Shared by the Tasks view and the mail side.
 */

/** The Tasks view modes, ⌘1 to ⌘6. */
export type TaskMode = 'today' | 'upcoming' | 'anytime' | 'lists' | 'starred' | 'done'
export const TASK_MODES: { mode: TaskMode; label: string }[] = [
  { mode: 'today', label: phrase('Today') },
  { mode: 'upcoming', label: phrase('Upcoming') },
  { mode: 'anytime', label: phrase('Anytime') },
  { mode: 'lists', label: phrase('Lists') },
  { mode: 'starred', label: phrase('Starred') },
  { mode: 'done', label: phrase('Done') },
]

/** A heading with its tasks: `late` marks the overdue group, `done` holds completed tasks folded away, `later` those without a day to plan in. */
export type TaskGroup = { key: string; label: string; detail?: string; late?: boolean; list?: TaskList; tasks: Task[]; done?: Task[]; later?: Task[] }

/** Midnight of the due day, or null. */
export const dueDay = (task: Pick<Task, 'due'>) => (task.due ? startOfDay(new Date(msOf(task.due))) : null)
/** Whether the task is due at a time of day rather than on a day. */
export const timed = (task: Pick<Task, 'due'>) => Boolean(task.due && task.due.length > 10)
/** Whether a task is overdue: past its time, or past its due day. */
export function late(task: Pick<Task, 'due' | 'done'>, now = new Date()) {
  if (!task.due || task.done) return false
  return timed(task) ? msOf(task.due) < now.getTime() : dueDay(task)! < startOfDay(now)
}

const short = (date: Date, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale(), options).format(date)

/**
 * A task's due date as a row shows it: "10:00" today, "Today", "Tomorrow", "Fri" within the week, "Tue 20 Oct"
 * otherwise, plus its time when it has one. `full` gives "Today, 10:00" for today too; `inSentence` uses lowercase "today"
 * and "tomorrow" for use inside a sentence.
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

/** Quick due-day choices: today, tomorrow, the coming weekend, next Monday. */
export function snoozes(now: Date) {
  const today = startOfDay(now)
  return [
    { label: t('Today'), due: dayKey(today) },
    { label: t('Tomorrow'), due: dayKey(addDays(today, 1)) },
    { label: t('This weekend'), due: dayKey(addDays(today, (6 - today.getDay() + 7) % 7 || 7)) },
    { label: t('Next week'), due: dayKey(addDays(today, (1 - today.getDay() + 7) % 7 || 7)) },
  ]
}

/** A task's stored `due`: YYYY-MM-DD for a day, an ISO instant for a time. */
export const dueOf = (line: Pick<TaskLine, 'due' | 'timed'>) => (!line.due ? null : line.timed ? line.due.toISOString() : dayKey(line.due))

/** Display name of a list: "account · list", "Reminders · list", or a local list's own name (the first is "On this Mac" until renamed). */
export function listName(list: TaskList | undefined, accounts: Account[]) {
  if (!list) return t('No list')
  // The default local list is stored as "On this Mac" but displayed translated (and as "this computer" on Windows and Linux).
  if (list.source === 'local') return list.id === 'local' && list.name === 'On this Mac' ? computer(t('On this Mac')) : list.name
  // Apple's default list is already called Reminders; don't repeat the word.
  if (list.kind === 'reminders') return [t('Reminders'), 'Reminders'].includes(list.name) ? list.name : `${t('Reminders')} · ${list.name}`
  const account = accounts.find((a) => a.id === list.source)
  return account ? `${shortName(account, accounts)} · ${list.name}` : list.name
}

/** Lists grouped for the sidebars, as calendars are: per account, local, and Reminders, each list under its own name. `id` is the key in `collapsed`. */
export function listGroups(lists: TaskList[], accounts: Account[]): { id: string; name: string; account?: Account; lists: TaskList[] }[] {
  return [
    ...accounts.map((account) => ({ id: `tasks:${account.id}`, name: shortName(account, accounts), account, lists: lists.filter((l) => l.source === account.id) })),
    { id: 'tasks:local', name: computer(t('On this Mac')), lists: lists.filter((l) => l.source === 'local') },
    { id: 'tasks:reminders', name: t('Reminders'), lists: lists.filter((l) => l.kind === 'reminders') },
  ].filter((g) => g.lists.length > 0)
}

/** A list's own name under its group heading; the default local list is translated. */
export const ownName = (list: TaskList) => (list.source === 'local' && list.id === 'local' && list.name === 'On this Mac' ? computer(t('On this Mac')) : list.name)

/** Whether a group holds a single list with the group's own name (the lone "On this Mac" list), shown as one row without a heading. */
export const soleList = (group: { name: string; account?: Account; lists: TaskList[] }) => !group.account && group.lists.length === 1 && ownName(group.lists[0]) === group.name

/** A list's color: the server's, else its account's, else the accent. */
export const listColor = (list: TaskList | undefined, accounts: Account[]) => colorOfList(list, accounts) ?? 'var(--accent)'

/** The list for a new task: the mail account's own list, else the last used, else the first writable. */
export function listFor(lists: TaskList[], { accountId, last }: { accountId?: string | null; last?: string | null } = {}) {
  const writable = lists.filter((l) => l.writable && !l.hidden)
  return (accountId && writable.find((l) => l.source === accountId)) || writable.find((l) => l.id === last) || writable[0] || null
}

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

/** The first line of a task's notes with the Markdown stripped, for its row. */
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

/** Whether every word of `text` appears in the task's title or notes. */
export function matches(task: Task, text: string) {
  const words = text.split(/\s+/).filter(Boolean)
  const said = `${task.title} ${task.notes}`
  return words.every((w) => has(said, w))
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

// iCalendar weekday codes, Sunday first like Date.getDay().
const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']
const WORKDAYS = 'FR,MO,TH,TU,WE'

/** Localized weekday for an iCalendar code: "Monday", or "Mon" when short ("Mo" in German). */
function weekdayName(day: string, short = false) {
  const at = new Date(2026, 0, 4 + WEEKDAYS.indexOf(day))
  return at.toLocaleDateString(language(), { weekday: short ? 'short' : 'long' }).replace(/\.$/, '')
}

/** A day of the month as an ordinal: "15th", "15." in German, or "last" for -1. */
const ordinal = (n: number) => {
  if (n === -1) return t('last')
  if (language() === 'de') return `${n}.`
  const tens = n % 100
  return `${n}${tens > 10 && tens < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`
}

/**
 * Describes a repeat rule in words, including its end: "Every week", "Every 2 days", "Every Mon, Wed, Fri", "Every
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
  // Position of the days in the month or year: "1MO" or BYSETPOS=1 is the first, -1 the last.
  const position = byday.find((m) => m[1])?.[1] ?? (parts.BYSETPOS && !parts.BYSETPOS.includes(',') ? parts.BYSETPOS : undefined)
  const sorted = [...new Set(days)].sort().join(',')
  // What the position counts: any day, a weekday, or a single named weekday.
  const kind = sorted === [...WEEKDAYS].sort().join(',') ? t('day') : sorted === WORKDAYS ? t('weekday') : days.length === 1 ? weekdayName(days[0]) : null
  const month = parts.BYMONTH && /^\d+$/.test(parts.BYMONTH) ? Number(parts.BYMONTH) : null
  let monthDays = (parts.BYMONTHDAY ?? '').split(',').filter(Boolean).map(Number).filter((d) => Number.isInteger(d) && d !== 0)
  // A task due on the 29th or 30th (or 29 February) repeats on the last of the days from the 28th up to it, which clamps
  // it in short months (server/tasks/tasks.ts, anchored). That is just a plain "every month" (or year), described as such.
  const keeps = parts.BYSETPOS === '-1' && !days.length && monthDays.length > 1 && monthDays.every((d, i) => d === 28 + i)
  if (keeps) monthDays = []

  if (freq === 'YEARLY' && keeps) {
    // Plain "every year", whatever the month.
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

/** Label of a conversation's task, for its mark in the list. */
export const taskMark = (task: Task) => (task.due ? t('Task: {title}, due {when}', { title: task.title, when: dueText(task.due, new Date(), { full: true, inSentence: true }) }) : t('Task: {title}', { title: task.title }))

/** Tasks the calendar shows on a day: those due that day, excluding steps, timed ones first. Overdue open tasks show on today, not on their due day. */
export function tasksOnDay(tasks: Task[], day: Date, now = new Date()) {
  const today = startOfDay(now)
  const overdue = (t: Task) => !t.done && dueDay(t)! < today
  return topLevel(tasks)
    .filter((t) => t.due && (sameDay(day, now) ? sameDay(dueDay(t)!, day) || overdue(t) : sameDay(dueDay(t)!, day) && !overdue(t)))
    .sort(byDue)
}
