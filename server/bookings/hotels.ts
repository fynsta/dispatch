import { A_PHONE, A_REFERENCE, calledOff, callsOff, linked, plain, short, valueAfter } from './bookings.ts'
import { datesIn, linesOf, timesOn } from './itineraries.ts'
import { addressOf, first, itemsOf, wall } from './markup.ts'
import { languagesOf, patternsFor, wordsFor } from '../mail/languages.ts'

/*
 * Reads the hotel stays a message books, for display in a card like Gmail's. They come from the schema.org markup that
 * hotels and agencies embed in HTML (LodgingReservation, as JSON-LD or microdata), else from the text laid out the way
 * Booking.com lays out a confirmation: "Check-in" and "Check-out" each with a date, and the hotel's name in a line that
 * says it expects you or in the subject. A stay counts only with a hotel, a check-in day and a later check-out day, so
 * other mail never yields one; address, phone and booking number are added when the mail gives them.
 *
 * Times are the hotel's local clock: '2026-12-03T16:00' (from when check-in opens, and by when to check out), or a date alone.
 */

// Maximum nights a stay may last; a misread date could otherwise make a year-long stay.
const NIGHTS = 90
const DAY_MS = 86_400_000

export type Hotel = import('../api/mail.js').Hotel
export type Mail = import('./bookings.ts').Mail
/** A stay as read from markup or text, before validation. */
export type Found = { name?: any; checkIn?: any; checkOut?: any; address?: any; phone?: any; reference?: any }
/** A date found in the text with the times on it. */
export type DayOn = { day: string; times: string[] }

/**
 * The stays a message books (`booked`) and cancels (`cancelled`). Cancellation comes from the reservation markup, or
 * when there is none from the subject (see callsOff).
 */
export function staysIn({ html, text, subject, date }: Mail): { booked: Hotel[]; cancelled: Hotel[] } {
  const items = html && /LodgingReservation/i.test(html) ? itemsOf(html, 'LodgingReservation') : []
  const lines = linesOf(html, text)
  const languages = languagesOf({ html, text: lines.join('\n'), subject })
  const read = fromText(lines, languages, { html, subject, date: date ? new Date(date) : new Date() })
  const cancels = callsOff(items.map(calledOff), subject, languages)
  if (!items.length) return cancels ? { booked: [], cancelled: [read].map(clean).filter((s) => s !== null) } : { booked: [read].map(clean).filter((s) => s !== null), cancelled: [] }
  // Fields the markup lacks may come from the text's version of the same stay.
  const readItems = (marked: typeof items) => marked.map(reservation).map((m) => (read && sameStay(m, read) ? fill(m, read) : m)).map(clean).filter((s) => s !== null)
  return { booked: readItems(items.filter((item) => !calledOff(item))), cancelled: readItems(items.filter(calledOff)) }
}

/** The stays a message books; [] when none. */
export const hotelsOf = (mail: Mail) => staysIn(mail).booked

/** The stays a message cancels; [] when none. */
export const cancelledStaysIn = (mail: Mail) => staysIn(mail).cancelled

/**
 * The stays a message books and cancels (`cancelled`), each with its calendar event (`event`) when one exists, since
 * Gmail adds them there. `eventsFor(from, to, stays)` returns the stays' events starting between `from` and `to` (see
 * calendars.stayEvents). An event matches a stay when it starts on the check-in day and its title names the hotel, in
 * full or in part.
 */
export function hotelsIn({ html, text, subject, date }: Mail, eventsFor: import('./bookings.ts').EventsFor<Hotel> = () => []) {
  const { booked, cancelled } = staysIn({ html, text, subject, date })
  const stays: Hotel[] = [...booked, ...cancelled.map((stay) => ({ ...stay, cancelled: true as const }))]
  return linked(stays, date, eventsFor, (stay, name, event) => matchesStay(stay, name, event))
}

/**
 * Whether a calendar event's dates and title identify this stay: start and end dates equal check-in and check-out, and
 * the hotel name matches (loosely, or exactly with `exactName` for titles of unknown format). The event, whether
 * Gmail's or one from "Add to calendar", ends on the check-out day.
 */
