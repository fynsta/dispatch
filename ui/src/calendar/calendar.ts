import type { CSSProperties } from 'react'
import type { Occurrence } from '../../../server/api/calendar.js'
import { ruleOfParts, ruleParts } from '../../../server/calendar/rrule.ts'
import { locale, phrase, t, tn } from '../i18n'

// Days, weeks and where events go in them, for the calendar's views. Times are this Mac's; an all-day event's start and end
// are days (YYYY-MM-DD), its end the day after its last, as iCalendar has them.

// An hour of the grid is this tall, in pixels: a quarter of it is a line of text.
export const HOUR = 64

/** An event's colour, for its styles to draw it in. */
export const eventStyle = (color: string): CSSProperties => ({ '--event': color }) as CSSProperties

/** The classes every view draws an event's state by: what you said to it, whether it was called off, and whether it leaves you free. */
export function stateOf(o: Occurrence) {
  if (o.status === 'cancelled') return ['cancelled']
  if (o.answer === 'declined') return ['declined']
  return [o.answer === 'tentative' && 'tentative', o.answer === 'needs-action' && 'unanswered', !o.busy && 'free']
}

export type { Occurrence }

export type Mode = 'day' | 'week' | 'month' | 'agenda'

const DAY = 86_400_000
// The agenda lists this many days.
export const AGENDA_DAYS = 14

/** A start or end in ms: an instant, or a day's midnight here. */
export const msOf = (at: string) => (at.length === 10 ? new Date(`${at}T00:00:00`).getTime() : Date.parse(at))

// How long a stay's check-in and check-out are drawn.
const STAY_PART = 30 * 60_000

/**
 * `list` with each stay whose mail gives the times to check in and out drawn at them as well, besides its days all day:
 * "Check-in · Pinecrest Inn" at 16:00 on its first, "Check-out · Pinecrest Inn" at 11:00 on its last, by the hotel's clock, each
 * the stay (its `id`), to open it. React keys them by `keyOf`.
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

/** Whether the user may move an event, of the calendars `writable`: their own, not cancelled, and not a stay's part. */
export const movableIn = (writable: Set<string>) => (o: Occurrence) => !o.part && writable.has(o.calendar) && o.mine && o.status !== 'cancelled'

/** What tells an occurrence from the others the views draw: its ID, and which part of a stay it is. */
export const keyOf = (o: Occurrence) => (o.part ? `${o.id} ${o.part}` : o.id)

export const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate())
export const addDays = (date: Date, days: number) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days)
export const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
export const dayKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

/** The day weeks start on where this Mac is set up: 0 for Sunday, 1 for Monday…; Monday when the system does not say. */
export function firstDayOfWeek(locale?: string): number {
  try {
    const info = new Intl.Locale(locale ?? navigator.language) as Intl.Locale & { weekInfo?: { firstDay: number }; getWeekInfo?: () => { firstDay: number } }
    const firstDay = (info.getWeekInfo?.() ?? info.weekInfo)?.firstDay
    if (firstDay) return firstDay % 7
  } catch {
    // An unknown locale has the usual week.
  }
  return 1
}

export const startOfWeek = (date: Date, first = firstDayOfWeek()) => addDays(startOfDay(date), -((date.getDay() - first + 7) % 7))

