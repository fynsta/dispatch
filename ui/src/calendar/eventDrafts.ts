
import { store, stored } from '../stored'
import { addDays, startOfDay } from './calendar'
import type { CalendarInfo, EventDraft } from '../../../server/api/calendar.js'
import { dayKey } from '../../../server/text/dates.ts'

/** Time drawn for a new event while it is being created; `made` is set once saved, until the calendar shows it. */
export type Pending = { start: string; end: string; made: boolean }

const LAST_CALENDAR = 'calendar.last'

/** Calendars new events can go in (writable, not subscriptions), visible ones first. */
export const writableOf = (calendars: CalendarInfo[]) => calendars.filter((c) => c.writable && c.source !== 'subscription').sort((a, b) => Number(a.hidden) - Number(b.hidden))

/** The calendar for a new event: the main one of `account` (whose mail it comes from), else the last used while still writable, else the first writable one. */
export function defaultCalendar(calendars: CalendarInfo[], account?: string) {
  const writable = writableOf(calendars)
  const last = stored<string>(LAST_CALENDAR)
  return writable.find((c) => c.main && c.source === account) ?? writable.find((c) => c.id === last) ?? writable[0] ?? null
}

export const remember = (calendar: string) => store(LAST_CALENDAR, calendar)

/** Draft for a new event in a calendar slot: one hour from `at`. */
export const slotDraft = (at: Date): Partial<EventDraft> => ({
  start: at.toISOString(),
  end: new Date(at.getTime() + 3600_000).toISOString(),
  allDay: false,
})

/** Draft for a new all-day event on a day. */
export const dayDraft = (day: Date): Partial<EventDraft> => ({
  start: dayKey(startOfDay(day)),
  end: dayKey(addDays(day, 1)),
  allDay: true,
})

/** Draft for a new event over a time range dragged in the calendar. */
export const rangeDraft = (start: Date, end: Date): Partial<EventDraft> => ({
  start: start.toISOString(),
  end: end.toISOString(),
  allDay: false,
})
