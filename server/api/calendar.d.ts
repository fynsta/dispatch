// Calendar's routes (server/routes/calendar.js): calendars and events, showing, making and changing them, invitations.
import type { Account } from './accounts.js'
import type { Booked, Message, Person } from './mail.js'
import type { App as AppOf } from './routes.js'
import type { TaskMail } from './tasks.js'

/**
 * A calendar shown: an account's (its `source` is the account's ID), a subscription ('subscription'), whose `url` is its
 * address, or the contacts' birthdays ('birthdays'). `color` is a CSS color, set in Dispatch or by the server; `hidden`
 * calendars are left out of the views.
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
  /**
   * What kind of event it is, where Dispatch knows: someone's birthday, of the Birthdays calendar, or a booking's kind, by
   * the mail that booked it or as Gmail titles it, as /api/occurrences gives it.
   */
  kind?: EventKind
  /**
   * A stay's times to check in from and out by, by the hotel's clock ('2026-12-03T16:00'), where the mail that booked it
   * gives them, and the hotel; its event is all day all the same. `part`: in the views, the check-in or check-out drawn of
   * it at its time.
   */
  stay?: { checkIn?: string; checkOut?: string; hotel: string }
  part?: 'checkIn' | 'checkOut'
}
export type EventKind = 'birthday' | keyof Booked
/** An occurrence of an event, read in full: who organizes it and comes, and the link to join it online. */
/** The mail that booked an event, with what of it the event is, by kind, where it was found by that. */
export type Booking = { mail: TaskMail } & ({ [K in keyof Booked]: { kind: K; booked: Booked[K][number] } }[keyof Booked] | { kind?: undefined; booked?: undefined })
export type CalendarEvent = Omit<Invite, 'method' | 'answer'> & {
  id: string
  calendar: string
  calendarName: string
  url: string | null
  meeting: string | null
  sequence: number
  /** Whether Dispatch can change it, and where its calendar comes from. */
  writable: boolean
  kind: 'subscription' | 'birthdays' | 'caldav' | 'google' | 'microsoft' | null
  /** How the calendar's owner answered it, when invited; and whether it is their own, which they may change. */
  answer: 'accepted' | 'tentative' | 'declined' | 'needs-action' | null
  mine: boolean
  /** Whether Gmail made it from a mail: Google lets other apps change only its reminders. */
  fromGmail: boolean
  /** For the Birthdays calendar's: the birthday, as details.ts keeps it, and the address of whose it is, where known. */
  birthday: { born: string; of: string | null } | null
  /** The Message-ID of the mail it links to as the one it was made from, as a copy of Gmail's keeps it. */
  mail: string | null
  /** Minutes before it starts that it reminds, each time, [] for never, or null for ten minutes before a timed one; the zone its times were given in. */
  reminders: number[] | null
  timeZone: string | null
  /** Its end's zone, where it differs from its start's. */
  endTimeZone: string | null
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
  endTimeZone?: string
  guests: Person[]
  reminders?: number[]
  meeting?: boolean
  repeat?: string | null
  files?: EventFile[]
  /** The mail it was made from, which it links to, as one made in place of an event Gmail made does. */
  mail?: { messageId: string; subject: string | null }
}
/** A file an event links to, on Drive or OneDrive or elsewhere on the web; `type` its MIME type, where known. */
export type EventFile = { name: string; url: string; type: string | null }
export type Invite = {
  /**
   * REQUEST for an invitation, CANCEL when it is called off, REPLY for a guest's answer, COUNTER for a guest proposing
   * another time (its start and end), DECLINECOUNTER for the organizer keeping theirs, PUBLISH for an event to note.
   */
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
  /** `me` marks the user's own line, in the event view. */
  attendees: (Person & { status: string; me?: boolean })[]
  files: EventFile[]
  /** How the user answered it, from Dispatch or as the invitation says. */
  answer: 'accepted' | 'tentative' | 'declined' | null
  /** What a guest said with their answer or proposal. */
  comment?: string
  /** The occurrence of a repeating event it is about alone, an ISO time. */
  occurrence?: string
  /** An invitation's: the time the user proposed in its place. */
  proposed?: { start: string; end: string }
  /**
   * A proposal's: who proposed it; the meeting's time before it moved, or while it is elsewhere; and whether it was `moved`
   * to the time proposed or `kept` where it was.
   */
  proposer?: Person | null
  was?: { start: string; end: string | null }
  outcome?: 'moved' | 'kept' | null
  /**
   * Its occurrence in the user's calendar: called off, which the calendar still holds marked so, or for Outlook's mail
   * inviting to a meeting, the one Exchange put there (see `meeting`).
   */
  event?: string
}

