/*
 * Settings → Notifications and the Dock badge, stored in settings.json as `notifications` ({ on, sound, tone, from, left,
 * preview, vips, reminderSound, reminderTone }) and `badge`. By default mail from anyone in any account notifies with a
 * sound and a preview; `vips` are addresses that always notify. `on` applies to mail only.
 */

import { splitOf } from './mail/splits.ts'
import { toneFile } from './tones.ts'

export type Settings = import('./api/settings.js').Settings
type SavedSearch = import('./api/settings.js').SavedSearch
type Matched = import('./mail/query.ts').Matched

export const isVip = ({ notifications = {} }: Settings, address?: string) => Boolean(address && (notifications.vips ?? []).includes(address.toLowerCase()))

/**
 * Selects the new messages that notify, and whether with a sound. None when notifications are off; VIPs always; others
 * not when the account is in `left`, with `from` 'people' only from addresses in `writtenTo()`, and with 'vips' never.
 * Mail that an inbox split takes notifies only if the split is set to (splits.js), VIPs excepted. Each message gets its
 * `split` id so clicking the notification opens it there. `own` is the account's addresses, which `me` in a split means.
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

/** Whether notifications make a sound, and the tone file from tones.ts for mail or, with `reminder`, events and tasks; without a tone, the system sound. */
export function soundOf({ notifications = {} }: Settings, { reminder = false }: { reminder?: boolean } = {}) {
  const sound = reminder ? notifications.reminderSound !== false : notifications.on !== false && notifications.sound !== false
  const tone = sound ? toneFile(reminder ? notifications.reminderTone : notifications.tone) : undefined
  return { sound, ...(tone && { tone }) }
}

/** The text preview line of a notification; empty when Settings → Notifications hides previews. */
export function previewOf({ notifications = {} }: Settings, message: { snippet?: string }) {
  if (notifications.preview === false) return ''
  const text = (message.snippet ?? '').replace(/\s+/g, ' ').trim()
  return text.length > 140 ? `${text.slice(0, 139).trimEnd()}…` : text
}

/** When a notification's Snooze ends: three hours later if that is still today (by 21:00), like Later today; else tomorrow at 08:00. */
export function snoozeUntil(now = new Date()) {
  const later = new Date(now)
  later.setHours(now.getHours() + 3, 0, 0, 0)
  if (later.getDate() === now.getDate() && later.getHours() <= 21) return later
  const tomorrow = new Date(now)
  tomorrow.setDate(now.getDate() + 1)
  tomorrow.setHours(8, 0, 0, 0)
  return tomorrow
}

/** The Dock badge text: the unread count, or a dot / nothing when `badge` is 'dot' / 'none'. */
export const badgeOf = ({ badge }: Settings, unread: number) => (!unread || badge === 'none' ? '' : badge === 'dot' ? '•' : String(unread))
