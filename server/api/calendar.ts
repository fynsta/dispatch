// Calendar's routes (server/routes/calendar.ts): calendars and events (showing, creating, changing) and invitations.
import * as v from 'valibot'
import { addDays, msOf, startOfDay } from '../text/dates.ts'
import { LONGEST_TODO } from '../calendar/plan.ts'
import { validRule } from '../calendar/rrule.ts'
import { Account } from './accounts.ts'
import { Appointment, BOOKED, Flight, Hotel, Journey, Restaurant, Ticket } from './bookings.ts'
import { elsewhere, holding, made, nothing, type Contracts } from './contract.ts'
import { Person } from './person.ts'
import { TaskMail } from './tasks.ts'

/** Pairs of times of day (HH:MM), each from and until. */
export const PairsOfHours = v.array(v.tuple([v.string(), v.string()]))
/** The same by weekday, 0 for Sunday to 6 for Saturday. */
export const HoursByWeekday = v.record(v.string(), PairsOfHours)
export type HoursByWeekday = v.InferOutput<typeof HoursByWeekday>

/**
 * A shown calendar: an account's (`source` is the account's ID), a subscription (`source` 'subscription', `url` is its
 * address), or the birthdays of the contacts saved in an account (that account's ID) or in
 * address books outside any account ('birthdays'). `color` is a CSS color set in Dispatch or by the server; `hidden`
 * calendars are left out of the views.
 */
export const CalendarInfo = v.object({
  id: v.string(),
  source: v.string(),
  name: v.string(),
  color: v.nullable(v.string()),
  writable: v.boolean(),
  /** How many reminders before the start its provider keeps (reminders.ts `keptBy`); every one when absent. */
  reminders: v.optional(v.number()),
  hidden: v.boolean(),
  error: v.nullable(v.string()),
  checked: v.nullable(v.string()),
  url: v.optional(v.string()),
  /** Its account's default calendar, where events from that account's mail go. */
  main: v.optional(v.boolean()),
  /** Its name was given in Dispatch. */
  named: v.optional(v.literal(true)),
  /** A Birthdays calendar Dispatch makes from contacts. */
  birthdays: v.optional(v.literal(true)),
})
export type CalendarInfo = v.InferOutput<typeof CalendarInfo>

/** What a calendar can be changed with: `name` '' restores the server's name; `color` null restores its color. */
export const CalendarChange = v.object({ name: v.optional(v.string()), color: v.optional(v.nullable(v.string())), hidden: v.optional(v.boolean()) })
export type CalendarChange = v.InferOutput<typeof CalendarChange>

export const EventKind = v.picklist(['birthday', ...BOOKED])
export type EventKind = v.InferOutput<typeof EventKind>

const OccurrenceFields = v.object({
  id: v.string(),
  calendar: v.string(),
  uid: v.string(),
  start: v.string(),
  end: v.string(),
  allDay: v.boolean(),
  summary: v.string(),
  location: v.string(),
  status: v.string(),
  busy: v.boolean(),
  answer: v.nullable(v.string()),
  repeats: v.boolean(),
  /** Whether it is the calendar owner's own rather than an invitation (which only its organizer can change). */
  mine: v.boolean(),
  /** Whether the user may change its time where its calendar can be written (CalendarEvent.mayChange). */
  reschedulable: v.boolean(),
  /** Its own color, as its COLOR line has it (a CSS color name or #rrggbb; colors.ts shownEventColor); null for its calendar's. */
  color: v.nullable(v.string()),
  /**
   * The kind of event, where Dispatch knows it: a birthday (from the Birthdays calendar) or a booking kind, derived from
   * the mail that booked it or from Gmail's title; as /api/occurrences returns it.
   */
  kind: v.optional(EventKind),
  /**
   * A hotel stay's check-in and check-out times by the hotel's clock ('2026-12-03T16:00'), when the booking mail gives
   * them, plus the hotel; the event itself is still all-day. `part`: in the views, the check-in or check-out drawn at its time.
   */
  stay: v.optional(v.object({ checkIn: v.optional(v.string()), checkOut: v.optional(v.string()), hotel: v.string() })),
  part: v.optional(v.picklist(['checkIn', 'checkOut'])),
  /** The other shown calendars that hold the same event (by UID and start), which the views show once, as this calendar's. */
  alsoIn: v.optional(v.array(v.string())),
  /** In the plan calendar (Settings → Calendar): something to do, `done` once its title starts with ✓ (plan.ts). */
  todo: v.optional(v.picklist(['open', 'done'])),
})
export type OccurrenceFields = v.InferOutput<typeof OccurrenceFields>