/** How the user answers an invitation. */
export type Rsvp = 'accepted' | 'tentative' | 'declined'
/** Which occurrences of a repeating event a change is to: this one, this one and those after it, or all of them. */
export type Which = 'one' | 'following' | 'all'

/** Which occurrences of a repeating event an answer is to: this one alone, or all of them. */
export type Answering = Exclude<Which, 'following'>

export type Span = { start: string; end: string }
/**
 * When the user (`you`) and each guest are busy from `from` to `to`, a guest's null where their calendar can't be seen;
 * and the times all are free.
 */
export type FreeBusy = { from: string; to: string; you: (Span & { allDay: boolean })[]; guests: Record<string, Span[] | null>; free: Span[] }

export type Routes = {
  // `calendar` when it was answered in the account's calendar rather than by mail; `warning` when the mail went but
  // couldn't be saved to Sent.
  // `tell` false answers without telling the organizer.
  'POST /api/rsvp': { body: { accountId: string; folder: string; uid: number; answer: Rsvp; tell?: boolean }; answer: { answer: Rsvp; calendar?: boolean; warning?: string } }
  // Proposes another time, `start` to `end` (ISO instants), with what to say to the organizer; `answer` is how it stands answered.
  'POST /api/rsvp/propose': { body: { accountId: string; folder: string; uid: number; start: string; end: string; comment?: string }; answer: { answer: Rsvp; warning?: string } }
  // Moves a meeting of the user's to the time a guest's proposal in a message asks for, or keeps it and tells them.
  'POST /api/proposal': { body: { accountId: string; folder: string; uid: number; move: boolean }; answer: { outcome: 'moved' | 'kept' } }
  // `url`: for a password account, its CalDAV server, where its host doesn't usually keep it.
  'POST /api/accounts/:id/calendar': { body: { url?: string }; answer: Account }
  'DELETE /api/accounts/:id/calendar': { answer: Account }
  'GET /api/calendars': { answer: CalendarInfo[] }
  'POST /api/calendars': { body: { url: string; name?: string }; answer: CalendarInfo }
  // `name` '' gives back the server's name, `color` null its color.
  'PATCH /api/calendars/:id': { body: { name?: string; color?: string | null; hidden?: boolean }; answer: CalendarInfo }
  'DELETE /api/calendars/:id': { answer: {} }
  // One calendar by its `id`, or all of them.
  'POST /api/calendars/refresh': { body: { id?: string }; answer: { changed: boolean } }
  // `from` and `to` ISO instants.
  'GET /api/occurrences': { query: { from: string; to: string }; answer: Occurrence[] }
  'GET /api/occurrences/search': { query: { q: string }; answer: Occurrence[] }
  // Opens a place in Maps on a Mac, on Google Maps elsewhere.
  'POST /api/maps': { body: { place: string }; answer: {} }
  // The places `q` may be the start of a name of, as lines to put in an event's place; none for under three letters.
  'GET /api/places': { query: { q: string }; answer: string[] }
  'GET /api/event': { query: { id: string }; answer: CalendarEvent }
  // The mail that booked a flight's or a hotel stay's event (see booked.js); null where none did.
  'GET /api/event/booking': { query: { id: string }; answer: Booking | null }
  // `calendars`: whether the account's calendars are shown.
  'GET /api/meeting': { query: { account: string } & NonNullable<Message['meeting']>; answer: { invite: Invite | null; calendars: boolean } }
  // Up to three free times, one a day, to propose in place of a meeting from `start` to `end`, its own time of day first.
  'GET /api/free-times': { query: { start: string; end: string; uid?: string }; answer: { start: string; end: string }[] }
  // When the user and an event's guests are busy in the week from its day, and when all are free (see freebusy.js).
  'POST /api/free-busy': { body: { calendar: string; guests: string[]; start: string; end: string; uid?: string }; answer: FreeBusy }
  // What is busy from `start` to `end`, but the event `uid`.
  'GET /api/clashes': { query: { start: string; end: string; uid?: string }; answer: Occurrence[] }
  'GET /api/calendars/writable': { answer: CalendarInfo[] }
  // `id`: the occurrence it shows as at once, null when it shows in no span kept.
  'POST /api/event': { body: Partial<EventDraft> & { calendar: string }; answer: { id: string | null } }
  'PATCH /api/event': { body: Partial<EventDraft> & { id: string; which?: Which }; answer: {} }
  'DELETE /api/event': { body: { id: string; which?: Which; done?: boolean }; answer: {} }
  'POST /api/event/answer': { body: { id: string; answer: Rsvp; tell?: boolean; which?: Answering }; answer: { answer: Rsvp } }
}
export type App = AppOf<Routes>
