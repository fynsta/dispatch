import { between } from '../calendar/calendars.ts'
import { msOf } from '../text/dates.ts'
import { languagesOf, patternsFor } from '../text/languages.ts'
import { sameName } from './bookings.ts'
import { matchesStay } from './hotels.ts'
import type { Occurrence } from '../api/calendar.js'
import { event } from '../calendar/reading.ts'

/*
 * Finds the events Gmail adds for bookings by their titles ("Flight to Doha (QR 124)", "Stay at Pinecrest Inn").
 */

export type Title = string | null | undefined

// Hidden calendars count too, as Gmail's events may sit in one.
const starting = (from: number, to: number) =>
  between(from, to + 1, { hidden: true }).filter((o) => o.status !== 'cancelled' && msOf(o.start) >= from && msOf(o.start) <= to)

const bookingEvent = (found: Occurrence) => ({ ...found, fromGmail: Boolean(event(found.id)?.fromGmail) })

export function flightEvents(numbers: string[], from: number, to: number) {
  if (!numbers.length) return []
  const wanted = new Set(numbers)
  return starting(from, to).flatMap((found) => {
    const number = flightOf(found.summary)
    return number && wanted.has(number.join('')) ? [{ number: number.join(''), event: bookingEvent(found) }] : []
  })
}

/** ['QR', '96'] from "Flight to Doha (QR 124)". */
export function flightOf(summary: Title) {
  const match = String(summary ?? '').match(/\(([A-Z0-9]{2}) ?0*(\d{1,4})\)\s*$/)
  return match ? [match[1], match[2]] : null
}

/** A stay is matched by hotel and dates, so its title may be in any language. */
export function stayEvents(from: number, to: number, stays: Parameters<typeof matchesStay>[0][] = []) {
  return starting(from, to).flatMap((found) => {
    if (!found.allDay) return []
    const booked = bookingEvent(found)
    if (stays.some((stay) => matchesStay(stay, found.summary, booked, true))) return [{ name: found.summary, event: booked }]
    const name = stayOf(found.summary)
    return name ? [{ name, event: booked }] : []
  })
}

const TITLES: Record<string, string> = { trains: 'trainTo', buses: 'busTo', restaurants: 'reservationAt', appointments: 'appointmentWith' }

/** Tickets have no title pattern: Gmail names the event after the game or concert itself, so it is matched to `booked`. */
export function bookedEvents(kind: string, from: number, to: number, booked: object[] = []) {
  return starting(from, to).flatMap((found) => {
    const named = (b: object) => 'name' in b && typeof b.name === 'string' && sameName(b.name, found.summary)
    const name = TITLES[kind] ? titledName(TITLES[kind], found.summary) : booked.some(named) && found.summary
    return name ? [{ name, event: bookingEvent(found) }] : []
  })
}

export const stayOf = (summary: Title) => titledName('stay', summary)
export const trainOf = (summary: Title) => titledName(TITLES.trains, summary)
export const busOf = (summary: Title) => titledName(TITLES.buses, summary)
export const tableOf = (summary: Title) => titledName(TITLES.restaurants, summary)
export const appointmentOf = (summary: Title) => titledName(TITLES.appointments, summary)

type Titled = { kind: 'flights' | 'hotels' | 'trains' | 'buses' | 'restaurants' | 'appointments'; name: string }

/**
 * The booking an event's title says it is, as Gmail titles them, with what the title names: a flight's airline and
 * number ("QR 124"), the hotel (of an all-day event only), the station or place. Null when it books nothing.
 */
export function titledBooking({ summary, allDay }: { summary: Title; allDay: boolean }): Titled | null {
  const flight = flightOf(summary)
  if (flight) return { kind: 'flights', name: flight.join(' ') }
  const readers = [['hotels', allDay ? stayOf : () => null], ['trains', trainOf], ['buses', busOf], ['restaurants', tableOf], ['appointments', appointmentOf]] as const
  for (const [kind, nameOf] of readers) {
    const name = nameOf(summary)
    if (name) return { kind, name }
  }
  return null
}

function titledName(feature: string, summary: Title) {
  const text = String(summary ?? '')
  const name = patternsFor(feature, languagesOf({ text }))
    .map((p) => text.match(p)?.[1])
    .find(Boolean)
  return name?.trim() || null
}