export class Timed {
  declare readonly start: string
  declare readonly end?: string | null

  constructor(span?: { start: string; end?: string | null }) {
    Object.assign(this, span)
  }

  static byStart(a: Timed, b: Timed) {
    return a.startMs - b.startMs
  }

  get startMs() {
    return msOf(this.start)
  }

  get endMs() {
    return msOf(this.end ?? this.start)
  }

  overlaps(from: number, to: number) {
    return this.startMs < to && Math.max(this.endMs, this.startMs + 1) > from
  }

  onDay(day: Date) {
    return this.overlaps(startOfDay(day).getTime(), addDays(day, 1).getTime())
  }

  isOver(now: number) {
    return this.endMs <= now
  }
}

/** One occurrence of an event, as the views list it. */
export class Occurrence extends holding(OccurrenceFields, Timed) {
  static schema = made(OccurrenceFields, Occurrence)

  /** Whether it takes the whole of a day: an all-day event, or one that begins before the day and ends after it. */
  isAllDay(day: Date) {
    return this.allDay || (this.startMs <= startOfDay(day).getTime() && this.endMs >= addDays(day, 1).getTime())
  }

  get isCancelled() {
    return this.status === 'cancelled'
  }

  get isDeclined() {
    return this.answer === 'declined'
  }

  get isLive() {
    return !this.isCancelled && !this.isDeclined
  }

  get key() {
    return this.part ? `${this.id} ${this.part}` : this.id
  }
}

const bookedBy = { mail: TaskMail, changed: v.optional(TaskMail) }

/**
 * The mail that booked an event, with the booking details by kind where it could be matched; for a flight, the mail
 * that booked it first, and the last that changed it (`changed`).
 */
export const Booking = v.union([
  v.object({ ...bookedBy, kind: v.literal('flights'), booked: Flight }),
  v.object({ ...bookedBy, kind: v.literal('hotels'), booked: Hotel }),
  v.object({ ...bookedBy, kind: v.literal('trains'), booked: Journey }),
  v.object({ ...bookedBy, kind: v.literal('buses'), booked: Journey }),
  v.object({ ...bookedBy, kind: v.literal('restaurants'), booked: Restaurant }),
  v.object({ ...bookedBy, kind: v.literal('tickets'), booked: Ticket }),
  v.object({ ...bookedBy, kind: v.literal('appointments'), booked: Appointment }),
  v.object({ ...bookedBy, kind: v.optional(v.undefined()), booked: v.optional(v.undefined()) }),
])
export type Booking = v.InferOutput<typeof Booking>

/**
 * A meeting to look up: the event named by a cancelling invitation or, for Outlook's mail (which carries no
 * invitation), its Message-ID (how Exchange knows it), title and organizer.
 */
export const MeetingLookup = v.object({
  uid: v.optional(v.string()),
  start: v.optional(v.string()),
  subject: v.optional(v.string()),
  topic: v.optional(v.string()),
  organizer: v.optional(v.string()),
  name: v.optional(v.string()),
  messageId: v.optional(v.string()),
})
export type MeetingLookup = v.InferOutput<typeof MeetingLookup>

/** A file an event links to (on Drive, OneDrive or elsewhere on the web); `type` is its MIME type, if known. */
export const EventFile = v.object({ name: v.string(), url: v.string(), type: v.nullable(v.string()) })
export type EventFile = v.InferOutput<typeof EventFile>

/** How the user answers an invitation. */
export const Rsvp = v.picklist(['accepted', 'tentative', 'declined'])
export type Rsvp = v.InferOutput<typeof Rsvp>

/** Which occurrences of a repeating event a change applies to: this one, this and following ones, or all. */
export const Which = v.picklist(['one', 'following', 'all'])
export type Which = v.InferOutput<typeof Which>

