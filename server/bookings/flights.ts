import { instantOf, localTimeIn } from '../text/zones.ts'
import { AFTER, bookingsIn, calledOff, callsOff, chosenOf, completedBy, eventOf, itemsIn, sentOf, short, valueAfter, withCancelled, type BookingEvent, type Mail } from './bookings.ts'
import { airportNamed, flightsNamed, fromText, numbersIn, zoneNamed } from './itineraries.ts'
import { AIRLINE, airlines, airports, airportZone } from './airports.ts'
import { DAY_MS, MINUTE_MS } from '../text/dates.ts'
import { BEFORE } from '../text/maildates.ts'
import { linesOf } from './text.ts'
import { first, itemName, referenceOf, wall, type Item } from '../text/markup.ts'
import { fromPass } from './passes.ts'
import { languagesOf, patternsFor, wordsFor } from '../text/languages.ts'
import { flightCode, type Flight } from '../api/bookings.ts'

const CODE = new RegExp(`^(?:${AIRLINE})$`)
const NUMBER = /^\d{1,4}$/
const AIRPORT = /^[A-Z]{3}$/
const SEAT = /^\d{1,3}[A-L]$/
const DAY = /^\d{4}-\d{2}-\d{2}/
const LONGEST_NAME = 80

export type Found = { airline?: any; number?: any; name?: any; from?: { code?: any; name?: any }; to?: { code?: any; name?: any }; departs?: any; arrives?: any; reference?: any; seat?: any }

export type Attached = { method: string; summary: string; description: string; start: string; end: string | null; allDay: boolean }

type Read = Pick<Mail, 'html' | 'text' | 'subject' | 'date' | 'sender'> & { passes?: any[]; events?: Attached[] }

export function flightsRead({ passes = [], events = [], ...mail }: Read): { booked: Flight[]; cancelled: Flight[] } {
  const { booked, cancelled } = bookingsIn<Found, Flight>(mail, {
    type: 'FlightReservation',
    marked: reservation,
    fromText: (_lines, _languages, sent) => fromText({ ...mail, date: sent }),
    clean,
    fill: filledFrom,
  })
  const fromPasses = passes.flatMap((pass) => fromPass(pass, mail.date ?? Date.now())).flatMap((found) => clean(found) ?? [])
  const finished = (flights: Flight[]) => withSeat(withReference(dedupe(flights), mail), mail).map((flight) => timedBy(flight, events))
  return { booked: finished([...fromPasses, ...booked]), cancelled: finished(cancelled) }
}

export const flightsOf = (mail: Read) => flightsRead(mail).booked

const numberOf = (f: Found) => flightCode({ airline: String(f.airline).toUpperCase(), number: String(Number(f.number)) })

function filledFrom(marked: Found, read: Found[]) {
  const textFlight = String(marked.departs ?? '').length < 16 && read.find((r) => numberOf(r) === numberOf(marked) && String(r.departs).startsWith(marked.departs ?? ''))
  return textFlight ? merge(marked, textFlight) : marked
}

function withSeat(flights: Flight[], mail: Pick<Mail, 'html' | 'text'>) {
  const [only] = flights
  const seat = flights.length === 1 && !only.seat && seatIn(mail)
  return seat ? [{ ...only, seat }] : flights
}

function seatIn({ html, text }: Pick<Mail, 'html' | 'text'>): string {
  const lines = linesOf(html, text)
  const labeled = wordsFor('seat', languagesOf({ html, text: lines.join('\n') }))
  const seats = lines.map((line, i) => `${line}\n${lines[i + 1] ?? ''}`.match(labeled)).filter((m) => m?.index === 0)
  return seats.map((m) => m?.[1] ?? '').find((seat) => SEAT.test(seat)) ?? ''
}

function withReference(flights: Flight[], mail: Pick<Mail, 'html' | 'text'>) {
  const reference = flights.some((f) => !f.reference) && referenceIn(mail)
  return reference ? flights.map((f) => (f.reference ? f : { ...f, reference })) : flights
}

const PNR = /^(?=[A-Z0-9]*[A-Z])[A-Z0-9]{5,8}(?![\p{L}\p{N}])/u

export function referenceIn({ html, text }: Pick<Mail, 'html' | 'text'>): string {
  const lines = linesOf(html, text)
  const languages = languagesOf({ html, text: lines.join('\n') })
  const labels = new RegExp(`${wordsFor('airlineReference', languages).source}|${wordsFor('reference', languages).source}`, 'imu')
  return valueAfter(lines, labels, PNR).match(PNR)?.[0] ?? ''
}

