import { itemOf } from '../api'
import { displayName } from '../../../server/text/addresses.ts'
import { conversationsOf } from '../../../server/mail/threading.ts'
import { number, t } from '../i18n'
import type { Person, Summary } from '../../../server/api/mail.js'
import type { TaskMail } from '../../../server/api/tasks.js'

export type Thread = {
  id: string
  accountId: string
  folder: string
  messages: Summary[]
  latest: Summary
  subject: string
  date: string
  woke: boolean
  seen: boolean
  starred: boolean
}

export const oldestFirst = (a: Summary, b: Summary) => a.date.localeCompare(b.date) || a.uid - b.uid

export const many = (list: Thread[]) => number(list.length)

export const subjectOf = (subject: string | null | undefined) => subject || t('(no subject)')

export const conversationsName = (list: Thread[]) => (list.length === 1 ? subjectOf(list[0].subject) : t('{n} conversations', { n: list.length }))

export const sizeKey = (t: Thread) => `${t.id}\n${t.messages.length}`
export const idsOf = (messages: Pick<Summary, 'messageId' | 'parents'>[]) => [...new Set(messages.flatMap((m) => [m.messageId, ...m.parents]).filter((id): id is string => Boolean(id)))]
export const labelsOn = (messages: Summary[]) => [...new Set(messages.flatMap((m) => m.labels ?? []))].sort()
export const sameMessage = (a: Pick<Summary, 'id' | 'accountId' | 'messageId'>, b: { id?: string; accountId?: string; messageId?: string | null }) =>
  a.id === b.id || Boolean(b.messageId && a.messageId === b.messageId && (!b.accountId || a.accountId === b.accountId))
export const newestFound = (messages: Summary[]) => messages.findLast((m) => !m.draft && m.messageId)

export function newestWith<T>(thread: Thread, pick: (m: Summary) => T | null | undefined): T | undefined {
  for (const m of [...thread.messages].reverse()) {
    const found = pick(m)
    if (found) return found
  }
}

export function mailOf(thread: Thread): TaskMail | undefined {
  const message = newestFound(thread.messages) ?? thread.latest
  if (!message.messageId) return undefined
  return { messageId: message.messageId, accountId: thread.accountId, subject: thread.subject || null, from: message.from ? displayName(message.from) : null, address: message.from?.address ?? null, date: message.date }
}

export const conversationOf = ({ messages }: { messages: Pick<Summary, 'accountId' | 'folder' | 'uid' | 'messageId' | 'parents' | 'threadId'>[] }) => ({
  items: messages.map(itemOf),
  ids: idsOf(messages),
  threadId: messages.at(-1)!.threadId,
})

export function threadsOf(messages: Summary[]): Thread[] {
  return conversationsOf(messages)
    .map((group) => {
      const list = group.toSorted(oldestFirst)
      const first = list[0]
      const latest = list.at(-1)!
      const date = list.map((m) => m.woke ?? m.date).reduce((a, b) => (a > b ? a : b))
      return {
        id: `${first.accountId}:${first.folder}:${first.threadId ?? first.parents[0] ?? first.messageId ?? first.id}`,
        accountId: first.accountId,
        folder: first.folder,
        messages: list,
        latest,
        subject: first.subject,
        date,
        woke: list.some((m) => m.woke === date),
        seen: list.every((m) => m.seen),
        starred: list.some((m) => m.starred),
      }
    })
    .sort((a, b) => b.date.localeCompare(a.date) || b.latest.uid - a.latest.uid)
}

export function filesOf(thread: Thread) {
  const all = thread.messages.toReversed().flatMap((message) => (message.files ?? []).map((file) => ({ ...file, message })))
  return all.filter((file, i) => all.findIndex((other) => other.name === file.name) === i)
}

export const fromOthers = <M extends Summary>(messages: M[], isOwn: (p: Person) => boolean) => messages.filter((m) => !m.draft && !isOwn(m.from))

export const newestFromOthers = <M extends Summary>(messages: M[], isOwn: (p: Person) => boolean) => fromOthers(messages, isOwn).at(-1)

export const writtenTo = (message: Pick<Summary, 'to'>, isOwn: (p: Person) => boolean) => message.to.find((p) => p.address && !isOwn(p))

export const correspondentOf = (message: Pick<Summary, 'from' | 'to'>, isOwn: (p: Person) => boolean) => (isOwn(message.from) ? writtenTo(message, isOwn) : message.from)

export function othersAmong(people: Person[], isOwn: (p: Person) => boolean) {
  const byAddress = new Map<string, Person>()
  for (const p of people) if (p.address && !isOwn(p)) byAddress.set(p.address.toLowerCase(), p)
  return [...byAddress.values()]
}
