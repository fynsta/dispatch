import { fold } from '../fold.ts'
import { datesIn, timesOn } from './itineraries.ts'
import { wordsFor } from '../mail/languages.ts'
import { first } from './markup.ts'

/*
 * Shared helpers for reading bookings from mail, whatever they book: a stay (hotels.ts), a train (trains.ts), a table,
 * a ticket or an appointment (reservations.ts). Each card's times are the local clock where the booking happens,
 * '2026-11-14T19:30', as the mail gives them. Each booking finds its event in the user's calendars, where Gmail adds
 * bookings, by its start time and the name in its title.
 */

const DAY_MS = 86_400_000
// How far before and after a mail's date what it books may start.
export const BEFORE = 3 * DAY_MS
export const AFTER = 400 * DAY_MS

// How long after a booking's mail arrives Gmail may take to add it to the calendar (it does so shortly after).
export const GMAIL_ADDS = 10 * 60_000

/** A message as bookings are read from it: HTML (false when none, as mailparser gives it), text, subject and send date. */
export type Mail = { html?: string | false | null; text?: string | null; subject?: string | null; date?: Date | string | null }
export type BookedEvent = import('../api/mail.js').BookedEvent
/** A calendar event found for a booking (calendars.ts), with whether Gmail created it. */
export type BookingEvent = import('../api/calendar.js').Occurrence & { fromGmail: boolean }
export type EventsFor<B> = (from: number, to: number, booked: B[]) => { name: string; event: BookingEvent }[]

// Patterns for a phone number and a booking reference.
export const A_PHONE = /^\+?[\d\s().\-/]{6,24}$/
export const A_REFERENCE = /^[A-Z0-9][A-Z0-9./\-]{3,23}$/i

/** The value collapsed to one line, or '' when longer than `longest` (no name or number is that long). */
export const short = (value: unknown, longest = 120) => {
  const text = String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
  return text && text.length <= longest ? text : ''
}

/**
 * The first value after a `label` that matches `like`, on the label's line or alone on the next line; '' when none.
 * Trip.com puts the hotel's own confirmation number after its own: "Bestätigungsnummer des Hotels: …".
 */
export function valueAfter(lines: readonly string[], label: RegExp, like = /./) {
  for (let i = 0; i < lines.length; i++) {
    const labelMatch = lines[i].match(label)
    if (!labelMatch) continue
    const rest = lines[i].slice(labelMatch[0].length).trim()
    // Require a label alone on its line or followed by a short value, not a sentence starting with the same word.
    if (rest && rest.split(' ').length > 12) continue
    const value = rest || lines[i + 1] || ''
    if (like.test(value)) return value
  }
  return ''
}

/** Whether a schema.org reservation is cancelled (reservationStatus ReservationCancelled). */
export const calledOff = (item: { reservationStatus?: unknown }) => /cancel/i.test(String(first(item.reservationStatus) ?? ''))

/**
 * Whether a mail cancels what it books: when its markup has reservations, all of them are cancelled (`called` says
 * whether each is); otherwise its subject says so.
 */
export const callsOff = (called: boolean[], subject: string | null | undefined, languages: string[]) =>
  called.length ? called.every(Boolean) : wordsFor('cancelled', languages).test(String(subject ?? ''))

/** A name normalized for comparison, so a calendar title and a mail match: "Frankfurt(Main)Hbf" and "frankfurt main hbf". */
export const plain = (value: string | null | undefined) =>
  fold(value)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

/** Whether two names refer to the same thing, one possibly written more fully than the other. */
export function sameName(nameA: string | null | undefined, nameB: string | null | undefined) {
  const [plainA, plainB] = [plain(nameA), plain(nameB)]
  return Boolean(plainA && plainB) && (plainA.includes(plainB) || plainB.includes(plainA))
}

/**
 * The date and time stated on the first line from index `from` on that contains a date, with the time on that line or
 * alone on the next: '2026-11-14T19:30', or just the date when `timed` is false and no time is given; null if none.
 * Lines saying when it was booked or issued are skipped.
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

/** The event fields a card links to. */
export const eventOf = (event: BookingEvent) => ({ id: event.id, start: event.start, end: event.end, summary: event.summary })

/**
 * Whether an event starts when a booking does (`at`, on the local clock where it happens). If either is date-only, the
 * dates must match; otherwise the minute must match and the instants lie within half a day, since the booking gives
 * no time zone for the event's instant.
 */
export function startsAt(at: string, event: BookingEvent) {
  if (event.allDay || at.length <= 10) return event.start.slice(0, 10) === at.slice(0, 10)
  const start = new Date(event.start)
  return Math.abs(start.getTime() - Date.parse(`${at}Z`)) <= DAY_MS / 2 && start.getUTCMinutes() === +at.slice(14, 16)
}

/**
 * Adds `event` to each booking for which exactly one candidate from `eventsFor(from, to, bookings)` `matches`, among
 * events starting from shortly before the mail's date to a year after; when the user also added one, the one Gmail
 * made (`fromGmail`) is chosen.
 */
export function linked<B>(bookings: B[], date: Mail['date'], eventsFor: EventsFor<B>, matches: (booking: B, name: string, event: BookingEvent) => boolean): (B & { event?: BookedEvent })[] {
  if (!bookings.length) return bookings as (B & { event?: BookedEvent })[]
  const sent = date ? Date.parse(String(date)) : Date.now()
  const events = eventsFor(sent - BEFORE, sent + AFTER, bookings)
  return bookings.map((booking) => {
    const found = events.filter((e) => matches(booking, e.name, e.event))
    const chosen = found.length === 1 ? found[0] : onlyGmails(found)
    return chosen ? { ...booking, event: eventOf(chosen.event) } : (booking as B & { event?: BookedEvent })
  })
}

/** The one event Gmail made among several; null when it made none or more than one. */
export function onlyGmails<F extends { event: BookingEvent }>(found: F[]) {
  const made = found.filter((e) => e.event.fromGmail)
  return made.length === 1 ? made[0] : null
}
