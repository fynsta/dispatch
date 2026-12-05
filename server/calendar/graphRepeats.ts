import { dayIn, dayOfWall, knownZone, offsetMs, wallMs } from '../text/zones.ts'
import { nextDay, weekdayOf } from '../text/dates.ts'
import { movedRule, parseRule } from './recur.ts'
import { byDayOf, ruleParts, WEEKDAYS } from './rrule.ts'

type Json = any

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const NTH: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, last: -1 }
const FREQS: Record<string, string> = { daily: 'DAILY', weekly: 'WEEKLY', absoluteMonthly: 'MONTHLY', relativeMonthly: 'MONTHLY', absoluteYearly: 'YEARLY', relativeYearly: 'YEARLY' }

const codeOf = (day: unknown) => WEEKDAYS[DAYS.indexOf(String(day ?? '').toLowerCase())]
const dayOf = (code: string | undefined) => DAYS[WEEKDAYS.indexOf(code ?? '')]
const indexOf = (nth: number) => Object.keys(NTH).find((name) => NTH[name] === nth)

export function recurrenceOf(rule: string, startDate: string, zone: string | null | undefined): Json {
  const parts = ruleParts(rule)
  const interval = Number(parts.INTERVAL ?? 1)
  const byDay = byDayOf(parts.BYDAY)
  const lastDay = !byDay.length && parts.BYMONTHDAY === '-1'
  const daysOfWeek = lastDay ? [...DAYS] : byDay.length ? byDay.map((d) => DAYS[d.weekday]) : [DAYS[weekdayOf(startDate)]]
  const index = lastDay ? 'last' : indexOf(Number(byDay.find((d) => d.nth)?.nth ?? parts.BYSETPOS))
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
  const endDate = parts.UNTIL.endsWith('Z') && knownZone(zone) ? dayIn(wallMs(parts.UNTIL), zone as string) : dayOfWall(parts.UNTIL)
  return { pattern, range: { type: 'endDate', startDate, endDate, ...timeZone } }
}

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
  const weekStart = codeOf(pattern.firstDayOfWeek)
  if (pattern.type === 'weekly' && pattern.interval > 1 && weekStart) parts.push(`WKST=${weekStart}`)
  if (range?.type === 'numbered' && range.numberOfOccurrences > 0) parts.push(`COUNT=${range.numberOfOccurrences}`)
  if (range?.type === 'endDate' && /^\d{4}-\d{2}-\d{2}$/.test(range.endDate ?? '')) parts.push(`UNTIL=${range.endDate.replace(/-/g, '')}`)
  return parts.join(';')
}

// Graph gives a meeting mail's recurrence in UTC, its dates those of the meeting's local midnights there.
export function recurrenceIn({ pattern, range }: Json, zone: string) {
  if (!range || !/Utc$/i.test(range.recurrenceTimeZone ?? '')) return { pattern, range }
  const local = (date?: string) => (date && offsetMs(Date.parse(`${date}T12:00:00Z`), zone) > 0 ? nextDay(date) : date)
  return { pattern, range: { ...range, startDate: local(range.startDate), endDate: local(range.endDate), recurrenceTimeZone: zone } }
}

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
