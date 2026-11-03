import { instantOf as instantIn, wallIn as clockIn } from '../calendar/ical.ts'
import { AFTER, BEFORE, calledOff, callsOff, DAY_MS, eventOf, sentOf, short, valueAfter } from './bookings.ts'
import { airlines, airports, flightsNamed, fromText, linesOf, numbersIn } from './itineraries.ts'
import { first, itemsOf, wall } from '../mail/markup.ts'
import { fromPass } from './passes.ts'
import { languagesOf, patternsFor, wordsFor } from '../mail/languages.ts'

/*
 * Reads the flights a message books, for display in a card like Gmail's. Sources are the schema.org markup airlines and
 * agencies embed in HTML (FlightReservation, as JSON-LD or microdata), the attached Wallet boarding passes (passes.ts),
 * and the text, read the same way whoever sent it (itineraries.ts). A flight counts only with an airline, number and
 * departure day, so other mail never yields one; airports, times, booking code and seat are added when clear.
 *
 * Times are the airport's local clock as airlines give them: '2026-04-03T10:40', or '2026-04-03' when only the day is
 * known. A UTC offset in the markup is dropped, since the clock reading is already the airport's.
 */

// An airline's IATA code (two letters, or a letter and a digit) and a flight number of up to four digits.
const CODE = /^(?:[A-Z]{2}|[A-Z]\d|\d[A-Z])$/
const NUMBER = /^\d{1,4}$/
const AIRPORT = /^[A-Z]{3}$/
const DAY = /^\d{4}-\d{2}-\d{2}/
const LONGEST = 80

export type Flight = import('../api/mail.js').Flight
export type Mail = import('./bookings.ts').Mail
export type BookingEvent = import('./bookings.ts').BookingEvent
/** A flight as read from markup, a pass or the text, before validation; values are as the sender wrote them. */
export type Found = { airline?: any; number?: any; name?: any; from?: { code?: any; name?: any }; to?: { code?: any; name?: any }; departs?: any; arrives?: any; reference?: any; seat?: any }

/** An event a mail carries, as invite.readInvite reads it. */
export type Attached = { method: string; summary: string; description: string; start: string; end: string | null; allDay: boolean }

type Read = Pick<Mail, 'html' | 'text' | 'subject' | 'date' | 'sender'> & { passes?: any[]; events?: Attached[] }

/**
 * The flights the mail books, including those on attached Wallet passes (their pass.json in `passes`), and those it
 * cancels (`cancelled`). Markup and passes take priority as the sender states them outright; the text fills in what
 * they leave out (see itineraries.ts), and a flight's own event among those the mail carries (`events`) gives its
 * times. Cancellation comes from the markup, or when there is none from the subject (see callsOff).
 */
export function flightsRead({ html, text, subject, date, sender, passes = [], events = [] }: Read): { booked: Flight[]; cancelled: Flight[] } {
  const markup = html && /FlightReservation/i.test(html) ? reservationsIn(html) : []
  const fromPasses = passes.flatMap((pass) => fromPass(pass, date ?? Date.now()))
  const read = fromText({ html, text, date: sentOf(date), sender })
  // What the markup states outright wins over what the text seems to say about the same flight.
  const markedKeys = new Set([...markup.flatMap((r) => r.flights), ...fromPasses].map(numberOf))
  const unmarked = read.filter((r) => !markedKeys.has(numberOf(r)))
  const finished = (found: Found[]) => withReference(dedupe(found.map(clean).filter((f) => f !== null)), { html, text }).map((flight) => timedBy(flight, events))
  const filled = (marked: Found[]) => marked.map((m) => filledFrom(m, read))
  const cancelledMarkup = markup.filter((r) => r.cancelled).flatMap((r) => r.flights)
  if (cancels({ html, text, subject }, markup)) return { booked: [], cancelled: finished([...filled(cancelledMarkup), ...unmarked]) }
  const bookedMarkup = markup.filter((r) => !r.cancelled).flatMap((r) => r.flights)
  return { booked: finished([...filled([...bookedMarkup, ...fromPasses]), ...unmarked]), cancelled: finished(filled(cancelledMarkup)) }
}

/** The flights the mail books; [] when none (see flightsRead). */
export const flightsOf = (mail: Read) => flightsRead(mail).booked

/** The flights the mail cancels; [] when none (see flightsRead). */
export const cancelledFlightsIn = (mail: Read) => flightsRead(mail).cancelled

const numberOf = (f: Found) => `${String(f.airline).toUpperCase()}${Number(f.number)}`

/** A flight from markup or a pass with the time the text gives it, where they give only its day (SWISS's boarding passes do, and a pass's barcode). */
function filledFrom(marked: Found, read: Found[]) {
  const textFlight = String(marked.departs ?? '').length < 16 && read.find((r) => numberOf(r) === numberOf(marked) && String(r.departs).startsWith(marked.departs ?? ''))
  return textFlight ? merge(marked, textFlight) : marked
}

