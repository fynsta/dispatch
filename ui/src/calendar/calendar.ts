import { useSyncExternalStore, type CSSProperties } from 'react'
import type { Occurrence } from '../../../server/api/calendar.js'
import { ruleOfParts, ruleParts } from '../../../server/calendar/rrule.ts'
import { dayKey } from '../../../server/tasks/due.ts'
import { language, listed, locale, t, tn } from '../i18n'
import { clock, stamp } from '../times'
import { phrase } from '../../../server/text/i18n.ts'

// Date math and layout for the calendar views. Times are in the local zone; an all-day event's start and end are days
// (YYYY-MM-DD) and its end is the day after its last (iCalendar semantics).

// Height of one hour in the grid, in pixels.
export const HOUR = 64

/** Sets the `--event` CSS variable the event styles draw with. */
export const eventStyle = (color: string): CSSProperties => ({ '--event': color }) as CSSProperties

/** CSS classes for an event's state: cancelled, declined, tentative, unanswered, free. */
export function stateOf(o: Occurrence) {
  if (o.status === 'cancelled') return ['cancelled']
  if (o.answer === 'declined') return ['declined']
  return [o.answer === 'tentative' && 'tentative', o.answer === 'needs-action' && 'unanswered', !o.busy && 'free']
}

export type Mode = 'day' | 'week' | 'month' | 'agenda'

const DAY = 86_400_000
export const AGENDA_DAYS = 14

/** Milliseconds of a start or end: an ISO instant, or local midnight of a YYYY-MM-DD day. */
export const msOf = (at: string) => (at.length === 10 ? new Date(`${at}T00:00:00`).getTime() : Date.parse(at))

// Drawn length of a stay's check-in and check-out entries.
const STAY_PART = 30 * 60_000

/**
 * Adds a "Check-in · hotel" and a "Check-out · hotel" entry for each stay whose mail gives those times, besides the
 * stay's all-day span. The entries share the stay's `id` and are told apart by `part` (see `keyOf`).
 */
export function withStayTimes(list: Occurrence[]): Occurrence[] {
  return list.flatMap((o) => {
    if (!o.stay) return [o]
    const parts = (['checkIn', 'checkOut'] as const).flatMap((part) => {
      const at = o.stay?.[part]
      if (!at) return []
      const start = new Date(at)
      const hotel = o.stay!.hotel
      const summary = part === 'checkIn' ? t('Check-in · {hotel}', { hotel }) : t('Check-out · {hotel}', { hotel })
      return [{ ...o, part, allDay: false, start: start.toISOString(), end: new Date(start.getTime() + STAY_PART).toISOString(), summary }]
    })
    return [o, ...parts]
  })
}

/** Whether an occurrence can be moved: in a writable calendar, the user's own, not cancelled, not a stay part. */
export const movableIn = (writable: Set<string>) => (o: Occurrence) => !o.part && writable.has(o.calendar) && o.mine && o.status !== 'cancelled'

/** React key of an occurrence: its ID plus the stay part, if any. */
export const keyOf = (o: Occurrence) => (o.part ? `${o.id} ${o.part}` : o.id)

/**
 * The event J (`by` 1) or K (-1) goes to from the one `selected`, in the order of `list`, a stay's check-in and
 * check-out being the stay; from none, the first not over at `now`, else the first. Null when there is none.
 */
export function eventAfter(list: Occurrence[], selected: string | null, by: number, now = Date.now()) {
  const ids = [...new Set(list.map((o) => o.id))]
  const at = selected ? ids.indexOf(selected) : -1
  if (at >= 0) return ids[Math.min(ids.length - 1, Math.max(0, at + by))]
  return list.find((o) => msOf(o.end) > now)?.id ?? ids[0] ?? null
}

export const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate())
export const addDays = (date: Date, days: number) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days)
/** `date` moved `days` on the calendar and `minutes` on the clock, keeping its time of day where the clocks change between. */
export function shiftedBy(date: Date, days: number, minutes = 0) {
  const moved = addDays(date, days)
  moved.setHours(date.getHours(), date.getMinutes() + minutes, 0, 0)
  return moved
}

export const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()

let weekStart = 1
const weekStartListeners = new Set<() => void>()

/** Sets the day weeks start on (0 for Sunday, 1 for Monday, …) from Settings → Calendars; Monday unless set. */
export function setWeekStart(day = 1) {
  if (day === weekStart) return
  weekStart = day
  for (const listener of weekStartListeners) listener()
}

