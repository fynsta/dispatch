import type { Booking, CalendarEvent, EventDraft } from '../api/calendar.js'

// Google lets no other app move an event Gmail made.
export const movable =(event: Pick<CalendarEvent, 'mine' | 'fromGmail'>) => event.mine && !event.fromGmail

export const answerable = (event: Pick<CalendarEvent, 'mine' | 'answer' | 'cancelled'>) => !event.mine && Boolean(event.answer) && !event.cancelled

export function mayChange(event: Pick<CalendarEvent, 'mine' | 'fromGmail' | 'guestsCanModify'>, field: keyof EventDraft) {
  if (field === 'reminders' || field === 'color') return true
  // Google lets other apps change only the reminders and color of an event Gmail made.
  if (event.fromGmail) return false
  return event.mine || (event.guestsCanModify && field !== 'guests')
}

export const eventDraft = (event: CalendarEvent, booked?: Booking | null): EventDraft => ({
  summary: event.summary,
  location: event.location,
  description: event.description,
  start: event.start,
  end: event.end ?? event.start,
  allDay: event.allDay,
  ...(event.timeZone && { timeZone: event.timeZone }),
  ...(event.endTimeZone && { endTimeZone: event.endTimeZone }),
  guests: event.mine ? event.attendees.filter((a) => a.address !== event.organizer?.address) : [],
  ...(event.reminders && { reminders: event.reminders }),
  files: event.files,
  ...(booked ? { mail: { messageId: booked.mail.messageId, subject: booked.mail.subject } } : event.mail && { mail: { messageId: event.mail, subject: null } }),
})
