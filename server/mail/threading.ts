// Which messages are one conversation, for both sides: the window's list, the menu bar and the person panel.

type Threaded = { id: string; accountId: string; folder: string; threadId: string | null; messageId: string | null; parents: string[] }

/**
 * Groups messages into conversations, each in the order given, the groups in the order their first message comes: by
 * the provider's thread ID (Gmail's) and by the Message-IDs named in References and In-Reply-To, since Gmail starts a
 * new thread when a reply changes the subject. Messages are joined only within the same `scope`: by default one
 * account's folder.
 */
export function conversationsOf<M extends Threaded>(messages: M[], scope = (m: M) => `${m.accountId}:${m.folder}`): M[][] {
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
    const within = scope(m)
    if (m.threadId) join(m.id, `${within}:thread:${m.threadId}`)
    for (const id of [m.messageId, ...m.parents]) if (id) join(m.id, `${within}:${id}`)
  }
  return [...Map.groupBy(messages, (m) => find(m.id)).values()]
}
