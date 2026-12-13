import { knownOf, peopleNamed, rankedMail, relevance, type Ranked } from '../../../server/query.ts'
import { msOf } from '../../../server/text/dates.ts'
import { displayName } from '../../../server/text/addresses.ts'
import type { Thread } from '../mail/threads'
import type { Occurrence } from '../../../server/api/calendar.js'
import type { Person } from '../../../server/api/mail.js'
import type { Correspondent } from '../../../server/api/people.js'
import type { SearchOrder } from '../../../server/api/settings.js'
import type { Task } from '../../../server/api/tasks.js'

export type Entry =
  | { kind: 'mail'; id: string; thread: Thread }
  | { kind: 'event'; id: string; event: Occurrence }
  | { kind: 'task'; id: string; task: Task }
  | { kind: 'person'; id: string; person: Correspondent }

export const mailId = (thread: Thread) => `mail ${thread.id}`
export const mailEntry = (thread: Thread): Entry => ({ kind: 'mail', id: mailId(thread), thread })
export const threadsIn = (entries: Entry[]) => entries.flatMap((e) => (e.kind === 'mail' ? [e.thread] : []))
export const tasksIn = (entries: Entry[]) => entries.flatMap((e) => (e.kind === 'task' ? [e.task] : []))
export const eventEntry = (event: Occurrence): Entry => ({ kind: 'event', id: `event ${event.id}`, event })
export const taskId = (id: string) => `task ${id}`
export const taskEntry = (task: Task): Entry => ({ kind: 'task', id: taskId(task.id), task })
export const personId = (address: string) => `person ${address}`
export const personEntry = (person: Correspondent): Entry => ({ kind: 'person', id: personId(person.address), person })

export function idsNow(before: Entry[], after: Entry[]) {
  const listed = new Set(after.map((e) => e.id))
  const held = new Map(after.flatMap((e) => (e.kind === 'mail' ? e.thread.messages.map((m) => [m.id, e.id] as const) : [])))
  const was = new Map(before.map((e) => [e.id, e]))
  return (id: string) => {
    if (listed.has(id)) return id
    const entry = was.get(id)
    return entry?.kind === 'mail' ? entry.thread.messages.map((m) => held.get(m.id)).find(Boolean) : undefined
  }
}

export const titleOf = (e: Entry) => (e.kind === 'mail' ? e.thread.subject : e.kind === 'event' ? e.event.summary : e.kind === 'task' ? e.task.title : displayName(e.person))
const timeOf = (e: Entry) =>
  msOf(e.kind === 'mail' ? e.thread.date : e.kind === 'event' ? e.event.start : e.kind === 'task' ? (e.task.due ?? e.task.created) : (e.person.last ?? '1970-01-01'))

type IsOwn = (p: Person) => boolean

function asRanked(e: Entry, isOwn: IsOwn): Ranked {
  if (e.kind === 'mail') return rankedMail(e.thread, isOwn)
  if (e.kind === 'person') return { title: displayName(e.person), people: e.person.address, date: e.person.last, known: knownOf({ wrote: Boolean(e.person.fromYou || e.person.saved) }) }
  return { title: titleOf(e), date: new Date(timeOf(e)).toISOString() }
}

const onlyWroteToYou = (e: Entry) => e.kind === 'person' && !e.person.fromYou && !e.person.saved

function inOrder(entries: Entry[], query: string, order: SearchOrder, now: Date, isOwn: IsOwn) {
  const at = (e: Entry) => Math.min(timeOf(e), now.getTime())
  const scores = new Map(order === 'best' ? entries.map((e) => [e, relevance(query, asRanked(e, isOwn), now)]) : [])
  return entries.toSorted((a, b) => (scores.get(b) ?? 0) - (scores.get(a) ?? 0) || (order === 'oldest' ? at(a) - at(b) : at(b) - at(a)))
}

function sendersAfterPeople(entries: Entry[]) {
  const people = entries.filter((e) => e.kind === 'person').toSorted((a, b) => Number(onlyWroteToYou(a)) - Number(onlyWroteToYou(b)))
  return entries.map((e) => (e.kind === 'person' ? people.shift()! : e))
}

export function ranked(entries: Entry[], query: string, order: SearchOrder, now: Date, isOwn: IsOwn) {
  const named = peopleNamed(query)
  const sought = (e: Entry) => e.kind === 'person' && named.has(e.person.address.toLowerCase())
  return [...entries.filter(sought), ...sendersAfterPeople(inOrder(entries.filter((e) => !sought(e)), query, order, now, isOwn))]
}
