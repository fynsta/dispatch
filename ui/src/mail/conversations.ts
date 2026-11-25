import { call } from '../api'
import { queued, touched } from './prefetch'
import { idsOf, oldestFirst, sameMessage, type Thread } from './threads'
import type { Summary } from '../../../server/api/mail.js'

export type Conversations = {
  ready: (thread: Thread) => Summary[] | undefined
  get: (thread: Thread) => Promise<Summary[]>
  refresh: (thread: Thread) => Promise<Summary[]>
  ahead: (threads: Thread[]) => void
  outdate: () => void
}

type Entry = { loading: Promise<Summary[]> | null; found?: Summary[] }

const MAX_CONVERSATIONS_KEPT = 200

const keyOf = (thread: Thread) => `${thread.id} ${thread.latest.id}`

export function withListed(thread: Thread, found: Summary[]) {
  const missing = thread.messages.filter((m) => !found.some((c) => sameMessage(c, m)))
  return [...found, ...missing].sort(oldestFirst)
}

export function conversationStore(most = MAX_CONVERSATIONS_KEPT): Conversations {
  const kept = new Map<string, Entry>()

  function keep(key: string, entry: Entry) {
    kept.delete(key)
    kept.set(key, entry)
    for (const old of kept.keys()) if (kept.size > most) kept.delete(old)
  }

  function refresh(thread: Thread) {
    const key = keyOf(thread)
    const loading = call('POST /api/conversation', { accountId: thread.accountId, folder: thread.folder, threadId: thread.latest.threadId, ids: idsOf(thread.messages) }).catch(() => [])
    const entry: Entry = { loading, found: kept.get(key)?.found }
    keep(key, entry)
    loading.then((found) => kept.get(key) === entry && (entry.found = found))
    return loading
  }

  const get = (thread: Thread) => touched(kept, keyOf(thread))?.loading ?? refresh(thread)

  return {
    ready: (thread) => kept.get(keyOf(thread))?.found,
    get,
    refresh,
    ahead: queued(get, (thread) => Boolean(kept.get(keyOf(thread))?.loading)),
    outdate: () => kept.forEach((entry) => (entry.loading = null)),
  }
}
