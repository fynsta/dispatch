import { countryName, t } from '../i18n'
import { clock, dayText, keptDay } from '../times'
import { fold } from '../../../server/text/fold.ts'
import { hereZone } from '../../../server/text/dates.ts'
import { instantOf } from '../../../server/text/zones.ts'
import type { Appointment, Flight, Hotel, Journey, Restaurant, Stop, Ticket } from '../../../server/api/mail.js'
import type { Booking } from '../../../server/api/calendar.js'

export const dayOf = (time: string) => new Date(`${time.slice(0, 10)}T12:00`)

export const at = (time?: string) => (time && time.length > 10 ? clock(new Date(time)) : '')

export const dayIn = (time: string) => dayText(dayOf(time))

export function minutesBetween(from?: string, to?: string, fromZone = hereZone(), toZone = fromZone) {
  if (!from || !to || from.length <= 10 || to.length <= 10) return null
  const minutes = Math.round((instantOf(to, toZone) - instantOf(from, fromZone)) / 60_000)
  return minutes > 0 ? minutes : null
}

export function layover(...times: Parameters<typeof minutesBetween>) {
  const minutes = minutesBetween(...times)
  return minutes && minutes < 24 * 60 ? minutes : null
}

const whenIn = (time: string) => [keptDay(dayOf(time)), at(time)].filter(Boolean).join(' ')

const said = (...paragraphs: (string | number | false | null | undefined)[][]) =>
  paragraphs
    .map((lines) => lines.filter((l) => l || l === 0).join('\n'))
    .filter(Boolean)
    .join('\n\n')

export const city = (p: Flight['from']) => p.city ?? p.name ?? p.code ?? '?'

const airport = (p: Flight['from']) => [p.name ?? city(p), p.code && p.code !== (p.name ?? city(p)) && `(${p.code})`].filter(Boolean).join(' ')

export const flightNumber = (flight: Flight, number = flight.number) => `${flight.airline} ${number}`

export const flightText = (flight: Flight) =>
  said(
    [[flight.name, flightNumber(flight)].filter(Boolean).join(' '), `${airport(flight.from)} → ${airport(flight.to)}`],
    [`${t('Departs')}: ${whenIn(flight.departs)}`, flight.arrives && `${t('Arrives')}: ${whenIn(flight.arrives)}`, flight.reference && t('Booking {codes}', { codes: flight.reference }), flight.seat && t('Seat {seat}', { seat: flight.seat })],
  )

export const hotelNumbers = ({ hotelReference, change, was }: Hotel): [string | undefined, string | undefined] =>
  change?.hotelReference ? [hotelReference ?? '', change.hotelReference] : was ? [was.hotelReference ?? '', hotelReference] : [undefined, hotelReference]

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

export const stopLocation = ({ name, city, country }: Stop) =>
  [name, city && !fold(name).includes(fold(city)) && city, country && countryName(country)].filter(Boolean).join(', ')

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

export const tableText = (table: Restaurant) =>
  said([table.name, table.address, table.phone], [whenIn(table.start), table.party && t('{n} people', { n: table.party }), table.reference && t('Booking {codes}', { codes: table.reference })])

export const seated = (ticket: Ticket) =>
  [
    ticket.section && t('Section {section}', { section: ticket.section }),
    ticket.row && t('Row {row}', { row: ticket.row }),
    ticket.seats && (/[,–-]/.test(ticket.seats) ? t('Seats {seats}', { seats: ticket.seats }) : t('Seat {seat}', { seat: ticket.seats })),
  ]
    .filter(Boolean)
    .join(' · ')

export const ticketText = (ticket: Ticket) =>
  said([ticket.name, ticket.venue, ticket.address], [whenIn(ticket.start), seated(ticket), ticket.reference && t('Booking {codes}', { codes: ticket.reference })])

export const appointmentText = (appointment: Appointment) =>
  said([appointment.name, appointment.address, appointment.phone], [whenIn(appointment.start), appointment.reference && t('Booking {codes}', { codes: appointment.reference })])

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
