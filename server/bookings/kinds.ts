import { BOOKED, type Booked } from '../api/bookings.ts'
import type { Message } from '../api/mail.ts'

export const bookedIn = (message: Message) => Object.fromEntries(BOOKED.map((kind) => [kind, message[kind] ?? []])) as Booked
