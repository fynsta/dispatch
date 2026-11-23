import type { Booking, CalendarEvent, EventDraft } from '../api/calendar.js'

/** Whether the user may move the event to another calendar: their own, and not one Gmail made, which Google lets no other app move. */
export const movable = (event: Pick<CalendarEvent, 'mine' | 'fromGmail'>) => event.mine && !event.fromGmail

/** Whether the user can answer the event: an invitation to them, not called off, in any calendar of theirs, whether or not Dispatch can change its events. */
export const answerable = (event: Pick<CalendarEvent, 'mine' | 'answer' | 'cancelled'>) => !event.mine && Boolean(event.answer) && !event.cancelled

/**
 * Whether the user may change `field` of the event: anything of their own, but of one Gmail made only its reminders, which
 * is all Google lets other apps change. On an invitation, a guest's reminders are their own; the rest but its guests is
 * theirs to change only where Google's organizer lets guests change it.
 */
export function mayChange(event: Pick<CalendarEvent, 'mine' | 'fromGmail' | 'guestsCanModify'>, field: keyof EventDraft) {
  if (field === 'reminders') return true
  if (event.fromGmail) return false
  return event.mine || (event.guestsCanModify && field !== 'guests')
}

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
