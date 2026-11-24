import { notifies, splitOf } from '../mail/splits.ts'
import { toneFile } from './tones.ts'
import { laterToday, MORNING, on } from '../text/dates.ts'
import type { SavedSearch, Settings } from '../api/settings.js'
import type { Matched } from '../query.ts'

export const ONE_BY_ONE = 3

export const isQuiet = ({ notifications = {} }: Settings, account: { id: string }) => Boolean(notifications.left?.includes(account.id))

export const isVip =({ notifications = {} }: Settings, address?: string) => Boolean(address && (notifications.vips ?? []).includes(address.toLowerCase()))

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

export function soundOf({ notifications = {} }: Settings, { reminder = false }: { reminder?: boolean } = {}) {
  const sound = reminder ? notifications.reminderSound !== false : notifications.on !== false && notifications.sound !== false
  const tone = sound ? toneFile(reminder ? notifications.reminderTone : notifications.tone) : undefined
  return { sound, ...(tone && { tone }) }
}

export const snoozeUntil = (now = new Date()) => laterToday(now) ?? on(now, 1, MORNING)

export const badgeOf = ({ badge }: Settings, unread: number) => (!unread || badge === 'none' ? '' : badge === 'dot' ? '•' : String(unread))
