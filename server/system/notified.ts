/*
 * Tracks shown new-mail notifications by account and inbox UID, so each can be withdrawn once its message is read or
 * leaves the inbox, in Dispatch or elsewhere. Entries older than two days are dropped; they are long out of view.
 */
import { DAY_MS } from '../text/dates.ts'

const KEPT = 2 * DAY_MS
const shown: Map<string, { accountId: string; uid: number; at: number }> = new Map()
const keyOf = (accountId: string, uid: number) => `${accountId}/${uid}`

/** A message by location; the UID may be a number or a string from a URL query. */
export type Named = { accountId: string; folder: string; uid: number | string }

/** Records that notifications were shown for these messages. */
export function add(accountId: string, messages: { uid: number }[], now = Date.now()) {
  for (const [key, notification] of shown) if (now - notification.at > KEPT) shown.delete(key)
  for (const message of messages) if (message.uid != null) shown.set(keyOf(accountId, message.uid), { accountId, uid: message.uid, at: now })
}

/**
 * Removes and returns the notifications to withdraw: those whose messages `done` reports read or gone, and those among
 * `items` (inbox messages only).
 */
export function withdraw({ done = () => false, items = [] }: { done?: (notification: { accountId: string; uid: number; at: number }) => boolean; items?: Named[] } = {}) {
  const named = new Set(items.filter((item) => String(item.folder).toUpperCase() === 'INBOX').map((item) => keyOf(item.accountId, Number(item.uid))))
  const gone = []
  for (const [key, notification] of shown) {
    if (!named.has(key) && !done(notification)) continue
    shown.delete(key)
    gone.push({ accountId: notification.accountId, uid: notification.uid })
  }
  return gone
}

/** Forgets every notification (tests use it to start over). */
export const clear = () => shown.clear()