/** Which occurrences of a repeating event an answer is to: this one alone, or all of them. */
export const Answering = v.picklist(['one', 'all'])
export type Answering = v.InferOutput<typeof Answering>

export const Span = v.object({ start: v.string(), end: v.string() })
export type Span = v.InferOutput<typeof Span>

/** `me` marks the user's own line in the event view. */
const Guest = v.intersect([Person, v.object({ status: v.string(), me: v.optional(v.boolean()) })])
const Moved = { start: v.string(), end: v.nullable(v.string()), repeat: v.optional(v.nullable(v.string())), lastEnds: v.optional(v.nullable(v.string())) }

export const Invite = v.object({
  /**
   * iTIP method: REQUEST for an invitation, CANCEL when called off, REPLY for a guest's answer, COUNTER for a guest
   * proposing another time (its start and end), DECLINECOUNTER when the organizer keeps theirs, PUBLISH for an event to note.
   */
  method: v.string(),
  uid: v.string(),
  summary: v.string(),
  location: v.string(),
  description: v.string(),
  /** The link to join it online, where it has one. */
  meeting: v.optional(v.nullable(v.string())),
  /** An ISO time, or for an all-day event a YYYY-MM-DD (its end is the day after the last day). */
  start: v.string(),
  end: v.nullable(v.string()),
  allDay: v.boolean(),
  /** How its series repeats, as an RRULE value; null when it doesn't or Dispatch can't tell. */
  repeat: v.nullable(v.string()),
  /** When its last occurrence ends; null for a series without end, or where Dispatch can't tell. */
  lastEnds: v.nullable(v.string()),
  cancelled: v.boolean(),
  organizer: v.nullable(Person),
  attendees: v.array(Guest),
  files: v.array(EventFile),
  /** How the user answered, from Dispatch or as the invitation says. */
  answer: v.nullable(Rsvp),
  /** What a guest said with their answer or proposal. */
  comment: v.optional(v.string()),
  /** For a message about one occurrence of a repeating event only: that occurrence's ISO time. */
  occurrence: v.optional(v.string()),
  /** For an invitation: the time the user proposed instead. */
  proposed: v.optional(Span),
  /**
   * For a proposal: who proposed it; the meeting's time before it moved (or while it is elsewhere); and whether it was
   * `moved` to the proposed time or `kept` where it was. For an invitation that moves the meeting: its time and place
   * before, how it repeated where the earlier mail is known to say, and that mail (`mail`).
   */
  proposer: v.optional(v.nullable(Person)),
  was: v.optional(v.object({ ...Moved, location: v.optional(v.string()), mail: v.optional(TaskMail) })),
  outcome: v.optional(v.nullable(v.picklist(['moved', 'kept']))),
  /** For an invitation: the later mail (`mail`) that moved the meeting since, to its time, place and repeat, or called it off. */
  change: v.optional(v.object({ ...Moved, mail: TaskMail, location: v.string(), cancelled: v.optional(v.literal(true)) })),
  /**
   * Its occurrence in the user's calendar: when cancelled, the calendar still holds it marked as such; for Outlook's
   * mail inviting to a meeting, the event Exchange put there (see `meeting`).
   */
  event: v.optional(v.string()),
  /** While `event` is in a calendar: that calendar's color; for a guest's answer, the event's guests with this answer. */
  color: v.optional(v.string()),
  guests: v.optional(v.array(Guest)),
  /** For a mail bringing several events to note: how many, and the iCalendar files holding them. */
  several: v.optional(v.object({ events: v.number(), files: v.array(v.string()) })),
})
export type Invite = v.InferOutput<typeof Invite>

