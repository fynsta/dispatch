import { useSyncExternalStore, type CSSProperties } from 'react'
import type { CalendarInfo, Occurrence } from '../../../server/api/calendar.js'
import type { Account } from '../../../server/api/accounts.js'
import { accountName } from '../../../server/accounts/names.ts'
import { calendarColor } from '../../../server/colors.ts'
import { addDays, addMonths, daysBetween, msOf, sameDay, startOfDay } from '../../../server/text/dates.ts'
import { meetingService } from '../../../server/calendar/meetings.ts'
import { webUrl } from '../../../server/net/hosts.ts'
import { locale, t } from '../i18n'
import { clock, stamp } from '../times'
import { hourIn } from '../dates'

// Date math and layout for the calendar views. Times are in the local zone; an all-day event's start and end are days
// (YYYY-MM-DD) and its end is the day after its last (iCalendar semantics).

// Height of one hour in the grid, in pixels.
export const HOUR = 64

/** A calendar's color: its own, else its account's, else the accent. */
export const colorOf = (calendar: CalendarInfo | undefined, accounts: Account[] | null) => calendarColor(calendar, accounts) ?? 'var(--accent)'

/** A calendar's name beside other accounts' calendars: the account's name alone for its default calendar, else "account · calendar". */
export function calendarName(calendar: Pick<CalendarInfo, 'source' | 'name' | 'main'>, accounts: Account[]) {
  const account = accounts.find((a) => a.id === calendar.source)
  if (!account) return calendar.name
  const owner = accountName(account)
  return calendar.main ? owner : `${owner} · ${calendar.name}`
}

/** Sets the `--event` CSS variable the event styles draw with. */
export const eventStyle = (color: string): CSSProperties => ({ '--event': color }) as CSSProperties

/** CSS classes for an event's state: cancelled, declined, tentative, unanswered, free. */
export function stateOf(o: Occurrence) {
  if (o.status === 'cancelled') return ['cancelled']
  if (o.answer === 'declined') return ['declined']
  return [o.answer === 'tentative' && 'tentative', o.answer === 'needs-action' && 'unanswered', !o.busy && 'free']
}

export type Mode = 'day' | 'week' | 'month' | 'agenda'

const AGENDA_DAYS = 14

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
    const weeks = Math.ceil((daysBetween(start, last) + 1) / 7)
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
  if (mode === 'month') return startOfDay(addMonths(anchor, by, day))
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

/** An occurrence's day and time in a list of events from any day: "Tue, 3 Nov · 10:00 – 11:00", with the year if not this one. */
export function dayAndTime(o: Pick<Occurrence, 'start' | 'end' | 'allDay'>, now = new Date()) {
  const start = new Date(msOf(o.start))
  const day = new Intl.DateTimeFormat(locale(), { weekday: 'short', day: 'numeric', month: 'short', ...(start.getFullYear() !== now.getFullYear() && { year: 'numeric' }) }).format(start)
  return `${day} · ${whenOf(o)}`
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

/** The service a meeting link opens ("Google Meet", "Zoom", ...), or "the meeting" when unknown. */
export const meetingName = (url: string) => meetingService(url) ?? t('the meeting')

/** Normalises typed text to a web URL, adding https:// when no scheme is given; null when it isn't one. */
export function linkOf(typed: string) {
  const text = typed.trim()
  if (!text) return null
  const url = webUrl(/^[a-z][a-z\d+.-]*:/i.test(text) ? text : `https://${text}`)
  return url?.hostname.includes('.') ? url.href : null
}

/** The name of weekday `day`, 0 for Sunday. */
export const dayName = (day: number) => new Intl.DateTimeFormat(locale(), { weekday: 'long' }).format(new Date(2026, 10, 1 + day))