/** The day weeks start on; re-renders the component when it changes. */
export const useWeekStart = () =>
  useSyncExternalStore(
    (listener) => (weekStartListeners.add(listener), () => weekStartListeners.delete(listener)),
    () => weekStart,
  )

const startOfWeek = (date: Date, first: number) => addDays(startOfDay(date), -((date.getDay() - first + 7) % 7))

/** The days a view shows for `anchor`: the day, its week, the whole weeks of its month, or the agenda's days from it. */
export function daysOf(mode: Mode, anchor: Date, first: number): Date[] {
  if (mode === 'month') {
    const start = startOfWeek(new Date(anchor.getFullYear(), anchor.getMonth(), 1), first)
    const last = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0)
    const weeks = Math.ceil((Math.round((last.getTime() - start.getTime()) / DAY) + 1) / 7)
    return Array.from({ length: weeks * 7 }, (_, i) => addDays(start, i))
  }
  const start = mode === 'week' ? startOfWeek(anchor, first) : startOfDay(anchor)
  const count = mode === 'day' ? 1 : mode === 'week' ? 7 : AGENDA_DAYS
  return Array.from({ length: count }, (_, i) => addDays(start, i))
}

/**
 * Moves `anchor` one period back (-1) or ahead (1). A month step keeps the day of month, clamped to the month's last day;
 * `day` is the day the user started on, so 31 January -> 28 February -> 31 March.
 */
export function step(mode: Mode, anchor: Date, by: number, day = anchor.getDate()) {
  if (mode === 'month') return new Date(anchor.getFullYear(), anchor.getMonth() + by, Math.min(day, new Date(anchor.getFullYear(), anchor.getMonth() + by + 1, 0).getDate()))
  return addDays(anchor, by * (mode === 'day' ? 1 : mode === 'week' ? 7 : AGENDA_DAYS))
}

/** Whether an occurrence overlaps a day; a zero-length one counts when it starts in the day. */
export function onDay(o: Occurrence, day: Date) {
  const from = startOfDay(day).getTime()
  const to = addDays(day, 1).getTime()
  const [start, end] = [msOf(o.start), msOf(o.end)]
  return start < to && Math.max(end, start + 1) > from
}

/** Whether an occurrence goes in a day's all-day row: all-day, or timed but covering the whole day. */
export const isAllDay = (o: Occurrence, day: Date) => o.allDay || (msOf(o.start) <= startOfDay(day).getTime() && msOf(o.end) >= addDays(day, 1).getTime())

export type Placed = { occurrence: Occurrence; top: number; height: number; column: number; columns: number }

// Minimum drawn length in minutes, so a short event still shows its title.
const SHORTEST = 15

/**
 * Places a day's timed events in its column: top and height in minutes (clipped to the day, at least `shortest` tall),
 * side by side in columns where they overlap.
 */
export function layoutDay(occurrences: Occurrence[], day: Date, shortest = SHORTEST): Placed[] {
  const minutes = (ms: number) => minuteOn(day, ms)
  const timed = occurrences
    .filter((o) => onDay(o, day) && !isAllDay(o, day))
    .map((o) => {
      const top = minutes(msOf(o.start))
      // In the repeated hour when clocks go back, the end's wall time is not after the start's: use the real duration.
      const [from, to] = [msOf(o.start), msOf(o.end)]
      const end = minutes(to) > top || to <= from || to >= addDays(day, 1).getTime() ? minutes(to) : top + (to - from) / 60_000
      return { occurrence: o, top, bottom: Math.max(end, top + shortest) }
    })
    .sort((a, b) => a.top - b.top || b.bottom - a.bottom)
  const placed: Placed[] = []
  let group: (Placed & { bottom: number })[] = []
  let groupEnd = -1
  const close = () => {
    const columns = Math.max(...group.map((p) => p.column)) + 1
    for (const { bottom: _, ...p } of group) placed.push({ ...p, columns })
    group = []
  }
  for (const entry of timed) {
    if (group.length && entry.top >= groupEnd) close()
    // Leftmost column whose last event has ended.
    const taken = new Set(group.filter((p) => p.bottom > entry.top).map((p) => p.column))
    let column = 0
    while (taken.has(column)) column++
    group.push({ occurrence: entry.occurrence, top: entry.top, height: entry.bottom - entry.top, column, columns: 1, bottom: entry.bottom })
    groupEnd = Math.max(groupEnd, entry.bottom)
  }
  if (group.length) close()
  return placed
}

