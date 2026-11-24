/*
 * The notes of a booking's calendar event, formatted like the events Gmail creates: what the booking cards write when
 * they add an event, and what the calendar shows for a booked event that has none.
 */
import { countryName, t } from '../i18n'
import { clock, dayText, keptDay } from '../times'
import { fold } from '../../../server/text/fold.ts'
import { hereZone } from '../../../server/text/dates.ts'
import { instantOf } from '../../../server/text/zones.ts'
import type { Appointment, Flight, Hotel, Journey, Restaurant, Stop, Ticket } from '../../../server/api/mail.js'
import type { Booking } from '../../../server/api/calendar.js'

/** The date part of a booking time ('2026-12-09', the date at the airport or hotel) as local noon, so weekday and date are that day's. */
export const dayOf = (time: string) => new Date(`${time.slice(0, 10)}T12:00`)

/** The clock time of a booking time, as shown where it happens; '' when it has only a day. */
export const at = (time?: string) => (time && time.length > 10 ? clock(new Date(time)) : '')

/** A booking's day, as "Tomorrow" or "Fri, 13 Nov". */
export const dayIn = (time: string) => dayText(dayOf(time))

/** Minutes from one booking time to a later one, each on the clock in its zone (this Mac's when unknown); null if either has no time of day or `to` isn't later. */
export function minutesBetween(from?: string, to?: string, fromZone = hereZone(), toZone = fromZone) {
  if (!from || !to || from.length <= 10 || to.length <= 10) return null
  const minutes = Math.round((instantOf(to, toZone) - instantOf(from, fromZone)) / 60_000)
  return minutes > 0 ? minutes : null
}

/** Minutes of a layover between arriving and leaving again, as `minutesBetween` counts them; null unless under a day. */
export function layover(...times: Parameters<typeof minutesBetween>) {
  const minutes = minutesBetween(...times)
  return minutes && minutes < 24 * 60 ? minutes : null
}

/** A booking's day plus its time if any: "Wed, 18 Nov 2026 15:00". */
const whenIn = (time: string) => [keptDay(dayOf(time)), at(time)].filter(Boolean).join(' ')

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
