import { A_REFERENCE, plain, sameName, short, startsAt, type BookingEvent } from './bookings.ts'
import { first, wall, type Item } from '../text/markup.ts'
import { placesOf, type Guess } from './places.ts'
import { instantOf } from '../text/zones.ts'
import type { Journey } from '../api/mail.js'

/* What a train journey (trains.ts) and a bus journey (buses.ts) share, whose schema.org trips name alike parts differently. */

// Maximum journey length in hours; a misread date could otherwise make a week-long one.
const LONGEST_HOURS = 30

/** A journey as read from markup or text, before validation. */
export type Found = { line?: any; operator?: any; from?: { name?: any; platform?: any }; to?: { name?: any; platform?: any }; departs?: any; arrives?: any; coach?: any; seat?: any; reference?: any }

/** How a schema.org trip names a journey's parts: TrainTrip's trainNumber and departureStation, BusTrip's busNumber and departureBusStop. */
export type Trip = { number: string; name?: string; company: string; departure: string; arrival: string }

/** A reservation's journey as `trip` names its parts. A number may already hold the line's kind ("ICE 599"), or `name` holds it. */
export function reservation(item: Item, trip: Trip): Found {
  const made = first(item.reservationFor) ?? {}
  const seat = first(first(item.reservedTicket)?.ticketedSeat) ?? {}
  const number = String(first(made[trip.number]) ?? '').trim()
  const name = trip.name ? String(first(made[trip.name]) ?? '').trim() : ''
  const company = first(made.provider) ?? first(made[trip.company])
  const nameOf = (place: any) => (place && typeof place === 'object' ? first(place.name) : place)
  return {
    line: /\p{L}/u.test(number) || !name ? number : `${name} ${number}`,
    operator: company && typeof company === 'object' ? first(company.name) : company,
    from: { name: nameOf(first(made[trip.departure])), platform: first(made.departurePlatform) },
    to: { name: nameOf(first(made[trip.arrival])), platform: first(made.arrivalPlatform) },
    departs: first(made.departureTime),
    arrives: first(made.arrivalTime),
    coach: String(first(seat.seatSection) ?? '').match(/\d+[A-Z]?/i)?.[0],
    seat: first(seat.seatNumber),
    reference: first(item.reservationNumber) || first(item.reservationId),
  }
}

/** Validates and normalizes a found journey; null when the stops or departure time are unclear, or `needsLine` and it names none. */
export function clean(leg: Found, needsLine: boolean): Journey | null {
  const from = stop(leg.from)
  const to = stop(leg.to)
  const departs = leg.departs && wall(leg.departs)
  const line = short(leg.line, 40)
  if (!from || !to || plain(from.name) === plain(to.name) || !departs || departs.length < 16) return null
  if (needsLine && !line) return null
  const [fromAt, toAt] = placesOf(from.name, to.name)
  const arrives = leg.arrives && wall(leg.arrives)
  const hours = arrives && arrives.length > 10 && (instantOf(arrives, toAt.timeZone ?? 'UTC') - instantOf(departs, fromAt.timeZone ?? 'UTC')) / 3_600_000
  const operator = short(leg.operator, 60)
  const coach = short(leg.coach, 8)
  const seat = short(leg.seat, 12)
  const reference = short(leg.reference)
  return {
    ...(line && { line }),
    ...(operator && { operator }),
    from: { ...from, ...where(fromAt) },
    to: { ...to, ...where(toAt) },
    departs,
    ...(hours > 0 && hours <= LONGEST_HOURS && { arrives }),
    ...(coach && { coach }),
    ...(seat && { seat }),
    ...(reference && A_REFERENCE.test(reference) && { reference }),
  }
}

/** The journeys a mail books and cancels, each leg that found no clock given that of a leg it connects to (see clockedAlong). */
export const connected = ({ booked, cancelled }: { booked: Journey[]; cancelled: Journey[] }) => ({ booked: clockedAlong(booked), cancelled: clockedAlong(cancelled) })

/** The legs, each that found no clock given that of a station it shares with another leg; clean gives a leg's ends one clock or none. */
function clockedAlong(legs: Journey[]): Journey[] {
  const zoneAt = new Map(legs.flatMap((l) => [l.from, l.to]).flatMap((s) => (s.timeZone ? [[plain(s.name), s.timeZone] as const] : [])))
  const clocked = legs.map((l) => {
    const timeZone = !l.from.timeZone && (zoneAt.get(plain(l.from.name)) ?? zoneAt.get(plain(l.to.name)))
    return timeZone ? { ...l, from: { ...l.from, timeZone }, to: { ...l.to, timeZone } } : l
  })
  return clocked.some((l, k) => l !== legs[k]) ? clockedAlong(clocked) : clocked
}

function stop(value: Found['from'] = {}) {
  const name = short(value.name, 60)
  const platform = short(value.platform, 8)
  return name && /\p{L}{2}/u.test(name) ? { name, ...(platform && { platform }) } : null
}

/** A stop's city, country and clock, as far as placesOf knows them. */
const where = ({ city, country, timeZone }: Partial<Guess>) => ({ ...(city && { city }), ...(country && { country }), ...(timeZone && { timeZone }) })

/** Whether an event whose title names the stop `name` belongs to this journey: it goes there and starts when it leaves. */
export const matchesJourney = (journey: Journey, name: string, event: BookingEvent) => sameName(journey.to.name, name) && startsAt(journey.departs, event)
