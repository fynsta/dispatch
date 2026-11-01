import { instantOf as instantIn, wallIn as clockIn } from '../calendar/ical.ts'
import { eventOf, valueAfter } from './bookings.ts'
import { airlines, airports, flightsNamed, fromText, linesOf, numbersIn } from './itineraries.ts'
import { first, itemsOf, wall } from './markup.ts'
import { fromPass } from './passes.ts'
import { languagesOf, patternsFor, wordsFor } from '../mail/languages.ts'

/*
 * The flights a message books, to show as Gmail does in a card: from the schema.org markup airlines and agencies hide in
 * their HTML (FlightReservation, as JSON-LD or as microdata), from the Wallet boarding passes attached (passes.js), and
 * from its text, read the same way whoever sent it (itineraries.js). A flight is only one whose airline, number and day
 * of departure are all there, so that no other mail ever shows one; what else the mail says (where from and to, at what
 * times, the booking's code, a seat) comes with it where it is clear.
 *
 * Times are the clock at the airport, as airlines give them: '2026-04-03T10:40', or '2026-04-03' when only the day is
 * known. Markup that gives an offset has it dropped, as the clock it gives is the airport's already.
 */

// An airline's IATA code, two letters or a letter and a digit, and a flight's number, up to four digits.
const CODE = /^(?:[A-Z]{2}|[A-Z]\d|\d[A-Z])$/
const NUMBER = /^\d{1,4}$/
const AIRPORT = /^[A-Z]{3}$/
const DAY = /^\d{4}-\d{2}-\d{2}/
const LONGEST = 80

export type Flight = import('../api/mail.js').Flight
export type Mail = import('./bookings.ts').Mail
export type BookingEvent = import('./bookings.ts').BookingEvent
/**
 * A flight as markup, a pass or the text gives it, before it is checked: its values as the sender wrote them.
 */
export type Found = { airline?: any; number?: any; name?: any; from?: { code?: any; name?: any }; to?: { code?: any; name?: any }; departs?: any; arrives?: any; reference?: any; seat?: any }

/**
 * The flights `html` and `text` book, and the Wallet boarding passes with them (their pass.json, `passes`), sent at
 * `date`; [] for none. Markup and passes come first, as the sender says them outright; the text is read for what they
 * leave out (see itineraries.js).
 */
export function flightsOf({ html, text, subject, date, passes = [] }: Pick<Mail, 'html' | 'text' | 'subject' | 'date'> & { passes?: any[] }): Flight[] {
  const markup = html && /FlightReservation/i.test(html) ? reservationsIn(html) : []
  if (cancels({ html, text, subject }, markup)) return []
  const marked = [
    ...markup.filter((r) => !r.cancelled).flatMap((r) => r.flights),
    ...passes.flatMap((pass) => fromPass(pass, date ?? Date.now())),
  ]
  const read = fromText({ html, text, date: date ? new Date(date) : new Date() })
  // Markup may leave out when, as SWISS's boarding passes do, and a pass's barcode gives the day alone, which the text
  // then gives.
  const filled = marked.map((m) => {
    const same =
      String(m.departs ?? '').length < 16 &&
      read.find(
        (r) =>
          String(r.airline).toUpperCase() === String(m.airline).toUpperCase() &&
          Number(r.number) === Number(m.number) &&
          r.departs.startsWith(m.departs ?? ''),
      )
    return same ? merge(m, same) : m
  })
  // What the markup says outright is kept over what the text seems to say of the same flight.
  const marks = new Set(filled.map((m) => `${String(m.airline).toUpperCase()}${Number(m.number)}`))
  const flights = dedupe([...filled, ...read.filter((r) => !marks.has(`${r.airline}${Number(r.number)}`))].map(clean).filter((f) => f !== null))
  const reference = flights.some((f) => !f.reference) && referenceIn({ html, text })
  return reference ? flights.map((f) => (f.reference ? f : { ...f, reference })) : flights
}

// A booking's code, as airlines give them: "ZNOJIX", "XYRPKO".
const PNR = /^(?=[A-Z0-9]*[A-Z])[A-Z0-9]{5,8}(?![\p{L}\p{N}])/u

/**
 * The booking code a mail's text gives, after a label that says it is one: "Booking code: XYRPKO"; '' for none.
 */
