/*
 * The notes of a booking's calendar event, formatted like the events Gmail creates: what the booking cards write when
 * they add an event, and what the calendar shows for a booked event that has none.
 */
import { countryName, locale, t } from '../i18n'
import { fold } from '../../../server/text/fold.ts'
import { at, dayOf } from './Booked'
import type { Appointment, Flight, Hotel, Journey, Restaurant, Stop, Ticket } from '../../../server/api/mail.js'
import type { Booking } from '../../../server/api/calendar.js'

/** A booking's full day plus its time if any: "Wed, 18 Nov 2026 15:00". */
const whenIn = (time: string) => [dayOf(time).toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }), at(time)].filter(Boolean).join(' ')

/** Paragraphs of lines, skipping empty ones. */
const said = (...paragraphs: (string | number | false | null | undefined)[][]) =>
  paragraphs
    .map((lines) => lines.filter((l) => l || l === 0).join('\n'))
    .filter(Boolean)
    .join('\n\n')

/** A flight endpoint in words: its city, else the airport's name or code. */
export const city = (p: Flight['from']) => p.city ?? p.name ?? p.code ?? '?'

/** An airport on one line: "Zurich Airport (ZRH)". */
const airport = (p: Flight['from']) => [p.name ?? city(p), p.code && p.code !== (p.name ?? city(p)) && `(${p.code})`].filter(Boolean).join(' ')

/** The calendar event description for a flight: flight, airports and times, booking reference and seat. */
export const flightText = (flight: Flight) =>
  said(
    [[flight.name, `${flight.airline} ${flight.number}`].filter(Boolean).join(' '), `${airport(flight.from)} → ${airport(flight.to)}`],
    [`${t('Departs')}: ${whenIn(flight.departs)}`, flight.arrives && `${t('Arrives')}: ${whenIn(flight.arrives)}`, flight.reference && t('Booking {codes}', { codes: flight.reference }), flight.seat && t('Seat {seat}', { seat: flight.seat })],
  )

/** The hotel's number as this mail gives it and as other mail does in its place: [was, now], `was` undefined where none differs. */
export const hotelNumbers = ({ hotelReference, change, was }: Hotel): [string | undefined, string | undefined] =>
  change?.hotelReference ? [hotelReference ?? '', change.hotelReference] : was ? [was.hotelReference ?? '', hotelReference] : [undefined, hotelReference]

/** The calendar event description for a stay: hotel details, check-in and check-out, and the booking's and the hotel's numbers. */
export const stayText = (stay: Hotel) => {
  const hotelReference = hotelNumbers(stay)[1]
  return said([stay.name, stay.address, stay.phone], [
    `${t('Check-in')}: ${whenIn(stay.checkIn)}`,
    `${t('Check-out')}: ${whenIn(stay.checkOut)}`,
    stay.reference && t('Booking {codes}', { codes: stay.reference }),
    hotelReference && t('Hotel confirmation {code}', { code: hotelReference }),
  ])
}

export const platformOf = (p?: string) => (p ? t('Platform {platform}', { platform: p }) : '')

/** Where a stop is, for a map to find: its name, its city unless the name holds it, and its country. */
export const stopLocation = ({ name, city, country }: Stop) =>
  [name, city && !fold(name).includes(fold(city)) && city, country && countryName(country)].filter(Boolean).join(', ')

/** The calendar event description for a train or bus: line, stops, times, platforms, coach and seat, booking reference. */
export const journeyText = (journey: Journey) =>
  said(
    [[journey.operator, journey.line].filter(Boolean).join(' '), `${journey.from.name} → ${journey.to.name}`],
    [
      [`${t('Departs')}: ${whenIn(journey.departs)}`, platformOf(journey.from.platform)].filter(Boolean).join(' · '),
      journey.arrives && [`${t('Arrives')}: ${whenIn(journey.arrives)}`, platformOf(journey.to.platform)].filter(Boolean).join(' · '),
      journey.coach && t('Coach {coach}', { coach: journey.coach }),
      journey.seat && t('Seat {seat}', { seat: journey.seat }),
      journey.reference && t('Booking {codes}', { codes: journey.reference }),
    ],
  )

/** The calendar event description for a table: restaurant, time, party size, booking reference. */
export const tableText = (table: Restaurant) =>
  said([table.name, table.address, table.phone], [whenIn(table.start), table.party && t('{n} people', { n: table.party }), table.reference && t('Booking {codes}', { codes: table.reference })])

/** A ticket's seating: "Section 112 · Row 10 · Seats 5, 6". */
export const seated = (ticket: Ticket) =>
  [
    ticket.section && t('Section {section}', { section: ticket.section }),
    ticket.row && t('Row {row}', { row: ticket.row }),
    ticket.seats && (/[,–-]/.test(ticket.seats) ? t('Seats {seats}', { seats: ticket.seats }) : t('Seat {seat}', { seat: ticket.seats })),
  ]
    .filter(Boolean)
    .join(' · ')

/** The calendar event description for a ticket: event and venue, time, seat, booking reference. */
export const ticketText = (ticket: Ticket) =>
  said([ticket.name, ticket.venue, ticket.address], [whenIn(ticket.start), seated(ticket), ticket.reference && t('Booking {codes}', { codes: ticket.reference })])

/** The calendar event description for an appointment: who and where, time, booking reference. */
export const appointmentText = (appointment: Appointment) =>
  said([appointment.name, appointment.address, appointment.phone], [whenIn(appointment.start), appointment.reference && t('Booking {codes}', { codes: appointment.reference })])

/** Event notes for a booking, matching what "Add to calendar" on the booking card writes; '' for unknown kinds. */
export function bookingText(booking: Booking) {
  switch (booking.kind) {
    case 'flights':
      return flightText(booking.booked)
    case 'hotels':
      return stayText(booking.booked)
    case 'trains':
    case 'buses':
      return journeyText(booking.booked)
    case 'restaurants':
      return tableText(booking.booked)
    case 'tickets':
      return ticketText(booking.booked)
    case 'appointments':
      return appointmentText(booking.booked)
    default:
      return ''
  }
}
