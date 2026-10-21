import type { Person, Split, Summary } from './api'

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
 * Whether a conversation is Important or Other: Other when everyone else who wrote in it is a list or a machine,
 * Important when a person did or when it came back from snoozing. A sender counted as one takes their mail there.
 */
export function splitOf(thread: Thread, senders: Record<string, Split> = {}, isOwn: (p: Person) => boolean = () => false): Split {
  const theirs = thread.messages.filter((m) => !m.draft && !isOwn(m.from))
  const sender = senderOf(thread, isOwn)
  if (sender && senders[sender]) return senders[sender]
  if (thread.messages.some((m) => m.woke)) return 'important'
  return theirs.length && theirs.every((m) => m.bulk) ? 'other' : 'important'
}

/**
 * Takes Dispatch's own search terms out of a query: `is:important` and `is:other`, or either one turned round by a leading -,
 * which the server never sees, as Gmail would read them as its own. Returns the side they ask for, the last one if several do.
 */
export function splitTerm(query: string): { split: Split | null; rest: string } {
  const asked: Split[] = []
  const rest = query.replace(/(^|\s)(-?)is:(important|other)(?=\s|$)/gi, (_, space: string, minus: string, side: string) => {
    const named = side.toLowerCase() as Split
    asked.push(minus ? (named === 'important' ? 'other' : 'important') : named)
    return space
  })
  return { split: asked.at(-1) ?? null, rest: rest.replace(/\s+/g, ' ').trim() }
}

/** The address of whoever else wrote in a conversation last. */
export function senderOf(thread: Thread, isOwn: (p: Person) => boolean = () => false) {
  return thread.messages.findLast((m) => !m.draft && !isOwn(m.from))?.from.address?.toLowerCase()
}