/** Label of an occurrence's time: "10:00 – 11:00", "All day", or with the dates it spans. */
export function whenOf(o: Pick<Occurrence, 'start' | 'end' | 'allDay'>, day?: Date) {
  const [start, end] = [new Date(msOf(o.start)), new Date(msOf(o.end))]
  if (o.allDay) {
    const last = addDays(end, -1)
    return sameDay(start, last) || last < start ? t('All day') : t('All day, until {date}', { date: new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'short' }).format(last) })
  }
  if (day && !sameDay(start, end) && !(end.getTime() === addDays(start, 1).getTime() && end.getHours() === 0)) return `${stamp(start)} – ${stamp(end)}`
  return end.getTime() > start.getTime() ? `${clock(start)} – ${clock(end)}` : clock(start)
}

/** Heading of a view: the date, a date range, or the month. */
export function titleOf(mode: Mode, days: Date[]) {
  const [first, last] = [days[0], days.at(-1)!]
  if (mode === 'day') return new Intl.DateTimeFormat(locale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(first)
  // The first and last weeks may belong to the neighbouring months; day 14 is always in this one.
  if (mode === 'month') return new Intl.DateTimeFormat(locale(), { month: 'long', year: 'numeric' }).format(days[14])
  return new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'long', year: 'numeric' }).formatRange(first, last)
}

/** The range to fetch for a view: midnight of its first day to midnight after its last. */
export const spanOf = (days: Date[]) => ({ from: startOfDay(days[0]), to: addDays(days.at(-1)!, 1) })

/** Timed occurrences still running or yet to start at `now`. */
export const upcoming = (occurrences: Occurrence[], now = Date.now()) => occurrences.filter((o) => !o.allDay && msOf(o.end) > now)

export const minutesOfDay = (date: Date) => date.getHours() * 60 + date.getMinutes()

/**
 * Minute of the day's grid at an instant, clipped to 0..1440. Uses the wall clock rather than time since midnight, so
 * 10:00 stays on the 10:00 line on days the clocks change.
 */
export function minuteOn(day: Date, ms: number) {
  if (ms <= startOfDay(day).getTime()) return 0
  if (ms >= addDays(day, 1).getTime()) return 24 * 60
  return minutesOfDay(new Date(ms)) + (ms % 60_000) / 60_000
}
export const DAY_MS = DAY

/** The system's time zone. */
export const hereZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone

