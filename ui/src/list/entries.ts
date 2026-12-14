import { displayName } from '../../../server/text/addresses.ts'
import type { Thread } from '../mail/threads'
import type { Occurrence } from '../../../server/api/calendar.ts'
import type { Correspondent } from '../../../server/api/people.ts'
import type { Task } from '../../../server/api/tasks.ts'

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
