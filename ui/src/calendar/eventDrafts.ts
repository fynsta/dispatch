import type { CalendarInfo, EventDraft } from '../api'
import { addDays, dayKey, startOfDay } from './calendar'

/** A new event's time, drawn while it is being made; `made` once it is, until the calendar shows it. */
export type Pending = { start: string; end: string; made: boolean }

const LAST_CALENDAR = 'event-calendar'

/** The calendars events can be made in: an account's that it may write to, those shown first. */
export const writableOf = (calendars: CalendarInfo[]) => calendars.filter((c) => c.writable && c.source !== 'subscription').sort((a, b) => Number(a.hidden) - Number(b.hidden))

/** The calendar a new event goes in: the one last used, while it can still have events, or else the first. */
export function defaultCalendar(calendars: CalendarInfo[]) {
  const writable = writableOf(calendars)
  let last: string | null = null
  try {
    last = localStorage.getItem(LAST_CALENDAR)
  } catch {
    // Remembering the calendar is a convenience only.
  }
  return writable.find((c) => c.id === last) ?? writable[0] ?? null
}

export const remember = (calendar: string) => {
  try {
    localStorage.setItem(LAST_CALENDAR, calendar)
  } catch {
    // As above.
  }
}

/** A new event's draft for a slot in the calendar: an hour from `at`. */
export const slotDraft = (at: Date): Partial<EventDraft> => ({
  start: at.toISOString(),
  end: new Date(at.getTime() + 3600_000).toISOString(),
  allDay: false,
})

/** A new all-day event's draft for a day. */
export const dayDraft = (day: Date): Partial<EventDraft> => ({
  start: dayKey(startOfDay(day)),
  end: dayKey(addDays(day, 1)),
  allDay: true,
})

/** A new event's draft for a span dragged over in the calendar. */
export const rangeDraft = (start: Date, end: Date): Partial<EventDraft> => ({
  start: start.toISOString(),
  end: end.toISOString(),
  allDay: false,
})
