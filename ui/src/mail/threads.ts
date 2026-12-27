import { itemOf } from '../api'
import { displayName, firstNameOf } from '../../../server/text/addresses.ts'
import { attachedBytes } from '../../../server/mail/listed.ts'
import { conversationsOf } from '../../../server/mail/threading.ts'
import { number, t } from '../i18n'
import type { Person } from '../../../server/api/person.ts'
import type { Summary } from '../../../server/api/mail.ts'
import type { TaskMail } from '../../../server/api/tasks.ts'

export const oldestFirst = (a: Summary, b: Summary) => a.date.localeCompare(b.date) || a.uid - b.uid

export const many = (list: Thread[]) => number(list.length)

export const subjectOf = (subject: string | null | undefined) => subject || t('(no subject)')

export const conversationsName = (list: Thread[]) => (list.length === 1 ? subjectOf(list[0].subject) : t('{n} conversations', { n: list.length }))

export const idsOf = (messages: Pick<Summary, 'messageId' | 'parents'>[]) => [...new Set(messages.flatMap((m) => [m.messageId, ...m.parents]).filter((id): id is string => Boolean(id)))]
export const labelsOn = (messages: Summary[]) => [...new Set(messages.flatMap((m) => m.labels ?? []))].sort()
export const sameMessage = (a: Pick<Summary, 'id' | 'accountId' | 'messageId'>, b: { id?: string; accountId?: string; messageId?: string | null }) =>
  a.id === b.id || Boolean(b.messageId && a.messageId === b.messageId && (!b.accountId || a.accountId === b.accountId))
export const conversationOf = (messages: Pick<Summary, 'accountId' | 'folder' | 'uid' | 'messageId' | 'parents' | 'threadId'>[]) => ({
  items: messages.map(itemOf),
  ids: idsOf(messages),
  threadId: messages.at(-1)!.threadId,
})
export const newestFound = (messages: Summary[]) => messages.findLast((m) => !m.draft && m.messageId)

const idOf = (first: Summary) => `${first.accountId}:${first.folder}:${first.threadId ?? first.parents[0] ?? first.messageId ?? first.id}`

export const fromOthers = <M extends Summary>(messages: M[], isOwn: (p: Person) => boolean) => messages.filter((m) => !m.draft && !isOwn(m.from))

export const newestFromOthers = <M extends Summary>(messages: M[], isOwn: (p: Person) => boolean) => fromOthers(messages, isOwn).at(-1)

export const writtenTo = (message: Pick<Summary, 'to'>, isOwn: (p: Person) => boolean) => message.to.find((p) => p.address && !isOwn(p))

export const correspondentOf = (message: Pick<Summary, 'from' | 'to'>, isOwn: (p: Person) => boolean) => (isOwn(message.from) ? writtenTo(message, isOwn) : message.from)

export class Thread {
  readonly date: string
  readonly woke: boolean

  constructor(
    readonly messages: Summary[],
    readonly id = idOf(messages[0]),
  ) {
    this.date = messages.map((m) => m.woke ?? m.date).reduce((a, b) => (a > b ? a : b))
    this.woke = messages.some((m) => m.woke === this.date)
  }

  get accountId() {
    return this.messages[0].accountId
  }

  get folder() {
    return this.messages[0].folder
  }

  get subject() {
    return this.messages[0].subject
  }

  get latest() {
    return this.messages.at(-1)!
  }

  get seen() {
    return this.messages.every((m) => m.seen)
  }

  get starred() {
    return this.messages.some((m) => m.starred)
  }

  get ids() {
    return idsOf(this.messages)
  }

  get sizeKey() {
    return `${this.id}\n${this.messages.length}`
  }

  get labels() {
    return labelsOn(this.messages)
  }

  get files() {
    const all = this.messages.toReversed().flatMap((message) => (message.files ?? []).map((file) => ({ ...file, message })))
    return all.filter((file, i) => all.findIndex((other) => other.name === file.name) === i)
  }

  get attachedBytes() {
    return this.messages.reduce((sum, m) => sum + attachedBytes(m), 0)
  }

  get draftedTo() {
    return this.latest.to.map(displayName).join(', ')
  }

  withMessages(messages: Summary[]) {
    return new Thread(messages, this.id)
  }

  listedWith(found: Summary[]) {
    const missing = this.messages.filter((m) => !found.some((c) => sameMessage(c, m)))
    return [...found, ...missing].sort(oldestFirst)
  }

  count(size?: number) {
    return Math.max(size ?? 0, this.messages.length)
  }

  conversation() {
    return conversationOf(this.messages)
  }

  newestWith<T>(pick: (m: Summary) => T | null | undefined): T | undefined {
    for (const m of this.messages.toReversed()) {
      const found = pick(m)
      if (found) return found
    }
  }

  taskMail(): TaskMail | undefined {
    const message = newestFound(this.messages) ?? this.latest
    if (!message.messageId) return undefined
    return { messageId: message.messageId, accountId: this.accountId, subject: this.subject || null, from: message.from ? displayName(message.from) : null, address: message.from?.address ?? null, date: message.date }
  }

  fromOthers(isOwn: (p: Person) => boolean) {
    return fromOthers(this.messages, isOwn)
  }

  newestFromOthers(isOwn: (p: Person) => boolean) {
    return newestFromOthers(this.messages, isOwn)
  }

  names(isOwn: (p: Person) => boolean) {
    const names: string[] = []
    for (const m of this.messages) {
      const name = isOwn(m.from) ? t('me') : this.messages.length > 1 ? firstNameOf(m.from) : displayName(m.from)
      if (!names.includes(name)) names.push(name)
    }
    return names
  }

  recipients(isOwn: (p: Person) => boolean) {
    const people = new Map<string, Person>()
    for (const m of this.messages) if (isOwn(m.from)) for (const p of m.to) if (!isOwn(p)) people.set(p.address?.toLowerCase() ?? p.name ?? '', p)
    return [...people.values()].map((p) => (people.size > 1 ? firstNameOf(p) : displayName(p)))
  }

  who(isOwn: (p: Person) => boolean, sent?: boolean) {
    const to = sent ? this.recipients(isOwn) : []
    return to.length ? { to: true, names: to } : { to: false, names: this.names(isOwn) }
  }

  face(isOwn: (p: Person) => boolean, sent?: boolean): Person {
    if (this.latest.draft) return this.latest.to[0] ?? this.latest.from
    const mine = sent && this.messages.findLast((m) => isOwn(m.from))
    const wroteTo = mine && writtenTo(mine, isOwn)
    if (wroteTo) return wroteTo
    return this.newestFromOthers(isOwn)?.from ?? this.latest.from
  }
}

export const threadsOf = (messages: Summary[]) =>
  conversationsOf(messages)
    .map((group) => new Thread(group.toSorted(oldestFirst)))
    .sort((a, b) => b.date.localeCompare(a.date) || b.latest.uid - a.latest.uid)

export function othersAmong(people: Person[], isOwn: (p: Person) => boolean) {
  const byAddress = new Map<string, Person>()
  for (const p of people) if (p.address && !isOwn(p)) byAddress.set(p.address.toLowerCase(), p)
  return [...byAddress.values()]
}