export function referenceIn({ html, text }: Pick<Mail, 'html' | 'text'>): string {
  const lines = linesOf(html, text)
  const languages = languagesOf({ html, text: lines.join('\n') })
  const labels = new RegExp(`${wordsFor('airlineReference', languages).source}|${wordsFor('reference', languages).source}`, 'imu')
  return valueAfter(lines, labels, PNR).match(PNR)?.[0] ?? ''
}

type Reservation = { flights: Found[]; cancelled: boolean }

/**
 * Whether a mail says its flights are cancelled: its markup all says so, or, without any, its subject.
 */
function cancels({ html, text, subject }: Pick<Mail, 'html' | 'text' | 'subject'>, markup: Reservation[]) {
  if (markup.length) return markup.every((r) => r.cancelled)
  return wordsFor('cancelled', languagesOf({ html, text, subject })).test(String(subject ?? ''))
}

/**
 * The flights a mail says are cancelled, each { airline, number, departs }, `departs` its day or time where the mail
 * gives it, else null; [] for a mail that cancels none.
 */
export function cancelledIn({ html, text, subject, date }: Mail): { airline: string; number: string; departs: string | null }[] {
  const markup = html && /FlightReservation/i.test(html) ? reservationsIn(html) : []
  const key = (f: { airline?: unknown; number?: unknown }) => `${String(f.airline).toUpperCase()}${Number(f.number)}`
  if (markup.length)
    return markup
      .filter((r) => r.cancelled)
      .flatMap((r) => r.flights)
      .map((f) => ({ airline: String(f.airline ?? '').toUpperCase(), number: String(Number(f.number)), departs: DAY.test(f.departs ?? '') ? wall(f.departs) : null }))
      .filter((f) => CODE.test(f.airline) && NUMBER.test(f.number))
  if (!cancels({ html, text, subject }, markup)) return []
  const read = new Map(fromText({ html, text, date: date ? new Date(date) : new Date() }).map((f) => [key(f), f.departs]))
  return flightsNamed({ html, text, subject, date }).map((f) => ({ airline: f.airline, number: f.number, departs: read.get(key(f)) ?? f.day }))
}

const DAY_MS = 86_400_000
// How long before a mail came, and after, the flights it books may leave.
const BEFORE = 3 * DAY_MS
const AFTER = 400 * DAY_MS

/**
 * The flights a message books, each with its event in the user's calendars where there is one (`event`), as Gmail puts
 * them there: `eventsFor(numbers, from, to)` gives the events of flights by number that start between `from` and `to`
 * (see calendars.flightEvents). A flight that the mail names only by its number, which Gmail understood, comes from its
 * event, as no other mail could have put it there with that number.
 */
export type FlightEvent = { number: string; event: BookingEvent }

export type FlightEventsFor = (numbers: string[], from: number, to: number) => FlightEvent[]
export function flightsIn({ html, text, subject, date, passes }: Pick<Mail, 'html' | 'text' | 'subject' | 'date'> & { passes?: any[] }, eventsFor: FlightEventsFor = () => []): Flight[] {
  const sent = date ? Date.parse(String(date)) : Date.now()
  const read = flightsOf({ html, text, date, passes })
  const numbers = [...new Set([...read.map((f) => `${f.airline}${f.number}`), ...numbersIn({ html, text, subject })])]
  const events = numbers.length ? eventsFor(numbers, sent - BEFORE, sent + AFTER) : []
  const used: Set<FlightEvent> = new Set()
  const linked = read.map((flight) => {
    const matches = events.filter(
      (e) => !used.has(e) && e.number === `${flight.airline}${flight.number}` && sameDay(flight, e.event),
    )
    // Where the user added it as well, the one Gmail made.
    const found = matches.find((e) => e.event.fromGmail) ?? matches[0]
    if (!found) return flight
    used.add(found)
    return { ...flight, event: eventOf(found.event) }
  })
  // A number the mail says more of keeps what it says, as an event on another day is of another booking; and Gmail's
  // events of one flight twice make one.
  const told = new Set(read.map((f) => `${f.airline}${f.number}`))
  const known = new Set()
  const fromEvents = events
    .filter((e) => !used.has(e) && !told.has(e.number))
    .flatMap((e) => flightOfEvent(e) ?? [])
    .filter((f) => !known.has(keyOf(f)) && known.add(keyOf(f)))
  return [...linked, ...fromEvents]
}

