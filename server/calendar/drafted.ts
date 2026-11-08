import type { Booking, CalendarEvent, EventDraft } from '../api/calendar.js'

/** Whether the user may move the event to another calendar: their own, and not one Gmail made (which Google lets other apps change only the reminders of). */
export const movable = (event: Pick<CalendarEvent, 'mine' | 'fromGmail'>) => event.mine && !event.fromGmail

/**
 * A draft that makes `event` again, for duplicating or moving it: guests only for the user's own event (copying an
 * invitation invites nobody), and the link to the mail that booked it.
 */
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
