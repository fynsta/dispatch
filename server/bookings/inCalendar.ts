import { between } from '../calendar/calendars.ts'
import { msOf } from '../text/dates.ts'
import { languagesOf, patternsFor } from '../text/languages.ts'
import { sameName } from './bookings.ts'
import { matchesStay } from './hotels.ts'
import type { Occurrence } from '../api/calendar.js'
import { event } from '../calendar/reading.ts'
import { titledFlight, type FlightsWanted } from './flights.ts'
import { flightNumber } from './airports.ts'

export type Title = string | null | undefined

const starting = (from: number, to: number) =>
  between(from, to + 1, { hidden: true }).filter((o) => o.status !== 'cancelled' && msOf(o.start) >= from && msOf(o.start) <= to)

const bookingEvent = (found: Occurrence) => ({ ...found, fromGmail: Boolean(event(found.id)?.fromGmail) })

export function flightEvents({ numbers, reference }: FlightsWanted, from: number, to: number) {
  const wanted = new Set(numbers)
  const booked = reference && new RegExp(`\\b${reference}\\b`)
  return starting(from, to).flatMap((found) => {
    const titled = titledFlight(found.summary)
    const number = titled && flightNumber(titled)
    const isWanted = number && (wanted.has(number) || (booked && booked.test(event(found.id)?.description ?? '')))
    return isWanted ? [{ number, event: bookingEvent(found) }] : []
  })
}

export function stayEvents(from: number, to: number, stays: Parameters<typeof matchesStay>[0][] = []) {
  return starting(from, to).flatMap((found) => {
    if (!found.allDay) return []
    const booked = bookingEvent(found)
    if (stays.some((stay) => matchesStay(stay, found.summary, booked, true))) return [{ name: found.summary, event: booked }]
    const name = titledName(TITLES.hotels, found.summary)
    return name ? [{ name, event: booked }] : []
  })
}

type Titled = { kind: 'flights' | 'hotels' | 'trains' | 'buses' | 'restaurants' | 'appointments'; name: string }

const TITLES: Record<string, string> = { hotels: 'stay', trains: 'trainTo', buses: 'busTo', restaurants: 'reservationAt', appointments: 'appointmentWith' }

export function bookedEvents(kind: string, from: number, to: number, booked: object[] = []) {
  return starting(from, to).flatMap((found) => {
    const named = (b: object) => 'name' in b && typeof b.name === 'string' && sameName(b.name, found.summary)
    const name = TITLES[kind] ? titledName(TITLES[kind], found.summary) : booked.some(named) && found.summary
    return name ? [{ name, event: bookingEvent(found) }] : []
  })
}

export function titledBooking({ summary, allDay }: { summary: Title; allDay: boolean }): Titled | null {
  const flight = titledFlight(summary)
  if (flight) return { kind: 'flights', name: `${flight.airline} ${flight.number}` }
  for (const [kind, feature] of Object.entries(TITLES)) {
    const name = (allDay || kind !== 'hotels') && titledName(feature, summary)
    if (name) return { kind: kind as Titled['kind'], name }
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
