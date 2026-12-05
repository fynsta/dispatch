import { dayOfWall, knownZone, localTimeIn, wallMs } from '../text/zones.ts'
import { daysIn, hereZone, weekdayOf } from '../text/dates.ts'

export function ruleParts(value: string | null | undefined): Record<string, string> {
  const parts: Record<string, string> = {}
  for (const part of String(value ?? '').replace(/^RRULE:/i, '').split(';')) {
    if (!part.trim()) continue
    const at = part.includes('=') ? part.indexOf('=') : part.length
    parts[part.slice(0, at).trim().toUpperCase()] = part.slice(at + 1).trim().toUpperCase()
  }
  return parts
}

export const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']

export const ruleOfParts = (parts: Record<string, string | number>): string =>
  Object.entries(parts)
    .map(([name, value]) => `${name}=${value}`)
    .join(';')

export const FREQUENCIES = ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY']

const WEEKDAY = '(?:[+-]?\\d{1,2})?(?:SU|MO|TU|WE|TH|FR|SA)'
const NUMBERS = '[+-]?\\d{1,3}(?:,[+-]?\\d{1,3})*'

const PARTS: Record<string, RegExp> = {
  FREQ: new RegExp(`^(?:${FREQUENCIES.join('|')})$`),
  INTERVAL: /^[1-9]\d{0,3}$/,
  BYMONTH: new RegExp(`^${NUMBERS}$`),
  BYMONTHDAY: new RegExp(`^${NUMBERS}$`),
  BYDAY: new RegExp(`^${WEEKDAY}(?:,${WEEKDAY})*$`),
  BYSETPOS: new RegExp(`^${NUMBERS}$`),
  WKST: /^(?:SU|MO|TU|WE|TH|FR|SA)$/,
  COUNT: /^[1-9]\d{0,3}$/,
  UNTIL: /^\d{8}(T\d{6}Z?)?$/,
}

const inOrder = (parts: Record<string, string>) => ruleOfParts(Object.fromEntries(Object.keys(PARTS).filter((name) => name in parts).map((name) => [name, parts[name]])))

export function validRule(value: string) {
  const parts = ruleParts(value)
  if (!parts.FREQ || Object.entries(parts).some(([name, v]) => !PARTS[name]?.test(v)) || (parts.COUNT && parts.UNTIL)) return null
  return inOrder(parts)
}

export function repeatOf(rule: string | null | undefined) {
  const { INTERVAL, ...parts } = ruleParts(rule)
  if (!PARTS.FREQ.test(parts.FREQ ?? '') || (INTERVAL && !PARTS.INTERVAL.test(INTERVAL))) return null
  const valid = Object.fromEntries(Object.entries(parts).filter(([name, v]) => PARTS[name]?.test(v)))
  return inOrder(INTERVAL && INTERVAL !== '1' ? { ...valid, INTERVAL } : valid)
}

export const WORKDAYS = 'MO,TU,WE,TH,FR'

export function plainRule(rule: string, day: string) {
  const { INTERVAL, WKST: _, UNTIL, ...parts } = ruleParts(clamped(rule, day))
  if (INTERVAL && INTERVAL !== '1') parts.INTERVAL = INTERVAL
  if (UNTIL) parts.UNTIL = UNTIL.slice(0, 8)
  if (parts.FREQ === 'DAILY' && parts.BYDAY === WORKDAYS && !parts.INTERVAL) parts.FREQ = 'WEEKLY'
  if (parts.FREQ === 'WEEKLY' && parts.BYDAY === WEEKDAYS[weekdayOf(day)]) delete parts.BYDAY
  if ((parts.FREQ === 'MONTHLY' || parts.FREQ === 'YEARLY') && parts.BYMONTHDAY === String(Number(day.slice(8, 10)))) delete parts.BYMONTHDAY
  if (parts.FREQ === 'YEARLY' && parts.BYMONTH === String(Number(day.slice(5, 7)))) delete parts.BYMONTH
  return ruleOfParts(Object.fromEntries(Object.entries(parts).sort()))
}

export function clamped(rule: string, day: string) {
  const parts = ruleParts(rule)
  const [month, date] = [Number(day.slice(5, 7)), Number(day.slice(8, 10))]
  if (parts.BYDAY || parts.BYMONTHDAY || parts.BYSETPOS || date < 29) return rule
  const days = date === 31 ? 'BYMONTHDAY=-1' : `BYMONTHDAY=${Array.from({ length: date - 27 }, (_, i) => 28 + i).join(',')};BYSETPOS=-1`
  if (parts.FREQ === 'MONTHLY' && !parts.BYMONTH) return `${rule};${days}`
  if (parts.FREQ === 'YEARLY' && month === 2) return `${rule}${parts.BYMONTH ? '' : ';BYMONTH=2'};${days}`
  return rule
}

export const byDayOf = (value: string | null | undefined) =>
  String(value ?? '')
    .split(',')
    .map((day) => day.match(/^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/))
    .filter((m) => m != null)
    .map(([, nth, day]) => ({ nth: nth ? +nth : 0, weekday: WEEKDAYS.indexOf(day) }))

export function weekdayPosition(day: string) {
  const [year, month, date] = day.split('-').map(Number)
  return { nth: Math.ceil(date / 7), last: date + 7 > daysIn(year, month - 1) }
}

export const withoutEnd = (rule: string) => ruleOfParts(Object.fromEntries(Object.entries(ruleParts(rule)).filter(([name]) => name !== 'COUNT' && name !== 'UNTIL')))

export type RuleEnd = { count: number } | { until: string } | null

export function endOf(rule: string, zone?: string | null): RuleEnd {
  const { COUNT, UNTIL } = ruleParts(rule)
  if (COUNT) return { count: Number(COUNT) }
  if (!UNTIL) return null
  if (UNTIL.endsWith('Z')) return { until: localTimeIn(wallMs(UNTIL), knownZone(zone) ? (zone as string) : hereZone()).slice(0, 10) }
  return { until: dayOfWall(UNTIL) }
}

export const withEnd = (rule: string, end: RuleEnd) =>
  ruleOfParts({ ...ruleParts(rule), ...(end && ('count' in end ? { COUNT: end.count } : { UNTIL: end.until.replace(/-/g, '') })) })