/** Date (YYYY-MM-DD) and time (HH:MM) of an instant on the wall clock in `zone`. */
export function wallOf(at: Date, zone = hereZone()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  )
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` }
}

/** The instant at which the wall clock in `zone` shows the given date and time. */
export function instantIn(date: string, time: string, zone = hereZone()) {
  const [y, mo, d] = date.split('-').map(Number)
  const [h, mi] = time.split(':').map(Number)
  const wall = Date.UTC(y, mo - 1, d, h, mi)
  const offset = (instant: number) => {
    const w = wallOf(new Date(instant), zone)
    return Date.UTC(+w.date.slice(0, 4), +w.date.slice(5, 7) - 1, +w.date.slice(8, 10), +w.time.slice(0, 2), +w.time.slice(3, 5)) - instant
  }
  // An ambiguous wall time (clocks go back) resolves to its first occurrence, like iCalendar parsing in
  // server/calendar/ical.ts namedOffset: the largest of the offsets a day either side that is valid at the resulting instant.
  const holding = [offset(wall - DAY), offset(wall + DAY)].filter((o) => offset(wall - o) === o)
  if (holding.length) return new Date(wall - Math.max(...holding))
  // A skipped wall time (clocks go forward) resolves to an hour later; the offset at the wall time read as UTC is close enough to find it.
  return new Date(wall - offset(wall - offset(wall)))
}

/** City of a zone: "America/New_York" is "New York". */
export const zoneName = (zone: string) => zone.split('/').pop()!.replace(/_/g, ' ')

/** Waking hours (8:00 to 20:00) in minutes; times outside count as early or late. */
const UP = [8 * 60, 20 * 60]

/** The clock in `zone` at an instant: its time, whether that is in waking hours, and its day offset from the date in `from`. */
export function clockIn(at: Date, zone: string, from = hereZone()) {
  const wall = wallOf(at, zone)
  const minutes = Number(wall.time.slice(0, 2)) * 60 + Number(wall.time.slice(3))
  const days = Math.round((Date.parse(wall.date) - Date.parse(wallOf(at, from).date)) / DAY)
  return { text: hourIn(at, zone), up: minutes >= UP[0] && minutes <= UP[1], days }
}

/** The time on the clock in `zone` at an instant; minutes only when not :00 (zones like India's). */
export function hourIn(at: Date, zone: string) {
  const whole = wallOf(at, zone).time.endsWith(':00')
  return new Intl.DateTimeFormat(locale(), { hour: 'numeric', ...(!whole && { minute: '2-digit' }), timeZone: zone }).format(at)
}

/** Hours of the grid's lines, 1:00 to 23:00. */
export const HOUR_LINES = Array.from({ length: 23 }, (_, i) => i + 1)

export type ZoneHours = { zone: string; shared: string[]; apart: (string | null)[][] }

/**
 * The time in `zone` at each hour line of `days`: `shared`, what most of the days show, for the side of the grid, and
 * `apart`, each day's own where it differs from that (else null), as in a week either zone's clocks change.
 */
export function zoneHours(days: Date[], zone: string): ZoneHours {
  const byDay = days.map((d) => HOUR_LINES.map((h) => hourIn(new Date(d.getFullYear(), d.getMonth(), d.getDate(), h), zone)))
  const shared = HOUR_LINES.map((_, i) => mostOf(byDay.map((labels) => labels[i])))
  return { zone, shared, apart: byDay.map((labels) => labels.map((label, i) => (label === shared[i] ? null : label))) }
}

const mostOf = (values: string[]) => {
  const count = (v: string) => values.filter((x) => x === v).length
  return values.reduce((most, v) => (count(v) > count(most) ? v : most))
}

/** A zone's UTC offset at an instant: "UTC+9", "UTC−3:30", "UTC". */
export const offsetName = (at: Date, zone: string) =>
  (new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'shortOffset' }).formatToParts(at).find((p) => p.type === 'timeZoneName')?.value ?? 'GMT').replace('GMT', 'UTC').replace('-', '−')

/** City of the zone, or its UTC offset when the zone was inferred from mail times and names no place. */
export const placeName = (where: { zone: string; by: string }, at: Date) => (where.by === 'mail' ? offsetName(at, where.zone) : zoneName(where.zone))

/** The service a meeting link opens ("Google Meet", "Zoom", ...), or "the meeting" when unknown. */
export function meetingName(url: string) {
  let host = ''
  try {
    host = new URL(url).hostname
  } catch {
    // Not a URL; leave the host empty.
  }
  if (/(^|\.)meet\.google\.com$/.test(host)) return 'Google Meet'
  if (/(^|\.)zoom\.us$/.test(host)) return 'Zoom'
  if (/(^|\.)teams\.(microsoft|live)\.com$/.test(host)) return 'Teams'
  if (/(^|\.)webex\.com$/.test(host)) return 'Webex'
  if (/(^|\.)whereby\.com$/.test(host)) return 'Whereby'
  if (/(^|\.)meet\.jit\.si$/.test(host)) return 'Jitsi'
  return t('the meeting')
}

/** Normalises typed text to a web URL, adding https:// when no scheme is given; null when it isn't one. */
export function linkOf(typed: string) {
  const text = typed.trim()
  if (!text) return null
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(text) ? text : `https://${text}`)
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.hostname.includes('.') ? url.href : null
  } catch {
    return null
  }
}

// --- Repeating

/*
 * An event's repetition is an RRULE value ("FREQ=WEEKLY;BYDAY=MO,WE;COUNT=10"). The editor offers common rules derived
 * from the event's start, so "every week" falls on its weekday; rules from elsewhere are described as closely as possible.
 */

const CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']
const WORKDAYS = 'MO,TU,WE,TH,FR'

/** A rule without its COUNT or UNTIL. */
export const withoutEnd = (rule: string) => ruleOfParts(Object.fromEntries(Object.entries(ruleParts(rule)).filter(([k]) => k !== 'COUNT' && k !== 'UNTIL')))

