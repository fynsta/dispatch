import { DAY_MS, addDays, addMonths, dayOf, isDay, shiftedBy } from '../../../server/text/dates.ts'

export type Asked = { days?: number; months?: number; from?: string; to?: string; sinceFirst?: boolean }
type Range = { start: Date; end: Date }
type Counted = { startMs: number }
export type Search = { term: string; titles: string[] }

export const DAYS_ASKED = 365
export const MOST_DAYS = 36_500
export const MOST_MONTHS = 1200
const DAYS_A_WEEK = 7
const DAYS_A_MONTH = 30.44
const LONGEST_TITLE = 300
const MONDAY_FIRST = [1, 2, 3, 4, 5, 6, 0]

export function patternOf(term: string) {
  try {
    return new RegExp(term, 'iu')
  } catch {
    return null
  }
}

export function matchingTitles({ term, titles }: Search) {
  const pattern = patternOf(term)
  return pattern ? [...titles.keys()].filter((at) => pattern.test(titles[at].slice(0, LONGEST_TITLE))) : []
}

const onTheWall = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), date.getHours(), date.getMinutes(), date.getSeconds(), date.getMilliseconds())

const daysFrom = (start: Date, end: Date) => (onTheWall(end) - onTheWall(start)) / DAY_MS

const isDayIfGiven = (day: string | undefined) => day === undefined || isDay(day)

const isCount = (n: number, most: number) => Number.isInteger(n) && n >= 1 && n <= most

export function rangeOf({ days = DAYS_ASKED, months, from, to }: Asked, now: Date): Range | null {
  if (!isDayIfGiven(from) || !isDayIfGiven(to) || !isCount(days, MOST_DAYS) || (months !== undefined && !isCount(months, MOST_MONTHS))) return null
  const end = to ? addDays(dayOf(to), 1) : now
  const start = from ? dayOf(from) : months ? addMonths(end, -months) : shiftedBy(end, -days)
  return start < end ? { start, end } : null
}

function monthsOf({ start, end }: Range, starts: Date[]) {
  const rows = []
  for (let first = new Date(start.getFullYear(), start.getMonth(), 1); first < end; first = addMonths(first, 1)) {
    const next = addMonths(first, 1)
    const count = starts.filter((at) => at >= first && at < next).length
    const inside = Math.max(daysFrom(first > start ? first : start, next < end ? next : end), 1)
    rows.push({ year: first.getFullYear(), month: first.getMonth(), count, perWeek: count / (inside / DAYS_A_WEEK) })
  }
  return rows
}

export function statistics<E extends Counted>(events: E[], range: Range, { months, from, sinceFirst }: Asked) {
  const matches = events
    .filter((event) => event.startMs >= range.start.getTime() && event.startMs < range.end.getTime())
    .sort((a, b) => a.startMs - b.startMs)
  const starts = matches.map((event) => new Date(event.startMs))
  const start = sinceFirst && starts.length ? starts[0] : range.start
  const { end } = range
  const days = Math.max(Math.floor(daysFrom(start, end)), 1)
  const monthsCounted = months && !from && start === range.start ? months : days / DAYS_A_MONTH
  return {
    start,
    end,
    days,
    matches,
    perWeek: matches.length / (days / DAYS_A_WEEK),
    perMonth: matches.length / monthsCounted,
    months: months === undefined ? null : monthsOf({ start, end }, starts),
    spansYears: start.getFullYear() !== new Date(end.getTime() - 1).getFullYear(),
    weekdays: MONDAY_FIRST.map((weekday) => ({ weekday, count: starts.filter((at) => at.getDay() === weekday).length })),
  }
}
