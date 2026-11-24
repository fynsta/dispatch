import * as flightData from './data/flight-data.js'

export type Airport = [ name: string, city: string, country: string, timeZone: string, size: number, served: number, also: string ]
export const airports = flightData.airports as unknown as Record<string, Airport>
export const airlines = flightData.airlines as Record<string, string>

export const AIRLINE = '[A-Z]{2}|[A-Z]\\d|\\d[A-Z]'

export const flightNumber = (flight: { airline: string; number: string }) => `${flight.airline}${flight.number}`

export const airportZone = (code: string | null | undefined) => (code && airports[code]?.[3]) || null

export const AIRPORT_WORDS = new Set('airport airports arpt aeroporto aeropuerto aeroport aeroporti flughafen luchthaven lotnisko havalimani terminal'.split(' '))

export const GENERIC = new Set([
  ...AIRPORT_WORDS,
  ...'international internacional internazionale internationale intl int intern regional municipal airfield field the of de del di da la le el am an der des do dos du'.split(' '),
])