const CalendarEventFields = v.object({
  ...v.omit(Invite, ['method', 'answer', 'color', 'lastEnds', 'guests', 'several']).entries,
  id: v.string(),
  calendar: v.string(),
  calendarName: v.string(),
  url: v.nullable(v.string()),
  meeting: v.nullable(v.string()),
  sequence: v.number(),
  /** Whether Dispatch can change it, and which kind of calendar it comes from. */
  writable: v.boolean(),
  kind: v.nullable(v.picklist(['subscription', 'birthdays', 'caldav', 'google', 'microsoft'])),
  /** How the calendar's owner answered when invited, and whether the event is their own (which they may change). */
  answer: v.nullable(v.union([Rsvp, v.literal('needs-action')])),
  mine: v.boolean(),
  /** Whether Gmail created it from a mail; Google lets other apps change only its reminders. */
  fromGmail: v.boolean(),
  /** Whether its Google organizer lets guests change it (all but who comes). */
  guestsCanModify: v.boolean(),
  /** For Birthdays calendar events: the birthday (see details.ts) and, where known, the address it belongs to. */
  birthday: v.nullable(v.object({ born: v.string(), of: v.nullable(v.string()) })),
  /** The Message-ID of the mail it was created from, as a copy of Gmail's records it. */
  mail: v.nullable(v.string()),
  /** Minutes before the start that it reminds (each time); [] for never; null for ten minutes before a timed event. */
  reminders: v.nullable(v.array(v.number())),
  /** The zone its times were given in. */
  timeZone: v.nullable(v.string()),
  /** The zone of its end, when it differs from the start's. */
  endTimeZone: v.nullable(v.string()),
  /** Whether it is one occurrence of a series. */
  repeats: v.boolean(),
  /** Its own color, as Occurrence's. */
  color: v.nullable(v.string()),
})
export type CalendarEventFields = v.InferOutput<typeof CalendarEventFields>

/** An occurrence of an event in full: who organizes it and attends, and the link to join online. */
export class CalendarEvent extends holding(CalendarEventFields, Timed) {
  static schema = made(CalendarEventFields, CalendarEvent)

  static mayChange(event: Pick<CalendarEvent, 'mine' | 'fromGmail' | 'guestsCanModify'>, field: keyof EventDraft) {
    if (field === 'reminders' || field === 'color') return true
    // Google lets other apps change only the reminders and color of an event Gmail made.
    if (event.fromGmail) return false
    return event.mine || (event.guestsCanModify && field !== 'guests')
  }

  mayChange(field: keyof EventDraft) {
    return CalendarEvent.mayChange(this, field)
  }

  mayDelete() {
    return this.mine || this.cancelled
  }

