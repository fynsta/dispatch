/*
 * Settings → Notifications and the Dock, kept in settings.json as `notifications` ({ on, sound, tone, from, left, preview, vips,
 * and reminders' reminderSound and reminderTone }) and `badge`. Mail notifies, with a sound and a preview, for everyone's
 * mail in every account, unless set otherwise; `vips` are the addresses whose mail always notifies. `on` is mail's alone.
 */

import { splitOf } from './mail/splits.ts'
import { toneFile } from './tones.ts'

export type Settings = import('./api/settings.js').Settings
type SavedSearch = import('./api/settings.js').SavedSearch
type Matched = import('./mail/query.ts').Matched

/**
 * Whether an address is one of the user's VIPs.
 */
export const isVip = ({ notifications = {} }: Settings, address?: string) => Boolean(address && (notifications.vips ?? []).includes(address.toLowerCase()))

/**
 * The new messages of an account that notify, and whether with a sound: none when notifications are off; VIPs' always;
 * others' none when the account is `left` out, and with `from` 'people' only those from someone the user has written to,
 * by the addresses `writtenTo` gives, or with 'vips' none. Mail a split of the inbox takes notifies only when the split is
 * set to (see splits.js), but a VIP's, and says which, as `split`, so that clicking it opens it there; `own` is the
 * account's addresses, which `me` in a split means.
 */
export function toNotify<M extends Matched>(
  settings: Settings,
  account: { id: string },
  messages: M[],
  writtenTo: () => Set<string>,
  own: string[] = [],
): { messages: (M & { split?: string })[]; sound: boolean; tone?: string } {
  const { notifications = {}, searches } = settings
  if (notifications.on === false) return { messages: [], ...soundOf(settings) }
  const from = notifications.from ?? 'everyone'
  const left = notifications.left?.includes(account.id) || from === 'vips'
  const known = from === 'people' ? writtenTo() : null
  const loud = ({ m, split }: { m: M; split?: SavedSearch }) => {
    if (isVip(settings, m.from?.address)) return true
    if (left || (known && !known.has(m.from?.address?.toLowerCase() ?? ''))) return false
    return !split || Boolean(split.notify)
  }
  return {
    messages: messages
      .map((m) => ({ m, split: splitOf(searches, account.id, m, undefined, own) }))
      .filter(loud)
      .map(({ m, split }) => (split ? { ...m, split: split.id } : m)),
    ...soundOf(settings),
  }
}

/**
 * Whether notifications make a sound, and which file of server/tones.ts for mail's or, with `reminder`, events' and
 * tasks'; without one, the system's.
 */
export function soundOf({ notifications = {} }: Settings, { reminder = false }: { reminder?: boolean } = {}) {
  const sound = reminder ? notifications.reminderSound !== false : notifications.on !== false && notifications.sound !== false
  const tone = sound ? toneFile(reminder ? notifications.reminderTone : notifications.tone) : undefined
  return { sound, ...(tone && { tone }) }
}

/**
 * The line a notification shows of a message's text, unless Settings → Notifications hides it.
 */
export function previewOf({ notifications = {} }: Settings, message: { snippet?: string }) {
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
export const badgeOf = ({ badge }: Settings, unread: number) => (!unread || badge === 'none' ? '' : badge === 'dot' ? '•' : String(unread))
