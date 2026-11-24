import { itemOf } from '../api'
import { displayName } from '../../../server/text/addresses.ts'
import { conversationsOf } from '../../../server/mail/threading.ts'
import { locale, t } from '../i18n'
import type { Person, Summary } from '../../../server/api/mail.js'
import type { TaskMail } from '../../../server/api/tasks.js'

/** A conversation: the messages of one folder that belong together, oldest first. */
export type Thread = {
  id: string
  accountId: string
  folder: string
  messages: Summary[]
  latest: Summary
  subject: string
  date: string
  /** Back from snoozing, with nothing newer since. */
  woke: boolean
  seen: boolean
  starred: boolean
}

// Date order, ignoring snooze wake times, so a message that woke from snoozing keeps its place in the conversation.
export const oldestFirst = (a: Summary, b: Summary) => a.date.localeCompare(b.date) || a.uid - b.uid

/** How many conversations there are, as a question about them says it. */
export const many = (list: Thread[]) => list.length.toLocaleString(locale())

/** A message's subject as shown, which says when it has none. */
export const subjectOf = (subject: string | null | undefined) => subject || t('(no subject)')

/** Conversations as a file of them is named: the one's subject, else how many. */
export const conversationsName = (list: Thread[]) => (list.length === 1 ? subjectOf(list[0].subject) : t('{n} conversations', { n: list.length }))

/** Cache key for a conversation's size: its ID plus how many messages the list has. */
export const sizeKey = (t: Thread) => `${t.id}\n${t.messages.length}`
/** Every Message-ID a conversation's messages have or reference, used to find its other messages. */
export const idsOf = (messages: Pick<Summary, 'messageId' | 'parents'>[]) => [...new Set(messages.flatMap((m) => [m.messageId, ...m.parents]).filter((id): id is string => Boolean(id)))]
/** User labels on a conversation's messages, as folder paths. */
export const labelsOn = (messages: Summary[]) => [...new Set(messages.flatMap((m) => m.labels ?? []))].sort()
/** Whether `a` is the message `b`: the same ID, or the same Message-ID in the same account (in any, when `b`'s isn't known). */
export const sameMessage = (a: Pick<Summary, 'id' | 'accountId' | 'messageId'>, b: { id?: string; accountId?: string; messageId?: string | null }) =>
  a.id === b.id || Boolean(b.messageId && a.messageId === b.messageId && (!b.accountId || a.accountId === b.accountId))
/** The newest message that isn't a draft and has a Message-ID, by which other apps and devices find it. */
export const newestFound = (messages: Summary[]) => messages.findLast((m) => !m.draft && m.messageId)

/** What `pick` finds in the newest of the conversation's messages that has it. */
export function newestWith<T>(thread: Thread, pick: (m: Summary) => T | null | undefined): T | undefined {
  for (const m of [...thread.messages].reverse()) {
    const found = pick(m)
    if (found) return found
  }
}

/** The mail a task made from a conversation links to: its newest message with a Message-ID; undefined without one. */
export function mailOf(thread: Thread): TaskMail | undefined {
  const message = newestFound(thread.messages) ?? thread.latest
  if (!message.messageId) return undefined
  return { messageId: message.messageId, accountId: thread.accountId, subject: thread.subject || null, from: message.from ? displayName(message.from) : null, address: message.from?.address ?? null, date: message.date }
}

/** A conversation, oldest message first, as the server wants it when looking for the rest: items, Message-IDs and the host's thread ID. */
export const conversationOf = ({ messages }: { messages: Pick<Summary, 'accountId' | 'folder' | 'uid' | 'messageId' | 'parents' | 'threadId'>[] }) => ({
  items: messages.map(itemOf),
  ids: idsOf(messages),
  threadId: messages.at(-1)!.threadId,
})

/** Conversations of the messages (`conversationsOf`), newest first. */
export function threadsOf(messages: Summary[]): Thread[] {
  return conversationsOf(messages)
    .map((group) => {
      const list = group.toSorted(oldestFirst)
      const first = list[0]
      const latest = list.at(-1)!
      // A conversation back from snooze is dated by when it woke.
      const date = list.map((m) => m.woke ?? m.date).reduce((a, b) => (a > b ? a : b))
      return {
        // Derived from the first message so the ID stays stable as more messages load or arrive.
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

/** The files a conversation's messages hold, newest first, each named once though a reply carries it again. */
export function filesOf(thread: Thread) {
  const all = thread.messages.toReversed().flatMap((m) => m.files ?? [])
  return [...new Map(all.map((f) => [f.name, f])).values()]
}

/**
 * Carries a selection of conversation IDs from the list `before` to the list `after`. A conversation whose ID changed
 * (an older message loaded and renamed it) stays picked, matched by its messages; one that left the list is dropped.
 */
export function pickedAfter(picked: Set<string>, before: Thread[], after: Thread[]): Set<string> {
  const now = new Set(after.map((t) => t.id))
  if ([...picked].every((id) => now.has(id))) return picked
  const next = new Set<string>()
  for (const id of picked) {
    if (now.has(id)) next.add(id)
    else {
      const had = new Set(before.find((t) => t.id === id)?.messages.map((m) => m.id))
      const heir = after.find((t) => t.messages.some((m) => had.has(m.id)))
      if (heir) next.add(heir.id)
    }
  }
  return next
}

/** The newest message that someone other than the user sent, drafts left out. */
export const newestFromOthers = <M extends Summary>(messages: M[], isOwn: (p: Person) => boolean) => messages.findLast((m) => !m.draft && !isOwn(m.from))
