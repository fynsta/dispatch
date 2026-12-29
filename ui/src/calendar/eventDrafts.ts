import { store, stored } from '../stored'
import type { Booking, CalendarInfo, EventColor, EventDraft } from '../../../server/api/calendar.ts'
import type { Command } from '../components/Palette'
import { shownEventColor } from '../../../server/colors.ts'
import { t } from '../i18n'
import { bookingText } from '../mail/bookingText'
import { addDays, dayKey, HOUR_MS, startOfDay } from '../../../server/text/dates.ts'
import { colorOf, placeFor } from '../placing'
import { accountName } from '../../../server/accounts/names.ts'
import type { Account } from '../../../server/api/accounts.ts'
import { keyOrDash } from '../keys'

export type Pending = { start: string; end: string; made: boolean }

const LAST_CALENDAR = 'calendar.last'

export const noCalendarText = (palette: string | undefined) => t('No calendar to add events to yet. Show an account’s in {palette} → Manage calendars.', { palette: keyOrDash(palette) })

export const writableOf = (calendars: CalendarInfo[]) => calendars.filter((c) => c.writable).sort((a, b) => Number(a.hidden) - Number(b.hidden))

const mainFirst = (calendars: CalendarInfo[]) => calendars.toSorted((a, b) => Number(b.main ?? false) - Number(a.main ?? false))

export const defaultCalendar = (calendars: CalendarInfo[], account?: string) => placeFor(mainFirst(writableOf(calendars)), (c) => Boolean(c.main) && c.source === account, stored<string>(LAST_CALENDAR))

export function writableDefaultFirst(calendars: CalendarInfo[]) {
  const first = defaultCalendar(calendars)
  return first ? [first, ...writableOf(calendars).filter((c) => c !== first)] : []
}

export const remember = (calendar: string) => store(LAST_CALENDAR, calendar)

export const calendarCommands = (among: CalendarInfo[], accounts: Account[], pick: (calendar: CalendarInfo) => void): Command[] =>
  among.map((c) => ({ id: `calendar:${c.id}`, label: c.name, group: accountName(accounts.find((a) => a.id === c.source)!), swatch: colorOf(c, accounts), run: () => pick(c) }))

export const colorCommands = (offered: EventColor[], group: string, pick: (color: EventColor | null) => void): Command[] => [
  ...offered.map((c) => ({ id: `color:${c.id}`, label: c.name, group, swatch: shownEventColor(c.color), run: () => pick(c) })),
  { id: 'color:none', label: t('The calendar’s color'), group, swatch: null, run: () => pick(null) },
]

export const notesOf = (event: { description?: string | null }, booked: Booking | null | undefined) => event.description || (booked ? bookingText(booked) : '')

export const slotDraft = (at: Date): Partial<EventDraft> => ({
  start: at.toISOString(),
  end: new Date(at.getTime() + HOUR_MS).toISOString(),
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