/** How a rule ends: a count, an until day (YYYY-MM-DD on the clock in `zone`, default local), or null for never. */
export function endOf(rule: string, zone?: string | null): { count: number } | { until: string } | null {
  const { COUNT, UNTIL } = ruleParts(rule)
  if (COUNT) return { count: Number(COUNT) }
  if (!UNTIL) return null
  const at = UNTIL.length > 8 ? new Date(Date.UTC(+UNTIL.slice(0, 4), +UNTIL.slice(4, 6) - 1, +UNTIL.slice(6, 8), +UNTIL.slice(9, 11), +UNTIL.slice(11, 13), +UNTIL.slice(13, 15))) : null
  if (at && UNTIL.endsWith('Z')) {
    try {
      return { until: wallOf(at, zone || hereZone()).date }
    } catch {
      // Unknown zone: use the local date.
      return { until: dayKey(at) }
    }
  }
  return { until: `${UNTIL.slice(0, 4)}-${UNTIL.slice(4, 6)}-${UNTIL.slice(6, 8)}` }
}

/** Canonical form of a rule for an event starting `start`: no end, and parts the start already implies are dropped. */
function plain(rule: string, start: Date) {
  const { INTERVAL, WKST: _, ...parts } = ruleParts(withoutEnd(rule))
  if (INTERVAL && INTERVAL !== '1') parts.INTERVAL = INTERVAL
  if (parts.FREQ === 'DAILY' && parts.BYDAY === WORKDAYS && !parts.INTERVAL) parts.FREQ = 'WEEKLY'
  if (parts.FREQ === 'WEEKLY' && parts.BYDAY === CODES[start.getDay()]) delete parts.BYDAY
  if ((parts.FREQ === 'MONTHLY' || parts.FREQ === 'YEARLY') && parts.BYMONTHDAY === String(start.getDate())) delete parts.BYMONTHDAY
  if (parts.FREQ === 'YEARLY' && parts.BYMONTH === String(start.getMonth() + 1)) delete parts.BYMONTH
  return ruleOfParts(Object.fromEntries(Object.entries(parts).sort()))
}

/** Whether two rules repeat an event starting `start` the same way, ignoring their end. */
export const sameRule = (a: string, b: string, start: Date) => plain(a, start) === plain(b, start)

/** The repeat options the editor offers for an event starting `start`, as [rule, label]. The nth weekday of the month becomes "last" when it is. */
export function repeatChoices(start: Date): [string, string][] {
  const code = CODES[start.getDay()]
  const nth = start.getDate() + 7 > new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate() && start.getDate() > 28 ? -1 : Math.ceil(start.getDate() / 7)
  const rules = ['FREQ=DAILY', `FREQ=WEEKLY;BYDAY=${WORKDAYS}`, 'FREQ=WEEKLY', 'FREQ=WEEKLY;INTERVAL=2', 'FREQ=MONTHLY', `FREQ=MONTHLY;BYDAY=${nth > 4 ? -1 : nth}${code}`, 'FREQ=YEARLY']
  return rules.map((rule) => [rule, repeatText(rule, { start })])
}

const EVERY: Record<string, [string, string]> = {
  DAILY: [phrase('Every day'), phrase('Every {n} days')],
  WEEKLY: [phrase('Every week'), phrase('Every {n} weeks')],
  MONTHLY: [phrase('Every month'), phrase('Every {n} months')],
  YEARLY: [phrase('Every year'), phrase('Every {n} years')],
}
const NTH: Record<number, string> = {
  1: phrase('first {day}'),
  2: phrase('second {day}'),
  3: phrase('third {day}'),
  4: phrase('fourth {day}'),
  5: phrase('fifth {day}'),
  [-1]: phrase('last {day}'),
}

/** The name of weekday `day`, 0 for Sunday. */
export const dayName = (day: number) => new Intl.DateTimeFormat(locale(), { weekday: 'long' }).format(new Date(2026, 10, 1 + day))
const weekdayName = (code: string) => dayName(CODES.indexOf(code))

/** A day of the month as an ordinal: "15th", "15." in German, or "last day" for -1. */
function dayOfMonth(n: number) {
  if (n === -1) return t('last {day}', { day: t('day') })
  if (language() === 'de') return `${n}.`
  const tens = n % 100
  return `${n}${tens > 10 && tens < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`
}

