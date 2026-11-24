import { inTitle } from '../../../server/query.ts'
import { msOf } from '../../../server/text/dates.ts'
import { displayName } from '../../../server/text/addresses.ts'
import { phrase } from '../../../server/text/i18n.ts'
import { t } from '../i18n'
import { shortDate, spanText } from '../times'
import { dueText, listName } from '../tasks/tasks'
import type { Account } from '../../../server/api/accounts.js'
import type { Occurrence } from '../../../server/api/calendar.js'
import type { Correspondent } from '../../../server/api/people.js'
import type { SearchOrder, SearchScope } from '../../../server/api/settings.js'
import type { Task, TaskList } from '../../../server/api/tasks.js'

/** What a search finds besides mail. */
export type FoundElse = { events: Occurrence[]; tasks: Task[]; people: Correspondent[] }

export const SCOPES: SearchScope[] = ['all', 'mail', 'calendar', 'tasks', 'people']
export const SCOPE_LABELS: Record<SearchScope, string> = { all: phrase('All'), mail: phrase('Mail'), calendar: phrase('Events'), tasks: phrase('Tasks'), people: phrase('People') }
/** What the search field says while empty, as it searches each. */
export const SCOPE_PLACEHOLDERS: Record<SearchScope, string> = {
  all: phrase('Mail, events, tasks and people: from:, is:unread… or ? and words'),
  mail: phrase('Search mail, as in Gmail: from:, is:unread… or ? and words'),
  calendar: phrase('Search events: title:, in:, before:…'),
  tasks: phrase('Search tasks: is:open, in:, before:…'),
  people: phrase('Search people by name, address or organisation'),
}

/** The scope `delta` places on from `scope`, round. */
export const scopeAfter = (scope: SearchScope, delta: number) => SCOPES[(SCOPES.indexOf(scope) + delta + SCOPES.length) % SCOPES.length]

const SCOPE_OF = { event: 'calendar', task: 'tasks', person: 'people' } as const

/** Whether a result of `kind` shows while searching `scope`. */
export const shows = (scope: SearchScope, kind: Other['kind'] | 'mail') => scope === 'all' || scope === (kind === 'mail' ? 'mail' : SCOPE_OF[kind])

/** One of them, as a row of the results. */
export type Other = { kind: 'event'; id: string; event: Occurrence } | { kind: 'task'; id: string; task: Task } | { kind: 'person'; id: string; person: Correspondent }

export const othersOf = ({ events, tasks, people }: FoundElse): Other[] => [
  ...events.map((event): Other => ({ kind: 'event', id: `event ${event.id}`, event })),
  ...tasks.map((task): Other => ({ kind: 'task', id: `task ${task.id}`, task })),
  ...people.map((person): Other => ({ kind: 'person', id: `person ${person.address}`, person })),
]

const titleOf = (o: Other) => (o.kind === 'event' ? o.event.summary : o.kind === 'task' ? o.task.title : displayName(o.person))

/** What a result says of itself: its title, a line about it, its date, and whether it is over. */
export function describeOther(other: Other, now: Date, lists: TaskList[], accounts: Account[]) {
  const title = titleOf(other)
  if (other.kind === 'event') {
    const o = other.event
    // The row's date says the day, so its line says only the hours.
    return { title: title || t('Untitled event'), about: [spanText(o, { within: true }), o.location].filter(Boolean).join(' · '), when: shortDate(o.start), past: msOf(o.end) <= now.getTime() }
  }
  if (other.kind === 'task') {
    const task = other.task
    return { title, about: listName(lists.find((l) => l.id === task.list), accounts), when: task.done ? t('Done') : task.due ? dueText(task.due, now) : '', past: Boolean(task.done) }
  }
  const p = other.person
  return { title, about: [p.address, p.organization].filter(Boolean).join(' · '), when: p.last ? shortDate(p.last) : '', past: false }
}

const timeOf = (o: Other) => msOf(o.kind === 'event' ? o.event.start : o.kind === 'task' ? (o.task.due ?? o.task.created) : (o.person.last ?? '1970-01-01'))

type Ranked = { title: string; time: number }

/**
 * Whether `a` comes before `b`: for the best match, a title the words are in first, then the newest; else by time.
 * What is still to come counts as now, so an upcoming event or a task due later isn't put above everything.
 */
function before(a: Ranked, b: Ranked, query: string, order: SearchOrder, now: Date) {
  const at = (r: Ranked) => Math.min(r.time, now.getTime())
  if (order === 'best') {
    const hit = Number(inTitle(query, b.title)) - Number(inTitle(query, a.title))
    if (hit) return hit < 0
  }
  return order === 'oldest' ? at(a) < at(b) : at(a) > at(b)
}

const rankOf = (o: Other): Ranked => ({ title: titleOf(o), time: timeOf(o) })

/** The results besides mail in the order asked for. */
export const ranked = (others: Other[], query: string, order: SearchOrder, now: Date) =>
  others.toSorted((a, b) => (before(rankOf(a), rankOf(b), query, order, now) ? -1 : before(rankOf(b), rankOf(a), query, order, now) ? 1 : 0))

/**
 * Where `others`, ranked, go among the conversations, which keep their order: for each conversation, those that come
 * just before it, and last those that come after them all.
 */
export function merged(threads: { subject: string; date: string }[], others: Other[], query: string, order: SearchOrder, now: Date): Other[][] {
  const slots: Other[][] = Array.from({ length: threads.length + 1 }, () => [])
  let at = 0
  for (const other of others) {
    while (at < threads.length && !before(rankOf(other), { title: threads[at].subject, time: msOf(threads[at].date) }, query, order, now)) at++
    slots[at].push(other)
  }
  return slots
}

/** Sorts conversations for the best match, as `ranked` does results: those with the words in their subject first. */
export const bestFirst = <T extends { subject: string }>(threads: T[], query: string) => threads.toSorted((a, b) => Number(inTitle(query, b.subject)) - Number(inTitle(query, a.subject)))
