// Calendar's routes (server/routes/calendar.ts): calendars and events (showing, creating, changing) and invitations.
import type { Account } from './accounts.js'
import type { Booked, Message, Person } from './mail.js'
import type { App as AppOf } from './routes.js'
import type { TaskMail } from './tasks.js'

/**
 * A shown calendar: an account's (`source` is the account's ID), a subscription (`source` 'subscription', `url` is its
 * address), or the birthdays of the contacts saved in an account (that account's ID) or in
 * address books outside any account ('birthdays'). `color` is a CSS color set in Dispatch or by the server; `hidden`
 * calendars are left out of the views.
 */
/**
 * `reminders`: how many reminders before the start its provider keeps (reminders.ts `keptBy`); every one when absent.
 * `main`: its account's default calendar, where events from that account's mail go.
 * `named`: its name was given in Dispatch.
 * `birthdays`: a Birthdays calendar Dispatch makes from contacts.
 */
export type CalendarInfo = { id: string; source: string; name: string; color: string | null; writable: boolean; reminders?: number; hidden: boolean; error: string | null; checked: string | null; url?: string; main?: boolean; named?: true; birthdays?: true }
/** One occurrence of an event, as the views list it. */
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
  /** Whether it is the calendar owner's own rather than an invitation (which only its organizer can change). */
  mine: boolean
  /** Whether the user may change its time where its calendar can be written (CalendarEvent.mayChange). */
  reschedulable: boolean
  /** Its own color, as its COLOR line has it (a CSS color name or #rrggbb; colors.ts shownEventColor); null for its calendar's. */
  color: string | null
  /**
   * The kind of event, where Dispatch knows it: a birthday (from the Birthdays calendar) or a booking kind, derived from
   * the mail that booked it or from Gmail's title; as /api/occurrences returns it.
   */
  kind?: EventKind
  /**
   * A hotel stay's check-in and check-out times by the hotel's clock ('2026-12-03T16:00'), when the booking mail gives
   * them, plus the hotel; the event itself is still all-day. `part`: in the views, the check-in or check-out drawn at its time.
   */
  stay?: { checkIn?: string; checkOut?: string; hotel: string }
  part?: 'checkIn' | 'checkOut'
  /** The other shown calendars that hold the same event (by UID and start), which the views show once, as this calendar's. */
  alsoIn?: string[]
}
export type EventKind = 'birthday' | keyof Booked
/**
 * The mail that booked an event, with the booking details by kind where it could be matched; for a flight, the mail
 * that booked it first, and the last that changed it (`changed`).
 */
export type Booking = { mail: TaskMail; changed?: TaskMail } & ({ [K in keyof Booked]: { kind: K; booked: Booked[K][number] } }[keyof Booked] | { kind?: undefined; booked?: undefined })
/** An occurrence of an event in full: who organizes it and attends, and the link to join online. */
export type EventData = Omit<Invite, 'method' | 'answer' | 'color' | 'lastEnds' | 'guests'> & {
  id: string
  calendar: string
  calendarName: string
  url: string | null
  meeting: string | null
  sequence: number
  /** Whether Dispatch can change it, and which kind of calendar it comes from. */
  writable: boolean
  kind: 'subscription' | 'birthdays' | 'caldav' | 'google' | 'microsoft' | null
  /** How the calendar's owner answered when invited, and whether the event is their own (which they may change). */
  answer: Rsvp | 'needs-action' | null
  mine: boolean
  /** Whether Gmail created it from a mail; Google lets other apps change only its reminders. */
  fromGmail: boolean
  /** Whether its Google organizer lets guests change it (all but who comes). */
  guestsCanModify: boolean
  /** For Birthdays calendar events: the birthday (see details.ts) and, where known, the address it belongs to. */
  birthday: { born: string; of: string | null } | null
  /** The Message-ID of the mail it was created from, as a copy of Gmail's records it. */
  mail: string | null
  /** Minutes before the start that it reminds (each time); [] for never; null for ten minutes before a timed event. */
  reminders: number[] | null
  /** The zone its times were given in. */
  timeZone: string | null
  /** The zone of its end, when it differs from the start's. */
  endTimeZone: string | null
  /** Whether it is one occurrence of a series. */
  repeats: boolean
  /** Its own color, as Occurrence's. */
  color: string | null
}
/**
 * A color an event in a calendar can be given: `id` is what its provider calls it (Google's colorId, Outlook's category,
 * a CSS color name for CalDAV), `color` its COLOR line, and `name` what to call it.
 */
