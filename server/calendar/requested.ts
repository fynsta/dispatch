import { cssColor, hexColor } from '../colors.ts'
import { addressKey, isAddress } from '../text/addresses.ts'
import { isDay, isTime, msOf } from '../text/dates.ts'
import { t } from '../text/words.ts'
import { knownZone } from '../text/zones.ts'
import { validRule } from './rrule.ts'
import { MOST_REMINDERS } from './reminders.ts'
import type { Draft } from './sources.ts'

// Google's limit of files linked on the web.
const MOST_FILES = 25

const isWhen = (value: unknown, allDay: boolean) => (allDay ? isDay(value) : isTime(value) && !/^\d{4}-\d{2}-\d{2}$/.test(value))

export function ruleOf(value: unknown) {
  if (value == null || value === '') return null
  const rule = validRule(String(value))
  if (!rule) throw new Error(t('That is not a way to repeat.'))
  return rule
}

export const givenName = (name: unknown) => (typeof name === 'string' ? name.trim().slice(0, 200) : '')

export function colorOf(color: unknown) {
  if (color == null || color === '') return null
  const hex = hexColor(color)
  if (!hex) throw new Error(t('That is not a color.'))
  return hex
}

function eventColorOf(given: unknown) {
  if (given == null) return null
  const { id, color } = given as { id?: unknown; color?: unknown }
  const css = cssColor(color)
  if (typeof id !== 'string' || !id.trim() || !css) throw new Error(t('That is not a color.'))
  return { id: id.trim().slice(0, 255), color: css }
}

export function draftOf(body: Record<string, any> = {}): Draft {
  const draft: Draft = {}
  for (const field of (['summary', 'location', 'description'] as const)) if (typeof body[field] === 'string') draft[field] = body[field].slice(0, 20_000)
  if (body.start != null) {
    draft.allDay = Boolean(body.allDay)
    if (!isWhen(body.start, draft.allDay) || (body.end != null && !isWhen(body.end, draft.allDay))) throw new Error(t('That is not a time an event can have.'))
    draft.start = draft.allDay ? body.start : new Date(body.start).toISOString()
    if (body.end != null) draft.end = draft.allDay ? body.end : new Date(body.end).toISOString()
    if (draft.end && msOf(draft.end) < msOf(draft.start as string)) throw new Error(t('An event cannot end before it starts.'))
    if (typeof body.timeZone === 'string' && knownZone(body.timeZone)) draft.timeZone = body.timeZone
    if (!draft.allDay && typeof body.endTimeZone === 'string' && knownZone(body.endTimeZone)) draft.endTimeZone = body.endTimeZone
  }
  if (Array.isArray(body.guests)) {
    draft.guests = body.guests
      .filter((g) => typeof g?.address === 'string' && isAddress(g.address.trim()))
      .map((g) => ({ name: typeof g.name === 'string' ? g.name.trim() : '', address: addressKey(g.address) }))
  }
  if (Array.isArray(body.reminders))
    draft.reminders = [...new Set(body.reminders.filter((m) => Number.isFinite(m) && m >= -1440 && m <= 40320).map(Math.round))].sort((a, b) => a - b).slice(0, MOST_REMINDERS)
  if (body.meeting === true) draft.meeting = true
  if (Array.isArray(body.files)) {
    draft.files = body.files
      .filter((f) => typeof f?.url === 'string' && /^https:\/\/\S+$/i.test(f.url))
      .slice(0, MOST_FILES)
      .map((f) => ({ name: typeof f.name === 'string' ? f.name.trim().slice(0, 255) : '', url: f.url, type: typeof f.type === 'string' && /^[\w.+-]+\/[\w.+-]+$/.test(f.type) ? f.type : null }))
  }
  if ('repeat' in body) draft.repeat = ruleOf(body.repeat)
  if ('color' in body) draft.color = eventColorOf(body.color)
  if (typeof body.mail?.messageId === 'string' && body.mail.messageId.trim())
    draft.mail = { messageId: body.mail.messageId.trim(), subject: typeof body.mail.subject === 'string' ? body.mail.subject.slice(0, 1000) : null }
  return draft
}