/** The days a view shows around `anchor`: one, the week it is in, the whole weeks its month is in, or the fortnight from it. */
export function daysOf(mode: Mode, anchor: Date, first = firstDayOfWeek()): Date[] {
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
 * Where `anchor` goes when the view moves a period back (-1) or ahead (1): a month on keeps its day, or the month's last.
 * `day` is the day the user began on, which a month too short for it only borrows (31 January, 28 February, 31 March).
 */
export function step(mode: Mode, anchor: Date, by: number, day = anchor.getDate()) {
  if (mode === 'month') return new Date(anchor.getFullYear(), anchor.getMonth() + by, Math.min(day, new Date(anchor.getFullYear(), anchor.getMonth() + by + 1, 0).getDate()))
  return addDays(anchor, by * (mode === 'day' ? 1 : mode === 'week' ? 7 : AGENDA_DAYS))
}

/** Whether an occurrence happens on a day: starts before its end and ends after its start; one with no length, if it starts in it. */
export function onDay(o: Occurrence, day: Date) {
  const from = startOfDay(day).getTime()
  const to = addDays(day, 1).getTime()
  const [start, end] = [msOf(o.start), msOf(o.end)]
  return start < to && Math.max(end, start + 1) > from
}

/** Events that fill a day's top row: all-day ones, and timed ones that last the whole day or longer. */
export const isAllDay = (o: Occurrence, day: Date) => o.allDay || (msOf(o.start) <= startOfDay(day).getTime() && msOf(o.end) >= addDays(day, 1).getTime())

export type Placed = { occurrence: Occurrence; top: number; height: number; column: number; columns: number }

// An event shorter than a quarter of an hour is drawn as one, so it still shows its title.
const SHORTEST = 15

/**
 * Where a day's timed events go in its column: from the minute they start to the minute they end (cut at the day's edges),
 * at least a line tall, side by side where they overlap, each group of overlapping events sharing the width between them.
 */
export function layoutDay(occurrences: Occurrence[], day: Date, shortest = SHORTEST): Placed[] {
  const minutes = (ms: number) => minuteOn(day, ms)
  const timed = occurrences
    .filter((o) => onDay(o, day) && !isAllDay(o, day))
    .map((o) => {
      const top = minutes(msOf(o.start))
      // By the clock, an event in the hour that is shown twice ends at or before where it starts: it is as long as it lasts.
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
  for (const t of timed) {
    if (group.length && t.top >= groupEnd) close()
    // The leftmost column whose last event has ended.
    const taken = new Set(group.filter((p) => p.bottom > t.top).map((p) => p.column))
    let column = 0
    while (taken.has(column)) column++
    group.push({ occurrence: t.occurrence, top: t.top, height: t.bottom - t.top, column, columns: 1, bottom: t.bottom })
    groupEnd = Math.max(groupEnd, t.bottom)
  }
  if (group.length) close()
  return placed
}

// Made as it is used, so it follows the language picked.
const timeFormat = () => new Intl.DateTimeFormat(locale(), { hour: 'numeric', minute: '2-digit' })

/** When an occurrence happens, as the views label it: "10:00 – 11:00", "All day", or with the days it spans. */
export function whenOf(o: Pick<Occurrence, 'start' | 'end' | 'allDay'>, day?: Date) {
  const [start, end] = [new Date(msOf(o.start)), new Date(msOf(o.end))]
  if (o.allDay) {
    const last = addDays(end, -1)
    return sameDay(start, last) || last < start ? t('All day') : t('All day, until {date}', { date: new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'short' }).format(last) })
  }
  if (day && !sameDay(start, end) && !(end.getTime() === addDays(start, 1).getTime() && end.getHours() === 0)) {
    const short = new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
    return `${short.format(start)} – ${short.format(end)}`
  }
  const time = timeFormat()
  return end.getTime() > start.getTime() ? `${time.format(start)} – ${time.format(end)}` : time.format(start)
}

/** The title of a view: the day, the week's days, the month, or the fortnight's days. */
export function titleOf(mode: Mode, days: Date[]) {
  const [first, last] = [days[0], days.at(-1)!]
  if (mode === 'day') return new Intl.DateTimeFormat(locale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(first)
  // A month's weeks begin and end in the months beside it; its third week is its own.
  if (mode === 'month') return new Intl.DateTimeFormat(locale(), { month: 'long', year: 'numeric' }).format(days[14])
  return new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'long', year: 'numeric' }).formatRange(first, last)
}

/** The span a view asks the server for: from its first day's midnight to the midnight after its last. */
export const spanOf = (days: Date[]) => ({ from: startOfDay(days[0]), to: addDays(days.at(-1)!, 1) })

