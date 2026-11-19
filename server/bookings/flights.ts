import { instantOf, localTimeIn } from '../text/zones.ts'
import { AFTER, calledOff, callsOff, eventOf, sentOf, short, valueAfter, type BookingEvent, type Mail } from './bookings.ts'
import { airlines, airports, flightsNamed, fromText, numbersIn } from './itineraries.ts'
import { BEFORE, DAY_MS } from '../text/dates.ts'
import { linesOf } from './text.ts'
import { first, itemsOf, wall, type Item } from '../text/markup.ts'
import { fromPass } from './passes.ts'
import { languagesOf, patternsFor, wordsFor } from '../text/languages.ts'
import type { Flight } from '../api/mail.js'

/*
 * Reads the flights a mail books from its schema.org markup, its Wallet passes and its text. A flight needs an airline,
 * a number and a day. Times are the airport's local clock ('2026-04-03T10:40', or just the day); a UTC offset in the
 * markup is dropped.
 */

const CODE = /^(?:[A-Z]{2}|[A-Z]\d|\d[A-Z])$/
const NUMBER = /^\d{1,4}$/
const AIRPORT = /^[A-Z]{3}$/
const DAY = /^\d{4}-\d{2}-\d{2}/
const LONGEST = 80

/** A flight as the mail writes it, before `clean` checks it. */
export type Found = { airline?: any; number?: any; name?: any; from?: { code?: any; name?: any }; to?: { code?: any; name?: any }; departs?: any; arrives?: any; reference?: any; seat?: any }

/** An event attached to the mail. */
export type Attached = { method: string; summary: string; description: string; start: string; end: string | null; allDay: boolean }

type Read = Pick<Mail, 'html' | 'text' | 'subject' | 'date' | 'sender'> & { passes?: any[]; events?: Attached[] }

/** The flights the mail books and cancels. Markup and passes win over the text; the text fills in what they leave out. */
function flightsRead({ html, text, subject, date, sender, passes = [], events = [] }: Read): { booked: Flight[]; cancelled: Flight[] } {
  const markup = html && /FlightReservation/i.test(html) ? reservationsIn(html) : []
  const fromPasses = passes.flatMap((pass) => fromPass(pass, date ?? Date.now()))
  const read = fromText({ html, text, date: sentOf(date), sender })
  const markedKeys = new Set([...markup.flatMap((r) => r.flights), ...fromPasses].map(numberOf))
  const unmarked = read.filter((r) => !markedKeys.has(numberOf(r)))
  const finished = (found: Found[]) => withReference(dedupe(found.map(clean).filter((f) => f !== null)), { html, text }).map((flight) => timedBy(flight, events))
  const filled = (marked: Found[]) => marked.map((m) => filledFrom(m, read))
  const cancelledMarkup = markup.filter((r) => r.cancelled).flatMap((r) => r.flights)
  if (cancels({ html, text, subject }, markup)) return { booked: [], cancelled: finished([...filled(cancelledMarkup), ...unmarked]) }
  const bookedMarkup = markup.filter((r) => !r.cancelled).flatMap((r) => r.flights)
  return { booked: finished([...filled([...bookedMarkup, ...fromPasses]), ...unmarked]), cancelled: finished(filled(cancelledMarkup)) }
}

export const flightsOf = (mail: Read) => flightsRead(mail).booked

export const cancelledFlightsIn = (mail: Read) => flightsRead(mail).cancelled

const numberOf = (f: Found) => `${String(f.airline).toUpperCase()}${Number(f.number)}`

/** Takes the time from the text when markup or a pass gives only the day, as SWISS's passes do. */
function filledFrom(marked: Found, read: Found[]) {
  const textFlight = String(marked.departs ?? '').length < 16 && read.find((r) => numberOf(r) === numberOf(marked) && String(r.departs).startsWith(marked.departs ?? ''))
  return textFlight ? merge(marked, textFlight) : marked
}

function withReference(flights: Flight[], mail: Pick<Mail, 'html' | 'text'>) {
  const reference = flights.some((f) => !f.reference) && referenceIn(mail)
  return reference ? flights.map((f) => (f.reference ? f : { ...f, reference })) : flights
}

const PNR = /^(?=[A-Z0-9]*[A-Z])[A-Z0-9]{5,8}(?![\p{L}\p{N}])/u

/** The booking code after a label such as "Booking code:"; '' when none. */
export function referenceIn({ html, text }: Pick<Mail, 'html' | 'text'>): string {
  const lines = linesOf(html, text)
  const languages = languagesOf({ html, text: lines.join('\n') })
  const labels = new RegExp(`${wordsFor('airlineReference', languages).source}|${wordsFor('reference', languages).source}`, 'imu')
  return valueAfter(lines, labels, PNR).match(PNR)?.[0] ?? ''
}

type Reservation = { flights: Found[]; cancelled: boolean }

const cancels = ({ html, text, subject }: Pick<Mail, 'html' | 'text' | 'subject'>, markup: Reservation[]) =>
  callsOff(markup.map((r) => r.cancelled), subject, languagesOf({ html, text, subject }))

