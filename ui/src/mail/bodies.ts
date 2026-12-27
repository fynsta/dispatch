import { call, messageAsked } from '../api'
import { queued, touched } from './prefetch'
import { isQuoted, quotedMessage } from './quoted'
import { BOOKED } from '../../../server/api/bookings.ts'
import type { Message, Summary } from '../../../server/api/mail.ts'

export type Bodies = {
  ready: (m: Summary) => Message | undefined
  get: (m: Summary) => Promise<Message>
  whole: (m: Summary) => Promise<Message>
  ahead: (ms: Summary[]) => void
  keep: (m: Summary, message: Message) => void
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
    const whileKept = (loading: Promise<Message>, take: (message: Message) => void) =>
      loading.then(
        (message) => {
          if (kept.get(m.id) === fresh) message.offline || message.articleFailed ? forget(m.id, fresh) : take(message)
          return message
        },
        (error) => {
          if (kept.get(m.id) === fresh) forget(m.id, fresh)
          throw error
        },
      )
    const loading = whileKept(call('GET /api/message', messageAsked(m)), (message) => {
      hold(fresh, message)
      if (!message.fetching) return
      fresh.whole = whileKept(call('GET /api/message', { ...messageAsked(m), whole: '1' }), (article) => keep(m, article))
      fresh.whole.catch(() => {})
    })
    const fresh: Entry = { loading, message: outdated?.message, size: 0, feed: m.feed, version: m.version }
    kept.set(m.id, fresh)
    return loading
  }

  function keep(m: Summary, message: Message) {
    const before = kept.get(m.id)
    if (before) forget(m.id, before)
    const entry: Entry = { loading: Promise.resolve(message), size: 0, feed: m.feed, version: m.version }
    kept.set(m.id, entry)
    hold(entry, message)
  }

  function hold(entry: Entry, message: Message) {
    entry.message = message
    entry.size = sizeOf(message)
    used += entry.size
    const moved = message.invite?.was?.mail && message.invite.uid
    if (moved) outdateWhere((other) => other !== entry && other.message?.invite?.uid === moved)
    for (const [id, other] of kept) {
      if (used <= limit) break
      if (other !== entry && other.message) forget(id, other)
    }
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
    keep,
    outdateFeed: (feed) => outdateWhere((entry) => entry.feed === feed),
    outdateSafety: () => outdateWhere((entry) => !entry.feed),
    outdateCalendared: () => outdateWhere(({ message }) => Boolean(message?.invite) || BOOKED.some((kind) => message?.[kind]?.length)),
  }
}
