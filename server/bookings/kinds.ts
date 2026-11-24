import type { Booked, Message } from '../api/mail.js'

const KINDS: Record<keyof Booked, true> = { flights: true, hotels: true, trains: true, buses: true, restaurants: true, tickets: true, appointments: true }

export const BOOKED = Object.keys(KINDS) as (keyof Booked)[]

export const bookedIn = (message: Message) => Object.fromEntries(BOOKED.map((kind) => [kind, message[kind] ?? []])) as Booked
