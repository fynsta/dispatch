/*
 * Settings → Notifications and the Dock badge, stored in settings.json as `notifications` ({ on, sound, tone, from, left,
 * preview, vips, reminderSound, reminderTone }) and `badge`. By default mail from anyone in any account notifies with a
 * sound and a preview; `vips` are addresses that always notify. `on` applies to mail only.
 */

import { notifies, splitOf } from '../mail/splits.ts'
import { toneFile } from './tones.ts'
import { laterToday, MORNING, on } from '../text/dates.ts'
import type { SavedSearch, Settings } from '../api/settings.js'
import type { Matched } from '../query.ts'

/** Whether `account` is left out of notifications, and so out of the Dock's, the menu bar's and Shortcuts' counts too. */
export const isQuiet = ({ notifications = {} }: Settings, account: { id: string }) => Boolean(notifications.left?.includes(account.id))

export const isVip =({ notifications = {} }: Settings, address?: string) => Boolean(address && (notifications.vips ?? []).includes(address.toLowerCase()))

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
  writtenTo: () => ReadonlyMap<string, string>,
  own: string[] = [],
): { messages: (M & { split?: string })[]; sound: boolean; tone?: string } {
  const { notifications = {}, searches } = settings
  if (notifications.on === false) return { messages: [], ...soundOf(settings) }
  const from = notifications.from ?? 'everyone'
  const left = isQuiet(settings, account) || from === 'vips'
  const known = from === 'people' ? writtenTo() : null
  const loud = ({ m, split }: { m: M; split?: SavedSearch }) => {
    if (isVip(settings, m.from?.address)) return true
    if (left || (known && !known.has(m.from?.address?.toLowerCase() ?? ''))) return false
    return notifies(split)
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

/** When a notification's Snooze ends: later today, else tomorrow morning, as the window's first two snoozes. */
export const snoozeUntil = (now = new Date()) => laterToday(now) ?? on(now, 1, MORNING)

/** The Dock badge text: the unread count, or a dot / nothing when `badge` is 'dot' / 'none'. */
export const badgeOf = ({ badge }: Settings, unread: number) => (!unread || badge === 'none' ? '' : badge === 'dot' ? '•' : String(unread))
