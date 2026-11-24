import { DAY_MS } from '../text/dates.ts'

const KEPT = 2 * DAY_MS
const shown: Map<string, { accountId: string; uid: number; at: number }> = new Map()
const keyOf = (accountId: string, uid: number) => `${accountId}/${uid}`

export type Named = { accountId: string; folder: string; uid: number | string }

export function add(accountId: string, messages: { uid: number }[], now = Date.now()) {
  for (const [key, notification] of shown) if (now - notification.at > KEPT) shown.delete(key)
  for (const message of messages) if (message.uid != null) shown.set(keyOf(accountId, message.uid), { accountId, uid: message.uid, at: now })
}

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

export const clear = () => shown.clear()
