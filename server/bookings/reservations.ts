import { A_PHONE, A_REFERENCE, bookingsIn, linked, sameName, short, startsAt, valueAfter, whenIn, type BookingEvent, type EventsFor, type Mail } from './bookings.ts'
import { addressOf, first, wall, type Item } from '../text/markup.ts'
import { patternsFor, wordsFor } from '../text/languages.ts'
import type { Appointment, Restaurant, Ticket } from '../api/mail.js'

/*
 * Reads restaurant tables, tickets to games and concerts, and appointments that a message books, for display in a card
 * like Gmail's. They come from the schema.org markup senders embed in HTML (FoodEstablishmentReservation,
 * EventReservation, a plain Reservation), else from the text as OpenTable, TheFork, Ticketmaster, Eventim or a shop's
 * booking page write it: the booked thing named in the subject or a line ("Your reservation at Bellavista is confirmed",
 * "Deine Tickets für …", "Your appointment with Swapfiets"), and the date and time on a line of their own. From text,
 * a table counts only with its party size and a ticket only with its order number, so other mail that merely names a
 * place and time yields nothing.
 *
 * Times are the local clock where it happens: '2026-11-14T19:30'.
 */

// How many lines from the top a name in the text may be; a footer's "Your appointment with us" is no booking.
const TOP = 30
const LARGEST_PARTY = 40

/** A booking as read from markup or text, before validation. */
export type Found = { name?: any; start?: any; end?: any; party?: any; venue?: any; address?: any; section?: any; row?: any; seats?: any; phone?: any; reference?: any }
/** A validated table, ticket or appointment. */
export type Booking = { name: string; start: string; end?: string; party?: number; venue?: string; address?: string; section?: string; row?: string; seats?: string; phone?: string; reference?: string }

/** The restaurant tables the mail books (from its html, text and subject); [] when none. */
export const restaurantsOf = (mail: Mail) =>
  read(mail, 'FoodEstablishmentReservation', table, (lines, languages, subject, sent) => {
    const found = named(lines, subject, 'bookedTable', languages)
    const party = lines.map((l) => l.match(wordsFor('partyOf', languages))).find(Boolean)
    if (!found || !party) return null
    return {
      name: found.name,
      start: whenIn(lines, found.i, sent, languages) ?? whenIn(lines, 0, sent, languages),
      party: Number(party.slice(1).find(Boolean)),
      ...details(lines, languages),
    }
  })

/** The tickets the mail books to games, concerts and the like; [] when none. */
export const ticketsOf = (mail: Mail) =>
  read(mail, 'EventReservation', ticket, (lines, languages, subject, sent) => {
    const found = named(lines, subject, 'bookedTickets', languages)
    const { reference, ...rest } = details(lines, languages)
    if (!found || !reference) return null
    return {
      name: found.name,
      start: whenIn(lines, found.i, sent, languages) ?? whenIn(lines, 0, sent, languages),
      venue: valueAfter(lines, wordsFor('venue', languages)),
      ...seatedIn(lines, languages),
      reference,
      ...rest,
    }
  })

/** The appointments the mail books with a shop, doctor or the like; [] when none. */
export const appointmentsOf = (mail: Mail) =>
  read(mail, 'Reservation', appointment, (lines, languages, subject, sent) => {
    const found = named(lines, subject, 'bookedAppointment', languages)
    if (!found) return null
    return { name: found.name, start: whenIn(lines, found.i, sent, languages) ?? whenIn(lines, 0, sent, languages), ...details(lines, languages) }
  })

/**
 * The bookings of a message, each with its calendar event (`event`) when one exists, since Gmail adds them there.
 * `eventsFor(from, to, booked)` returns events starting between `from` and `to`, each with the name its title carries
 * ("Reservation at Bellavista", "Appointment with Swapfiets"), or the whole title for a game or concert, which Gmail titles
 * by its own name (see inCalendar.bookedEvents). An event matches a booking when it starts at the same time and has the same name.
 */
export const restaurantsIn = (mail: Mail, eventsFor: EventsFor<Restaurant> = () => []) => linked(restaurantsOf(mail), mail.date, eventsFor, matches)
export const ticketsIn = (mail: Mail, eventsFor: EventsFor<Ticket> = () => []) => linked(ticketsOf(mail), mail.date, eventsFor, matches)
export const appointmentsIn = (mail: Mail, eventsFor: EventsFor<Appointment> = () => []) => linked(appointmentsOf(mail), mail.date, eventsFor, matches)

const matches = (booked: { name: string; start: string }, name: string, event: BookingEvent) => sameName(booked.name, name) && startsAt(booked.start, event)

/**
 * The bookings of one kind in a message: from its markup items of `type` (each read by `marked`), else from its text
 * (read by `fromText`); each is validated by `clean`. Returns none when the mail cancels them.
 */
const read = (mail: Mail, type: string, marked: (item: Item) => Found, fromText: (lines: readonly string[], languages: string[], subject: string, sent: Date) => Found | null): Booking[] =>
  bookingsIn(mail, { type, marked, clean, fromText: (lines, languages, sent) => fromText(lines, languages, String(mail.subject ?? ''), sent) }).booked