export function cancelledIn({ html, text, subject, date, sender }: Mail): { airline: string; number: string; departs: string | null }[] {
  const items = itemsIn(html, 'FlightReservation')
  if (items.length)
    return items
      .filter(calledOff)
      .flatMap(reservation)
      .map((f) => ({ airline: String(f.airline ?? '').toUpperCase(), number: String(Number(f.number)), departs: DAY.test(f.departs ?? '') ? wall(f.departs) : null }))
      .filter((f) => CODE.test(f.airline) && NUMBER.test(f.number))
  if (!callsOff([], subject, languagesOf({ html, text, subject }))) return []
  const read = new Map(fromText({ html, text, date: sentOf(date), sender }).map((f) => [numberOf(f), f.departs]))
  return flightsNamed({ html, text, subject, date, sender }).map((f) => ({ airline: f.airline, number: f.number, departs: read.get(numberOf(f)) ?? f.day }))
}

export type FlightEvent = { number: string; event: BookingEvent }

export type FlightsWanted = { numbers: string[]; reference: string | null }

export type FlightEventsFor = (wanted: FlightsWanted, from: number, to: number) => FlightEvent[]

export function flightsIn(mail: Read, eventsFor: FlightEventsFor, inFull: (made: Flight[]) => Flight[] = (made) => made): Flight[] {
  const sent = sentOf(mail.date).getTime()
  const read: Flight[] = withCancelled(flightsRead(mail))
  const wanted = wantedBy(mail, read)
  const events = wanted ? eventsFor(wanted, sent - BEFORE, sent + AFTER) : []
  const used: Set<FlightEvent> = new Set()
  const linked = read.map((flight) => {
    const found = chosenOf(events.filter((e) => !used.has(e) && e.number === flightCode(flight) && departsOnDayOf(flight, e.event.start)))
    if (!found) return flight
    used.add(found)
    return withEvent(flight, found.event)
  })
  const readNumbers = new Set(read.map(flightCode))
  const seenKeys = new Set()
  const fromEvents = events
    .filter((e) => !used.has(e) && !readNumbers.has(e.number) && Date.parse(e.event.end ?? e.event.start) >= sent)
    .flatMap((e) => flightOfEvent(e.event) ?? [])
    .filter((f) => !seenKeys.has(keyOf(f)) && seenKeys.add(keyOf(f)))
  if (!fromEvents.length) return linked
  const called = new Set(cancelledIn(mail).map(numberOf))
  return [...linked, ...inFull(fromEvents).map((f) => (called.has(numberOf(f)) ? { ...f, cancelled: true as const } : f))]
}

function wantedBy(mail: Read, read: Flight[]): FlightsWanted | null {
  const numbers = [...new Set([...read.map(flightCode), ...numbersIn(mail)])]
  if (numbers.length) return { numbers, reference: null }
  const reference = referenceIn(mail)
  return reference ? { numbers, reference } : null
}

export function titledFlight(summary: string | null | undefined) {
  const match = String(summary ?? '').match(/\(([A-Z0-9]{2}) ?0*(\d{1,4})\)\s*$/)
  return match ? { airline: match[1], number: match[2] } : null
}

function departsOnDayOf(flight: Flight, start: string) {
  const zone = airportZone(flight.from.code)
  const day = flight.departs.slice(0, 10)
  if (zone) return localTimeIn(start, zone).slice(0, 10) === day
  return Math.abs(Date.parse(start) - Date.parse(`${day}T12:00Z`)) <= DAY_MS
}

function flightOfEvent(event: BookingEvent): Flight | null {
  const [, name, code] = event.location.match(/^(.*?)\s*(?<!\S)([A-Z]{3})$/) ?? []
  const zone = airportZone(code)
  const titled = titledFlight(event.summary)
  if (!zone || !titled || event.allDay) return null
  const to = patternsFor('flightTo', languagesOf({ text: event.summary }))
    .map((p) => event.summary.match(p)?.[1])
    .find(Boolean)
  const toCode = to && airportNamed(to)
  const toZone = airportZone(toCode) ?? (to && zoneNamed(to))
  const minutes = minutesOf(event)
  const arrives = toZone && minutes && localTimeIn(event.end as string, toZone)
  const flight = clean({ ...titled, from: { code, name }, to: { code: toCode, name: to }, departs: localTimeIn(event.start, zone), arrives })
  return flight && { ...flight, ...(flight.arrives && { minutes }), event: eventOf(event) }
}

const minutesOf = (event: Pick<BookingEvent, 'start' | 'end'>) => {
  const minutes = event.end ? (Date.parse(event.end) - Date.parse(event.start)) / MINUTE_MS : 0
  return minutes > 0 && minutes <= LONGEST_FLIGHT_MINUTES ? minutes : 0
}

function withEvent(flight: Flight, event: BookingEvent): Flight {
  const booked = flightOfEvent(event)
  const placed = booked ? completedBy(flight, { ...flight, from: booked.from, to: booked.to }) : flight
  return { ...placed, event: eventOf(event) }
}

