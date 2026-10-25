import type { Person, Summary } from '../api'

/** A conversation as the list shows it: the messages of one folder that belong together, oldest first. */
export type Thread = {
  id: string
  accountId: string
  folder: string
  messages: Summary[]
  latest: Summary
  subject: string
  date: string
  seen: boolean
  starred: boolean
}

/**
 * Groups messages into conversations, newest first: by the host's thread ID where it has one (Gmail does),
 * otherwise by the Message-IDs they answer, as References and In-Reply-To name them.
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
    else for (const id of [m.messageId, ...m.parents]) if (id) join(m.id, `${scope}:${id}`)
  }
  const groups = Map.groupBy(messages, (m) => find(m.id))
  return [...groups.values()]
    .map((group) => {
      const list = group.toSorted((a, b) => a.date.localeCompare(b.date) || a.uid - b.uid)
      const first = list[0]
      const latest = list.at(-1)!
      return {
        // The conversation's first message names it, so it keeps its ID as more of it loads or arrives.
        id: `${first.accountId}:${first.folder}:${first.threadId ?? first.parents[0] ?? first.messageId ?? first.id}`,
        accountId: first.accountId,
        folder: first.folder,
        messages: list,
        latest,
        subject: first.subject,
        // A conversation back from snoozing is as new as when it came back.
        date: list.map((m) => m.woke ?? m.date).reduce((a, b) => (a > b ? a : b)),
        seen: list.every((m) => m.seen),
        starred: list.some((m) => m.starred),
      }
    })
    .sort((a, b) => b.date.localeCompare(a.date) || b.latest.uid - a.latest.uid)
}

/**
 * The conversations picked (by `id`) of the list as it was (`before`), as the list now (`after`) has them: a conversation
 * whose ID changed, as an older message of it loaded that names it otherwise, is picked still, by the messages it had.
 * One that has left the list is no longer picked.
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

/** The address of whoever else wrote in a conversation last. */
export function senderOf(thread: Thread, isOwn: (p: Person) => boolean = () => false) {
  return thread.messages.findLast((m) => !m.draft && !isOwn(m.from))?.from.address?.toLowerCase()
}