/** Validates and normalizes a found booking; null when the name or time is unclear. */
function clean(found: Found): Booking | null {
  const name = short(found.name, 100)
  const start = found.start && wall(found.start)
  if (!name || !start || (found.party != null && !(found.party >= 1 && found.party <= LARGEST_PARTY))) return null
  const end = found.end && wall(found.end)
  const booking: Booking = {
    name,
    start,
    ...(end && end > start && { end }),
    ...(found.party != null && { party: found.party }),
    venue: short(found.venue, 100),
    address: short(found.address),
    section: short(found.section, 20),
    row: short(found.row, 20),
    seats: short(found.seats, 40),
    phone: short(found.phone, 30),
    reference: short(found.reference, 30),
  }
  if (!A_PHONE.test(booking.phone ?? '')) delete booking.phone
  if (!A_REFERENCE.test(booking.reference ?? '')) delete booking.reference
  if (booking.venue && booking.venue === name) delete booking.venue
  return (Object.fromEntries(Object.entries(booking).filter(([, v]) => v !== '' && v != null)) as Booking)
}

// --- Markup

const nameOf = (thing: any) => (thing && typeof thing === 'object' ? first(thing.name) : thing)
const referenceOf = (item: Item) => first(item.reservationNumber) || first(item.reservationId)

/** A FoodEstablishmentReservation as a table. */
function table(item: Item) {
  const place = first(item.reservationFor) ?? {}
  return {
    name: nameOf(place),
    start: first(item.startTime) ?? first(item.startDate),
    end: first(item.endTime),
    party: Number(first(item.partySize)) || undefined,
    address: addressOf(first(place.address)),
    phone: first(place.telephone),
    reference: referenceOf(item),
  }
}

/** An EventReservation as a ticket; a game without a name is named after its teams, as Gmail does. */
function ticket(item: Item) {
  const event = first(item.reservationFor) ?? {}
  const venue = first(event.location) ?? {}
  const teams = [nameOf(first(event.homeTeam)), nameOf(first(event.awayTeam))]
  const seats = [item.reservedTicket]
    .flat()
    .map((t) => first(t?.ticketedSeat))
    .filter((s) => s && typeof s === 'object')
  return {
    name: nameOf(event) || (teams.every(Boolean) ? `${teams[0]} vs. ${teams[1]}` : ''),
    start: first(event.startDate),
    end: first(event.endDate),
    venue: nameOf(venue),
    address: addressOf(typeof venue === 'object' ? first(venue.address) : null),
    section: first(seats[0]?.seatSection),
    row: first(seats[0]?.seatRow),
    seats: seats.map((s) => first(s.seatNumber)).filter(Boolean).join(', '),
    reference: referenceOf(item),
  }
}

/** A plain Reservation as an appointment, named after the provider (the business) or else the service. */
function appointment(item: Item) {
  const what = first(item.reservationFor) ?? {}
  const provider = first(item.provider) ?? first(what.provider)
  return {
    name: nameOf(provider) || nameOf(what),
    start: first(item.startTime) ?? first(what.startDate) ?? first(what.startTime),
    end: first(item.endTime) ?? first(what.endDate),
    address: addressOf(first(what.address) ?? first(what.location?.address)),
    phone: first(what.telephone) ?? first(provider?.telephone),
    reference: referenceOf(item),
  }
}

// --- Text

/**
 * The booked thing's name from the subject or a line near the top matching a `feature` pattern, with that line's index
 * (the subject counts as line 0). The pattern must open its sentence ("Your tickets for …"), not be part of a longer one
 * ("You can show your ticket to the inspector").
 */
function named(lines: readonly string[], subject: string, feature: string, languages: string[]) {
  for (const [i, line] of ([[-1, subject.replace(/^(?:re|fwd?|wg|aw)\s*:\s*/i, '')], ...lines.slice(0, TOP).entries()] as [number, string][]))
    for (const pattern of patternsFor(feature, languages)) {
      const match = line.match(pattern)
      const name = match?.[1]?.replace(/\s*\([^)]*\)\s*$/, '').trim()
      if (name && name.length <= 100 && opensSentence(line, match?.index ?? 0)) return { name, i: Math.max(0, i) }
    }
  return null
}

// At most a word or two before it in its sentence: "Your", "You Got", "Ihr".
const opensSentence = (line: string, at: number) => (line.slice(0, at).split(/[.!?:]\s/).at(-1)?.match(/\S+/g)?.length ?? 0) <= 2

/** The seat from a ticket's line: "Section 112, Row 10, Seats 5–6", "Block 37, Reihe 12, Platz 8". */
function seatedIn(lines: readonly string[], languages: string[]) {
  const match = lines.map((l) => l.match(wordsFor('seated', languages))).find(Boolean)
  return match ? { section: match[1], row: match[2], seats: match[3] } : {}
}

/** The address, phone and booking reference that follow their labels in the text. */
const details = (lines: readonly string[], languages: string[]) => ({
  address: valueAfter(lines, wordsFor('address', languages)),
  phone: valueAfter(lines, wordsFor('phone', languages), A_PHONE),
  reference: valueAfter(lines, wordsFor('reference', languages), A_REFERENCE),
})
