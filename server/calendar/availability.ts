import { DAY, instantOf, wallIn, wallMs } from './ical.ts'

/*
 * When someone may book time: the free times a booking link offers (see AVAILABILITY.md and booking.ts), worked out from
 * the user's booking settings and what takes up their time. Pure: given the settings, the busy times and the time now.
 *
 * Settings, as Settings → Booking keeps them:
 *   hours    { [weekday]: [[from, to]] }, 0 Sunday to 6 Saturday, wall times 'HH:MM' in `zone`
 *   daysOff  [{ from, to }], days 'YYYY-MM-DD', both kept free of bookings
 *   notice   minutes from now before the first time offered
 *   ahead    days ahead offered, today the first
 *   perDay   at most so many bookings a day, or null for no limit
 *   lengths  the meeting lengths offered, in minutes
 *   gap      minutes kept free before and after each time
 *   zone     the IANA zone the hours are in
 */

export const DEFAULTS: Pick<import('../api/link.js').BookingSettings, 'hours' | 'daysOff' | 'notice' | 'ahead' | 'perDay' | 'lengths' | 'gap'> = {
  hours: { 0: [], 1: [['09:00', '17:00']], 2: [['09:00', '17:00']], 3: [['09:00', '17:00']], 4: [['09:00', '17:00']], 5: [['09:00', '17:00']], 6: [] },
  daysOff: [],
  notice: 240,
  ahead: 21,
  perDay: null,
  lengths: [30, 60],
  gap: 0,
}

const MINUTE = 60_000

export type Settings = Partial<import('../api/link.js').BookingSettings> & { zone?: string }

export type Busy = { start: string; end?: string; allDay?: boolean }

export type Context = { busy?: Busy[]; booked?: string[]; now?: number; length?: number; days?: string[]; step?: number }

/**
 * The settings with what is left out filled in, and what doesn't make sense taken out.
 */
export function settled(given: Settings = {}) {
  const s = { ...DEFAULTS, ...given }
  const hours: Record<number, [ string, string ][]> = {}
  for (let d = 0; d < 7; d++) {
    const ranges = Array.isArray(s.hours?.[d]) ? s.hours[d] : []
    hours[d] = ranges.filter((r) => Array.isArray(r) && isWall(r[0]) && isWall(r[1]) && r[0] < r[1])
  }
  const minutes = (n: number, fallback: number, most: number) => (Number.isFinite(n) && n >= 0 ? Math.min(Math.round(n), most) : fallback)
  return {
    ...s,
    hours,
    daysOff: (Array.isArray(s.daysOff) ? s.daysOff : []).filter((d) => isDay(d?.from) && isDay(d?.to ?? d.from)).map((d) => ({ from: d.from, to: d.to ?? d.from })),
    notice: minutes(s.notice, DEFAULTS.notice, 60 * 24 * 60),
    ahead: Math.max(1, minutes(s.ahead, DEFAULTS.ahead, 365)),
    perDay: s.perDay != null && Number.isFinite(s.perDay) && s.perDay > 0 ? Math.round(s.perDay) : null,
    lengths: [...new Set((Array.isArray(s.lengths) ? s.lengths : []).filter((l) => Number.isFinite(l) && l >= 5 && l <= 8 * 60).map(Math.round))].sort((a, b) => a - b),
    gap: minutes(s.gap, 0, 4 * 60),
  }
}

const isWall = (v: unknown) => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$|^24:00$/.test(v)
const isDay = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)

/**
 * The instant a wall time on a day has in `zone`; null when that wall time doesn't happen there, as when the clocks go forward.
 */
export function instantAt(day: string, wall: string, zone: string, { forward = false } = {}) {
  const wanted = `${day.replace(/-/g, '')}T${wall.replace(':', '')}00`
  const asUtc = wallMs(wanted)
  // The first time a wall time has, where the clocks show it twice (as iCalendar reads one); where they skip it, the hour on.
  const guess = instantOf(asUtc, zone)
  // With `forward`, a wall time that doesn't happen is when the clocks have gone past it, as hours opening at midnight do.
  return wallIn(guess, zone) === wanted || forward ? guess : null
}

/**
 * The day ('YYYY-MM-DD') an instant falls on in `zone`.
 */
export function dayIn(instant: number, zone: string) {
  const wall = (wallIn(instant, zone) as string)
  return `${wall.slice(0, 4)}-${wall.slice(4, 6)}-${wall.slice(6, 8)}`
}

const nextDay = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + DAY).toISOString().slice(0, 10)
const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay()

/**
 * The times free for a meeting of `length` minutes, by when they start: [{ start, end }], ISO instants.
 *
 *   busy     what takes up time: [{ start, end, allDay }], ISO instants, or days for an all-day one (its end the day after)
 *   booked   when the bookings already made start (ISO), counted against `perDay`
 *   now      the time now, in ms
 *   days     the days to offer, if only some ('YYYY-MM-DD'), as a link for one message has
 *   step     minutes between the times offered; the length, up to half an hour
 */
export function freeTimes(given: Settings, { busy = [], booked = [], now = Date.now(), length, days, step }: Context = {}) {
  const s = settled(given)
  const zone = s.zone || 'UTC'
  if (length === undefined || !(length > 0)) return []
  step = (step ?? Math.min(length, 30)) * MINUTE
  const gap = s.gap * MINUTE
  const earliest = now + s.notice * MINUTE
  // Busy days: every day an all-day event takes up. Busy times: each widened by the gap kept around a meeting.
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
  const off = (day: string) => s.daysOff.some((d) => d.from <= day && day <= d.to)
  const only = days && new Set(days)

  const free: { start: string; end: string }[] = []
  let day = dayIn(now, zone)
  for (let i = 0; i < s.ahead; i++, day = nextDay(day)) {
    if (only && !only.has(day)) continue
    if (off(day) || busyDays.has(day)) continue
    if (s.perDay && (perDay.get(day) ?? 0) >= s.perDay) continue
    for (const [from, to] of s.hours[weekday(day)]) {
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

/**
 * Whether a meeting from `start` (ISO) for `length` minutes is one of the free times; the same rules, for a booking posted.
 */
export function isFree(given: Settings, start: string, length: number, context: Context & { anyLength?: boolean } = {}) {
  const at = Date.parse(start)
  if (!Number.isFinite(at)) return false
  const s = settled(given)
  if (!s.lengths.includes(length) && !context.anyLength) return false
  return freeTimes(s, { ...context, length, days: context.days ?? [dayIn(at, s.zone || 'UTC')] }).some((t) => Date.parse(t.start) === at)
}
