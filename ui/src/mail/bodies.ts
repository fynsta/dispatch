import { call, messageAsked } from '../api'
import { queued, touched } from './prefetch'
import { isQuoted, quotedMessage } from './quoted'
import { BOOKED } from '../../../server/bookings/kinds.ts'
import type { Message, Summary } from '../../../server/api/mail.js'

export type Bodies = {
  ready: (m: Summary) => Message | undefined
  get: (m: Summary) => Promise<Message>
  whole: (m: Summary) => Promise<Message>
  ahead: (ms: Summary[]) => void
  keep: (m: Summary, message: Message) => void
  outdateSecured: () => void
  outdateFeed: (feed: string) => void
  outdateSafety: () => void
  outdateCalendared: () => void
}

const MAX_CACHED_CHARS = 20_000_000

type Entry = { loading: Promise<Message>; message?: Message; size: number; feed?: string; version?: number; whole?: Promise<Message>; outdated?: boolean }

const sizeOf = (message: Message) => (message.html?.length ?? 0) + message.text.length

export function bodyStore(limit = MAX_CACHED_CHARS): Bodies {
  const kept = new Map<string, Entry>()
  let used = 0

  function forget(id: string, entry: Entry) {
    kept.delete(id)
    used -= entry.size
  }

  function keptFor(m: Summary) {
    const entry = kept.get(m.id)
    if (entry && entry.version !== m.version) return void forget(m.id, entry)
    return entry
  }

  function currentFor(m: Summary) {
    const entry = keptFor(m)
    return entry?.outdated ? undefined : entry
  }

  function get(m: Summary): Promise<Message> {
    if (isQuoted(m)) return get(m.quoted.in).then((reply) => quotedMessage(m, reply))
    if (currentFor(m)) return touched(kept, m.id)!.loading
    const outdated = keptFor(m)
    if (outdated) forget(m.id, outdated)
    const loading = call('GET /api/message', messageAsked(m))
    const fresh: Entry = { loading, message: outdated?.message, size: 0, feed: m.feed, version: m.version }
    kept.set(m.id, fresh)
    loading.then(
      (message) => {
        if (kept.get(m.id) !== fresh) return
        if (message.offline) return void (kept.get(m.id) === fresh && kept.delete(m.id))
        fresh.message = message
        if (message.fetching) {
          fresh.whole = call('GET /api/message', { ...messageAsked(m), whole: '1' }).then(
            (article) => {
              if (kept.get(m.id) !== fresh) return article
              const size = sizeOf(article)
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
        fresh.size = sizeOf(message)
        used += fresh.size
        const moved = message.invite?.was?.mail && message.invite.uid
        if (moved) outdateWhere((entry) => entry !== fresh && entry.message?.invite?.uid === moved)
        for (const [id, e] of kept) {
          if (used <= limit) break
          if (e !== fresh && e.message) forget(id, e)
        }
      },
      () => kept.get(m.id) === fresh && kept.delete(m.id),
    )
    return loading
  }

  function outdateWhere(outdated: (entry: Entry) => boolean) {
    for (const entry of kept.values()) if (outdated(entry)) entry.outdated = true
  }

  function ready(m: Summary): Message | undefined {
    if (!isQuoted(m)) return keptFor(m)?.message
    const reply = ready(m.quoted.in)
    return reply && quotedMessage(m, reply)
  }

  return {
    ready,
    get,
    whole: (m) => (isQuoted(m) ? get(m) : (currentFor(m)?.whole ?? get(m))),
    ahead: queued(get, (m) => Boolean(currentFor(m))),
    keep(m, message) {
      const size = sizeOf(message)
      kept.set(m.id, { loading: Promise.resolve(message), message, size })
      used += size
    },
    outdateSecured: () => outdateWhere((entry) => Boolean(entry.message?.security)),
    outdateFeed: (feed) => outdateWhere((entry) => entry.feed === feed),
    outdateSafety: () => outdateWhere((entry) => !entry.feed),
    outdateCalendared: () => outdateWhere(({ message }) => Boolean(message?.invite) || BOOKED.some((kind) => message?.[kind]?.length)),
  }
}
