// What a message books (server/bookings/): flights, stays, journeys, tables, tickets and appointments.
import * as v from 'valibot'
import { TaskMail } from './tasks.ts'

const Place = v.object({ code: v.optional(v.string()), name: v.optional(v.string()), city: v.optional(v.string()) })

/** The calendar event for something a message books, as Gmail adds bookings. */
export const BookedEvent = v.object({ id: v.string(), start: v.string(), end: v.string(), summary: v.string() })
export type BookedEvent = v.InferOutput<typeof BookedEvent>

/**
 * A flight a message books. Times are the clocks at its airports, as airlines give them: '2026-04-03T10:40', or
 * '2026-04-03' when only the day is known.
 */
export const Flight = v.object({
  /** The airline's IATA code ("LX") and the flight number ("1736"). */
  airline: v.string(),
  number: v.string(),
  /** The airline's name, when the mail or its code gives it. */
  name: v.optional(v.string()),
  /** The airports by code and name, plus the city each serves where its code is known. */
  from: Place,
  to: Place,
  departs: v.string(),
  arrives: v.optional(v.string()),
  /** Duration, and the times as instants with the airports' zones, when both times and airports are known. */
  minutes: v.optional(v.number()),
  span: v.optional(v.object({ start: v.string(), end: v.string(), timeZone: v.string(), endTimeZone: v.string() })),
  /** The booking code and seat, when the mail or other mail of its booking gives them. */
  reference: v.optional(v.string()),
  seat: v.optional(v.string()),
  /** Its event in the user's calendars, as Gmail adds flights. */
  event: v.optional(BookedEvent),
  /** Set when this message cancels it. */
  cancelled: v.optional(v.literal(true)),
  /**
   * What later mail says differently: cancelled, or a new number, times and seat; with the mail that says so.
   */
  change: v.optional(v.object({ mail: TaskMail, cancelled: v.optional(v.literal(true)), number: v.optional(v.string()), departs: v.optional(v.string()), arrives: v.optional(v.string()), seat: v.optional(v.string()) })),
  /** What it was before, where the previous mail of the same booking said otherwise: the earlier number, times and seat. */
  was: v.optional(v.object({ mail: TaskMail, number: v.optional(v.string()), departs: v.optional(v.string()), arrives: v.optional(v.string()), seat: v.optional(v.string()) })),
})
export type Flight = v.InferOutput<typeof Flight>
/** A flight's number as one word ("LX1736"), which is how flights are told apart. */
export const flightCode = (flight: Pick<Flight, 'airline' | 'number'>) => `${flight.airline}${flight.number}`
/** A flight's number as it is shown ("LX 1736"), or another `number` of its airline's. */
export const flightNumber = (flight: Pick<Flight, 'airline' | 'number'>, number = flight.number) => `${flight.airline} ${number}`

/**
 * A hotel stay a message books. Times are the hotel's clock: when check-in opens and by when check-out is due,
 * '2026-12-03T16:00', or the day alone, '2026-12-03'.
 */
export const Hotel = v.object({
  name: v.string(),
  checkIn: v.string(),
  checkOut: v.string(),
  /** The hotel's address (one line), phone and the booking number, when the mail gives them. */
  address: v.optional(v.string()),
  phone: v.optional(v.string()),
  reference: v.optional(v.string()),
  /** The hotel's own number for a booking made through an agency, when the mail gives it. */
  hotelReference: v.optional(v.string()),
  /** Its event in the user's calendars, as Gmail adds stays. */
  event: v.optional(BookedEvent),
  /** Set when this message cancels it. */
  cancelled: v.optional(v.literal(true)),
  /** What later mail of the same booking says differently: cancelled, or a new number from the hotel; with the last mail that says so. */
  change: v.optional(v.object({ mail: TaskMail, cancelled: v.optional(v.literal(true)), hotelReference: v.optional(v.string()) })),
  /** The hotel's number the previous mail of the same booking gave, where it differs, with that mail. */
  was: v.optional(v.object({ mail: TaskMail, hotelReference: v.optional(v.string()) })),
})
export type Hotel = v.InferOutput<typeof Hotel>

