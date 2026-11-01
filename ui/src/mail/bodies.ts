import { call, type Booked, type Message, type Summary } from '../api'

/**
 * Message bodies, kept once fetched, and fetched ahead of being opened so that opening one shows it at once.
 * What is fetched ahead is not marked read; the reader marks a message read as it shows it.
 */
export type Bodies = {
  /** The body, if it is here already. */
  ready: (m: Summary) => Message | undefined
  /** The body, from what is kept or else fetched now, ahead of anything waiting to be fetched in the background. */
  get: (m: Summary) => Promise<Message>
  /** For a feed's item that `get` gave `fetching`, the item with its article, once that has come; else what `get` gives. */
  whole: (m: Summary) => Promise<Message>
  /** Fetches bodies in the background, one at a time and in this order, in place of those asked for before and not begun yet. */
  ahead: (ms: Summary[]) => void
  /** Lets go of mail signed or encrypted with S/MIME, which reads otherwise once a certificate is added or removed. */
  forgetSecured: () => void
  /** Lets go of a feed's items, which show otherwise once it shows whole articles or stops. */
  forgetFeed: (feed: string) => void
  /** Recompute mail's security evidence after a reputation update or configuration change. */
  forgetSafety: () => void
  /** Lets go of mail that books something, whose events the calendars may have now, as Gmail puts them there. */
  forgetBooked: () => void
}

// The kinds of booking a message may give, each of which may have its event.
const BOOKED = { flights: true, hotels: true, trains: true, restaurants: true, tickets: true, appointments: true } satisfies Record<keyof Booked, true>

// A message's body never changes under its UID, so what is kept stays right, but for what S/MIME makes of it and a feed's
// setting for whole articles; past this many characters the least recently used go.
const LIMIT = 20_000_000

// A body kept, or being fetched; with the feed a feed's item is of, and its article while that is still coming.
type Entry = { loading: Promise<Message>; message?: Message; size: number; feed?: string; whole?: Promise<Message> }

export function bodyStore(limit = LIMIT): Bodies {
  // By message ID, the least recently used first.
  const kept = new Map<string, Entry>()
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
    const loading = call('GET /api/message', { account: m.accountId, folder: m.folder, uid: String(m.uid), peek: '1' })
    const fresh: Entry = { loading, size: 0, feed: m.feed }
    kept.set(m.id, fresh)
    loading.then(
      (message) => {
        if (kept.get(m.id) !== fresh) return
        // Read from the copy while offline, it is fetched in full once its server answers.
        if (message.offline) return void (kept.get(m.id) === fresh && kept.delete(m.id))
        fresh.message = message
        // A feed's item whose article is still coming is asked for again, to wait for it; that takes its place once it has.
        if (message.fetching) {
          fresh.whole = call('GET /api/message', { account: m.accountId, folder: m.folder, uid: String(m.uid), peek: '1', whole: '1' }).then(
            (article) => {
              if (kept.get(m.id) !== fresh) return article
              const size = (article.html?.length ?? 0) + article.text.length
              kept.set(m.id, { loading: Promise.resolve(article), message: article, size, feed: m.feed })
              used += size - fresh.size
              return article
            },
            (error) => {
              if (kept.get(m.id) === fresh) (kept.delete(m.id), (used -= fresh.size))
              throw error
            },
          )
          fresh.whole.catch(() => {})
        }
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
    whole: (m) => kept.get(m.id)?.whole ?? get(m),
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
    forgetBooked() {
      for (const [id, entry] of kept) {
        if (!(Object.keys(BOOKED) as (keyof Booked)[]).some((kind) => entry.message?.[kind]?.length)) continue
        kept.delete(id)
        used -= entry.size
      }
    },
  }
}