/**
 * Whether a flight leaves on the day its event starts, by the clock at its airport where that is known.
 */
function sameDay(flight: Flight, event: BookingEvent) {
  const tz = flight.from.code && airports[flight.from.code]?.[3]
  if (tz) return wallIn(event.start, tz).slice(0, 10) === flight.departs.slice(0, 10)
  return Math.abs(Date.parse(event.start) - Date.parse(`${flight.departs.slice(0, 10)}T12:00Z`)) <= 1.5 * DAY_MS
}

/**
 * A flight as Gmail's event says it: "Flight to Doha (QR 124)", from "Zürich ZRH", at the time it starts by that airport's
 * clock. Null where the airport it leaves from isn't one known, whose clock that is.
 */
function flightOfEvent({ number, event }: FlightEvent): Flight | null {
  const [, airline, digits] = (number.match(/^([A-Z0-9]{2})(\d+)$/) as RegExpMatchArray)
  const code = event.location.match(/(?:^|\s)([A-Z]{3})$/)?.[1]
  const tz = code && airports[code]?.[3]
  if (!tz || event.allDay) return null
  const languages = languagesOf({ text: event.summary })
  // Known words supply the destination when the event gives no code for it.
  const to = patternsFor('flightTo', languages)
    .map((p) => event.summary.match(p)?.[1])
    .find(Boolean)
  const flight = clean({
    airline,
    number: digits,
    from: { code, name: event.location.replace(/\s*[A-Z]{3}$/, '') },
    to: { name: to },
    departs: wallIn(event.start, tz),
  })
  return flight && { ...flight, event: eventOf(event) }
}

/**
 * An instant as the clock in time zone `tz`, one known, gives it, '2026-04-03T10:40'.
 */
function wallIn(instant: string, tz: string) {
  const w = (clockIn(instant, tz) as string)
  return `${w.slice(0, 4)}-${w.slice(4, 6)}-${w.slice(6, 8)}T${w.slice(9, 11)}:${w.slice(11, 13)}`
}

/** A flight as one line says it, for finding the same one twice: its airline, number and day. */
export const keyOf = (flight: Flight) => `${flight.airline}${flight.number} ${flight.departs.slice(0, 10)}`

function dedupe(flights: Flight[]) {
  const seen = new Map()
  for (const flight of flights) {
    const key = keyOf(flight)
    const kept = seen.get(key)
    // The same flight said twice keeps what either says.
    seen.set(key, kept ? merge(kept, flight) : flight)
  }
  // In the mail's order, as the clocks of different airports don't sort.
  return [...seen.values()]
}

function merge<F extends Found>(a: F, b: F): F {
  const place = (x = {}, y = {}) => ({ ...y, ...Object.fromEntries(Object.entries(x).filter(([, v]) => v)) })
  return {
    ...b,
    ...Object.fromEntries(Object.entries(a).filter(([, v]) => v)),
    from: place(a.from, b.from),
    to: place(a.to, b.to),
    departs: String(a.departs ?? '').length >= String(b.departs ?? '').length ? a.departs : b.departs,
  }
}

/**
 * A flight as found, checked and in one shape, or null where its airline, number or day isn't clear.
 */
function clean(flight: Found): Flight | null {
  const airline = String(flight.airline ?? '')
    .trim()
    .toUpperCase()
  const number = String(flight.number ?? '')
    .trim()
    .replace(/^0+(?=\d)/, '')
  if (!CODE.test(airline) || !NUMBER.test(number) || !DAY.test(flight.departs ?? '')) return null
  const departs = wall(flight.departs)
  const arrives = flight.arrives && DAY.test(flight.arrives) ? wall(flight.arrives) : null
  if (!departs) return null
  const from = place(flight.from)
  const to = place(flight.to)
  const lands = arrives && arrives >= departs.slice(0, 10) ? arrives : null
  const name = short(flight.name) || airlines[airline]
  const minutes = lands && duration(departs, from.code, lands, to.code)
  return {
    airline,
    number,
    ...(name && { name }),
    from,
    to,
    departs,
    ...(lands && { arrives: lands }),
    ...(minutes && { minutes }),
    ...(short(flight.reference) &&
      /^[A-Z0-9]{5,8}$/.test(short(flight.reference)) && { reference: short(flight.reference) }),
    ...(short(flight.seat) && /^\d{1,3}[A-K]$/.test(short(flight.seat)) && { seat: short(flight.seat) }),
  }
}