/** A rule's parts with what it takes from an event's `start` filled in: the weekday, the day of the month, the month. */
function withStart(parts: Record<string, string>, start: Date) {
  const filled = { ...parts }
  if (filled.FREQ === 'WEEKLY' && !filled.BYDAY) filled.BYDAY = CODES[start.getDay()]
  if ((filled.FREQ === 'MONTHLY' || filled.FREQ === 'YEARLY') && !filled.BYDAY && !filled.BYMONTHDAY) filled.BYMONTHDAY = String(start.getDate())
  if (filled.FREQ === 'YEARLY' && !filled.BYDAY && !filled.BYMONTH) filled.BYMONTH = String(start.getMonth() + 1)
  return filled
}

/** How often a rule repeats, without its end: "Every 2 weeks on Monday and Thursday", "Every month on the last weekday". */
function howOften(parts: Record<string, string>) {
  const freq = parts.FREQ in EVERY ? parts.FREQ : 'YEARLY'
  const n = Number(parts.INTERVAL || 1)
  const every = tn(n, ...EVERY[freq])
  const byday = (parts.BYDAY ?? '').split(',').map((d) => d.match(/^([+-]?\d+)?([A-Z]{2})$/)).filter((m): m is RegExpMatchArray => !!m && CODES.includes(m[2]))
  const days = [...new Set(byday.map((m) => m[2]))]
  // Position of the days in the month or year: "1MO" or BYSETPOS=1 is the first, -1 the last.
  const position = Number(byday.find((m) => m[1])?.[1] ?? (/^-?\d+$/.test(parts.BYSETPOS ?? '') ? parts.BYSETPOS : 0))
  const workdays = days.length === 5 && WORKDAYS.split(',').every((d) => days.includes(d))
  const month = /^\d+$/.test(parts.BYMONTH ?? '') ? Number(parts.BYMONTH) : null
  const monthDays = (parts.BYMONTHDAY ?? '').split(',').filter(Boolean).map(Number).filter((d) => Number.isInteger(d) && d !== 0)
  // A task due on the 29th or 30th (or 29 February) repeats on the last of the days from the 28th up to it, which clamps
  // it in short months (server/tasks/tasks.ts, anchored). That is just a plain "every month" (or year), described as such.
  if (parts.BYSETPOS === '-1' && !days.length && monthDays.length > 1 && monthDays.every((d, i) => d === 28 + i)) return every

  if (freq === 'YEARLY' && month && monthDays.length === 1 && monthDays[0] > 0 && !days.length) {
    return t('{how} on {date}', { how: every, date: new Date(2026, month - 1, monthDays[0]).toLocaleDateString(locale(), { month: 'long', day: 'numeric' }) })
  }
  const how = freq === 'YEARLY' && month ? t('{how} in {month}', { how: every, month: new Date(2026, month - 1, 1).toLocaleDateString(locale(), { month: 'long' }) }) : every
  if (days.length && !position) {
    if (workdays && n === 1 && (freq === 'DAILY' || freq === 'WEEKLY')) return t('Every weekday')
    return t('{how} on {days}', { how: freq === 'DAILY' && n === 1 ? t('Every week') : how, days: listed(days.map(weekdayName)) })
  }
  if (days.length) {
    const kind = days.length === 7 ? t('day') : workdays ? t('weekday') : days.length === 1 ? weekdayName(days[0]) : null
    return kind && NTH[position] ? t('{how} on the {which}', { how, which: t(NTH[position], { day: kind }) }) : how
  }
  if (monthDays.length) return t('{how} on the {which}', { how, which: listed(monthDays.map(dayOfMonth)) })
  return how
}

/**
 * Describes a repeat rule in words, including its end: "Every week on Monday and Wednesday, 10 times", "Every weekday",
 * "Every month on the last Friday", "Every year on March 15, until Dec 31". With an event's `start`, what the rule takes
 * from the start is named too ("Every week on Thursday"), and the end day is read on the clock of its `zone`.
 */
export function repeatText(rule: string, { start, zone, now = new Date() }: { start?: Date; zone?: string | null; now?: Date } = {}) {
  const how = howOften(start ? withStart(ruleParts(rule), start) : ruleParts(rule))
  const end = endOf(rule, zone)
  if (!end) return how
  if ('count' in end) return tn(end.count, '{how}, once', '{how}, {n} times', { how })
  const last = new Date(`${end.until}T00:00:00`)
  const day = last.toLocaleDateString(locale(), { month: 'short', day: 'numeric', ...(last.getFullYear() !== now.getFullYear() && { year: 'numeric' }) })
  return t('{how}, until {day}', { how, day })
}
