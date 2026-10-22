import { locale, t } from './i18n'

// Days, weeks and where events go in them, for the calendar's views. Times are this Mac's; an all-day event's start and end
// are days (YYYY-MM-DD), its end the day after its last, as iCalendar has them.

export type Occurrence = {
  id: string
  calendar: string
  uid: string
  start: string
  end: string
  allDay: boolean
  summary: string
  location: string
  status: string
  busy: boolean
  answer: string | null
  repeats: boolean
  /** Whether it is the calendar owner's own, rather than an invitation, which only its organizer changes. */
  mine: boolean
}

export type Mode = 'day' | 'week' | 'agenda'

const DAY = 86_400_000
// The agenda lists this many days.
export const AGENDA_DAYS = 14

/** A start or end in ms: an instant, or a day's midnight here. */
export const msOf = (at: string) => (at.length === 10 ? new Date(`${at}T00:00:00`).getTime() : Date.parse(at))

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

/** The days a view shows around `anchor`: one, the week it is in, or the fortnight from it. */
export function daysOf(mode: Mode, anchor: Date, first = firstDayOfWeek()): Date[] {
  const start = mode === 'week' ? startOfWeek(anchor, first) : startOfDay(anchor)
  const count = mode === 'day' ? 1 : mode === 'week' ? 7 : AGENDA_DAYS
  return Array.from({ length: count }, (_, i) => addDays(start, i))
}

/** Where `anchor` goes when the view moves a period back (-1) or ahead (1). */
export function step(mode: Mode, anchor: Date, by: number) {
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

/**
 * Where a day's timed events go in its column: from the minute they start to the minute they end (cut at the day's edges),
 * side by side where they overlap, each group of overlapping events sharing the width between them.
 */
export function layoutDay(occurrences: Occurrence[], day: Date, shortest = 15): Placed[] {
  const midnight = startOfDay(day).getTime()
  const minutes = (ms: number) => Math.min(24 * 60, Math.max(0, (ms - midnight) / 60_000))
  const timed = occurrences
    .filter((o) => onDay(o, day) && !isAllDay(o, day))
    .map((o) => {
      const top = minutes(msOf(o.start))
      return { occurrence: o, top, bottom: Math.max(minutes(msOf(o.end)), top + shortest) }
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

/** The title of a view: the day, the week's days, or the fortnight's. */
export function titleOf(mode: Mode, days: Date[]) {
  const [first, last] = [days[0], days.at(-1)!]
  if (mode === 'day') return new Intl.DateTimeFormat(locale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(first)
  return new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'long', year: 'numeric' }).formatRange(first, last)
}

/** The span a view asks the server for: from its first day's midnight to the midnight after its last. */
export const spanOf = (days: Date[]) => ({ from: startOfDay(days[0]), to: addDays(days.at(-1)!, 1) })

/** The occurrences that start next after `now`, or are on now, for the day panel and the agenda to start at. */
export const upcoming = (occurrences: Occurrence[], now = Date.now()) => occurrences.filter((o) => !o.allDay && msOf(o.end) > now)

export const minutesOfDay = (date: Date) => date.getHours() * 60 + date.getMinutes()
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
  // The offset at the wall time read as UTC is near enough to find the instant, and the offset there is the right one.
  const offset = (instant: number) => {
    const w = wallOf(new Date(instant), zone)
    return Date.UTC(+w.date.slice(0, 4), +w.date.slice(5, 7) - 1, +w.date.slice(8, 10), +w.time.slice(0, 2), +w.time.slice(3, 5)) - instant
  }
  return new Date(wall - offset(wall - offset(wall)))
}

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