/** The flights the mail cancels; `departs` is null when the mail doesn't say. */
export function cancelledIn({ html, text, subject, date, sender }: Mail): { airline: string; number: string; departs: string | null }[] {
  const markup = html && /FlightReservation/i.test(html) ? reservationsIn(html) : []
  if (markup.length)
    return markup
      .filter((r) => r.cancelled)
      .flatMap((r) => r.flights)
      .map((f) => ({ airline: String(f.airline ?? '').toUpperCase(), number: String(Number(f.number)), departs: DAY.test(f.departs ?? '') ? wall(f.departs) : null }))
      .filter((f) => CODE.test(f.airline) && NUMBER.test(f.number))
  if (!cancels({ html, text, subject }, markup)) return []
  const read = new Map(fromText({ html, text, date: sentOf(date), sender }).map((f) => [numberOf(f), f.departs]))
  return flightsNamed({ html, text, subject, date, sender }).map((f) => ({ airline: f.airline, number: f.number, departs: read.get(numberOf(f)) ?? f.day }))
}

export type FlightEvent = { number: string; event: BookingEvent }

export type FlightEventsFor = (numbers: string[], from: number, to: number) => FlightEvent[]

/**
 * The flights a message books or cancels, each with its calendar event if it has one. A flight the mail only mentions
 * by number comes from its event, unless it had already landed when the mail was sent.
 */
export function flightsIn(
  { html, text, subject, date, sender, passes, events: attached }: Read,
  eventsFor: FlightEventsFor = () => [],
  inFull: (made: Flight[]) => Flight[] = (made) => made,
): Flight[] {
  const sent = sentOf(date).getTime()
  const { booked, cancelled } = flightsRead({ html, text, subject, date, sender, passes, events: attached })
  const read: Flight[] = [...booked, ...cancelled.map(calledOffFlight)]
  const numbers = [...new Set([...read.map((f) => `${f.airline}${f.number}`), ...numbersIn({ html, text, subject, sender })])]
  const events = numbers.length ? eventsFor(numbers, sent - BEFORE, sent + AFTER) : []
  const used: Set<FlightEvent> = new Set()
  const linked = read.map((flight) => {
    const matches = events.filter(
      (e) => !used.has(e) && e.number === `${flight.airline}${flight.number}` && sameDay(flight, e.event),
    )
    // The user may have added their own event as well.
    const found = matches.find((e) => e.event.fromGmail) ?? matches[0]
    if (!found) return flight
    used.add(found)
    return { ...flight, event: eventOf(found.event) }
  })
  // An unmatched event for a flight the mail gives is another booking of it.
  const readNumbers = new Set(read.map((f) => `${f.airline}${f.number}`))
  const seenKeys = new Set()
  const fromEvents = events
    .filter((e) => !used.has(e) && !readNumbers.has(e.number) && Date.parse(e.event.end ?? e.event.start) >= sent)
    .flatMap((e) => flightOfEvent(e) ?? [])
    .filter((f) => !seenKeys.has(keyOf(f)) && seenKeys.add(keyOf(f)))
  if (!fromEvents.length) return linked
  const called = new Set(cancelledIn({ html, text, subject, date, sender }).map(numberOf))
  return [...linked, ...inFull(fromEvents).map((f) => (called.has(numberOf(f)) ? calledOffFlight(f) : f))]
}

const calledOffFlight = (flight: Flight): Flight => ({ ...flight, cancelled: true })

/** Whether the event starts on the flight's day, at its airport. */
function sameDay(flight: Flight, event: BookingEvent) {
  const zone = flight.from.code && airports[flight.from.code]?.[3]
  if (zone) return localTimeIn(event.start, zone).slice(0, 10) === flight.departs.slice(0, 10)
  return Math.abs(Date.parse(event.start) - Date.parse(`${flight.departs.slice(0, 10)}T12:00Z`)) <= 1.5 * DAY_MS
}

/** A flight from a Gmail event such as "Flight to Doha (QR 124)" at "Zürich ZRH"; null without a known airport. */
function flightOfEvent({ number, event }: FlightEvent): Flight | null {
  const [, airline, digits] = (number.match(/^([A-Z0-9]{2})(\d+)$/) as RegExpMatchArray)
  const code = event.location.match(/(?:^|\s)([A-Z]{3})$/)?.[1]
  const zone = code && airports[code]?.[3]
  if (!zone || event.allDay) return null
  const languages = languagesOf({ text: event.summary })
  const to = patternsFor('flightTo', languages)
    .map((p) => event.summary.match(p)?.[1])
    .find(Boolean)
  const flight = clean({
    airline,
    number: digits,
    from: { code, name: event.location.replace(/\s*[A-Z]{3}$/, '') },
    to: { name: to },
    departs: localTimeIn(event.start, zone),
  })
  return flight && { ...flight, event: eventOf(event) }
}

const keyOf = (flight: Flight) => `${flight.airline}${flight.number} ${flight.departs.slice(0, 10)}`

