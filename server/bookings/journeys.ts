import { A_REFERENCE, plain, sameName, short, startsAt, type BookingEvent } from './bookings.ts'
import { first, wall, type Item } from '../text/markup.ts'
import { zoneOfPlace } from './itineraries.ts'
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
  const arrives = leg.arrives && wall(leg.arrives)
  const hours = arrives && arrives.length > 10 && (Date.parse(`${arrives}Z`) - Date.parse(`${departs}Z`)) / 3_600_000
  const operator = short(leg.operator, 60)
  const coach = short(leg.coach, 8)
  const seat = short(leg.seat, 12)
  const reference = short(leg.reference)
  return {
    ...(line && { line }),
    ...(operator && { operator }),
    from,
    to,
    departs,
    ...(hours > 0 && hours <= LONGEST_HOURS && { arrives }),
    ...(coach && { coach }),
    ...(seat && { seat }),
    ...(reference && A_REFERENCE.test(reference) && { reference }),
  }
}

function stop(value: Found['from'] = {}) {
  const name = short(value.name, 60)
  const platform = short(value.platform, 8)
  if (!name || !/\p{L}{2}/u.test(name)) return null
  const timeZone = zoneOfPlace(name)
  return { name, ...(platform && { platform }), ...(timeZone && { timeZone }) }
}

/** Whether an event whose title names the stop `name` belongs to this journey: it goes there and starts when it leaves. */
export const matchesJourney = (journey: Journey, name: string, event: BookingEvent) => sameName(journey.to.name, name) && startsAt(journey.departs, event)