/** The flights, each with the mail's booking code where it gives none of its own. */
function withReference(flights: Flight[], mail: Pick<Mail, 'html' | 'text'>) {
  const reference = flights.some((f) => !f.reference) && referenceIn(mail)
  return reference ? flights.map((f) => (f.reference ? f : { ...f, reference })) : flights
}

// A booking code (PNR) as airlines write it: "ZNOJIX", "XYRPKO".
const PNR = /^(?=[A-Z0-9]*[A-Z])[A-Z0-9]{5,8}(?![\p{L}\p{N}])/u

/** The booking code in the mail's text following a label that marks it, e.g. "Booking code: XYRPKO"; '' when none. */
export function referenceIn({ html, text }: Pick<Mail, 'html' | 'text'>): string {
  const lines = linesOf(html, text)
  const languages = languagesOf({ html, text: lines.join('\n') })
  const labels = new RegExp(`${wordsFor('airlineReference', languages).source}|${wordsFor('reference', languages).source}`, 'imu')
  return valueAfter(lines, labels, PNR).match(PNR)?.[0] ?? ''
}

type Reservation = { flights: Found[]; cancelled: boolean }

/** Whether the mail cancels its flights (see callsOff). */
const cancels = ({ html, text, subject }: Pick<Mail, 'html' | 'text' | 'subject'>, markup: Reservation[]) =>
  callsOff(markup.map((r) => r.cancelled), subject, languagesOf({ html, text, subject }))

/**
 * The flights the mail cancels as { airline, number, departs }, with `departs` the day or time when the mail gives it,
 * else null; [] when it cancels none.
 */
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
 * The flights a message books and cancels (`cancelled`), each with its calendar event (`event`) when one exists, since
 * Gmail adds them there. `eventsFor(numbers, from, to)` returns the events of flights by number starting between `from`
 * and `to` (see calendars.flightEvents). A flight the mail names only by number, which Gmail understood, is taken from
 * its event, which gives little more than where it leaves from and when; `inFull` fills those in where it can (see
 * flightChanges.inFull).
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
    // When the user added an event as well, prefer the one Gmail made.
    const found = matches.find((e) => e.event.fromGmail) ?? matches[0]
    if (!found) return flight
    used.add(found)
    return { ...flight, event: eventOf(found.event) }
  })
  // Numbers the mail already covers keep the mail's flights (an event on another day belongs to another booking), and
  // duplicate Gmail events for one flight collapse into one.
  const readNumbers = new Set(read.map((f) => `${f.airline}${f.number}`))
  const seenKeys = new Set()
  const fromEvents = events
    .filter((e) => !used.has(e) && !readNumbers.has(e.number))
    .flatMap((e) => flightOfEvent(e) ?? [])
    .filter((f) => !seenKeys.has(keyOf(f)) && seenKeys.add(keyOf(f)))
  if (!fromEvents.length) return linked
  const called = new Set(cancelledIn({ html, text, subject, date, sender }).map(numberOf))
  return [...linked, ...inFull(fromEvents).map((f) => (called.has(numberOf(f)) ? calledOffFlight(f) : f))]
}

const calledOffFlight = (flight: Flight): Flight => ({ ...flight, cancelled: true })

/** Whether the flight leaves on the day its event starts, by the clock at its airport when that is known. */
function sameDay(flight: Flight, event: BookingEvent) {
  const zone = flight.from.code && airports[flight.from.code]?.[3]
  if (zone) return wallIn(event.start, zone).slice(0, 10) === flight.departs.slice(0, 10)
  return Math.abs(Date.parse(event.start) - Date.parse(`${flight.departs.slice(0, 10)}T12:00Z`)) <= 1.5 * DAY_MS
}

/**
 * A flight from a Gmail event such as "Flight to Doha (QR 124)" at location "Zürich ZRH", with the start time read on
 * that airport's clock. Null when the departure airport isn't known, since its clock is then unknown.
 */
function flightOfEvent({ number, event }: FlightEvent): Flight | null {
  const [, airline, digits] = (number.match(/^([A-Z0-9]{2})(\d+)$/) as RegExpMatchArray)
  const code = event.location.match(/(?:^|\s)([A-Z]{3})$/)?.[1]
  const zone = code && airports[code]?.[3]
  if (!zone || event.allDay) return null
  const languages = languagesOf({ text: event.summary })
  // Known title words supply the destination when the event has no code for it.
  const to = patternsFor('flightTo', languages)
    .map((p) => event.summary.match(p)?.[1])
    .find(Boolean)
  const flight = clean({
    airline,
    number: digits,
    from: { code, name: event.location.replace(/\s*[A-Z]{3}$/, '') },
    to: { name: to },
    departs: wallIn(event.start, zone),
  })
  return flight && { ...flight, event: eventOf(event) }
}

