// Parses, checks and writes RRULE values. Shared by the server (events, tasks) and the window's calendar, so it imports
// only modules the window reads too.
import { dayOfWall, knownZone, localTimeIn, wallMs } from '../text/zones.ts'
import { daysIn, hereZone } from '../text/dates.ts'

/**
 * Splits a rule into its parts by name, in order, with names and values uppercased and any `RRULE:` prefix dropped.
 * A part without `=` gets an empty value, so a validity check can reject it.
 */
export function ruleParts(value: string | null | undefined): Record<string, string> {
  const parts: Record<string, string> = {}
  for (const part of String(value ?? '').replace(/^RRULE:/i, '').split(';')) {
    if (!part.trim()) continue
    const at = part.includes('=') ? part.indexOf('=') : part.length
    parts[part.slice(0, at).trim().toUpperCase()] = part.slice(at + 1).trim().toUpperCase()
  }
  return parts
}

/** The days of the week as a rule names them, from Sunday, as `getUTCDay` counts. */
export const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']

export const ruleOfParts = (parts: Record<string, string | number>): string =>
  Object.entries(parts)
    .map(([name, value]) => `${name}=${value}`)
    .join(';')

export const FREQUENCIES = ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY']

const WEEKDAY = '(?:[+-]?\\d{1,2})?(?:SU|MO|TU|WE|TH|FR|SA)'
const NUMBERS = '[+-]?\\d{1,3}(?:,[+-]?\\d{1,3})*'

/** The parts Dispatch keeps of a rule, in the order it writes them, with the pattern each one's value must match. */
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

/** The rule with its parts in order; null when it isn't one Dispatch keeps whole: an unknown part or value, or both COUNT and UNTIL. */
export function validRule(value: string) {
  const parts = ruleParts(value)
  if (!parts.FREQ || Object.entries(parts).some(([name, v]) => !PARTS[name]?.test(v)) || (parts.COUNT && parts.UNTIL)) return null
  return inOrder(parts)
}

/**
 * A rule with only the parts Dispatch knows whose values are valid, and no INTERVAL=1 (as tasks keep their repeats:
 * every weekday, the first Monday, the last day of the month). Null when there is no rule or its FREQ or INTERVAL isn't valid.
 */
export function repeatOf(rule: string | null | undefined) {
  const { INTERVAL, ...parts } = ruleParts(rule)
  if (!PARTS.FREQ.test(parts.FREQ ?? '') || (INTERVAL && !PARTS.INTERVAL.test(INTERVAL))) return null
  const valid = Object.fromEntries(Object.entries(parts).filter(([name, v]) => PARTS[name]?.test(v)))
  return inOrder(INTERVAL && INTERVAL !== '1' ? { ...valid, INTERVAL } : valid)
}

/**
 * A rule repeating every month (or every year from 29 February) on the day it starts, `day` (YYYY-MM-DD), with what
 * keeps it on the last day of months too short for that day, where RFC 5545 would skip them: from the 31st, the last
 * day of each month; from the 29th or 30th, the last of the days from the 28th up to it. Other rules as they are.
 */
export function clamped(rule: string, day: string) {
  const parts = ruleParts(rule)
  const [month, date] = [Number(day.slice(5, 7)), Number(day.slice(8, 10))]
  if (parts.BYDAY || parts.BYMONTHDAY || parts.BYSETPOS || date < 29) return rule
  const days = date === 31 ? 'BYMONTHDAY=-1' : `BYMONTHDAY=${Array.from({ length: date - 27 }, (_, i) => 28 + i).join(',')};BYSETPOS=-1`
  if (parts.FREQ === 'MONTHLY' && !parts.BYMONTH) return `${rule};${days}`
  if (parts.FREQ === 'YEARLY' && month === 2) return `${rule}${parts.BYMONTH ? '' : ';BYMONTH=2'};${days}`
  return rule
}

/** A BYDAY value's days as { nth, weekday }: `nth` 0 for every such day, `weekday` 0 for Sunday. Days it can't read are left out. */
export const byDayOf = (value: string | null | undefined) =>
  String(value ?? '')
    .split(',')
    .map((day) => day.match(/^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/))
    .filter((m) => m != null)
    .map(([, nth, day]) => ({ nth: nth ? +nth : 0, weekday: WEEKDAYS.indexOf(day) }))

/** Where a day (YYYY-MM-DD) falls among its month's days of that weekday: the `nth`, and whether it is the `last`. */
export function weekdayPosition(day: string) {
  const [year, month, date] = day.split('-').map(Number)
  return { nth: Math.ceil(date / 7), last: date + 7 > daysIn(year, month - 1) }
}

/** A rule without its COUNT or UNTIL. */
export const withoutEnd = (rule: string) => ruleOfParts(Object.fromEntries(Object.entries(ruleParts(rule)).filter(([name]) => name !== 'COUNT' && name !== 'UNTIL')))

export type RuleEnd = { count: number } | { until: string } | null

/** How a rule ends: after a count, on an until day (YYYY-MM-DD on the clock in `zone`, else here), or never (null). */
export function endOf(rule: string, zone?: string | null): RuleEnd {
  const { COUNT, UNTIL } = ruleParts(rule)
  if (COUNT) return { count: Number(COUNT) }
  if (!UNTIL) return null
  if (UNTIL.endsWith('Z')) return { until: localTimeIn(wallMs(UNTIL), knownZone(zone) ? (zone as string) : hereZone()).slice(0, 10) }
  return { until: dayOfWall(UNTIL) }
}

/** A rule without an end, made to end as `end` says. */
export const withEnd = (rule: string, end: RuleEnd) =>
  ruleOfParts({ ...ruleParts(rule), ...(end && ('count' in end ? { COUNT: end.count } : { UNTIL: end.until.replace(/-/g, '') })) })
