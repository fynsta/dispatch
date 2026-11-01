import { fold } from '../fold.ts'
import { datesIn, timesOn } from './itineraries.ts'
import { wordsFor } from '../mail/languages.ts'
import { first } from './markup.ts'

/*
 * What reading a booking from mail takes, whatever it books: a stay (hotels.js), a train (trains.js), a table, a ticket or
 * an appointment (reservations.js). Each card's times are the clock where it happens, '2026-11-14T19:30', as the mail
 * gives them; each finds its event in the user's calendars, as Gmail puts bookings there, by when it starts and the name
 * its title gives.
 */

const DAY_MS = 86_400_000
// How long before a mail came, and after, what it books may begin.
export const BEFORE = 3 * DAY_MS
export const AFTER = 400 * DAY_MS

// How long after a booking's mail comes Gmail may take to put it in the calendar, as it does a little after.
export const GMAIL_ADDS = 10 * 60_000

/**
 * A message as bookings are read from it: its HTML (false for none, as mailparser gives it), text, subject and when it was
 * sent.
 */
export type Mail = { html?: string | false | null; text?: string | null; subject?: string | null; date?: Date | string | null }
export type BookedEvent = import('../api/mail.js').BookedEvent
/** An event in the user's calendars as calendars.js finds one for a booking, with whether Gmail made it.
 */
export type BookingEvent = import('../api/calendar.js').Occurrence & { fromGmail: boolean }
export type EventsFor<B> = (from: number, to: number, booked: B[]) => { name: string; event: BookingEvent }[]

// What a phone number and a booking's number look like.
export const A_PHONE = /^\+?[\d\s().\-/]{6,24}$/
export const A_REFERENCE = /^[A-Z0-9][A-Z0-9./\-]{3,23}$/i

/** A value in one line, or '' where it is longer than `longest`, as no name or number is. */
export const short = (value: unknown, longest = 120) => {
  const text = String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
  return text && text.length <= longest ? text : ''
}

/**
 * The first value after a label that looks like one (`like`), on its line or alone on the line below; '' for none. Trip.com
 * gives the hotel's own confirmation number after its own: "Bestätigungsnummer des Hotels: …".
 */
export function valueAfter(lines: readonly string[], label: RegExp, like = /./) {
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(label)
    if (!m) continue
    const rest = lines[i].slice(m[0].length).trim()
    // A label alone on its line, or with its value: not a sentence that starts with the same word.
    if (rest && rest.split(' ').length > 12) continue
    const value = rest || lines[i + 1] || ''
    if (like.test(value)) return value
  }
  return ''
}

/** Whether a schema.org reservation says it is called off, as its reservationStatus ReservationCancelled does. */
export const calledOff = (item: { reservationStatus?: unknown }) => /cancel/i.test(String(first(item.reservationStatus) ?? ''))

/**
 * Whether a mail calls off what it books: each of its markup's reservations says so (`called`, whether each does), or,
 * where it has none, its subject.
 */
export const callsOff = (called: boolean[], subject: string | null | undefined, languages: string[]) =>
  called.length ? called.every(Boolean) : wordsFor('cancelled', languages).test(String(subject ?? ''))

/** A name for comparing, as a calendar's title and the mail may write it: "Frankfurt(Main)Hbf", "frankfurt main hbf". */
export const plain = (value: string | null | undefined) =>
  fold(value)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

/**
 * Whether two names name the same, one written more fully than the other.
 */
export function sameName(a: string | null | undefined, b: string | null | undefined) {
  const [x, y] = [plain(a), plain(b)]
  return Boolean(x && y) && (x.includes(y) || y.includes(x))
}

/**
 * When the first line from `from` on that names a day says, with the time on it or alone on the line below:
 * '2026-11-14T19:30', or the day alone where `timed` is false and it gives none; null for none. Lines that say when it was
 * booked or issued are passed over.
 */
export function whenIn(lines: readonly string[], from: number, sent: Date, languages: string[], timed = true): string | null {
  const issued = wordsFor('issued', languages)
  for (let i = Math.max(0, from); i < Math.min(lines.length, from + 16); i++) {
    if (issued.test(lines[i])) continue
    const day = datesIn(lines[i], sent, languages)[0]
    if (!day) continue
    const time = timesOn(lines[i].slice(day.index))[0] ?? (/^\D{0,12}\d{1,2}[:.]\d{2}\D{0,12}$/.test(lines[i + 1] ?? '') && timesOn(lines[i + 1])[0])
    if (time) return `${day.iso}T${time}`
    if (!timed) return day.iso
  }
  return null
}

/** An event as a card links it. */
export const eventOf = (event: BookingEvent) => ({ id: event.id, start: event.start, end: event.end, summary: event.summary })

/**
 * Whether an event starts when a booking does, `at` by the clock where it happens: on its day where either is a day
 * alone; else at the same minute past the hour within half a day, as the event's instant is in a zone the booking doesn't
 * give.
 */
export function startsAt(at: string, event: BookingEvent) {
  if (event.allDay || at.length <= 10) return event.start.slice(0, 10) === at.slice(0, 10)
  const start = new Date(event.start)
  return Math.abs(start.getTime() - Date.parse(`${at}Z`)) <= DAY_MS / 2 && start.getUTCMinutes() === +at.slice(14, 16)
}

/**
 * Each booking with its event in the user's calendars (`event`) where one alone `matches` it, of those `eventsFor(from, to,
 * bookings)` gives that start from a little before the mail came to a year after: or, where the user added it as well,
 * the one Gmail made (`fromGmail`).
 */
export function linked<B>(bookings: B[], date: Mail['date'], eventsFor: EventsFor<B>, matches: (booking: B, name: string, event: BookingEvent) => boolean): (B & { event?: BookedEvent })[] {
  if (!bookings.length) return bookings as (B & { event?: BookedEvent })[]
  const sent = date ? Date.parse(String(date)) : Date.now()
  const events = eventsFor(sent - BEFORE, sent + AFTER, bookings)
  return bookings.map((booking) => {
    const found = events.filter((e) => matches(booking, e.name, e.event))
    const one = found.length === 1 ? found[0] : onlyGmails(found)
    return one ? { ...booking, event: eventOf(one.event) } : (booking as B & { event?: BookedEvent })
  })
}

/**
 * Of several events, the one Gmail made; null where it made none or more than one.
 */
export function onlyGmails<F extends { event: BookingEvent }>(found: F[]) {
  const made = found.filter((e) => e.event.fromGmail)
  return made.length === 1 ? made[0] : null
}