function dedupe(flights: Flight[]) {
  const seen = new Map()
  for (const flight of flights) {
    const key = keyOf(flight)
    const earlier = seen.get(key)
    seen.set(key, earlier ? merge(earlier, flight) : flight)
  }
  // Not sorted: local times at different airports don't compare.
  return [...seen.values()]
}

function merge<F extends Found>(primary: F, other: F): F {
  const mergePlace = (preferred = {}, fallback = {}) => ({ ...fallback, ...Object.fromEntries(Object.entries(preferred).filter(([, v]) => v)) })
  return {
    ...other,
    ...Object.fromEntries(Object.entries(primary).filter(([, v]) => v)),
    from: mergePlace(primary.from, other.from),
    to: mergePlace(primary.to, other.to),
    departs: String(primary.departs ?? '').length >= String(other.departs ?? '').length ? primary.departs : other.departs,
  }
}

/** Null when the airline, number or day is unclear. */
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
  const name = short(flight.name, LONGEST) || airlines[airline]
  const minutes = lands && duration(departs, from.code, lands, to.code)
  const reference = short(flight.reference)
  const seat = short(flight.seat)
  return {
    airline,
    number,
    ...(name && { name }),
    from,
    to,
    departs,
    ...(lands && { arrives: lands }),
    ...(minutes && { minutes }),
    ...(/^[A-Z0-9]{5,8}$/.test(reference) && { reference }),
    ...(/^\d{1,3}[A-K]$/.test(seat) && { seat }),
  }
}

function place(value: Found['from'] = {}) {
  const code = String(value.code ?? '')
    .trim()
    .toUpperCase()
  const name = short(value.name, LONGEST)
  const city = AIRPORT.test(code) && airports[code]?.[1]
  return {
    ...(AIRPORT.test(code) && { code }),
    ...(name && name.toUpperCase() !== code && { name }),
    ...(city && { city }),
  }
}

// Anything longer is a misread date.
const LONGEST_FLIGHT = 20 * 60

/** Minutes in the air; null when an airport or time is unknown. */
function duration(departs: string, from: string | undefined, arrives: string, to: string | undefined) {
  const [fromZone, toZone] = [from && airports[from]?.[3], to && airports[to]?.[3]]
  if (!fromZone || !toZone || departs.length < 16 || arrives.length < 16) return null
  const minutes = (instantOf(arrives, toZone) - instantOf(departs, fromZone)) / 60_000
  return minutes > 0 && minutes <= LONGEST_FLIGHT ? minutes : null
}

export function spanned(flight: Flight): Flight {
  if (!flight.minutes || !flight.from.code || !flight.to.code) return flight
  const [timeZone, endTimeZone] = [airports[flight.from.code][3], airports[flight.to.code][3]]
  const start = instantOf(flight.departs, timeZone)
  return { ...flight, span: { start: new Date(start).toISOString(), end: new Date(start + flight.minutes * 60_000).toISOString(), timeZone, endTimeZone } }
}

/** Whether an attached event is the flight's own, as Lufthansa attaches ("Your flight from SFO to FCO"). */
function isEventOf(flight: Flight, event: Attached) {
  const zone = flight.from.code && airports[flight.from.code]?.[3]
  const said = `${event.summary} ${event.description}`
  const names = (code?: string) => Boolean(code) && new RegExp(`(?<![A-Z])${code}(?![A-Z])`).test(said)
  return (
    event.method === 'PUBLISH' &&
    !event.allDay &&
    Boolean(zone) &&
    names(flight.from.code) &&
    names(flight.to.code) &&
    Math.abs(Date.parse(localTimeIn(event.start, zone as string).slice(0, 10)) - Date.parse(flight.departs.slice(0, 10))) <= DAY_MS
  )
}

/** The flight at its own event's times, which beat the text's. */
function timedBy(flight: Flight, events: Attached[]): Flight {
  const event = events.find((e) => isEventOf(flight, e))
  const toZone = flight.to.code && airports[flight.to.code]?.[3]
  if (!event?.end || !toZone) return flight
  const departs = localTimeIn(event.start, airports[flight.from.code as string][3])
  const arrives = localTimeIn(event.end, toZone)
  const minutes = duration(departs, flight.from.code, arrives, flight.to.code)
  const { minutes: _, ...rest } = flight
  return { ...rest, departs, arrives, ...(minutes && { minutes }) }
}

export const attachedFor = (invite: Attached, flights: Flight[]) => flights.some((f) => isEventOf(f, invite))

// --- Markup

const reservationsIn = (html: string): Reservation[] =>
  itemsOf(html, 'FlightReservation').map((item) => ({
    flights: reservation(item),
    cancelled: calledOff(item),
  }))

function reservation(item: Item): Found[] {
  const reference = first(item.reservationNumber) || first(item.reservationId)
  const seat = first(item.airplaneSeat)
  return [item.reservationFor]
    .flat()
    .filter((f) => f && typeof f === 'object')
    .map((flight) => {
      const airline = first(flight.airline) ?? first(flight.provider) ?? {}
      const raw = String(first(flight.flightNumber) ?? '').replace(/\s+/g, '')
      // "LX1902" carries its airline's code.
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