/** An instant as the local clock time in the known zone `zone`, '2026-04-03T10:40'. */
function wallIn(instant: string, zone: string) {
  const compact = (clockIn(instant, zone) as string)
  return `${compact.slice(0, 4)}-${compact.slice(4, 6)}-${compact.slice(6, 8)}T${compact.slice(9, 11)}:${compact.slice(11, 13)}`
}

/** A key (airline, number and day) for detecting the same flight stated twice. */
export const keyOf = (flight: Flight) => `${flight.airline}${flight.number} ${flight.departs.slice(0, 10)}`

function dedupe(flights: Flight[]) {
  const seen = new Map()
  for (const flight of flights) {
    const key = keyOf(flight)
    const earlier = seen.get(key)
    // The same flight stated twice keeps what either says.
    seen.set(key, earlier ? merge(earlier, flight) : flight)
  }
  // Keeps the mail's order, because times at different airports' clocks don't sort.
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

/** Validates and normalizes a found flight; null when the airline, number or day is unclear. */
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

/** An airport as a flight names it, with the city it serves when its code is known (used in a card's title). */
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

// Maximum plausible flight length in minutes; dates and times across airports' clocks are easily misread.
const LONGEST_FLIGHT = 20 * 60

/** The flight's duration in minutes, from the local clocks at the departure and arrival airports; null when a zone or time is unknown. */
function duration(departs: string, from: string | undefined, arrives: string, to: string | undefined) {
  const [fromZone, toZone] = [from && airports[from]?.[3], to && airports[to]?.[3]]
  if (!fromZone || !toZone || departs.length < 16 || arrives.length < 16) return null
  const minutes = (instantOf(arrives, toZone) - instantOf(departs, fromZone)) / 60_000
  return minutes > 0 && minutes <= LONGEST_FLIGHT ? minutes : null
}

/** The instant (ms) of a local clock time in the zone `zone`. */
const instantOf = (at: string, zone: string) => instantIn(Date.parse(`${at}Z`), zone)

/** The flight with its times as instants and its airports' zones (`span`), when both are known. */
export function spanned(flight: Flight): Flight {
  if (!flight.minutes || !flight.from.code || !flight.to.code) return flight
  const [timeZone, endTimeZone] = [airports[flight.from.code][3], airports[flight.to.code][3]]
  const start = instantOf(flight.departs, timeZone)
  return { ...flight, span: { start: new Date(start).toISOString(), end: new Date(start + flight.minutes * 60_000).toISOString(), timeZone, endTimeZone } }
}

/**
 * Whether `event`, which the mail carries, is `flight`'s own, as the Lufthansa Group attaches one for each flight ("Your
 * flight from SFO to FCO"): published rather than asked, naming both its airports, and leaving within a day of it.
 */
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
    Math.abs(Date.parse(wallIn(event.start, zone as string).slice(0, 10)) - Date.parse(flight.departs.slice(0, 10))) <= DAY_MS
  )
}

/** The flight at the times its own event gives, which are exact where the text may be misread. */
function timedBy(flight: Flight, events: Attached[]): Flight {
  const event = events.find((e) => isEventOf(flight, e))
  const toZone = flight.to.code && airports[flight.to.code]?.[3]
  if (!event?.end || !toZone) return flight
  const departs = wallIn(event.start, airports[flight.from.code as string][3])
  const arrives = wallIn(event.end, toZone)
  const minutes = duration(departs, flight.from.code, arrives, flight.to.code)
  const { minutes: _, ...rest } = flight
  return { ...rest, departs, arrives, ...(minutes && { minutes }) }
}

/** Whether an invitation is a flight's own event, which the flight's card shows. */
export const attachedFor = (invite: Attached, flights: Flight[]) => flights.some((f) => isEventOf(f, invite))

// --- Markup

/** The FlightReservations in `html` (JSON-LD or microdata): each one's flights and whether it is cancelled. */
const reservationsIn = (html: string): Reservation[] =>
  itemsOf(html, 'FlightReservation').map((item) => ({
    flights: reservation(item),
    cancelled: calledOff(item),
  }))

/** A FlightReservation's flights: the one it is for, or each when it covers several. */
function reservation(item: import('../mail/markup.ts').Item): Found[] {
  const reference = first(item.reservationNumber) || first(item.reservationId)
  const seat = first(item.airplaneSeat)
  return [item.reservationFor]
    .flat()
    .filter((f) => f && typeof f === 'object')
    .map((flight) => {
      const airline = first(flight.airline) ?? first(flight.provider) ?? {}
      const raw = String(first(flight.flightNumber) ?? '').replace(/\s+/g, '')
      // A number may be prefixed with its airline's code, as in "LX1902".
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