export function matchesStay(stay: Hotel, name: string, event: { start: string; end: string }, exactName = false) {
  const plainStay = plain(stay.name)
  const plainName = plain(name)
  return (
    Boolean(plainStay && plainName) &&
    event.start.slice(0, 10) === stay.checkIn.slice(0, 10) &&
    event.end.slice(0, 10) === stay.checkOut.slice(0, 10) &&
    (exactName ? plainStay === plainName : plainStay.includes(plainName) || plainName.includes(plainStay))
  )
}

const sameStay = (stay: Found, other: Found) => String(stay.checkIn ?? '').slice(0, 10) === String(other.checkIn ?? '').slice(0, 10)

/**
 * The markup's stay completed with what only the text says, including the text's times on the same days: Booking.com's
 * markup gives the hour check-out begins (or midnight), where the text says by when.
 */
function fill(marked: Found, read: Found): Found {
  const timed = (fromMarkup: unknown, fromText: unknown) => (String(fromText).length > 10 && String(fromText).slice(0, 10) === String(fromMarkup ?? '').slice(0, 10) ? fromText : fromMarkup)
  return {
    ...read,
    ...Object.fromEntries(Object.entries(marked).filter(([, v]) => v)),
    checkIn: timed(marked.checkIn, read.checkIn),
    checkOut: timed(marked.checkOut, read.checkOut),
  }
}

/** Validates and normalizes a found stay; null when the hotel or the days are unclear. */
function clean(stay: Found | null): Hotel | null {
  if (!stay) return null
  const name = short(stay.name)
  const checkIn = stay.checkIn && wall(stay.checkIn)
  const checkOut = stay.checkOut && wall(stay.checkOut)
  if (!name || !checkIn || !checkOut) return null
  const nights = (Date.parse(checkOut.slice(0, 10)) - Date.parse(checkIn.slice(0, 10))) / DAY_MS
  if (nights < 1 || nights > NIGHTS) return null
  const address = short(stay.address)
  const phone = short(stay.phone)
  const reference = short(stay.reference)
  return {
    name,
    checkIn,
    checkOut,
    ...(address && { address }),
    ...(phone && A_PHONE.test(phone) && { phone }),
    ...(reference && A_REFERENCE.test(reference) && { reference }),
  }
}

// --- Markup

/** A LodgingReservation as a stay; accepts both Google's checkinDate and schema.org's checkinTime. */
function reservation(item: import('./markup.ts').Item): Found {
  const hotel = first(item.reservationFor) ?? {}
  return {
    name: typeof hotel === 'object' ? first(hotel.name) : hotel,
    address: typeof hotel === 'object' ? addressOf(first(hotel.address)) : null,
    phone: typeof hotel === 'object' ? first(hotel.telephone) : null,
    checkIn: dayOrTime(first(item.checkinTime) ?? first(item.checkinDate)),
    checkOut: dayOrTime(first(item.checkoutTime) ?? first(item.checkoutDate)),
    reference: first(item.reservationNumber) || first(item.reservationId),
  }
}

/** A markup time; midnight (a date written as a time) is reduced to the date alone. */
const dayOrTime = (value: unknown) =>
  /^\d{4}-\d{2}-\d{2}T00:00(?::00)?(?:\.0+)?(?:Z|[+-]\d{2}:?\d{2})?$/.test(String(value ?? ''))
    ? String(value).slice(0, 10)
    : value

// --- Text

/**
 * The stay a mail's text books; null when it gives no check-in or check-out day. The hotel name is '' when the text
 * doesn't name it, so markup that does can supply the rest (see clean).
 */
function fromText(lines: readonly string[], languages: string[], { html, subject, date }: Pick<Mail, 'html' | 'subject'> & { date: Date }): Found | null {
  const incoming = wordsFor('checkIn', languages)
  const outgoing = wordsFor('checkOut', languages)
  const [checkIn, checkOut] =
    stacked(lines, date, languages, incoming, outgoing) ??
    (() => {
      const checkIn = labelled(lines, incoming, date, languages)
      return [checkIn, checkIn && labelled(lines.slice(checkIn.i + 1), outgoing, date, languages)]
    })()
  if (!checkIn || !checkOut) return null
  const hotel = html && itemsOf(html, '(?:Hotel|LodgingBusiness)').find((item) => first(item.name))
  const name = hotel ? first(hotel.name) : named(lines, String(subject ?? ''), languages)
  // With a time span the check-in time is its start and the check-out time its end: "(16:00 - 00:00)", "(10:30 - 11:00)".
  const inAt = checkIn.times[0]
  const outAt = checkOut.times.at(-1)
  return {
    name,
    checkIn: inAt ? `${checkIn.day}T${inAt}` : checkIn.day,
    checkOut: outAt ? `${checkOut.day}T${outAt}` : checkOut.day,
    address: valueAfter(lines, wordsFor('address', languages)),
    phone: valueAfter(lines, wordsFor('phone', languages), A_PHONE),
    reference: valueAfter(lines, wordsFor('reference', languages), A_REFERENCE),
  }
}

