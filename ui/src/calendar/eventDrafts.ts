import type { CalendarInfo, EventDraft } from '../api'
import { addDays, dayKey, startOfDay } from './calendar'

/** Time drawn for a new event while it is being created; `made` is set once saved, until the calendar shows it. */
export type Pending = { start: string; end: string; made: boolean }

const LAST_CALENDAR = 'event-calendar'

/** Calendars new events can go in (writable, not subscriptions), visible ones first. */
export const writableOf = (calendars: CalendarInfo[]) => calendars.filter((c) => c.writable && c.source !== 'subscription').sort((a, b) => Number(a.hidden) - Number(b.hidden))

/** The calendar for a new event: the last used while still writable, else the first writable one. */
export function defaultCalendar(calendars: CalendarInfo[]) {
  const writable = writableOf(calendars)
  let last: string | null = null
  try {
    last = localStorage.getItem(LAST_CALENDAR)
  } catch {
    // Storage unavailable; the choice just isn't remembered.
  }
  return writable.find((c) => c.id === last) ?? writable[0] ?? null
}

export const remember = (calendar: string) => {
  try {
    localStorage.setItem(LAST_CALENDAR, calendar)
  } catch {
    // Storage unavailable.
  }
}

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
