import type { Booked } from '../api/mail.js'

const KINDS: Record<keyof Booked, true> = { flights: true, hotels: true, trains: true, buses: true, restaurants: true, tickets: true, appointments: true }

/** The kinds of booking a message can carry, each of which may have a calendar event. */
export const BOOKED = Object.keys(KINDS) as (keyof Booked)[]