  inReadOnlyCalendar() {
    return !this.writable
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

/**
 * A color an event in a calendar can be given: `id` is what its provider calls it (Google's colorId, Outlook's category,
 * a CSS color name for CalDAV), `color` its COLOR line, and `name` what to call it.
 */
export const EventColor = v.object({ id: v.string(), color: v.string(), name: v.string() })
export type EventColor = v.InferOutput<typeof EventColor>

/**
 * An event as created or changed: times are ISO instants, or YYYY-MM-DD days for all-day events (the end is the day
 * after the last). `reminders` are minutes before ([] for none; negative for after an all-day event's midnight);
 * omitted means ten minutes before a timed event. `meeting` requests a Meet or Teams link from Google or Microsoft;
 * `repeat` is an RRULE value, or null for none.
 */
export const EventDraft = v.object({
  summary: v.string(),
  location: v.string(),
  description: v.string(),
  start: v.string(),
  end: v.string(),
  allDay: v.boolean(),
  timeZone: v.optional(v.string()),
  endTimeZone: v.optional(v.string()),
  guests: v.array(Person),
  reminders: v.optional(v.array(v.number())),
  meeting: v.optional(v.boolean()),
  repeat: v.optional(v.nullable(v.string())),
  files: v.optional(v.array(EventFile)),
  /** The mail it was created from, which it links to (as a replacement for an event Gmail made would). */
  mail: v.optional(v.object({ messageId: v.string(), subject: v.nullable(v.string()) })),
  /** One of its calendar's colors ('GET /api/calendars/:id/colors'), or null for its calendar's. */
  color: v.optional(v.nullable(v.pick(EventColor, ['id', 'color']))),
})
export type EventDraft = v.InferOutput<typeof EventDraft>

/**
 * When the user (`you`) and each guest are busy between `from` and `to` (a guest's value is null when their calendar
 * can't be seen), and the times when everyone is free.
 */
export const FreeBusy = v.object({
  from: v.string(),
  to: v.string(),
  you: v.array(v.object({ ...Span.entries, allDay: v.boolean() })),
  guests: v.record(v.string(), v.nullable(v.array(Span))),
  free: v.array(Span),
})
export type FreeBusy = v.InferOutput<typeof FreeBusy>

const InMail = { accountId: v.string(), folder: v.string(), uid: v.number() }
const Between = { start: v.string(), end: v.string(), uid: v.optional(v.string()) }
const EventChange = v.partial(EventDraft).entries

const PlannedTitle = v.pipe(v.string(), v.trim(), v.nonEmpty(), v.maxLength(500))

export const routes = {
  // `calendar` is set when it was answered in the account's calendar rather than by mail; `warning` when the mail went
  // but couldn't be saved to Sent. `tell: false` answers without notifying the organizer.
  'POST /api/rsvp': { body: v.object({ ...InMail, answer: Rsvp, tell: v.optional(v.boolean()) }), answer: v.object({ answer: Rsvp, calendar: v.optional(v.boolean()), warning: v.optional(v.string()) }) },
  // Proposes another time (`start` to `end`, ISO instants) with a comment for the organizer; `answer` is the resulting answer state.
  'POST /api/rsvp/propose': { body: v.object({ ...InMail, start: v.string(), end: v.string(), comment: v.optional(v.string()) }), answer: v.object({ answer: Rsvp, warning: v.optional(v.string()) }) },
  // Moves the user's meeting to the time a guest's proposal asks for, or keeps it and tells the guest.
  'POST /api/proposal': { body: v.object({ ...InMail, move: v.boolean() }), answer: v.object({ outcome: v.picklist(['moved', 'kept']) }) },
  // `url`: for a password account, its CalDAV server, when its host doesn't use the usual location.
  'POST /api/accounts/:id/calendar': { body: v.object({ url: v.optional(v.string()) }), answer: Account },
  'DELETE /api/accounts/:id/calendar': { answer: Account },
  'GET /api/calendars': { answer: v.array(CalendarInfo) },
  /** The colors its events can be given; [] when they can't have their own. */
  'GET /api/calendars/:id/colors': { answer: v.array(EventColor) },
  'POST /api/calendars': { body: v.object({ url: v.string(), name: v.optional(v.string()) }), answer: CalendarInfo },
  'PATCH /api/calendars/:id': { body: CalendarChange, answer: CalendarInfo },
  'DELETE /api/calendars/:id': { answer: nothing },
  // Refreshes one calendar by `id`, or all.
  'POST /api/calendars/refresh': { body: v.object({ id: v.optional(v.string()) }), answer: v.object({ changed: v.boolean() }) },
  // `from` and `to` are ISO instants.
  'GET /api/occurrences': { query: v.object({ from: v.string(), to: v.string() }), answer: v.array(Occurrence.schema) },
  'GET /api/occurrences/search': { query: v.object({ q: v.string() }), answer: v.array(Occurrence.schema) },
  // Opens a place in Maps on a Mac, in Google Maps elsewhere.
  'POST /api/maps': { body: v.object({ place: v.string() }), answer: nothing },
  // Place suggestions for a name being typed in the event editor; empty for fewer than three letters.
  'GET /api/places': { query: v.object({ q: v.string() }), answer: v.array(v.string()) },
  'GET /api/event': { query: v.object({ id: v.string() }), answer: CalendarEvent.schema },
  // The event as an iCalendar file; a repeating one with all its dates.
  'GET /api/event/ics': { query: v.object({ id: v.string() }), answer: elsewhere },
  // The mail that booked a flight or hotel stay event (booked.ts); null if none did.
  'GET /api/event/booking': { query: v.object({ id: v.string() }), answer: v.nullable(Booking) },
  // `calendars`: whether the account's calendars are shown.
  'GET /api/meeting': { query: v.object({ account: v.string(), ...MeetingLookup.entries }), answer: v.object({ invite: v.nullable(Invite), calendars: v.boolean() }) },
  // Up to three free times, one per day, to propose instead of a meeting's time from `start` to `end`, the meeting's own time of day first.
  'GET /api/free-times': { query: v.object(Between), answer: v.array(Span) },
  // When the user and an event's guests are busy in the week from its day, and when all are free (freebusy.ts).
  'POST /api/free-busy': { body: v.object({ ...Between, calendar: v.string(), guests: v.array(v.string()) }), answer: FreeBusy },
  // What is busy between `start` and `end`, excluding the event `uid`.
  'GET /api/clashes': { query: v.object(Between), answer: v.array(Occurrence.schema) },
  'GET /api/calendars/writable': { answer: v.array(CalendarInfo) },
  // Adds the events of iCalendar files; `known` counts those the calendar already held at the same time and title, `failed` those that couldn't be read.
  'POST /api/calendars/:id/import': { body: v.object({ files: v.array(v.string()) }), answer: v.object({ added: v.number(), known: v.number(), failed: v.number() }) },
  // `id` is the occurrence it appears as right away; null when it falls outside the retained time span.
  'POST /api/event': { body: v.object({ ...EventChange, calendar: v.string() }), answer: v.object({ id: v.nullable(v.string()) }) },
  // `calendar` moves the whole event there, after the change.
  'PATCH /api/event': { body: v.object({ ...EventChange, id: v.string(), which: v.optional(Which), calendar: v.optional(v.string()) }), answer: nothing },
  'DELETE /api/event': { body: v.object({ id: v.string(), which: v.optional(Which), done: v.optional(v.boolean()) }), answer: nothing },
  'POST /api/event/answer': { body: v.object({ id: v.string(), answer: Rsvp, tell: v.optional(v.boolean()), which: v.optional(Answering) }), answer: v.object({ answer: Rsvp }) },
  // Something to do on `day` (YYYY-MM-DD), in the plan calendar: up to five `minutes` a line of the day's batch; longer, or
  // with a `repeat` (an RRULE value), an event of its own at the day's first free time. `at` (HH:MM) is from when to look.
  'POST /api/plan': {
    body: v.object({
      title: PlannedTitle,
      day: v.pipe(v.string(), v.isoDate()),
      minutes: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(LONGEST_TODO))),
      repeat: v.optional(v.pipe(v.string(), v.transform(validRule), v.string())),
      at: v.optional(v.pipe(v.string(), v.regex(/^([01]\d|2[0-3]):[0-5]\d$/))),
    }),
    answer: v.object({ id: v.nullable(v.string()) }),
  },
  // Ticks an event of the plan calendar or takes its tick away; `line`, one line of a batch's checklist.
  'POST /api/plan/done': { body: v.object({ id: v.string(), done: v.boolean(), line: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0))) }), answer: nothing },
  // How many days in a row, up to today, the repeating event of the plan calendar that `id` is one day of was ticked.
  'GET /api/plan/streak': { query: v.object({ id: v.string() }), answer: v.object({ streak: v.number() }) },
  // How the event of the plan calendar moves when it is not done: `from`, when it began before it was moved, null when it was not moved or was put back; `moves`, whether Settings has moving on; `hours`, its own pairs of hours to move between, null when it moves as Settings gives; `usual`, the pairs its own begin with: those Settings gives its weekday, or 08:00 to 22:00 when it gives none.
  'GET /api/plan/moving': { query: v.object({ id: v.string() }), answer: v.object({ from: v.nullable(v.string()), moves: v.boolean(), hours: v.nullable(PairsOfHours), usual: PairsOfHours }) },
  // Gives the event of the plan calendar, every day of it when it repeats, hours of its own to move between; null takes them away.
  'PUT /api/plan/hours': { body: v.object({ id: v.string(), hours: v.nullable(PairsOfHours) }), answer: nothing },
  // Puts an event moved for not being done back where it was, to stay there.
  'POST /api/plan/back': { body: v.object({ id: v.string() }), answer: nothing },
  // Lays out what is open today at free times from now on; `moved` counts what got another time.
  'POST /api/plan/replan': { answer: v.object({ moved: v.number() }) },
  // Puts what the last replanning moved back to where it was right before; `back` counts those still where it put them.
  'POST /api/plan/replan/back': { answer: v.object({ back: v.number() }) },
} satisfies Contracts