/**
 * A train or bus journey a message books, one leg per change. Times are the clocks at the stops, as operators give
 * them: '2026-11-13T10:13'.
 */
export const Stop = v.object({ name: v.string(), platform: v.optional(v.string()), city: v.optional(v.string()), country: v.optional(v.string()), timeZone: v.optional(v.string()) })
export type Stop = v.InferOutput<typeof Stop>
export const Journey = v.object({
  /** The line as its operator names it ("ICE 599", "N42") and the operator, when the mail gives them. */
  line: v.optional(v.string()),
  operator: v.optional(v.string()),
  /**
   * The stations or stops by name as in the mail ("Frankfurt(Main)Hbf"), each with its platform when given, and the city,
   * country (ISO code) and time zone it is likely in when its name tells (see bookings/places.ts).
   */
  from: Stop,
  to: Stop,
  departs: v.string(),
  arrives: v.optional(v.string()),
  /** The coach and seat and the booking number, when the mail gives them. */
  coach: v.optional(v.string()),
  seat: v.optional(v.string()),
  reference: v.optional(v.string()),
  event: v.optional(BookedEvent),
  /** Set when this message cancels it. */
  cancelled: v.optional(v.literal(true)),
})
export type Journey = v.InferOutput<typeof Journey>

/** A restaurant table a message books for `party` people at `start` by the restaurant's clock: '2026-11-14T19:30'. */
export const Restaurant = v.object({
  name: v.string(),
  start: v.string(),
  end: v.optional(v.string()),
  party: v.optional(v.number()),
  address: v.optional(v.string()),
  phone: v.optional(v.string()),
  reference: v.optional(v.string()),
  event: v.optional(BookedEvent),
})
export type Restaurant = v.InferOutput<typeof Restaurant>

/**
 * A ticket a message books (game, concert and the like) for `start` by the local clock at the venue: '2026-11-15T13:25',
 * or the day alone.
 */
export const Ticket = v.object({
  name: v.string(),
  start: v.string(),
  end: v.optional(v.string()),
  /** The venue's name and address. */
  venue: v.optional(v.string()),
  address: v.optional(v.string()),
  /** The seating as the ticket gives it: section or block, row and seats ("5, 6"). */
  section: v.optional(v.string()),
  row: v.optional(v.string()),
  seats: v.optional(v.string()),
  phone: v.optional(v.string()),
  reference: v.optional(v.string()),
  event: v.optional(BookedEvent),
})
export type Ticket = v.InferOutput<typeof Ticket>

/** An appointment a message books, with whom (`name`), at `start` by the local clock there: '2026-11-12T17:30'. */
export const Appointment = v.object({
  name: v.string(),
  start: v.string(),
  end: v.optional(v.string()),
  address: v.optional(v.string()),
  phone: v.optional(v.string()),
  reference: v.optional(v.string()),
  event: v.optional(BookedEvent),
})
export type Appointment = v.InferOutput<typeof Appointment>

/** What a message books, by kind: each an array, [] for none. A message has those it books. */
export const Booked = v.object({
  /** The flights it books (server/bookings/flights.ts). */
  flights: v.array(Flight),
  /** The hotel stays it books (server/bookings/hotels.ts). */
  hotels: v.array(Hotel),
  /** The trains and buses it books (server/bookings/trains.ts, buses.ts), and tables, tickets and appointments (reservations.ts). */
  trains: v.array(Journey),
  buses: v.array(Journey),
  restaurants: v.array(Restaurant),
  tickets: v.array(Ticket),
  appointments: v.array(Appointment),
})
export type Booked = v.InferOutput<typeof Booked>
export const BOOKED = Object.keys(Booked.entries) as (keyof Booked)[]
export const bookedOf = (message: Partial<Booked>) => Object.fromEntries(BOOKED.map((kind) => [kind, message[kind] ?? []])) as Booked
