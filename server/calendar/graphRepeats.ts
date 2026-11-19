import { knownZone, wallIn } from '../text/zones.ts'
import { movedRule, parseRule } from './recur.ts'
import { ruleParts, WEEKDAYS } from './rrule.ts'

/* Graph's recurrence, a pattern and a range, which Outlook's calendars (mscal.ts) and To Do (tasks/mstodo.ts) share, as an RRULE and back. */

/** Graph JSON, untyped. */
type Json = any

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const NTH: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, last: -1 }
const FREQS: Record<string, string> = { daily: 'DAILY', weekly: 'WEEKLY', absoluteMonthly: 'MONTHLY', relativeMonthly: 'MONTHLY', absoluteYearly: 'YEARLY', relativeYearly: 'YEARLY' }

const codeOf = (day: unknown) => WEEKDAYS[DAYS.indexOf(String(day ?? '').toLowerCase())]
const dayOf = (code: string | undefined) => DAYS[WEEKDAYS.indexOf(code ?? '')]
const indexOf = (nth: number) => Object.keys(NTH).find((name) => NTH[name] === nth)
const dateOf = (digits: string) => `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`
const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay()

/**
 * An RRULE as a Graph recurrence for a series whose first occurrence is on `startDate` (YYYY-MM-DD) in `zone`: a pattern
 * plus a range that ends on a date, after a count, or never. Rules Graph has no pattern for map to an equivalent: a
 * daily rule with BYDAY becomes weekly, and the last day of a month the last of any weekday.
 */
export function recurrenceOf(rule: string, startDate: string, zone: string | null | undefined): Json {
  const parts = ruleParts(rule)
  const interval = Number(parts.INTERVAL ?? 1)
  const byDay = (parts.BYDAY ?? '').split(',').map((d) => d.match(/^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/)).filter((m) => m != null)
  const lastDay = !byDay.length && parts.BYMONTHDAY === '-1'
  const daysOfWeek = lastDay ? [...DAYS] : byDay.length ? byDay.map(([, , d]) => dayOf(d)) : [DAYS[weekdayOf(startDate)]]
  const index = lastDay ? 'last' : indexOf(Number(byDay.find(([, nth]) => nth)?.[1] ?? parts.BYSETPOS))
  const relative = index && (byDay.length || lastDay)
  const monthDay = Number(parts.BYMONTHDAY)
  const dayOfMonth = monthDay >= 1 && monthDay <= 31 ? monthDay : Number(startDate.slice(8, 10))
  const month = /^\d+$/.test(parts.BYMONTH ?? '') ? Number(parts.BYMONTH) : Number(startDate.slice(5, 7))
  const pattern = {
    DAILY: byDay.length ? { type: 'weekly', interval, daysOfWeek } : { type: 'daily', interval },
    WEEKLY: { type: 'weekly', interval, daysOfWeek, firstDayOfWeek: dayOf(parts.WKST) ?? 'monday' },
    MONTHLY: relative ? { type: 'relativeMonthly', interval, daysOfWeek, index } : { type: 'absoluteMonthly', interval, dayOfMonth },
    YEARLY: relative ? { type: 'relativeYearly', interval, daysOfWeek, index, month } : { type: 'absoluteYearly', interval, dayOfMonth, month },
  }[parts.FREQ]
  const timeZone = knownZone(zone) ? { recurrenceTimeZone: zone } : {}
  if (parts.COUNT) return { pattern, range: { type: 'numbered', startDate, numberOfOccurrences: Number(parts.COUNT), ...timeZone } }
  if (!parts.UNTIL) return { pattern, range: { type: 'noEnd', startDate, ...timeZone } }
  const utc = parts.UNTIL.endsWith('Z') && Date.parse(`${dateOf(parts.UNTIL)}T${parts.UNTIL.slice(9, 11)}:${parts.UNTIL.slice(11, 13)}:${parts.UNTIL.slice(13, 15)}Z`)
  return { pattern, range: { type: 'endDate', startDate, endDate: dateOf((utc && knownZone(zone) && wallIn(utc, zone as string)) || parts.UNTIL), ...timeZone } }
}

