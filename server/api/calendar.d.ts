// Calendar's routes (server/routes/calendar.js): calendars and events, showing, making and changing them, invitations.
import type { Person } from './mail.js'
import type { App as AppOf } from './routes.js'

/**
 * A calendar shown: an account's (its `source` is the account's ID) or a subscription, whose `url` is its address. `color` is
 * a CSS color, set in Dispatch or by the server; `hidden` calendars are left out of the views.
 */
export type CalendarInfo = { id: string; source: string; name: string; color: string | null; writable: boolean; hidden: boolean; error: string | null; checked: string | null; url?: string }
/** An event's occurrence, as the views list them. */
export type Occurrence = {
  id: string
  calendar: string
  uid: string
  start: string
  end: string
  allDay: boolean
  summary: string
  location: string
  status: string
  busy: boolean
  answer: string | null
  repeats: boolean
  /** Whether it is the calendar owner's own, rather than an invitation, which only its organizer changes. */
  mine: boolean
}
/** An occurrence of an event, read in full: who organizes it and comes, and the link to join it online. */
export type CalendarEvent = Omit<Invite, 'method' | 'answer'> & {
  id: string
  calendar: string
  calendarName: string
  url: string | null
  meeting: string | null
  sequence: number
  /** Whether Dispatch can change it, and where its calendar comes from. */
  writable: boolean
  kind: 'subscription' | 'caldav' | 'google' | 'microsoft' | null
  /** How the calendar's owner answered it, when invited; and whether it is their own, which they may change. */
  answer: 'accepted' | 'tentative' | 'declined' | 'needs-action' | null
  mine: boolean
  /** Minutes before it starts that it reminds, each time, [] for never, or null for ten minutes before a timed one; the zone its times were given in. */
  reminders: number[] | null
  timeZone: string | null
  /** How its series repeats, as an RRULE's value; null when it doesn't, or Dispatch can't tell how. */
  repeat: string | null
}
/**
 * An event as made or changed: its times ISO instants, or days (YYYY-MM-DD) all day, the end the day after its last;
 * `reminders` minutes before, each time ([] for none; less than nothing for after an all-day event's midnight), and missing
 * for ten minutes before a timed one; `meeting` asks Google or Microsoft for a Meet or Teams link; `repeat` an RRULE's
 * value, or null for not repeating.
 */
export type EventDraft = {
  summary: string
  location: string
  description: string
  start: string
  end: string
  allDay: boolean
  timeZone?: string
  guests: Person[]
  reminders?: number[]
  meeting?: boolean
  repeat?: string | null
}
export type Invite = {
  /** REQUEST for an invitation, CANCEL when it is called off, REPLY for a guest's answer, PUBLISH for an event to note. */
  method: string
  uid: string
  summary: string
  location: string
  description: string
  /** An ISO time, or for an all-day event a YYYY-MM-DD, whose end is the day after its last. */
  start: string
  end: string | null
  allDay: boolean
  repeats: boolean
  cancelled: boolean
  organizer: Person | null
  attendees: (Person & { status: string })[]
  /** How the user answered it, from Dispatch or as the invitation says. */
  answer: 'accepted' | 'tentative' | 'declined' | null
  /**
   * Its occurrence in the user's calendar: called off, which the calendar still holds marked so, or for Outlook's mail
   * inviting to a meeting, the one Exchange put there (see `meeting`).
   */
  event?: string
}

export type Routes = {}
export type App = AppOf<Routes>