export function landedByEvent(flight: Flight): Flight {
  const minutes = flight.event ? minutesOf(flight.event) : 0
  const [fromZone, toZone] = [airportZone(flight.from.code), airportZone(flight.to.code)]
  if (flight.arrives || !minutes || !fromZone || !toZone || flight.departs.length < 16) return flight
  return { ...flight, arrives: localTimeIn(instantOf(flight.departs, fromZone) + minutes * MINUTE_MS, toZone), minutes }
}

const keyOf = (flight: Flight) => `${flightCode(flight)} ${flight.departs.slice(0, 10)}`

function dedupe(flights: Flight[]) {
  const seen = new Map()
  for (const flight of flights) {
    const key = keyOf(flight)
    const earlier = seen.get(key)
    seen.set(key, earlier ? merge(earlier, flight) : flight)
  }
  return [...seen.values()]
}

const merge = <F extends Found>(primary: F, other: F): F => ({
  ...completedBy(primary, other),
  departs: String(primary.departs ?? '').length >= String(other.departs ?? '').length ? primary.departs : other.departs,
})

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
  const name = airlineName(airline, short(flight.name, LONGEST_NAME))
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
    ...(SEAT.test(seat) && { seat }),
  }
}

function airlineName(code: string, said: string) {
  const known = airlines[code]
  return said && said.toUpperCase() !== known?.toUpperCase() ? said : known
}

function place(value: Found['from'] = {}) {
  const code = String(value.code ?? '')
    .trim()
    .toUpperCase()
  const name = short(value.name, LONGEST_NAME)
  const city = AIRPORT.test(code) && airports[code]?.[1]
  return {
    ...(AIRPORT.test(code) && { code }),
    ...(name && name.toUpperCase() !== code && { name }),
    ...(city && { city }),
  }
}

const LONGEST_FLIGHT_MINUTES = 20 * 60

function duration(departs: string, from: string | undefined, arrives: string, to: string | undefined) {
  const [fromZone, toZone] = [airportZone(from), airportZone(to)]
  if (!fromZone || !toZone || departs.length < 16 || arrives.length < 16) return null
  const minutes = (instantOf(arrives, toZone) - instantOf(departs, fromZone)) / MINUTE_MS
  return minutes > 0 && minutes <= LONGEST_FLIGHT_MINUTES ? minutes : null
}

export function spanned(flight: Flight): Flight {
  if (!flight.minutes || !flight.from.code || !flight.to.code) return flight
  const [timeZone, endTimeZone] = [airports[flight.from.code][3], airports[flight.to.code][3]]
  const start = instantOf(flight.departs, timeZone)
  return { ...flight, span: { start: new Date(start).toISOString(), end: new Date(start + flight.minutes * MINUTE_MS).toISOString(), timeZone, endTimeZone } }
}

function isEventOf(flight: Flight, event: Attached) {
  const said = `${event.summary} ${event.description}`
  const names = (code?: string) => Boolean(code) && new RegExp(`(?<![A-Z])${code}(?![A-Z])`).test(said)
  return (
    event.method === 'PUBLISH' &&
    !event.allDay &&
    Boolean(airportZone(flight.from.code)) &&
    names(flight.from.code) &&
    names(flight.to.code) &&
    departsOnDayOf(flight, event.start)
  )
}

function timedBy(flight: Flight, events: Attached[]): Flight {
  const event = events.find((e) => isEventOf(flight, e))
  const toZone = airportZone(flight.to.code)
  if (!event?.end || !toZone) return flight
  const departs = localTimeIn(event.start, airportZone(flight.from.code) as string)
  const arrives = localTimeIn(event.end, toZone)
  const minutes = duration(departs, flight.from.code, arrives, flight.to.code)
  const { minutes: _, ...rest } = flight
  return { ...rest, departs, arrives, ...(minutes && { minutes }) }
}

export const attachedFor = (invite: Attached, flights: Flight[]) => flights.some((f) => isEventOf(f, invite))


function reservation(item: Item): Found[] {
  const reference = referenceOf(item)
  const seat = first(item.airplaneSeat)
  return [item.reservationFor]
    .flat()
    .filter((f) => f && typeof f === 'object')
    .map((flight) => {
      const airline = first(flight.airline) ?? first(flight.provider) ?? {}
      const raw = String(first(flight.flightNumber) ?? '').replace(/\s+/g, '')
      const [, prefix, number] = raw.toUpperCase().match(new RegExp(`^(${AIRLINE})?(\\d{1,4})$`)) ?? []
      const code = (typeof airline === 'object' && first(airline.iataCode)) || prefix
      return {
        airline: code,
        number,
        name: itemName(airline),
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
