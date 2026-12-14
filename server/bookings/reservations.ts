import { A_PHONE, A_REFERENCE, bookingsIn, linked, sameName, short, startsAt, valueAfter, whenIn, type BookingEvent, type EventsFor, type Mail } from './bookings.ts'
import { addressOf, first, itemName, referenceOf, wall, type Item } from '../text/markup.ts'
import { patternsFor, wordsFor } from '../text/languages.ts'
import { bareSubject } from '../mail/subjects.ts'
import type { Appointment, Restaurant, Ticket } from '../api/bookings.ts'

const NAME_WITHIN_TOP_LINES = 30
const LARGEST_PARTY = 40

export type Found = { name?: any; start?: any; end?: any; party?: any; venue?: any; address?: any; section?: any; row?: any; seats?: any; phone?: any; reference?: any }
export type Booking = { name: string; start: string; end?: string; party?: number; venue?: string; address?: string; section?: string; row?: string; seats?: string; phone?: string; reference?: string }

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

export const appointmentsOf = (mail: Mail) =>
  read(mail, 'Reservation', appointment, (lines, languages, subject, sent) => {
    const found = named(lines, subject, 'bookedAppointment', languages)
    if (!found) return null
    return { name: found.name, start: whenIn(lines, found.i, sent, languages) ?? whenIn(lines, 0, sent, languages), ...details(lines, languages) }
  })

export const restaurantsIn = (mail: Mail, eventsFor: EventsFor<Restaurant> = () => []) => linked(restaurantsOf(mail), mail.date, eventsFor, matches)
export const ticketsIn = (mail: Mail, eventsFor: EventsFor<Ticket> = () => []) => linked(ticketsOf(mail), mail.date, eventsFor, matches)
export const appointmentsIn = (mail: Mail, eventsFor: EventsFor<Appointment> = () => []) => linked(appointmentsOf(mail), mail.date, eventsFor, matches)

const matches = (booked: { name: string; start: string }, name: string, event: BookingEvent) => sameName(booked.name, name) && startsAt(booked.start, event)

const read = (mail: Mail, type: string, marked: (item: Item) => Found, fromText: (lines: readonly string[], languages: string[], subject: string, sent: Date) => Found | null): Booking[] =>
  bookingsIn(mail, { type, marked, clean, fromText: (lines, languages, sent) => fromText(lines, languages, String(mail.subject ?? ''), sent) }).booked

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

function table(item: Item) {
  const place = first(item.reservationFor) ?? {}
  return {
    name: itemName(place),
    start: first(item.startTime) ?? first(item.startDate),
    end: first(item.endTime),
    party: Number(first(item.partySize)) || undefined,
    address: addressOf(first(place.address)),
    phone: first(place.telephone),
    reference: referenceOf(item),
  }
}

function ticket(item: Item) {
  const event = first(item.reservationFor) ?? {}
  const venue = first(event.location) ?? {}
  const teams = [itemName(first(event.homeTeam)), itemName(first(event.awayTeam))]
  const seats = [item.reservedTicket]
    .flat()
    .map((t) => first(t?.ticketedSeat))
    .filter((s) => s && typeof s === 'object')
  return {
    name: itemName(event) || (teams.every(Boolean) ? `${teams[0]} vs. ${teams[1]}` : ''),
    start: first(event.startDate),
    end: first(event.endDate),
    venue: itemName(venue),
    address: addressOf(typeof venue === 'object' ? first(venue.address) : null),
    section: first(seats[0]?.seatSection),
    row: first(seats[0]?.seatRow),
    seats: seats.map((s) => first(s.seatNumber)).filter(Boolean).join(', '),
    reference: referenceOf(item),
  }
}

function appointment(item: Item) {
  const what = first(item.reservationFor) ?? {}
  const provider = first(item.provider) ?? first(what.provider)
  return {
    name: itemName(provider) || itemName(what),
    start: first(item.startTime) ?? first(what.startDate) ?? first(what.startTime),
    end: first(item.endTime) ?? first(what.endDate),
    address: addressOf(first(what.address) ?? first(what.location?.address)),
    phone: first(what.telephone) ?? first(provider?.telephone),
    reference: referenceOf(item),
  }
}

function named(lines: readonly string[], subject: string, feature: string, languages: string[]) {
  for (const [i, line] of ([[-1, bareSubject(subject)],...lines.slice(0, NAME_WITHIN_TOP_LINES).entries()] as [number, string][]))
    for (const pattern of patternsFor(feature, languages)) {
      const match = line.match(pattern)
      const name = match?.[1]?.replace(/\s*\([^)]*\)\s*$/, '').trim()
      if (name && name.length <= 100 && opensSentence(line, match?.index ?? 0)) return { name, i: Math.max(0, i) }
    }
  return null
}

const opensSentence = (line: string, at: number) => (line.slice(0, at).split(/[.!?:]\s/).at(-1)?.match(/\S+/g)?.length ?? 0) <= 2

function seatedIn(lines: readonly string[], languages: string[]) {
  const match = lines.map((l) => l.match(wordsFor('seated', languages))).find(Boolean)
  return match ? { section: match[1], row: match[2], seats: match[3] } : {}
}

const details = (lines: readonly string[], languages: string[]) => ({
  address: valueAfter(lines, wordsFor('address', languages)),
  phone: valueAfter(lines, wordsFor('phone', languages), A_PHONE),
  reference: valueAfter(lines, wordsFor('reference', languages), A_REFERENCE),
})
