
import { store, stored } from '../stored'
import type { Booking, CalendarInfo, EventDraft } from '../../../server/api/calendar.js'
import { bookingText } from '../mail/bookingText'
import { addDays, dayKey, startOfDay } from '../../../server/text/dates.ts'
import { placeFor } from '../placing'
import { phrase } from '../../../server/text/i18n.ts'

/** Time drawn for a new event while it is being created; `made` is set once saved, until the calendar shows it. */
export type Pending = { start: string; end: string; made: boolean }

const LAST_CALENDAR = 'calendar.last'

/** What adding an event says when no calendar can take one. */
export const NO_CALENDAR = phrase('No calendar can have events yet: ⌘K → Manage calendars shows an account’s.')

/** Calendars new events can go in, visible ones first. */
export const writableOf = (calendars: CalendarInfo[]) => calendars.filter((c) => c.writable).sort((a, b) => Number(a.hidden) - Number(b.hidden))

/** The calendar for a new event (see placeFor): the main one of `account`, whose mail it comes from, else the last used. */
export const defaultCalendar = (calendars: CalendarInfo[], account?: string) => placeFor(writableOf(calendars), (c) => Boolean(c.main) && c.source === account, stored<string>(LAST_CALENDAR))

export const remember = (calendar: string) => store(LAST_CALENDAR, calendar)

/** An event's notes: its description, else its booking mail's text, as Gmail's own events carry only a "hidden by Google" note. */
export const notesOf = (event: { description?: string | null }, booked: Booking | null | undefined) => event.description || (booked ? bookingText(booked) : '')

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
