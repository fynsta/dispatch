import { call } from '../api'
import { isQuoted, quotedMessage } from './quoted'
import type { Booked, Message, Summary } from '../../../server/api/mail.js'

/**
 * A cache of message bodies, plus background prefetching so opening a message shows it at once.
 * Prefetched messages aren't marked read; the reader does that when it shows one.
 */
export type Bodies = {
  /** The body if already cached. */
  ready: (m: Summary) => Message | undefined
  /** The body from the cache or fetched now, ahead of any queued background fetches. */
  get: (m: Summary) => Promise<Message>
  /** For a feed item that `get` returned as `fetching`: the item with its article once that has arrived; otherwise what `get` returns. */
  whole: (m: Summary) => Promise<Message>
  /** Prefetches bodies one at a time in this order, replacing any earlier queue that hasn't started. */
  ahead: (ms: Summary[]) => void
  /** Holds a body the server has no copy of yet, such as a message still being sent. */
  keep: (m: Summary, message: Message) => void
  /** Drops cached S/MIME signed or encrypted mail, which renders differently once a certificate is added or removed. */
  forgetSecured: () => void
  /** Drops a feed's cached items, which render differently once it switches to whole articles or back. */
  forgetFeed: (feed: string) => void
  /** Drops cached non-feed mail so its security evidence is recomputed after a reputation or configuration change. */
  forgetSafety: () => void
  /**
   * Drops cached mail whose cards show what the calendar holds: bookings, whose events may exist now (Gmail adds them
   * itself), and invitations, which may have been answered since.
   */
  forgetCalendared: () => void
}

// The booking kinds a message can contain, each of which may have a calendar event.
const BOOKED = { flights: true, hotels: true, trains: true, restaurants: true, tickets: true, appointments: true } satisfies Record<keyof Booked, true>

// A mail body never changes under its UID, so a cached one stays valid except for S/MIME handling; a feed item's changes
// when its feed corrects it or switches to whole articles. Beyond this many characters in total, the least recently used are dropped.
const LIMIT = 20_000_000

// A cached or in-flight body, with the feed it belongs to and the item's version (for feed items), and its full article
// while that is still arriving.
type Entry = { loading: Promise<Message>; message?: Message; size: number; feed?: string; version?: number; whole?: Promise<Message> }

export function bodyStore(limit = LIMIT): Bodies {
  // Keyed by message ID, least recently used first.
  const kept = new Map<string, Entry>()
  let used = 0
  let waiting: Summary[] = []
  let busy = false

  function forget(id: string, entry: Entry) {
    kept.delete(id)
    used -= entry.size
  }

  /** The cached entry for `m`, unless its feed has corrected it since. */
  function keptFor(m: Summary) {
    const entry = kept.get(m.id)
    if (entry && entry.version !== m.version) return void forget(m.id, entry)
    return entry
  }

  function get(m: Summary): Promise<Message> {
    if (isQuoted(m)) return get(m.quoted.in).then((reply) => quotedMessage(m, reply))
    const entry = keptFor(m)
    if (entry) {
      kept.delete(m.id)
      kept.set(m.id, entry)
      return entry.loading
    }
    const loading = call('GET /api/message', { account: m.accountId, folder: m.folder, uid: String(m.uid), peek: '1' })
    const fresh: Entry = { loading, size: 0, feed: m.feed, version: m.version }
    kept.set(m.id, fresh)
    loading.then(
      (message) => {
        if (kept.get(m.id) !== fresh) return
        // An offline copy isn't cached; the full message is fetched once the server answers.
        if (message.offline) return void (kept.get(m.id) === fresh && kept.delete(m.id))
        fresh.message = message
        // A feed item whose article is still being fetched is requested again with `whole`; the article replaces the entry when it arrives.
        if (message.fetching) {
          fresh.whole = call('GET /api/message', { account: m.accountId, folder: m.folder, uid: String(m.uid), peek: '1', whole: '1' }).then(
            (article) => {
              if (kept.get(m.id) !== fresh) return article
              const size = (article.html?.length ?? 0) + article.text.length
              kept.set(m.id, { loading: Promise.resolve(article), message: article, size, feed: m.feed, version: m.version })
              used += size - fresh.size
              return article
            },
            (error) => {
              if (kept.get(m.id) === fresh) forget(m.id, fresh)
              throw error
            },
          )
          fresh.whole.catch(() => {})
        }
        fresh.size = (message.html?.length ?? 0) + message.text.length
        used += fresh.size
        // The meeting's other mail, cached before, doesn't yet say this mail moved it.
        const moved = message.invite?.was?.mail && message.invite.uid
        if (moved) forgetWhere((entry) => entry !== fresh && entry.message?.invite?.uid === moved)
        for (const [id, e] of kept) {
          if (used <= limit) break
          if (e !== fresh && e.message) forget(id, e)
        }
      },
      // A failed fetch is dropped and retried on the next request.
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

  function forgetWhere(stale: (entry: Entry) => boolean) {
    for (const [id, entry] of kept) if (stale(entry)) forget(id, entry)
  }

  function ready(m: Summary): Message | undefined {
    if (!isQuoted(m)) return keptFor(m)?.message
    const reply = ready(m.quoted.in)
    return reply && quotedMessage(m, reply)
  }

  return {
    ready,
    get,
    whole: (m) => (isQuoted(m) ? get(m) : (keptFor(m)?.whole ?? get(m))),
    ahead(ms) {
      waiting = ms.filter((m, i) => !keptFor(m) && ms.findIndex((n) => n.id === m.id) === i)
      next()
    },
    keep(m, message) {
      const size = (message.html?.length ?? 0) + message.text.length
      kept.set(m.id, { loading: Promise.resolve(message), message, size })
      used += size
    },
    forgetSecured: () => forgetWhere((entry) => Boolean(entry.message?.security)),
    forgetFeed: (feed) => forgetWhere((entry) => entry.feed === feed),
    forgetSafety: () => forgetWhere((entry) => !entry.feed),
    forgetCalendared: () => forgetWhere(({ message }) => Boolean(message?.invite) || (Object.keys(BOOKED) as (keyof Booked)[]).some((kind) => message?.[kind]?.length)),
  }
}
