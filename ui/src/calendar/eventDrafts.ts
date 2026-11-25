import { store, stored } from '../stored'
import type { Booking, CalendarInfo, EventDraft } from '../../../server/api/calendar.js'
import { bookingText } from '../mail/bookingText'
import { addDays, dayKey, startOfDay } from '../../../server/text/dates.ts'
import { placeFor } from '../placing'
import { phrase } from '../../../server/text/i18n.ts'

export type Pending = { start: string; end: string; made: boolean }

const LAST_CALENDAR = 'calendar.last'

export const NO_CALENDAR = phrase('No calendar to add events to yet. Show an account’s in ⌘K → Manage calendars.')

export const writableOf = (calendars: CalendarInfo[]) => calendars.filter((c) => c.writable).sort((a, b) => Number(a.hidden) - Number(b.hidden))

export const defaultCalendar = (calendars: CalendarInfo[], account?: string) => placeFor(writableOf(calendars), (c) => Boolean(c.main) && c.source === account, stored<string>(LAST_CALENDAR))

export const remember = (calendar: string) => store(LAST_CALENDAR, calendar)

export const notesOf = (event: { description?: string | null }, booked: Booking | null | undefined) => event.description || (booked ? bookingText(booked) : '')

export const slotDraft = (at: Date): Partial<EventDraft> => ({
  start: at.toISOString(),
  end: new Date(at.getTime() + 3600_000).toISOString(),
  allDay: false,
})

export const dayDraft = (day: Date): Partial<EventDraft> => ({
  start: dayKey(startOfDay(day)),
  end: dayKey(addDays(day, 1)),
  allDay: true,
})

export const rangeDraft = (start: Date, end: Date): Partial<EventDraft> => ({
  start: start.toISOString(),
  end: end.toISOString(),
  allDay: false,
})