/** A Graph recurrence as an RRULE, omitting parts its range's first day already implies; null when there is none. */
export function ruleFrom({ pattern, range }: Json = {}): string | null {
  if (!pattern) return null
  const start: string | undefined = range?.startDate
  const days: string[] = (pattern.daysOfWeek ?? []).map(codeOf).filter(Boolean)
  const nth = NTH[pattern.index] ?? 1
  const onStart = days.length === 1 && start && WEEKDAYS[weekdayOf(start)] === days[0]
  const relative = !days.length ? [] : days.length > 1 ? [`BYDAY=${days.join(',')}`, `BYSETPOS=${nth}`] : [`BYDAY=${nth}${days[0]}`]
  const day = (start && Number(start.slice(8, 10)) === pattern.dayOfMonth) || !(pattern.dayOfMonth >= 1) ? [] : [`BYMONTHDAY=${pattern.dayOfMonth}`]
  const month = (start && Number(start.slice(5, 7)) === pattern.month) || !(pattern.month >= 1 && pattern.month <= 12) ? [] : [`BYMONTH=${pattern.month}`]
  const parts = ({
    daily: ['FREQ=DAILY'],
    weekly: ['FREQ=WEEKLY', ...(onStart || !days.length ? [] : [`BYDAY=${days.join(',')}`])],
    absoluteMonthly: ['FREQ=MONTHLY', ...day],
    relativeMonthly: ['FREQ=MONTHLY', ...relative],
    absoluteYearly: ['FREQ=YEARLY', ...month, ...day],
    relativeYearly: ['FREQ=YEARLY', `BYMONTH=${pattern.month}`, ...relative],
  } as Record<string, string[]>)[pattern.type]
  if (!parts) return null
  if (pattern.interval > 1) parts.splice(1, 0, `INTERVAL=${pattern.interval}`)
  // The first day of the week matters only for deciding which weeks count, as with every other week.
  const weekStart = codeOf(pattern.firstDayOfWeek)
  if (pattern.type === 'weekly' && pattern.interval > 1 && weekStart) parts.push(`WKST=${weekStart}`)
  if (range?.type === 'numbered' && range.numberOfOccurrences > 0) parts.push(`COUNT=${range.numberOfOccurrences}`)
  if (range?.type === 'endDate' && /^\d{4}-\d{2}-\d{2}$/.test(range.endDate ?? '')) parts.push(`UNTIL=${range.endDate.replace(/-/g, '')}`)
  return parts.join(';')
}

/**
 * A recurrence pattern for a series whose first occurrence moves from day `from` to day `to` (YYYY-MM-DD): its
 * weekdays, day of month, week of month and month shift with it, as an RRULE's do (see movedRule).
 */
export function movedPattern(pattern: Json, from: string, to: string): Json {
  const relative = /^relative/.test(pattern.type)
  const byDay = (pattern.daysOfWeek ?? []).filter(codeOf).map((d: string) => `${relative ? (NTH[pattern.index] ?? 1) : ''}${codeOf(d)}`)
  const rule = [
    `FREQ=${FREQS[pattern.type] ?? 'DAILY'}`,
    `INTERVAL=${pattern.interval || 1}`,
    ...(pattern.type !== 'daily' && byDay.length ? [`BYDAY=${byDay.join(',')}`] : []),
    ...(/^absolute/.test(pattern.type) && pattern.dayOfMonth ? [`BYMONTHDAY=${pattern.dayOfMonth}`] : []),
    ...(/Yearly$/.test(pattern.type) && pattern.month ? [`BYMONTH=${pattern.month}`] : []),
    ...(codeOf(pattern.firstDayOfWeek) ? [`WKST=${codeOf(pattern.firstDayOfWeek)}`] : []),
  ].join(';')
  const moved = parseRule(movedRule(rule, Date.parse(from), Date.parse(to)))
  const result = { ...pattern }
  if (pattern.daysOfWeek && pattern.type !== 'daily') result.daysOfWeek = moved.byDay.map((b) => DAYS[b.weekday])
  if (relative && moved.byDay[0]?.nth) result.index = indexOf(moved.byDay[0].nth) ?? 'last'
  if (/^absolute/.test(pattern.type) && pattern.dayOfMonth) result.dayOfMonth = moved.byMonthDay[0]
  if (/Yearly$/.test(pattern.type) && pattern.month) result.month = moved.byMonth[0] + 1
  if (pattern.firstDayOfWeek) result.firstDayOfWeek = DAYS[moved.wkst]
  return result
}