export type EventColor = { id: string; color: string; name: string }
/**
 * An event as created or changed: times are ISO instants, or YYYY-MM-DD days for all-day events (the end is the day
 * after the last). `reminders` are minutes before ([] for none; negative for after an all-day event's midnight);
 * omitted means ten minutes before a timed event. `meeting` requests a Meet or Teams link from Google or Microsoft;
 * `repeat` is an RRULE value, or null for none.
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
  /** The mail it was created from, which it links to (as a replacement for an event Gmail made would). */
  mail?: { messageId: string; subject: string | null }
  /** One of its calendar's colors ('GET /api/calendars/:id/colors'), or null for its calendar's. */
  color?: Pick<EventColor, 'id' | 'color'> | null
}
/** A file an event links to (on Drive, OneDrive or elsewhere on the web); `type` is its MIME type, if known. */
export type EventFile = { name: string; url: string; type: string | null }
export type Invite = {
  /**
   * iTIP method: REQUEST for an invitation, CANCEL when called off, REPLY for a guest's answer, COUNTER for a guest
   * proposing another time (its start and end), DECLINECOUNTER when the organizer keeps theirs, PUBLISH for an event to note.
   */
  method: string
  uid: string
  summary: string
  location: string
  description: string
  /** The link to join it online, where it has one. */
  meeting?: string | null
  /** An ISO time, or for an all-day event a YYYY-MM-DD (its end is the day after the last day). */
  start: string
  end: string | null
  allDay: boolean
  /** How its series repeats, as an RRULE value; null when it doesn't or Dispatch can't tell. */
  repeat: string | null
  /** When its last occurrence ends; null for a series without end, or where Dispatch can't tell. */
  lastEnds: string | null
  cancelled: boolean
  organizer: Person | null
  /** `me` marks the user's own line in the event view. */
  attendees: (Person & { status: string; me?: boolean })[]
  files: EventFile[]
  /** How the user answered, from Dispatch or as the invitation says. */
  answer: Rsvp | null
  /** What a guest said with their answer or proposal. */
  comment?: string
  /** For a message about one occurrence of a repeating event only: that occurrence's ISO time. */
  occurrence?: string
  /** For an invitation: the time the user proposed instead. */
  proposed?: { start: string; end: string }
  /**
   * For a proposal: who proposed it; the meeting's time before it moved (or while it is elsewhere); and whether it was
   * `moved` to the proposed time or `kept` where it was. For an invitation that moves the meeting: its time and place
   * before, how it repeated where the earlier mail is known to say, and that mail (`mail`).
   */
  proposer?: Person | null
  was?: { start: string; end: string | null; location?: string; repeat?: string | null; lastEnds?: string | null; mail?: TaskMail }
  outcome?: 'moved' | 'kept' | null
  /** For an invitation: the later mail (`mail`) that moved the meeting since, to its time, place and repeat, or called it off. */
  change?: { mail: TaskMail; start: string; end: string | null; location: string; repeat?: string | null; lastEnds?: string | null; cancelled?: true }
  /**
   * Its occurrence in the user's calendar: when cancelled, the calendar still holds it marked as such; for Outlook's
   * mail inviting to a meeting, the event Exchange put there (see `meeting`).
   */
  event?: string
  /** While `event` is in a calendar: that calendar's colour; for a guest's answer, the event's guests with this answer. */
  color?: string
  guests?: (Person & { status: string; me?: boolean })[]
}

/** How the user answers an invitation. */
export type Rsvp = 'accepted' | 'tentative' | 'declined'
/** Which occurrences of a repeating event a change applies to: this one, this and following ones, or all. */
export type Which = 'one' | 'following' | 'all'

/** Which occurrences of a repeating event an answer is to: this one alone, or all of them. */
export type Answering = Exclude<Which, 'following'>

export type Span = { start: string; end: string }
/**
 * When the user (`you`) and each guest are busy between `from` and `to` (a guest's value is null when their calendar
 * can't be seen), and the times when everyone is free.
 */
