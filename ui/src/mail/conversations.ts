import { call } from '../api'
import { idsOf, oldestFirst } from '../app/shared'
import type { Thread } from './threads'
import type { Summary } from '../../../server/api/mail.js'

/**
 * Whole conversations, with the replies kept in Sent and the like, fetched ahead so the reader opens with all of a
 * conversation at once rather than drawing the folder's part of it first.
 */
export type Conversations = {
  /** What the server found of `thread`'s conversation, if it has been fetched; `withOwn` adds the thread's messages. */
  ready: (thread: Thread) => Summary[] | undefined
  /** What the server found, as fetched before, else fetched now; none where it can't be looked up. */
  get: (thread: Thread) => Promise<Summary[]>
  /** What the server finds now, in place of what was fetched before, which stays `ready` until then. */
  refresh: (thread: Thread) => Promise<Summary[]>
  /** Fetches conversations one at a time in this order, replacing any earlier queue that hasn't started. */
  ahead: (threads: Thread[]) => void
  /** Drops every conversation fetched, as mail changed. */
  forget: () => void
}

type Entry = { loading: Promise<Summary[]>; found?: Summary[] }

// Conversations kept, beyond which the least recently used are dropped.
const MOST = 200

/** A thread's conversation is fetched again once a message arrives in the thread, which gives it a newer latest message. */
const keyOf = (thread: Thread) => `${thread.id} ${thread.latest.id}`

/**
 * The conversation `found`, with the thread's messages that it lacks, oldest first. They come from the list as it is
 * now, so a list refreshed since (a feed item corrected) shows.
 */
export function withOwn(thread: Thread, found: Summary[]) {
  const missing = thread.messages.filter((m) => !found.some((c) => c.id === m.id || (m.messageId && c.messageId === m.messageId)))
  return [...found, ...missing].sort(oldestFirst)
}

export function conversationStore(most = MOST): Conversations {
  // Least recently used first.
  const kept = new Map<string, Entry>()
  let waiting: Thread[] = []
  let busy = false

  function fetchNow(thread: Thread) {
    const key = keyOf(thread)
    const loading = call('POST /api/conversation', { accountId: thread.accountId, folder: thread.folder, threadId: thread.latest.threadId, ids: idsOf(thread.messages) }).catch(() => [])
    const entry: Entry = { loading, found: kept.get(key)?.found }
    kept.delete(key)
    kept.set(key, entry)
    loading.then((found) => kept.get(key) === entry && (entry.found = found))
    for (const old of kept.keys()) if (kept.size > most) kept.delete(old)
    return loading
  }

  function get(thread: Thread) {
    const key = keyOf(thread)
    const entry = kept.get(key)
    if (!entry) return fetchNow(thread)
    kept.delete(key)
    kept.set(key, entry)
    return entry.loading
  }

  function next() {
    if (busy) return
    const thread = waiting.shift()
    if (!thread) return
    busy = true
    get(thread).finally(() => ((busy = false), next()))
  }

  return {
    ready: (thread) => kept.get(keyOf(thread))?.found,
    get,
    refresh: fetchNow,
    ahead(threads) {
      waiting = threads.filter((t, i) => !kept.has(keyOf(t)) && threads.findIndex((u) => u.id === t.id) === i)
      next()
    },
    forget: () => kept.clear(),
  }
}
