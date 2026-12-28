import { dayIn, instantOf, wallIn, wallMs } from '../text/zones.ts'
import { isDay, MINUTE_MS, nextDay, weekdayOf } from '../text/dates.ts'
import type { DaysOff } from '../api/calendar.ts'
import type { BookingSettings } from '../api/link.ts'

export const DEFAULTS: Pick<BookingSettings, 'hours' | 'daysOff' | 'notice' | 'ahead' | 'perDay' | 'lengths' | 'gap'> = {
  hours: { 0: [], 1: [['09:00', '17:00']], 2: [['09:00', '17:00']], 3: [['09:00', '17:00']], 4: [['09:00', '17:00']], 5: [['09:00', '17:00']], 6: [] },
  daysOff: [],
  notice: 240,
  ahead: 21,
  perDay: null,
  lengths: [30, 60],
  gap: 0,
}


export const isLength = (minutes: number) => Number.isFinite(minutes) && minutes >= 5 && minutes <= 8 * 60

export const MOST_GUESTS = 2

export const countsAsBusy = (chosen: BookingSettings['busy'] = {}, calendar: { id: string; hidden?: boolean }) => chosen[calendar.id] ?? !calendar.hidden

export type Settings = Partial<BookingSettings> & { zone?: string }

export type Busy = { start: string; end?: string; allDay?: boolean }

export type Context = { busy?: Busy[]; booked?: string[]; now?: number; length?: number; days?: string[]; step?: number }

export function withDefaults(given: Settings = {}) {
  const merged = { ...DEFAULTS, ...given }
  const hours: Record<number, [ string, string ][]> = {}
  for (let d = 0; d < 7; d++) {
    const ranges = Array.isArray(merged.hours?.[d]) ? merged.hours[d] : []
    hours[d] = ranges.filter((r) => Array.isArray(r) && makeSense(r))
  }
  const minutes = (n: number, fallback: number, most: number) => (Number.isFinite(n) && n >= 0 ? Math.min(Math.round(n), most) : fallback)
  return {
    ...merged,
    hours,
    daysOff: (Array.isArray(merged.daysOff) ? merged.daysOff : []).filter((d) => isDay(d?.from) && isDay(d?.to ?? d.from)).map(({ from, to, yearly }) => ({ from, to: to ?? from, ...(yearly === true && { yearly }) })),
    notice: minutes(merged.notice, DEFAULTS.notice, 60 * 24 * 60),
    ahead: Math.max(1, minutes(merged.ahead, DEFAULTS.ahead, 365)),
    perDay: merged.perDay != null && Number.isFinite(merged.perDay) && merged.perDay > 0 ? Math.round(merged.perDay) : null,
    lengths: [...new Set((Array.isArray(merged.lengths) ? merged.lengths : []).filter(isLength).map(Math.round))].sort((a, b) => a - b),
    gap: minutes(merged.gap, 0, 4 * 60),
    zone: merged.zone || 'UTC',
  }
}

export const isWall = (v: unknown) => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$|^24:00$/.test(v)

export type Hours = [from: string, until: string]

export const makeSense = ([from, until]: Hours) => isWall(from) && isWall(until) && from < until

export function stretches(hours: Hours[] = []) {
  const joined: Hours[] = []
  for (const [from, until] of hours.filter(makeSense).toSorted(([a], [b]) => a.localeCompare(b))) {
    const last = joined.at(-1)
    if (!last || from > last[1]) joined.push([from, until])
    else if (until > last[1]) last[1] = until
  }
  return joined
}

const DAY = { first: '00:00', second: '00:15', beforeLast: '23:30', last: '23:45' }

export function hoursFrom(picked: string, [, until]: Hours): Hours {
  const from = picked < DAY.last ? picked : DAY.beforeLast
  return [from, from < until ? until : DAY.last]
}

export function hoursUntil(picked: string, [from]: Hours): Hours {
  const until = picked > DAY.first ? picked : DAY.second
  return [from < until ? from : DAY.first, until]
}