export type FreeBusy = { from: string; to: string; you: (Span & { allDay: boolean })[]; guests: Record<string, Span[] | null>; free: Span[] }

export type Routes = {
  // `calendar` is set when it was answered in the account's calendar rather than by mail; `warning` when the mail went
  // but couldn't be saved to Sent. `tell: false` answers without notifying the organizer.
  'POST /api/rsvp': { body: { accountId: string; folder: string; uid: number; answer: Rsvp; tell?: boolean }; answer: { answer: Rsvp; calendar?: boolean; warning?: string } }
  // Proposes another time (`start` to `end`, ISO instants) with a comment for the organizer; `answer` is the resulting answer state.
  'POST /api/rsvp/propose': { body: { accountId: string; folder: string; uid: number; start: string; end: string; comment?: string }; answer: { answer: Rsvp; warning?: string } }
  // Moves the user's meeting to the time a guest's proposal asks for, or keeps it and tells the guest.
  'POST /api/proposal': { body: { accountId: string; folder: string; uid: number; move: boolean }; answer: { outcome: 'moved' | 'kept' } }
  // `url`: for a password account, its CalDAV server, when its host doesn't use the usual location.
  'POST /api/accounts/:id/calendar': { body: { url?: string }; answer: Account }
  'DELETE /api/accounts/:id/calendar': { answer: Account }
  'GET /api/calendars': { answer: CalendarInfo[] }
  /** The colors its events can be given; [] when they can't have their own. */
  'GET /api/calendars/:id/colors': { answer: EventColor[] }
  'POST /api/calendars': { body: { url: string; name?: string }; answer: CalendarInfo }
  // `name` '' restores the server's name; `color` null restores its color.
  'PATCH /api/calendars/:id': { body: { name?: string; color?: string | null; hidden?: boolean }; answer: CalendarInfo }
  'DELETE /api/calendars/:id': { answer: {} }
  // Refreshes one calendar by `id`, or all.
  'POST /api/calendars/refresh': { body: { id?: string }; answer: { changed: boolean } }
  // `from` and `to` are ISO instants.
  'GET /api/occurrences': { query: { from: string; to: string }; answer: Occurrence[] }
  'GET /api/occurrences/search': { query: { q: string }; answer: Occurrence[] }
  // Opens a place in Maps on a Mac, in Google Maps elsewhere.
  'POST /api/maps': { body: { place: string }; answer: {} }
  // Place suggestions for a name being typed in the event editor; empty for fewer than three letters.
  'GET /api/places': { query: { q: string }; answer: string[] }
  'GET /api/event': { query: { id: string }; answer: EventData }
  // The mail that booked a flight or hotel stay event (booked.ts); null if none did.
  'GET /api/event/booking': { query: { id: string }; answer: Booking | null }
  // `calendars`: whether the account's calendars are shown.
  'GET /api/meeting': { query: { account: string } & NonNullable<Message['meeting']>; answer: { invite: Invite | null; calendars: boolean } }
  // Up to three free times, one per day, to propose instead of a meeting's time from `start` to `end`, the meeting's own time of day first.
  'GET /api/free-times': { query: { start: string; end: string; uid?: string }; answer: { start: string; end: string }[] }
  // When the user and an event's guests are busy in the week from its day, and when all are free (freebusy.ts).
  'POST /api/free-busy': { body: { calendar: string; guests: string[]; start: string; end: string; uid?: string }; answer: FreeBusy }
  // What is busy between `start` and `end`, excluding the event `uid`.
  'GET /api/clashes': { query: { start: string; end: string; uid?: string }; answer: Occurrence[] }
  'GET /api/calendars/writable': { answer: CalendarInfo[] }
  // `id` is the occurrence it appears as right away; null when it falls outside the retained time span.
  'POST /api/event': { body: Partial<EventDraft> & { calendar: string }; answer: { id: string | null } }
  // `calendar` moves the whole event there, after the change.
  'PATCH /api/event': { body: Partial<EventDraft> & { id: string; which?: Which; calendar?: string }; answer: {} }
  'DELETE /api/event': { body: { id: string; which?: Which; done?: boolean }; answer: {} }
  'POST /api/event/answer': { body: { id: string; answer: Rsvp; tell?: boolean; which?: Answering }; answer: { answer: Rsvp } }
}
export type App = AppOf<Routes>
