import { A_PHONE, A_REFERENCE, linked, sameName, short, startsAt, valueAfter, whenIn } from './bookings.ts'
import { linesOf } from './itineraries.ts'
import { addressOf, first, itemsOf, wall } from './markup.ts'
import { languagesOf, patternsFor, wordsFor } from '../mail/languages.ts'

/*
 * The tables at restaurants, the tickets to games and concerts and the appointments a message books, to show as Gmail
 * does in a card: from the schema.org markup senders hide in their HTML (FoodEstablishmentReservation, EventReservation,
 * a plain Reservation), else from its text, as OpenTable, TheFork, Ticketmaster, Eventim or a shop's booking page write
 * them: what is booked named in the subject or a line ("Your reservation at Bellavista is confirmed", "Deine Tickets für …",
 * "Your appointment with Swapfiets"), and the day and time on a line of their own. From the text, a table is only one with
 * how many it is for, and a ticket one with its order's number, so that other mail that names a place and a time shows
 * none.
 *
 * Times are the clock where it happens: '2026-11-14T19:30'.
 */

// How many lines from the top a name in the text may be, as a footer's "Your appointment with us" is no booking.
const TOP = 30
const LARGEST_PARTY = 40

export type Mail = import('./bookings.ts').Mail
export type Item = import('./markup.ts').Item
export type Restaurant = import('../api/mail.js').Restaurant
export type Ticket = import('../api/mail.js').Ticket
export type Appointment = import('../api/mail.js').Appointment
/**
 * What is booked as the markup or the text gives it, before it is checked.
 */
export type Found = { name?: any; start?: any; end?: any; party?: any; venue?: any; address?: any; section?: any; row?: any; seats?: any; phone?: any; reference?: any }
/**
 * A table, a ticket or an appointment, checked, with what each of them gives.
 */
export type Booking = { name: string; start: string; end?: string; party?: number; venue?: string; address?: string; section?: string; row?: string; seats?: string; phone?: string; reference?: string }

/** The tables `html` and `text` book at restaurants, with `subject`, sent at `date`; [] for none. */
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

/** The tickets `html` and `text` book to games, concerts and the like; [] for none. */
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

/** The appointments `html` and `text` book with a shop, a doctor or the like; [] for none. */
export const appointmentsOf = (mail: Mail) =>
  read(mail, 'Reservation', appointment, (lines, languages, subject, sent) => {
    const found = named(lines, subject, 'bookedAppointment', languages)
    if (!found) return null
    return { name: found.name, start: whenIn(lines, found.i, sent, languages) ?? whenIn(lines, 0, sent, languages), ...details(lines, languages) }
  })

/**
 * Each a message books, with its event in the user's calendars where there is one (`event`), as Gmail puts them there:
 * `eventsFor(from, to, booked)` gives the events that start between `from` and `to`, each with the name its title gives
 * ("Reservation at Bellavista", "Appointment with Swapfiets") or, as Gmail titles a game or a concert by its own name, the
 * title (see calendars.bookedEvents). An event is one's that starts when it does, by its name.
 */
export type EventsFor<B> =import('./bookings.ts').EventsFor<B>
export const restaurantsIn = (mail: Mail, eventsFor: EventsFor<Restaurant> = () => []) => linked(restaurantsOf(mail), mail.date, eventsFor, matches)
export const ticketsIn = (mail: Mail, eventsFor: EventsFor<Ticket> = () => []) => linked(ticketsOf(mail), mail.date, eventsFor, matches)
export const appointmentsIn = (mail: Mail, eventsFor: EventsFor<Appointment> = () => []) => linked(appointmentsOf(mail), mail.date, eventsFor, matches)

export const matches = (booked: { name: string; start: string }, name: string, event: import('./bookings.ts').BookingEvent) => sameName(booked.name, name) && startsAt(booked.start, event)

/**
 * What a message books of one kind: from its markup's items of `type`, each read by `marked`, or else from its text, read
 * by `fromText`; each checked by `clean`. None where the mail calls it off.
 */
function read({ html, text, subject, date }: Mail, type: string, marked: (item: Item) => Found, fromText: (lines: readonly string[], languages: string[], subject: string, sent: Date) => Found | null): Booking[] {
  const items = html && new RegExp(type, 'i').test(html) ? itemsOf(html, type) : []
  if (items.some((item) => /cancel/i.test(String(first(item.reservationStatus) ?? '')))) return []
  if (items.length) return items.map(marked).map(clean).filter((b) => b !== null)
  const lines = linesOf(html, text)
  const languages = languagesOf({ html, text: lines.join('\n'), subject })
  if (wordsFor('cancelled', languages).test(String(subject ?? ''))) return []
  const sent = date ? new Date(date) : new Date()
  return [fromText(lines, languages, String(subject ?? ''), sent)].map((found) => found && clean(found)).filter((b) => b !== null)
}

/**
 * A booking as found, checked and in one shape, or null where what it is or when isn't clear.
 */
function clean(found: Found): Booking | null {
  const name = short(found.name, 100)
  const start = found.start && wall(found.start)
  if (!name || !start || (found.party != null && !(found.party >= 1 && found.party <= LARGEST_PARTY))) return null
  const end = found.end && wall(found.end)
  const out: Booking = {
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
  if (!A_PHONE.test(out.phone ?? '')) delete out.phone
  if (!A_REFERENCE.test(out.reference ?? '')) delete out.reference
  if (out.venue && out.venue === name) delete out.venue
  return (Object.fromEntries(Object.entries(out).filter(([, v]) => v !== '' && v != null)) as Booking)
}

// --- Markup

const nameOf = (thing: any) => (thing && typeof thing === 'object' ? first(thing.name) : thing)
const referenceOf = (item: Item) => first(item.reservationNumber) || first(item.reservationId)

/**
 * A FoodEstablishmentReservation as a table.
 */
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

/**
 * An EventReservation as a ticket: a game without a name is its teams', as Gmail calls it.
 */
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

/**
 * A plain Reservation as an appointment, with whom it is: the business, or the service it is for.
 */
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
 * What is booked as the subject or a line near the top names it (`feature`), and that line's index (-1 for the subject).
 */
function named(lines: readonly string[], subject: string, feature: string, languages: string[]) {
  for (const [i, line] of ([[-1, subject.replace(/^(?:re|fwd?|wg|aw)\s*:\s*/i, '')], ...lines.slice(0, TOP).entries()] as [number, string][]))
    for (const pattern of patternsFor(feature, languages)) {
      const name = line.match(pattern)?.[1]?.replace(/\s*\([^)]*\)\s*$/, '').trim()
      if (name && name.length <= 100) return { name, i: Math.max(0, i) }
    }
  return null
}

/** Where one sits, as a ticket's line gives it: "Section 112, Row 10, Seats 5–6", "Block 37, Reihe 12, Platz 8". */
function seatedIn(lines: readonly string[], languages: string[]) {
  const m = lines.map((l) => l.match(wordsFor('seated', languages))).find(Boolean)
  return m ? { section: m[1], row: m[2], seats: m[3] } : {}
}

/** The address, phone and booking's number the text gives after their labels. */
const details = (lines: readonly string[], languages: string[]) => ({
  address: valueAfter(lines, wordsFor('address', languages)),
  phone: valueAfter(lines, wordsFor('phone', languages), A_PHONE),
  reference: valueAfter(lines, wordsFor('reference', languages), A_REFERENCE),
})