/**
 * An airport as a flight names it, with the city it serves where its code is known, as a card's title says it.
 */
function place(value: Found['from'] = {}) {
  const code = String(value.code ?? '')
    .trim()
    .toUpperCase()
  const name = short(value.name)
  const city = AIRPORT.test(code) && airports[code]?.[1]
  return {
    ...(AIRPORT.test(code) && { code }),
    ...(name && name.toUpperCase() !== code && { name }),
    ...(city && { city }),
  }
}

// The longest a flight is taken to be, as a day and a day's time over airports' clocks are easily mistaken.
const LONGEST_FLIGHT = 20 * 60

/**
 * How many minutes a flight takes, from the clocks at the airports it leaves and lands at; null where one isn't known.
 */
function duration(departs: string, from: string | undefined, arrives: string, to: string | undefined) {
  const [a, b] = [from && airports[from]?.[3], to && airports[to]?.[3]]
  if (!a || !b || departs.length < 16 || arrives.length < 16) return null
  const minutes = (instantOf(arrives, b) - instantOf(departs, a)) / 60_000
  return minutes > 0 && minutes <= LONGEST_FLIGHT ? minutes : null
}

/** The instant a time is by the clock in time zone `tz`, in ms. */
const instantOf = (at: string, tz: string) => instantIn(Date.parse(`${at}Z`), tz)

/**
 * A flight with its times as instants and its airports' zones (`span`), where both are known.
 */
export function spanned(flight: Flight): Flight {
  if (!flight.minutes || !flight.from.code || !flight.to.code) return flight
  const [timeZone, endTimeZone] = [airports[flight.from.code][3], airports[flight.to.code][3]]
  const start = instantOf(flight.departs, timeZone)
  return { ...flight, span: { start: new Date(start).toISOString(), end: new Date(start + flight.minutes * 60_000).toISOString(), timeZone, endTimeZone } }
}

const short = (value: unknown) => {
  const text = String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
  return text && text.length <= LONGEST ? text : ''
}

// --- Markup

/**
 * The FlightReservations in `html`, as JSON-LD or as microdata: each one's flights, and whether it says it is cancelled.
 */
const reservationsIn = (html: string): Reservation[] =>
  itemsOf(html, 'FlightReservation').map((item) => ({
    flights: reservation(item),
    cancelled: /cancel/i.test(String(first(item.reservationStatus) ?? '')),
  }))

/**
 * A FlightReservation's flights: the one it is for, or each where it is for several.
 */
function reservation(item: import('./markup.ts').Item): Found[] {
  const reference = first(item.reservationNumber) || first(item.reservationId)
  const seat = first(item.airplaneSeat)
  return [item.reservationFor]
    .flat()
    .filter((f) => f && typeof f === 'object')
    .map((flight) => {
      const airline = first(flight.airline) ?? first(flight.provider) ?? {}
      const raw = String(first(flight.flightNumber) ?? '').replace(/\s+/g, '')
      // A number may come with its airline's code before it, as "LX1902".
      const [, prefix, number] = raw.toUpperCase().match(/^([A-Z]{2}|[A-Z]\d|\d[A-Z])?(\d{1,4})$/) ?? []
      const code = (typeof airline === 'object' && first(airline.iataCode)) || prefix
      return {
        airline: code,
        number,
        name: typeof airline === 'object' ? first(airline.name) : airline,
        from: airportOf(first(flight.departureAirport)),
        to: airportOf(first(flight.arrivalAirport)),
        departs: first(flight.departureTime),
        arrives: first(flight.arrivalTime),
        reference,
        seat,
      }
    })
}

const airportOf = (airport: any) =>
  airport && typeof airport === 'object'
    ? { code: first(airport.iataCode), name: first(airport.name) }
    : { name: airport }
