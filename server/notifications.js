/*
 * Settings → Notifications and the Dock, kept in settings.json as `notifications` ({ on, sound, from, left, preview, vips,
 * eventsBefore, allDayBefore }) and `badge`. Notifications are on, with a sound and a preview, for everyone's mail in every
 * account, unless set otherwise; `vips` are the addresses whose mail always notifies.
 */

import { splitOf } from './splits.js'

/** Whether an address is one of the user's VIPs. */
export const isVip = ({ notifications = {} }, address) => Boolean(address) && (notifications.vips ?? []).includes(address.toLowerCase())

/**
 * The new messages of an account that notify, and whether with a sound: none when notifications are off; VIPs' always;
 * others' none when the account is `left` out, and with `from` 'people' only those from someone the user has written to,
 * by the addresses `writtenTo` gives, or with 'vips' none. Mail a split of the inbox takes notifies only when the split is
 * set to (see splits.js), but a VIP's, and says which, as `split`, so that clicking it opens it there; `own` is the
 * account's addresses, which `me` in a split means.
 */
export function toNotify(settings, account, messages, writtenTo, own = []) {
  const { notifications = {}, searches } = settings
  if (notifications.on === false) return { messages: [], sound: false }
  const from = notifications.from ?? 'everyone'
  const left = notifications.left?.includes(account.id) || from === 'vips'
  const known = from === 'people' ? writtenTo() : null
  const loud = ({ m, split }) => {
    if (isVip(settings, m.from?.address)) return true
    if (left || (known && !known.has(m.from?.address?.toLowerCase()))) return false
    return !split || Boolean(split.notify)
  }
  return {
    messages: messages
      .map((m) => ({ m, split: splitOf(searches, account.id, m, undefined, own) }))
      .filter(loud)
      .map(({ m, split }) => (split ? { ...m, split: split.id } : m)),
    sound: notifications.sound !== false,
  }
}

/** The line a notification shows of a message's text, unless Settings → Notifications hides it. */
export function previewOf({ notifications = {} }, message) {
  if (notifications.preview === false) return ''
  const text = (message.snippet ?? '').replace(/\s+/g, ' ').trim()
  return text.length > 140 ? `${text.slice(0, 139).trimEnd()}…` : text
}

/** Until when Snooze in a notification snoozes: three hours on while the day lasts, as Later today, else tomorrow at eight. */
export function snoozeUntil(now = new Date()) {
  const later = new Date(now)
  later.setHours(now.getHours() + 3, 0, 0, 0)
  if (later.getDate() === now.getDate() && later.getHours() <= 21) return later
  const tomorrow = new Date(now)
  tomorrow.setDate(now.getDate() + 1)
  tomorrow.setHours(8, 0, 0, 0)
  return tomorrow
}

/** What the Dock shows of the unread mail in the inboxes: the count, unless `badge` is 'dot' or 'none'. */
export const badgeOf = ({ badge }, unread) => (!unread || badge === 'none' ? '' : badge === 'dot' ? '•' : String(unread))
