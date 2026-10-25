import { api, query, type Message, type Summary } from '../api'

/**
 * Message bodies, kept once fetched, and fetched ahead of being opened so that opening one shows it at once.
 * What is fetched ahead is not marked read; the reader marks a message read as it shows it.
 */
export type Bodies = {
  /** The body, if it is here already. */
  ready: (m: Summary) => Message | undefined
  /** The body, from what is kept or else fetched now, ahead of anything waiting to be fetched in the background. */
  get: (m: Summary) => Promise<Message>
  /** Fetches bodies in the background, one at a time and in this order, in place of those asked for before and not begun yet. */
  ahead: (ms: Summary[]) => void
  /** Lets go of mail signed or encrypted with S/MIME, which reads otherwise once a certificate is added or removed. */
  forgetSecured: () => void
  /** Lets go of a feed's items, which show otherwise once it shows whole articles or stops. */
  forgetFeed: (feed: string) => void
  /** Recompute mail's security evidence after a reputation update or configuration change. */
  forgetSafety: () => void
}

// A message's body never changes under its UID, so what is kept stays right, but for what S/MIME makes of it and a feed's
// setting for whole articles; past this many characters the least recently used go.
const LIMIT = 20_000_000

export function bodyStore(limit = LIMIT): Bodies {
  // By message ID, the least recently used first; with the feed a feed's item is of.
  const kept = new Map<string, { loading: Promise<Message>; message?: Message; size: number; feed?: string }>()
  let used = 0
  let waiting: Summary[] = []
  let busy = false

  function get(m: Summary) {
    const entry = kept.get(m.id)
    if (entry) {
      kept.delete(m.id)
      kept.set(m.id, entry)
      return entry.loading
    }
    const loading = api<Message>(`message?${query({ account: m.accountId, folder: m.folder, uid: m.uid, peek: 1 })}`)
    const fresh: { loading: Promise<Message>; message?: Message; size: number; feed?: string } = { loading, size: 0, feed: m.feed }
    kept.set(m.id, fresh)
    loading.then(
      (message) => {
        if (kept.get(m.id) !== fresh) return
        // Read from the copy while offline, it is fetched in full once its server answers.
        if (message.offline) return void (kept.get(m.id) === fresh && kept.delete(m.id))
        fresh.message = message
        fresh.size = (message.html?.length ?? 0) + message.text.length
        used += fresh.size
        for (const [id, e] of kept) {
          if (used <= limit) break
          if (e === fresh || !e.message) continue
          kept.delete(id)
          used -= e.size
        }
      },
      // One that failed is fetched again when it is next asked for.
      () => kept.get(m.id) === fresh && kept.delete(m.id),
    )
    return loading
  }

  function next() {
    if (busy) return
    const m = waiting.shift()
    if (!m) return
    busy = true
    get(m)
      .catch(() => {})
      .finally(() => {
        busy = false
        next()
      })
  }

  return {
    ready: (m) => kept.get(m.id)?.message,
    get,
    ahead(ms) {
      waiting = ms.filter((m, i) => !kept.has(m.id) && ms.findIndex((n) => n.id === m.id) === i)
      next()
    },
    forgetSecured() {
      for (const [id, e] of kept) {
        if (!e.message?.security) continue
        kept.delete(id)
        used -= e.size
      }
    },
    forgetFeed(feed) {
      for (const [id, e] of kept) {
        if (e.feed !== feed) continue
        kept.delete(id)
        used -= e.size
      }
    },
    forgetSafety() {
      for (const [id, entry] of kept) {
        if (entry.feed) continue
        kept.delete(id)
        used -= entry.size
      }
    },
  }
}
