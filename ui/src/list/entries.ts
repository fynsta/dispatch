import { inTitle } from '../../../server/query.ts'
import { msOf } from '../../../server/text/dates.ts'
import { displayName } from '../../../server/text/addresses.ts'
import { t } from '../i18n'
import { shortDate, spanText } from '../times'
import { senderName } from '../mail/Recipients'
import { subjectOf, type Thread } from '../mail/threads'
import { dueText, listName } from '../tasks/tasks'
import type { Account } from '../../../server/api/accounts.js'
import type { Occurrence } from '../../../server/api/calendar.js'
import type { Person } from '../../../server/api/mail.js'
import type { Correspondent } from '../../../server/api/people.js'
import type { SearchOrder } from '../../../server/api/settings.js'
import type { Task, TaskList } from '../../../server/api/tasks.js'

/** What a list holds: a conversation, an event, a task or a person, by an `id` that says which, wherever it is listed. */
export type Entry =
  | { kind: 'mail'; id: string; thread: Thread }
  | { kind: 'event'; id: string; event: Occurrence }
  | { kind: 'task'; id: string; task: Task }
  | { kind: 'person'; id: string; person: Correspondent }

export const mailId = (thread: Thread) => `mail ${thread.id}`
export const mailEntry = (thread: Thread): Entry => ({ kind: 'mail', id: mailId(thread), thread })
/** The conversations among `entries`. */
export const threadsIn = (entries: Entry[]) => entries.flatMap((e) => (e.kind === 'mail' ? [e.thread] : []))
/** The tasks among `entries`. */
export const tasksIn = (entries: Entry[]) => entries.flatMap((e) => (e.kind === 'task' ? [e.task] : []))
export const eventEntry = (event: Occurrence): Entry => ({ kind: 'event', id: `event ${event.id}`, event })
export const taskId = (id: string) => `task ${id}`
export const taskEntry = (task: Task): Entry => ({ kind: 'task', id: taskId(task.id), task })
export const personId = (address: string) => `person ${address}`
export const personEntry = (person: Correspondent): Entry => ({ kind: 'person', id: personId(person.address), person })

/**
 * What the entry `id` of `before` is in `after`, by id: itself while listed, else for a conversation the one holding a
 * message it held, as its id changes when an older message loads; undefined once it is gone.
 */
export function heirsOf(before: Entry[], after: Entry[]) {
  const listed = new Set(after.map((e) => e.id))
  const held = new Map(after.flatMap((e) => (e.kind === 'mail' ? e.thread.messages.map((m) => [m.id, e.id] as const) : [])))
  const was = new Map(before.map((e) => [e.id, e]))
  return (id: string) => {
    if (listed.has(id)) return id
    const entry = was.get(id)
    return entry?.kind === 'mail' ? entry.thread.messages.map((m) => held.get(m.id)).find(Boolean) : undefined
  }
}

const titleOf = (e: Entry) => (e.kind === 'mail' ? e.thread.subject : e.kind === 'event' ? e.event.summary : e.kind === 'task' ? e.task.title : displayName(e.person))
const timeOf = (e: Entry) =>
  msOf(e.kind === 'mail' ? e.thread.date : e.kind === 'event' ? e.event.start : e.kind === 'task' ? (e.task.due ?? e.task.created) : (e.person.last ?? '1970-01-01'))

/** What the words and names in an entry's description are read with. */
export type Describing = { now: Date; lists: TaskList[]; accounts: Account[]; isOwn: (person: Person) => boolean }

/** What an entry says of itself: its title, a line about it, its date, and whether it is over. */
export function describeEntry(entry: Entry, { now, lists, accounts, isOwn }: Describing) {
  const title = titleOf(entry)
  if (entry.kind === 'mail') return { title: subjectOf(title), about: senderName(entry.thread.latest.from, isOwn), when: shortDate(entry.thread.date), past: false }
  if (entry.kind === 'event') {
    const o = entry.event
    // The row's date says the day, so its line says only the hours.
    return { title: title || t('Untitled event'), about: [spanText(o, { within: true }), o.location].filter(Boolean).join(' · '), when: shortDate(o.start), past: msOf(o.end) <= now.getTime() }
  }
  if (entry.kind === 'task') {
    const task = entry.task
    return { title, about: listName(lists.find((l) => l.id === task.list), accounts), when: task.done ? t('Done') : task.due ? dueText(task.due, now) : '', past: Boolean(task.done) }
  }
  const p = entry.person
  return { title, about: [p.address, p.organization].filter(Boolean).join(' · '), when: p.last ? shortDate(p.last) : '', past: false }
}

/**
 * Whether `a` comes before `b`: for the best match, a title `query`'s words are in first, then the newest; else by
 * time. What is still to come counts as now, so an upcoming event or a task due later isn't put above everything.
 */
function before(a: Entry, b: Entry, query: string, order: SearchOrder, now: Date) {
  const at = (e: Entry) => Math.min(timeOf(e), now.getTime())
  if (order === 'best') {
    const hit = Number(inTitle(query, titleOf(b))) - Number(inTitle(query, titleOf(a)))
    if (hit) return hit < 0
  }
  return order === 'oldest' ? at(a) < at(b) : at(a) > at(b)
}

/** Entries in the order asked for; those the order can't tell apart keep theirs. */
export const ranked = (entries: Entry[], query: string, order: SearchOrder, now: Date) =>
  entries.toSorted((a, b) => (before(a, b, query, order, now) ? -1 : before(b, a, query, order, now) ? 1 : 0))
