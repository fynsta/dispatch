import * as flightData from './data/flight-data.js'

/* The airports and airlines in data/ (scripts/update-flight-data.mjs), which flights and stations are read against. */

export type Airport = [ name: string, city: string, country: string, timeZone: string, size: number, served: number, also: string ]
export const airports = flightData.airports as unknown as Record<string, Airport>
export const airlines = flightData.airlines as Record<string, string>

/** An airline's IATA code, as a pattern: two letters, or a letter and a digit either way round ("LX", "U2", "4U"). */
export const AIRLINE = '[A-Z]{2}|[A-Z]\\d|\\d[A-Z]'

/** A flight's number as one word: "QR124". */
export const flightNumber = (flight: { airline: string; number: string }) => `${flight.airline}${flight.number}`

/** The time zone of the airport with IATA code `code`; null for one not known. */
export const airportZone = (code: string | null | undefined) => (code && airports[code]?.[3]) || null

export const AIRPORT_WORDS = new Set('airport airports arpt aeroporto aeropuerto aeroport aeroporti flughafen luchthaven lotnisko havalimani terminal'.split(' '))

/** Words that don't tell airports apart: "International", "Flughafen". */
export const GENERIC = new Set([
  ...AIRPORT_WORDS,
  ...'international internacional internazionale internationale intl int intern regional municipal airfield field the of de del di da la le el am an der des do dos du'.split(' '),
])