/**
 * The date after a label, either on the label's line ("Check-in Thursday, 3 December 2026 (16:00 - 00:00)") or alone on
 * the next line ("Check-in" over "Thursday, 3 December 2026"), with the times on the date's line.
 */
function labelled(lines: readonly string[], label: RegExp, sent: Date, languages: string[]) {
  for (let i = 0; i < lines.length; i++) {
    const labelMatch = lines[i].match(label)
    if (!labelMatch) continue
    const rest = lines[i].slice(labelMatch[0].length)
    const found = dayOn(rest ? [rest, lines[i + 1]] : [lines[i + 1], lines[i + 2]], sent, languages)
    if (found) return { i: rest ? i : i + 1, ...found }
  }
  return null
}

/**
 * The check-in and check-out dates when both labels stand on consecutive lines and the dates follow in the same order,
 * as Booking.com laid them out until 2023: "Check-in Date:", "Check-out Date:", "Wed 28 Sept 2022 -", "from 15:00 to 21:00", "Thu 29 Sept…".
 */
function stacked(lines: readonly string[], sent: Date, languages: string[], incoming: RegExp, outgoing: RegExp) {
  const i = lines.findIndex(
    (line, k) =>
      incoming.test(line) &&
      !line.replace(incoming, '') &&
      outgoing.test(lines[k + 1] ?? '') &&
      !lines[k + 1].replace(outgoing, ''),
  )
  if (i < 0) return null
  const days: DayOn[] = []
  for (let k = i + 2; k < Math.min(lines.length, i + 8) && days.length < 2; k++) {
    const found = dayOn([lines[k], lines[k + 1]], sent, languages)
    if (found) days.push(found)
  }
  return days.length === 2 ? days : null
}

/** The date on a line with the times after it on that line, or on the next line when it holds only a time span such as "(until 11:00)". */
function dayOn([line = '', below = '']: (string | undefined)[], sent: Date, languages: string[]): DayOn | null {
  const day = datesIn(line, sent, languages)[0]
  if (!day) return null
  const times = timesOn(line.slice(day.index))
  return { day: day.iso, times: times.length || !timeSpan(below, languages) ? times : timesOn(below) }
}

// Whether a line is a short time span: only times, punctuation and the language's connectors, no other field's label.
function timeSpan(line: string, languages: string[]) {
  const times = timesOn(line)
  if (!times.length || times.length > 2 || line.length > 80) return false
  const rest = line
    .replace(/\d{1,2}:\d{2}(?:\s*[ap]\.?m\.?)?/gi, '')
    .replace(new RegExp(wordsFor('timeSpan', languages).source, 'giu'), '')
  return /^[\s()\-–—]*$/.test(rest)
}

function named(lines: readonly string[], subject: string, languages: string[]) {
  // Strip a leading bracketed tag ("[Buchungsbestätigung]") and a trailing "-NoReply".
  const cleanSubject = subject
    .replace(/^[^\p{L}\p{N}]+/u, '')
    .replace(/^\[[^\]]*\]\s*/, '')
    .replace(/\s*-\s*NoReply$/i, '')
  for (const pattern of [
    ...patternsFor('bookedAt', languages),
    ...patternsFor('cancelledFor', languages),
    ...patternsFor('confirmed', languages),
    ...patternsFor('hostel', languages),
  ]) {
    const name = cleanSubject.match(pattern)?.[1]
    if (name) return name
  }
  for (const line of lines)
    for (const pattern of patternsFor('expects', languages)) {
      const name = line.match(pattern)?.[1]
      if (name) return name
    }
  return ''
}
