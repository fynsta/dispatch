import { between } from '../calendar/calendars.ts'
import { msOf } from '../calendar/copy.ts'
import { languagesOf, patternsFor } from '../text/languages.ts'
import { sameName } from './bookings.ts'
import { matchesStay } from './hotels.ts'
import type { Occurrence } from '../api/calendar.js'
import { event } from '../calendar/reading.ts'

/*
 * The events Gmail puts in the calendars for what mail books, found by the names their titles carry ("Flight to Doha
 * (QR 124)", "Stay at Pinecrest Inn"), in any calendar, hidden ones too.
 */

export type Title = string | null | undefined

/** Occurrences in every calendar starting from `from` to `to` (ms), but those called off. */
const starting = (from: number, to: number) =>
  between(from, to + 1, { hidden: true }).filter((o) => o.status !== 'cancelled' && msOf(o.start) >= from && msOf(o.start) <= to)

/** A booking's event plus whether Gmail created it; a card prefers a Gmail-made event over a copy the user added (see bookings.ts). */
const bookingEvent = (found: Occurrence) => ({ ...found, fromGmail: Boolean(event(found.id)?.fromGmail) })

/** Events for the flights in `numbers` ("QR124") starting from `from` to `to` (ms), each with its flight number. */
export function flightEvents(numbers: string[], from: number, to: number) {
  if (!numbers.length) return []
  const wanted = new Set(numbers)
  return starting(from, to).flatMap((found) => {
    const number = flightOf(found.summary)
    return number && wanted.has(number.join('')) ? [{ number: number.join(''), event: bookingEvent(found) }] : []
  })
}

/** The airline and number in a Gmail-style flight title, e.g. ['QR', '96']; null when the title has none. */
export function flightOf(summary: Title) {
  const match = String(summary ?? '').match(/\(([A-Z0-9]{2}) ?0*(\d{1,4})\)\s*$/)
  return match ? [match[1], match[2]] : null
}

/**
 * Events for hotel stays from `from` to `to` (ms): all-day from check-in to check-out, each with the hotel's name. One of
 * `stays` matches by its hotel and dates whatever language its title is in.
 */
export function stayEvents(from: number, to: number, stays: Parameters<typeof matchesStay>[0][] = []) {
  return starting(from, to).flatMap((found) => {
    if (!found.allDay) return []
    const booked = bookingEvent(found)
    if (stays.some((stay) => matchesStay(stay, found.summary, booked, true))) return [{ name: found.summary, event: booked }]
    const name = stayOf(found.summary)
    return name ? [{ name, event: booked }] : []
  })
}

// Vocabulary feature that holds the title patterns Gmail uses for each booking kind (see languages.ts).
const TITLES: Record<string, string> = { trains: 'trainTo', buses: 'busTo', restaurants: 'reservationAt', appointments: 'appointmentWith' }

/**
 * Events for bookings of `kind` ('trains', 'buses', 'restaurants', 'tickets', 'appointments') from `from` to `to` (ms),
 * each with the name its title carries (see trainOf, busOf, tableOf, appointmentOf). For tickets, events titled with the name of one of
 * `booked` (Gmail uses the game's or concert's own name).
 */
export function bookedEvents(kind: string, from: number, to: number, booked: object[] = []) {
  return starting(from, to).flatMap((found) => {
    const named = (b: object) => 'name' in b && typeof b.name === 'string' && sameName(b.name, found.summary)
    const name = TITLES[kind] ? titledName(TITLES[kind], found.summary) : booked.some(named) && found.summary
    return name ? [{ name, event: bookingEvent(found) }] : []
  })
}

/** The hotel in a Gmail stay title: "Pinecrest Inn" from "Stay at Pinecrest Inn"; null if it doesn't match. */
export const stayOf = (summary: Title) => titledName('stay', summary)
/** The destination in a Gmail train title: "München Hbf" from "Train to München Hbf"; null if it doesn't match. */
export const trainOf = (summary: Title) => titledName(TITLES.trains, summary)
/** The destination in a Gmail bus title: "Hamburg ZOB" from "Bus to Hamburg ZOB"; null if it doesn't match. */
export const busOf = (summary: Title) => titledName(TITLES.buses, summary)
/** The restaurant in a Gmail table title: "Bellavista" from "Reservation at Bellavista"; null if it doesn't match. */
export const tableOf = (summary: Title) => titledName(TITLES.restaurants, summary)
/** The other party in a Gmail appointment title: "Swapfiets" from "Appointment with Swapfiets"; null if it doesn't match. */
export const appointmentOf = (summary: Title) => titledName(TITLES.appointments, summary)

function titledName(feature: string, summary: Title) {
  const text = String(summary ?? '')
  const name = patternsFor(feature, languagesOf({ text }))
    .map((p) => text.match(p)?.[1])
    .find(Boolean)
  return name?.trim() || null
}
