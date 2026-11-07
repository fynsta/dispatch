
import type { Person, Summary } from '../../../server/api/mail.js'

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

/**
 * Groups messages into conversations, newest first: by the provider's thread ID (Gmail's) and by the Message-IDs named
 * in References and In-Reply-To, since Gmail starts a new thread when a reply changes the subject.
 */
export function threadsOf(messages: Summary[]): Thread[] {
  const root = new Map<string, string>()
  const find = (key: string): string => {
    const up = root.get(key) ?? key
    if (up === key) return key
    const top = find(up)
    root.set(key, top)
    return top
  }
  const join = (a: string, b: string) => {
    const [x, y] = [find(a), find(b)]
    if (x !== y) root.set(x, y)
  }
  for (const m of messages) {
    const scope = `${m.accountId}:${m.folder}`
    if (m.threadId) join(m.id, `${scope}:thread:${m.threadId}`)
    for (const id of [m.messageId, ...m.parents]) if (id) join(m.id, `${scope}:${id}`)
  }
  const groups = Map.groupBy(messages, (m) => find(m.id))
  return [...groups.values()]
    .map((group) => {
      const list = group.toSorted((a, b) => a.date.localeCompare(b.date) || a.uid - b.uid)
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

/** The address of the most recent non-draft sender who isn't the user. */
export function senderOf(thread: Thread, isOwn: (p: Person) => boolean = () => false) {
  return thread.messages.findLast((m) => !m.draft && !isOwn(m.from))?.from.address?.toLowerCase()
}
