import { bookingsIn, linked, withCancelled, type EventsFor, type Mail } from './bookings.ts'
import { clean, connected, matchesJourney, reservation, type Found } from './journeys.ts'
import type { Journey } from '../api/bookings.ts'

// A BusTrip's busName is left out: FlixBus puts where the line ends there ("Zürich HB").
const BUS_TRIP = { number: 'busNumber', company: 'busCompany', departure: 'departureBusStop', arrival: 'arrivalBusStop' }

const busesOf = (mail: Mail) => connected(bookingsIn<Found, Journey>(mail, { type: 'BusReservation', marked: (item) => reservation(item, BUS_TRIP), clean }))

export function busesIn({ html, subject, date }: Mail, eventsFor: EventsFor<Journey> = () => []) {
  return linked(withCancelled(busesOf({ html, subject, date })), date, eventsFor, matchesJourney)
}
