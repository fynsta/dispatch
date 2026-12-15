import { A_REFERENCE, plain, sameName, short, startsAt, type BookingEvent } from './bookings.ts'
import { first, itemName, referenceOf, wall, type Item } from '../text/markup.ts'
import { placesOf, type Guess } from './places.ts'
import { instantOf } from '../text/zones.ts'
import type { Journey } from '../api/bookings.ts'
import { HOUR_MS } from '../text/dates.ts'

const LONGEST_JOURNEY_HOURS = 30

export type Found = { line?: any; operator?: any; from?: { name?: any; platform?: any }; to?: { name?: any; platform?: any }; departs?: any; arrives?: any; coach?: any; seat?: any; reference?: any }

export type Trip = { number: string; name?: string; company: string; departure: string; arrival: string }

export function reservation(item: Item, trip: Trip): Found {
  const made = first(item.reservationFor) ?? {}
  const seat = first(first(item.reservedTicket)?.ticketedSeat) ?? {}
  const number = String(first(made[trip.number]) ?? '').trim()
  const name = trip.name ? String(first(made[trip.name]) ?? '').trim() : ''
  const company = first(made.provider) ?? first(made[trip.company])
  return {
    line: /\p{L}/u.test(number) || !name ? number : `${name} ${number}`,
    operator: itemName(company),
    from: { name: itemName(first(made[trip.departure])), platform: first(made.departurePlatform) },
    to: { name: itemName(first(made[trip.arrival])), platform: first(made.arrivalPlatform) },
    departs: first(made.departureTime),
    arrives: first(made.arrivalTime),
    coach: String(first(seat.seatSection) ?? '').match(/\d+[A-Z]?/i)?.[0],
    seat: first(seat.seatNumber),
    reference: referenceOf(item),
  }
}

export function clean(leg: Found, needsLine: boolean): Journey | null {
  const from = stop(leg.from)
  const to = stop(leg.to)
  const departs = leg.departs && wall(leg.departs)
  const line = short(leg.line, 40)
  if (!from || !to || plain(from.name) === plain(to.name) || !departs || departs.length < 16) return null
  if (needsLine && !line) return null
  const [fromAt, toAt] = placesOf(from.name, to.name)
  const arrives = leg.arrives && wall(leg.arrives)
  const hours = arrives && arrives.length > 10 && (instantOf(arrives, toAt.timeZone ?? 'UTC') - instantOf(departs, fromAt.timeZone ?? 'UTC')) / HOUR_MS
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
    ...(hours > 0 && hours <= LONGEST_JOURNEY_HOURS && { arrives }),
    ...(coach && { coach }),
    ...(seat && { seat }),
    ...(reference && A_REFERENCE.test(reference) && { reference }),
  }
}

export const connected = ({ booked, cancelled }: { booked: Journey[]; cancelled: Journey[] }) => ({ booked: clockedAlong(booked), cancelled: clockedAlong(cancelled) })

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

const where = ({ city, country, timeZone }: Partial<Guess>) => ({ ...(city && { city }), ...(country && { country }), ...(timeZone && { timeZone }) })

export const matchesJourney = (journey: Journey, name: string, event: BookingEvent) => sameName(journey.to.name, name) && startsAt(journey.departs, event)