/** The occurrences that start next after `now`, or are on now, for the day panel and the agenda to start at. */
export const upcoming = (occurrences: Occurrence[], now = Date.now()) => occurrences.filter((o) => !o.allDay && msOf(o.end) > now)

export const minutesOfDay = (date: Date) => date.getHours() * 60 + date.getMinutes()

/**
 * Where an instant falls on a day's grid of hours, in minutes, cut at the day's edges. By the clock rather than the time
 * since midnight, so 10:00 is on the ten o'clock line on the days the clocks change too.
 */
export function minuteOn(day: Date, ms: number) {
  if (ms <= startOfDay(day).getTime()) return 0
  if (ms >= addDays(day, 1).getTime()) return 24 * 60
  return minutesOfDay(new Date(ms)) + (ms % 60_000) / 60_000
}
export const DAY_MS = DAY

/** The zone this Mac is in. */
export const hereZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone

/** An instant as a date (YYYY-MM-DD) and a time (HH:MM) on the clock in `zone`. */
export function wallOf(at: Date, zone = hereZone()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  )
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` }
}

/** When a date and a time on the clock in `zone` happen: the instant whose wall time there they are. */
export function instantIn(date: string, time: string, zone = hereZone()) {
  const [y, mo, d] = date.split('-').map(Number)
  const [h, mi] = time.split(':').map(Number)
  const wall = Date.UTC(y, mo - 1, d, h, mi)
  const offset = (instant: number) => {
    const w = wallOf(new Date(instant), zone)
    return Date.UTC(+w.date.slice(0, 4), +w.date.slice(5, 7) - 1, +w.date.slice(8, 10), +w.time.slice(0, 2), +w.time.slice(3, 5)) - instant
  }
  // A wall time the clocks show twice is its first time, as iCalendar reads one (server/calendar/ical.ts, namedOffset): of the offsets
  // a day either side, the largest that holds at the instant it gives.
  const holding = [offset(wall - DAY), offset(wall + DAY)].filter((o) => offset(wall - o) === o)
  if (holding.length) return new Date(wall - Math.max(...holding))
  // One they skip is the hour on: the offset at the wall time read as UTC is near enough to find the instant.
  return new Date(wall - offset(wall - offset(wall)))
}

/** A zone by its city, as people say it: "America/New_York" is "New York". */
export const zoneName = (zone: string) => zone.split('/').pop()!.replace(/_/g, ' ')

/** The hours people are up, from 8:00 to 20:00; a time on their clock outside them is early or late. */
const UP = [8 * 60, 20 * 60]

/**
 * What the clock in `zone` shows at an instant: its time, whether that is in the hours people are up, and how many days
 * it is from the day `from` shows, or the day here.
 */
export function clockIn(at: Date, zone: string, from = hereZone()) {
  const wall = wallOf(at, zone)
  const minutes = Number(wall.time.slice(0, 2)) * 60 + Number(wall.time.slice(3))
  const days = Math.round((Date.parse(wall.date) - Date.parse(wallOf(at, from).date)) / DAY)
  return { text: hourIn(at, zone), up: minutes >= UP[0] && minutes <= UP[1], days }
}

/** The hour the clock in `zone` shows at an instant, with its minutes where they aren't :00, as at 9:30 or in India. */
export function hourIn(at: Date, zone: string) {
  const whole = wallOf(at, zone).time.endsWith(':00')
  return new Intl.DateTimeFormat(locale(), { hour: 'numeric', ...(!whole && { minute: '2-digit' }), timeZone: zone }).format(at)
}

/** A zone's offset from UTC at an instant, as a clock's name: "UTC+9", "UTC−3:30", "UTC". */
export const offsetName = (at: Date, zone: string) =>
  (new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'shortOffset' }).formatToParts(at).find((p) => p.type === 'timeZoneName')?.value ?? 'GMT').replace('GMT', 'UTC').replace('-', '−')

/** Where someone is, by the city of their zone; by its offset where only their mail's times say, which give no place. */
export const placeName = (where: { zone: string; by: string }, at: Date) => (where.by === 'mail' ? offsetName(at, where.zone) : zoneName(where.zone))

/** What a meeting link joins, by where it goes: "Google Meet", "Zoom", "Teams"…, or "the meeting". */
export function meetingName(url: string) {
  let host = ''
  try {
    host = new URL(url).hostname
  } catch {
    // Not a link: a meeting all the same.
  }
  if (/(^|\.)meet\.google\.com$/.test(host)) return 'Google Meet'
  if (/(^|\.)zoom\.us$/.test(host)) return 'Zoom'
  if (/(^|\.)teams\.(microsoft|live)\.com$/.test(host)) return 'Teams'
  if (/(^|\.)webex\.com$/.test(host)) return 'Webex'
  if (/(^|\.)whereby\.com$/.test(host)) return 'Whereby'
  if (/(^|\.)meet\.jit\.si$/.test(host)) return 'Jitsi'
  return t('the meeting')
}

/** A meeting link as typed: with https:// when it has no scheme; null for what is not a web address. */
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
 * How an event repeats is an RRULE's value, as iCalendar has it: "FREQ=WEEKLY;BYDAY=MO,WE;COUNT=10". The editor offers the
 * ways people usually want, made from the event's start, so that "every week" is on the weekday it starts on; a rule made
 * elsewhere is said in words as near as they go.
 */

const CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']
const WORKDAYS = 'MO,TU,WE,TH,FR'

/** A rule without its end, COUNT or UNTIL: how often, as the editor picks it. */
export const withoutEnd = (rule: string) => ruleOfParts(Object.fromEntries(Object.entries(ruleParts(rule)).filter(([k]) => k !== 'COUNT' && k !== 'UNTIL')))

/** How a rule ends: after so many times, on a day (YYYY-MM-DD, on the clock in `zone`, the event's, else here), or never. */
export function endOf(rule: string, zone?: string | null): { count: number } | { until: string } | null {
  const { COUNT, UNTIL } = ruleParts(rule)
  if (COUNT) return { count: Number(COUNT) }
  if (!UNTIL) return null
  const at = UNTIL.length > 8 ? new Date(Date.UTC(+UNTIL.slice(0, 4), +UNTIL.slice(4, 6) - 1, +UNTIL.slice(6, 8), +UNTIL.slice(9, 11), +UNTIL.slice(11, 13), +UNTIL.slice(13, 15))) : null
  if (at && UNTIL.endsWith('Z')) {
    try {
      return { until: wallOf(at, zone || hereZone()).date }
    } catch {
      // A zone this Mac does not know is read as its own.
      return { until: dayKey(at) }
    }
  }
  return { until: `${UNTIL.slice(0, 4)}-${UNTIL.slice(4, 6)}-${UNTIL.slice(6, 8)}` }
}

/** A rule as plainly as it goes for an event starting `start`: what its start says already left out. */
function plain(rule: string, start: Date) {
  const { INTERVAL, WKST: _, ...parts } = ruleParts(withoutEnd(rule))
  if (INTERVAL && INTERVAL !== '1') parts.INTERVAL = INTERVAL
  if (parts.FREQ === 'DAILY' && parts.BYDAY === WORKDAYS && !parts.INTERVAL) parts.FREQ = 'WEEKLY'
  if (parts.FREQ === 'WEEKLY' && parts.BYDAY === CODES[start.getDay()]) delete parts.BYDAY
  if ((parts.FREQ === 'MONTHLY' || parts.FREQ === 'YEARLY') && parts.BYMONTHDAY === String(start.getDate())) delete parts.BYMONTHDAY
  if (parts.FREQ === 'YEARLY' && parts.BYMONTH === String(start.getMonth() + 1)) delete parts.BYMONTH
  return ruleOfParts(Object.fromEntries(Object.entries(parts).sort()))
}

/** Whether two rules repeat an event starting `start` alike, however they end. */
export const sameRule = (a: string, b: string, start: Date) => plain(a, start) === plain(b, start)

const weekdayName = (code: string) => new Intl.DateTimeFormat(locale(), { weekday: 'long' }).format(new Date(2026, 10, 1 + CODES.indexOf(code)))
const NTH = {
  1: phrase('Every month on the first {weekday}'),
  2: phrase('Every month on the second {weekday}'),
  3: phrase('Every month on the third {weekday}'),
  4: phrase('Every month on the fourth {weekday}'),
  [-1]: phrase('Every month on the last {weekday}'),
} as Record<number, string>
const NTH_MONTHS = {
  1: phrase('Every {n} months on the first {weekday}'),
  2: phrase('Every {n} months on the second {weekday}'),
  3: phrase('Every {n} months on the third {weekday}'),
  4: phrase('Every {n} months on the fourth {weekday}'),
  [-1]: phrase('Every {n} months on the last {weekday}'),
} as Record<number, string>

/**
 * The ways an event starting `start` can repeat, as the editor offers them: [rule, how it is said]. Every month on its nth
 * weekday is offered as the last one when it is that.
 */
export function repeatChoices(start: Date): [string, string][] {
  const code = CODES[start.getDay()]
  const weekday = weekdayName(code)
  const nth = start.getDate() + 7 > new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate() && start.getDate() > 28 ? -1 : Math.ceil(start.getDate() / 7)
  return [
    ['FREQ=DAILY', t('Every day')],
    [`FREQ=WEEKLY;BYDAY=${WORKDAYS}`, t('Every weekday')],
    ['FREQ=WEEKLY', t('Every week on {weekday}', { weekday })],
    ['FREQ=WEEKLY;INTERVAL=2', t('Every 2 weeks on {weekday}', { weekday })],
    ['FREQ=MONTHLY', t('Every month on day {n}', { n: start.getDate() })],
    [`FREQ=MONTHLY;BYDAY=${nth}${code}`, t(NTH[nth > 4 ? -1 : nth], { weekday })],
    ['FREQ=YEARLY', t('Every year on {date}', { date: new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'long' }).format(start) })],
  ]
}

/** How an event starting `start` repeats, in words: "Every week on Monday and Wednesday, 10 times". */
export function ruleText(rule: string, start: Date, zone?: string | null) {
  const parts = ruleParts(plain(rule, start))
  const n = Number(parts.INTERVAL ?? 1)
  const days = (parts.BYDAY ?? '').split(',').filter(Boolean)
  const list = (codes: string[]) => new Intl.ListFormat(locale(), { type: 'conjunction' }).format(codes.map(weekdayName))
  const chosen = repeatChoices(start).find(([r]) => sameRule(r, rule, start))?.[1]
  const how =
    chosen ??
    (parts.FREQ === 'DAILY'
      ? tn(n, 'Every day', 'Every {n} days')
      : parts.FREQ === 'WEEKLY'
        ? days.length
          ? tn(n, 'Every week on {days}', 'Every {n} weeks on {days}', { days: list(days) })
          : tn(n, 'Every week', 'Every {n} weeks')
        : parts.FREQ === 'MONTHLY'
          ? days.length === 1 && /^-?\d/.test(days[0]) && NTH[Number(days[0].slice(0, -2))]
            ? tn(n, NTH[Number(days[0].slice(0, -2))], NTH_MONTHS[Number(days[0].slice(0, -2))], { weekday: weekdayName(days[0].slice(-2)) })
            : parts.BYMONTHDAY
              ? tn(n, 'Every month on day {day}', 'Every {n} months on day {day}', { day: parts.BYMONTHDAY })
              : tn(n, 'Every month', 'Every {n} months')
          : tn(n, 'Every year', 'Every {n} years'))
  const end = endOf(rule, zone)
  if (!end) return how
  if ('count' in end) return tn(end.count, '{repeat}, once', '{repeat}, {n} times', { repeat: how })
  return t('{repeat}, until {date}', { repeat: how, date: new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${end.until}T00:00:00`)) })
}
