import type { Booking, EventData, EventDraft } from '../api/calendar.js'

export interface CalendarEvent extends EventData {}

export class CalendarEvent {
  constructor(data: EventData) {
    Object.assign(this, data)
  }

  static mayChange(event: Pick<EventData, 'mine' | 'fromGmail' | 'guestsCanModify'>, field: keyof EventDraft) {
    if (field === 'reminders' || field === 'color') return true
    // Google lets other apps change only the reminders and color of an event Gmail made.
    if (event.fromGmail) return false
    return event.mine || (event.guestsCanModify && field !== 'guests')
  }

  mayChange(field: keyof EventDraft) {
    return CalendarEvent.mayChange(this, field)
  }

  guests() {
    return this.attendees.filter((a) => !a.me)
  }

  // Google lets no other app move an event Gmail made.
  movable() {
    return this.mine && !this.fromGmail
  }

  answerable() {
    return !this.mine && Boolean(this.answer) && !this.cancelled
  }

  draft(booked?: Booking | null): EventDraft {
    return {
      summary: this.summary,
      location: this.location,
      description: this.description,
      start: this.start,
      end: this.end ?? this.start,
      allDay: this.allDay,
      ...(this.timeZone && { timeZone: this.timeZone }),
      ...(this.endTimeZone && { endTimeZone: this.endTimeZone }),
      guests: this.mine ? this.guests() : [],
      ...(this.reminders && { reminders: this.reminders }),
      files: this.files,
      ...(booked ? { mail: { messageId: booked.mail.messageId, subject: booked.mail.subject } } : this.mail && { mail: { messageId: this.mail, subject: null } }),
    }
  }
}
