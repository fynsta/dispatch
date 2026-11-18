import { bookingsIn, linked, withCancelled, type EventsFor, type Mail } from './bookings.ts'
import { clean, connected, matchesJourney, reservation, type Found } from './journeys.ts'
import type { Journey } from '../api/mail.js'

/*
 * Reads the bus journeys a message books from the schema.org markup coach operators embed in HTML (BusReservation, as
 * FlixBus sends it). Mail without it books none, as no bus ticket's text is read.
 */

// A BusTrip's busName is left out, as FlixBus puts where the line ends there ("Zürich HB").
const BUS_TRIP = { number: 'busNumber', company: 'busCompany', departure: 'departureBusStop', arrival: 'arrivalBusStop' }

const busesOf = (mail: Mail) => connected(bookingsIn<Found, Journey>(mail, { type: 'BusReservation', marked: (item) => reservation(item, BUS_TRIP), clean }))

/**
 * The bus journeys a message books and cancels (`cancelled`), each with its calendar event (`event`) when one exists,
 * since Gmail adds them there titled "Bus to Hamburg ZOB" (see inCalendar.bookedEvents).
 */
export function busesIn({ html, subject, date }: Mail, eventsFor: EventsFor<Journey> = () => []) {
  return linked(withCancelled(busesOf({ html, subject, date })), date, eventsFor, matchesJourney)
}
