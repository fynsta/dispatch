import { notifies, splitOf } from '../mail/splits.ts'
import { toneFile } from './tones.ts'
import { laterToday, on } from '../text/dates.ts'
import type { Notifications, SavedSearch, Settings } from '../api/settings.ts'
import type { Matched } from '../query.ts'

export const ONE_BY_ONE = 3

export const isQuiet = ({ left }: Notifications, account: { id: string }) => left.includes(account.id)

export const isVip = ({ vips }: Notifications, address?: string) => Boolean(address && vips.includes(address.toLowerCase()))

export function toNotify<M extends Matched>(
  settings: Settings,
  account: { id: string },
  messages: M[],
  writtenTo: () => ReadonlyMap<string, string>,
  own: string[] = [],
): { messages: (M & { split?: string })[]; sound: boolean; tone?: string } {
  const { notifications, searches } = settings
  if (!notifications.on) return { messages: [], ...soundOf(notifications) }
  const { from } = notifications
  const left = isQuiet(notifications, account) || from === 'vips'
  const known = from === 'people' ? writtenTo() : null
  const loud = ({ m, split }: { m: M; split?: SavedSearch }) => {
    if (isVip(notifications, m.from?.address)) return true
    if (left || (known && !known.has(m.from?.address?.toLowerCase() ?? ''))) return false
    return notifies(split)
  }
  return {
    messages: messages
      .map((m) => ({ m, split: splitOf(searches, account.id, m, undefined, own) }))
      .filter(loud)
      .map(({ m, split }) => (split ? { ...m, split: split.id } : m)),
    ...soundOf(notifications),
  }
}

export function soundOf(notifications: Notifications, { reminder = false }: { reminder?: boolean } = {}) {
  const sound = reminder ? notifications.reminderSound : notifications.on && notifications.sound
  const tone = sound ? toneFile(reminder ? notifications.reminderTone : notifications.tone) : undefined
  return { sound, ...(tone && { tone }) }
}

export const snoozeUntil = (morning: number, now = new Date()) => laterToday(now) ?? on(now, 1, morning)

export const badgeOf = (badge: Settings['badge'], unread: number) => (!unread || badge === 'none' ? '' : badge === 'dot' ? '•' : String(unread))
