import { DAY, instantOf, wallIn, wallMs } from './ical.ts'
import type { BookingSettings } from '../api/link.js'

/*
 * The free times a booking link offers (see AVAILABILITY.md and booking.ts), computed from the booking settings and the
 * user's busy times. Pure: takes the settings, the busy times and the current time.
 *
 * Settings (stored by Settings → Booking):
 *   hours    { [weekday]: [[from, to]] }, 0 Sunday to 6 Saturday, wall times 'HH:MM' in `zone`
 *   daysOff  [{ from, to }], 'YYYY-MM-DD' days (inclusive) that take no bookings
 *   notice   minutes from now before the first offered time
 *   ahead    number of days offered, counting today
 *   perDay   maximum bookings per day, or null for no limit
 *   lengths  offered meeting lengths in minutes
 *   gap      minutes kept free before and after each booking
 *   zone     IANA zone of `hours`
 */

export const DEFAULTS: Pick<BookingSettings, 'hours' | 'daysOff' | 'notice' | 'ahead' | 'perDay' | 'lengths' | 'gap'> = {
  hours: { 0: [], 1: [['09:00', '17:00']], 2: [['09:00', '17:00']], 3: [['09:00', '17:00']], 4: [['09:00', '17:00']], 5: [['09:00', '17:00']], 6: [] },
  daysOff: [],
  notice: 240,
  ahead: 21,
  perDay: null,
  lengths: [30, 60],
  gap: 0,
}

const MINUTE = 60_000

export type Settings = Partial<BookingSettings> & { zone?: string }

export type Busy = { start: string; end?: string; allDay?: boolean }

export type Context = { busy?: Busy[]; booked?: string[]; now?: number; length?: number; days?: string[]; step?: number }

/** Fills in missing settings from DEFAULTS and drops invalid values. */
export function settled(given: Settings = {}) {
  const merged = { ...DEFAULTS, ...given }
  const hours: Record<number, [ string, string ][]> = {}
  for (let d = 0; d < 7; d++) {
    const ranges = Array.isArray(merged.hours?.[d]) ? merged.hours[d] : []
    hours[d] = ranges.filter((r) => Array.isArray(r) && isWall(r[0]) && isWall(r[1]) && r[0] < r[1])
  }
  const minutes = (n: number, fallback: number, most: number) => (Number.isFinite(n) && n >= 0 ? Math.min(Math.round(n), most) : fallback)
  return {
    ...merged,
    hours,
    daysOff: (Array.isArray(merged.daysOff) ? merged.daysOff : []).filter((d) => isDay(d?.from) && isDay(d?.to ?? d.from)).map((d) => ({ from: d.from, to: d.to ?? d.from })),
    notice: minutes(merged.notice, DEFAULTS.notice, 60 * 24 * 60),
    ahead: Math.max(1, minutes(merged.ahead, DEFAULTS.ahead, 365)),
    perDay: merged.perDay != null && Number.isFinite(merged.perDay) && merged.perDay > 0 ? Math.round(merged.perDay) : null,
    lengths: [...new Set((Array.isArray(merged.lengths) ? merged.lengths : []).filter((l) => Number.isFinite(l) && l >= 5 && l <= 8 * 60).map(Math.round))].sort((a, b) => a - b),
    gap: minutes(merged.gap, 0, 4 * 60),
  }
}

const isWall = (v: unknown) => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$|^24:00$/.test(v)
const isDay = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)

/** The instant (ms) of a wall time on a day in `zone`; null when it doesn't exist there (clocks going forward). */
export function instantAt(day: string, wall: string, zone: string, { forward = false } = {}) {
  const wanted = `${day.replace(/-/g, '')}T${wall.replace(':', '')}00`
  const asUtc = wallMs(wanted)
  // Where clocks show a wall time twice, this is the first; where they skip it, the time an hour later (iCalendar's reading).
  const guess = instantOf(asUtc, zone)
  // With `forward`, a skipped wall time resolves to the instant after the gap, e.g. hours that open at midnight.
  return wallIn(guess, zone) === wanted || forward ? guess : null
}

/** The 'YYYY-MM-DD' day an instant falls on in `zone`. */
export function dayIn(instant: number, zone: string) {
  const wall = (wallIn(instant, zone) as string)
  return `${wall.slice(0, 4)}-${wall.slice(4, 6)}-${wall.slice(6, 8)}`
}

const nextDay = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + DAY).toISOString().slice(0, 10)
const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay()

/**
 * Free slots for a meeting of `length` minutes as [{ start, end }] ISO instants, ordered by start.
 *
 *   busy     [{ start, end, allDay }] ISO instants; all-day entries use dates, with `end` the day after
 *   booked   ISO start times of existing bookings, counted against `perDay`
 *   now      current time in ms
 *   days     restrict to these 'YYYY-MM-DD' days (a single-use link has them)
 *   step     minutes between offered starts; default the length, at most 30
 */
export function freeTimes(given: Settings, { busy = [], booked = [], now = Date.now(), length, days, step }: Context = {}) {
  const resolved = settled(given)
  const zone = resolved.zone || 'UTC'
  if (length === undefined || !(length > 0)) return []
  step = (step ?? Math.min(length, 30)) * MINUTE
  const gap = resolved.gap * MINUTE
  const earliest = now + resolved.notice * MINUTE
  // busyDays: every day an all-day event covers. busyTimes: timed events, each widened by the gap around a meeting.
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
  const off = (day: string) => resolved.daysOff.some((d) => d.from <= day && day <= d.to)
  const only = days && new Set(days)

  const free: { start: string; end: string }[] = []
  let day = dayIn(now, zone)
  for (let i = 0; i < resolved.ahead; i++, day = nextDay(day)) {
    if (only && !only.has(day)) continue
    if (off(day) || busyDays.has(day)) continue
    if (resolved.perDay && (perDay.get(day) ?? 0) >= resolved.perDay) continue
    for (const [from, to] of resolved.hours[weekday(day)]) {
      const opens = (instantAt(day, from, zone, { forward: true }) as number)
      const closes = (to === '24:00' ? instantAt(nextDay(day), '00:00', zone, { forward: true }) : instantAt(day, to, zone, { forward: true })) as number
      for (let start = opens; start + length * MINUTE <= closes; start += step) {
        const end = start + length * MINUTE
        if (start < earliest) continue
        if (busyTimes.some(([b, e]) => b < end && e > start)) continue
        free.push({ start: new Date(start).toISOString(), end: new Date(end).toISOString() })
      }
    }
  }
  return free
}

/** Whether a meeting at `start` (ISO) of `length` minutes is one of the free times; validates a submitted booking. */
export function isFree(given: Settings, start: string, length: number, context: Context & { anyLength?: boolean } = {}) {
  const at = Date.parse(start)
  if (!Number.isFinite(at)) return false
  const resolved = settled(given)
  if (!resolved.lengths.includes(length) && !context.anyLength) return false
  return freeTimes(resolved, { ...context, length, days: context.days ?? [dayIn(at, resolved.zone || 'UTC')] }).some((t) => Date.parse(t.start) === at)
}