const yearOf = (day: string) => Number(day.slice(0, 4))
const inYear = (day: string) => day.slice(5)

export const inOrder = ({ from, to }: DaysOff) => from <= to

function fallsIn(range: DaysOff, day: string) {
  const { from, to, yearly } = range
  if (!inOrder(range)) return false
  if (!yearly) return from <= day && day <= to
  const newYears = yearOf(to) - yearOf(from)
  const begun = inYear(from) <= inYear(day)
  const notOver = inYear(day) <= inYear(to)
  if (newYears === 0) return begun && notOver
  return newYears > 1 || begun || notOver
}

export const isDayOff = (daysOff: DaysOff[], day: string) => daysOff.some((range) => fallsIn(range, day))

export function instantAt(day: string, wall: string, zone: string, { forward = false } = {}) {
  const wanted = `${day.replace(/-/g, '')}T${wall.replace(':', '')}00`
  const asUtc = wallMs(wanted)
  // Where clocks show a wall time twice this is the first; where they skip it, an hour later (iCalendar's reading).
  const guess = instantOf(asUtc, zone)
  return wallIn(guess, zone) === wanted || forward ? guess : null
}

export function freeTimes(given: Settings, { busy = [], booked = [], now = Date.now(), length, days, step }: Context = {}) {
  const resolved = withDefaults(given)
  const { zone } = resolved
  if (length === undefined || !(length > 0)) return []
  step = (step ?? Math.min(length, 30)) * MINUTE_MS
  const gap = resolved.gap * MINUTE_MS
  const earliest = now + resolved.notice * MINUTE_MS
  const busyDays: Set<string> = new Set()
  const busyTimes: [ number, number ][] = []
  for (const b of busy) {
    if (b.allDay) {
      for (let d = b.start.slice(0, 10), end = (b.end ?? b.start).slice(0, 10); d < end || d === b.start.slice(0, 10); d = nextDay(d)) busyDays.add(d)
      continue
    }
    const [from, to] = [Date.parse(b.start), Date.parse(b.end ?? b.start)]
    if (from < to) busyTimes.push([from - gap, to + gap])
  }
  busyTimes.sort((a, b) => a[0] - b[0])
  const perDay: Map<string, number> = new Map()
  for (const at of booked) perDay.set(dayIn(Date.parse(at), zone), (perDay.get(dayIn(Date.parse(at), zone)) ?? 0) + 1)
  const only = days && new Set(days)

  const free: { start: string; end: string }[] = []
  let day = dayIn(now, zone)
  for (let i = 0; i < resolved.ahead; i++, day = nextDay(day)) {
    if (only && !only.has(day)) continue
    if (isDayOff(resolved.daysOff, day) || busyDays.has(day)) continue
    if (resolved.perDay && (perDay.get(day) ?? 0) >= resolved.perDay) continue
    for (const [from, to] of resolved.hours[weekdayOf(day)]) {
      const opens = (instantAt(day, from, zone, { forward: true }) as number)
      const closes = (to === '24:00' ? instantAt(nextDay(day), '00:00', zone, { forward: true }) : instantAt(day, to, zone, { forward: true })) as number
      for (let start = opens; start + length * MINUTE_MS <= closes; start += step) {
        const end = start + length * MINUTE_MS
        if (start < earliest) continue
        if (busyTimes.some(([b, e]) => b < end && e > start)) continue
        free.push({ start: new Date(start).toISOString(), end: new Date(end).toISOString() })
      }
    }
  }
  return free
}

export function isFree(given: Settings, start: string, length: number, context: Context & { anyLength?: boolean } = {}) {
  const at = Date.parse(start)
  if (!Number.isFinite(at)) return false
  const resolved = withDefaults(given)
  if (!resolved.lengths.includes(length) && !context.anyLength) return false
  return freeTimes(resolved, { ...context, length, days: context.days ?? [dayIn(at, resolved.zone)] }).some((t) => Date.parse(t.start) === at)
}
