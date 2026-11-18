import type { ReactNode } from 'react'
import { countryName, t, tx } from '../i18n'
import { at, BookedCard, Between, dayIn, End, said, whenIn } from './Booked'
import { length, useBooked } from './Flights'
import type { Appointment, Booked, Journey, Message, Restaurant, Stop, Summary, Ticket } from '../../../server/api/mail.js'
import { phrase } from '../../../server/text/i18n.ts'
import { fold } from '../../../server/text/fold.ts'
import type { EventDraft } from '../../../server/api/calendar.js'
import { hereZone } from '../../../server/text/dates.ts'
import { instantOf } from '../../../server/text/zones.ts'

type Props = { message: Message; summary: Summary; version: number; onShowEvent?: (start: string, id: string) => void; onAddEvents?: (drafts: Partial<EventDraft>[]) => void }

/** Duration between two times, each on the clock in its zone (this Mac's when unknown), e.g. "3 h 16"; '' if either has no time of day. */
function between(from: string, to: string | undefined, fromZone = hereZone(), toZone = fromZone) {
  if (!to || from.length <= 10 || to.length <= 10) return ''
  const minutes = Math.round((instantOf(to, toZone) - instantOf(from, fromZone)) / 60_000)
  return minutes > 0 ? length(minutes) : ''
}

/** Details joined with " · ", skipping empty ones. */
const line = (...details: (ReactNode | false | undefined | '')[]) => details.filter(Boolean).flatMap((d, k) => (k ? [' · ', d] : [d]))

const booking = (reference?: string) => reference && tx('Booking {codes}', { codes: <b key="codes">{reference}</b> })

type Clocks = { timeZone?: string; endTimeZone?: string }

/**
 * A calendar event for a timed booking, titled like Gmail's (which is how an existing event is found again). It runs from
 * the start to `end`, or for `hours` if there is no end time, each by the clock in its zone when known, else this Mac's.
 */
const timed = (summary: string, start: string, end: string | undefined, hours: number, rest: Partial<EventDraft>, { timeZone, endTimeZone = timeZone }: Clocks = {}): Partial<EventDraft> => {
  const from = instantOf(start, timeZone ?? hereZone())
  return {
    summary,
    location: '',
    description: '',
    ...rest,
    start: new Date(from).toISOString(),
    end: new Date(end && end.length > 10 ? instantOf(end, endTimeZone ?? hereZone()) : from + hours * 3_600_000).toISOString(),
    allDay: false,
    ...(timeZone && { timeZone }),
    ...(endTimeZone !== timeZone && { endTimeZone }),
  }
}

const platformOf = (p?: string) => (p ? t('Platform {platform}', { platform: p }) : '')

/** Where a stop is, for a map to find: its name, its city unless the name holds it, and its country. */
const stopLocation = ({ name, city, country }: Stop) =>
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

/** The calendar event description for a ticket: event and venue, time, seat, booking reference. */
export const ticketText = (ticket: Ticket) =>
  said([ticket.name, ticket.venue, ticket.address], [whenIn(ticket.start), seated(ticket), ticket.reference && t('Booking {codes}', { codes: ticket.reference })])

/** The calendar event description for an appointment: who and where, time, booking reference. */
export const appointmentText = (appointment: Appointment) =>
  said([appointment.name, appointment.address, appointment.phone], [whenIn(appointment.start), appointment.reference && t('Booking {codes}', { codes: appointment.reference })])

type JourneyKind = 'trains' | 'buses'

/** What a train's and a bus's cards say: one, several, and the title Gmail gives its event, by which the event is found again. */
const JOURNEYS: Record<JourneyKind, { one: string; many: string; to: string }> = {
  trains: { one: phrase('Train'), many: phrase('{n} trains'), to: phrase('Train to {station}') },
  buses: { one: phrase('Bus'), many: phrase('{n} buses'), to: phrase('Bus to {station}') },
}

/** One train or bus card: origin and destination with times and platforms, the duration between, the line, coach and seat. */
function Leg({ kind, journey, ...props }: { kind: JourneyKind; journey: Journey; gmailAdds?: string } & Omit<Props, 'message' | 'summary' | 'version'>) {
  const to = t(JOURNEYS[kind].to, { station: journey.to.name })
  return (
    <BookedCard
      kind={kind}
      label={to}
      title={journey.line ?? t(JOURNEYS[kind].one)}
      sub={line(dayIn(journey.departs), journey.operator)}
      cancelled={journey.cancelled && t('Booking cancelled')}
      details={line(journey.coach && t('Coach {coach}', { coach: journey.coach }), journey.seat && t('Seat {seat}', { seat: journey.seat }), booking(journey.reference))}
      event={journey.event}
      draft={() => timed(to, journey.departs, journey.arrives, 1, { location: stopLocation(journey.from), description: journeyText(journey) }, { timeZone: journey.from.timeZone, endTimeZone: journey.from.timeZone && journey.to.timeZone })}
      {...props}
    >
      <End label={journey.from.name} main={at(journey.departs)} sub={platformOf(journey.from.platform)} />
      <Between>{between(journey.departs, journey.arrives, journey.from.timeZone, journey.to.timeZone)}</Between>
      <End label={journey.to.name} main={at(journey.arrives) || '–'} sub={platformOf(journey.to.platform)} out />
    </BookedCard>
  )
}

/** Layover between one leg's arrival and the next one's departure; null if they aren't at the same stop or the time is unknown. */
function change(journey: Journey, next: Journey) {
  if (journey.to.name !== next.from.name || !journey.arrives) return null
  return between(journey.arrives, next.departs, journey.to.timeZone, next.from.timeZone) || null
}

/** A card for each train or bus a message books, with the layover shown between connecting legs. */
function JourneysCard({ kind, message, summary, version, ...props }: Props & { kind: JourneyKind }) {
  const journeys = useBooked(kind, message, summary, version)
  if (!journeys.length) return null
  return (
    <section className="booked-cards" aria-label={journeys.length === 1 ? t(JOURNEYS[kind].one) : t(JOURNEYS[kind].many, { n: journeys.length })}>
      {journeys.map((journey, k) => {
        const waits = journeys[k + 1] && change(journey, journeys[k + 1])
        return [
          <Leg key={`${journey.departs}${journey.from.name}`} kind={kind} journey={journey} gmailAdds={message.gmailAdds} {...props} />,
          waits && <div key={`change${k}`} className="booked-change">{t('Change in {city} · {length}', { city: journey.to.name, length: waits })}</div>,
        ]
      })}
    </section>
  )
}

/** A table, ticket or appointment card: name and place, day and time under a type label, party size at the right, and details. */
function Visit({ type, label, kind, booked, party, details, draft, ...props }: { type: 'restaurants' | 'tickets' | 'appointments'; label: string; kind: string; booked: Restaurant | Ticket | Appointment; party?: string; details: ReactNode[]; draft: () => Partial<EventDraft>; gmailAdds?: string } & Omit<Props, 'message' | 'summary' | 'version'>) {
  const venue = 'venue' in booked ? booked.venue : undefined
  return (
    <BookedCard kind={type} label={label} title={booked.name} sub={line(venue, booked.address)} details={line(...details, booking(booked.reference))} address={booked.address ?? venue} event={booked.event} draft={draft} {...props}>
      <End label={kind} main={dayIn(booked.start)} sub={[at(booked.start), at(booked.end)].filter(Boolean).join(' – ')} />
      <span />
      {party && <End main={party} out />}
    </BookedCard>
  )
}

/** Restaurant table bookings. */
function RestaurantsCard({ message, summary, version, ...props }: Props) {
  const tables = useBooked('restaurants', message, summary, version)
  if (!tables.length) return null
  return (
    <section className="booked-cards" aria-label={tables.length === 1 ? t('Table') : t('{n} tables', { n: tables.length })}>
      {tables.map((table) => (
        <Visit
          key={`${table.name}${table.start}`}
          type="restaurants"
          label={t('Reservation at {restaurant}', { restaurant: table.name })}
          kind={t('Table')}
          booked={table}
          party={table.party ? (table.party === 1 ? t('1 person') : t('{n} people', { n: table.party })) : undefined}
          details={[table.phone]}
          draft={() => timed(t('Reservation at {restaurant}', { restaurant: table.name }), table.start, table.end, 2, { location: table.address ?? '', description: tableText(table) })}
          gmailAdds={message.gmailAdds}
          {...props}
        />
      ))}
    </section>
  )
}

/** A ticket's seating: "Section 112 · Row 10 · Seats 5, 6". */
const seated = (ticket: Ticket) =>
  line(ticket.section && t('Section {section}', { section: ticket.section }), ticket.row && t('Row {row}', { row: ticket.row }), ticket.seats && (/[,–-]/.test(ticket.seats) ? t('Seats {seats}', { seats: ticket.seats }) : t('Seat {seat}', { seat: ticket.seats }))).join('')

/** Tickets for games, concerts and the like; their calendar events are titled by the ticket's own name. */
function TicketsCard({ message, summary, version, ...props }: Props) {
  const tickets = useBooked('tickets', message, summary, version)
  if (!tickets.length) return null
  return (
    <section className="booked-cards" aria-label={tickets.length === 1 ? t('Ticket') : t('{n} tickets', { n: tickets.length })}>
      {tickets.map((ticket) => (
        <Visit
          key={`${ticket.name}${ticket.start}`}
          type="tickets"
          label={ticket.name}
          kind={t('Ticket')}
          booked={ticket}
          details={[seated(ticket)]}
          draft={() => timed(ticket.name, ticket.start, ticket.end, 3, { location: [ticket.venue, ticket.address].filter(Boolean).join(', '), description: ticketText(ticket) })}
          gmailAdds={message.gmailAdds}
          {...props}
        />
      ))}
    </section>
  )
}

/** Appointment bookings. */
function AppointmentsCard({ message, summary, version, ...props }: Props) {
  const appointments = useBooked('appointments', message, summary, version)
  if (!appointments.length) return null
  return (
    <section className="booked-cards" aria-label={appointments.length === 1 ? t('Appointment') : t('{n} appointments', { n: appointments.length })}>
      {appointments.map((appointment) => (
        <Visit
          key={`${appointment.name}${appointment.start}`}
          type="appointments"
          label={t('Appointment with {name}', { name: appointment.name })}
          kind={t('Appointment')}
          booked={appointment}
          details={[appointment.phone]}
          draft={() => timed(t('Appointment with {name}', { name: appointment.name }), appointment.start, appointment.end, 1, { location: appointment.address ?? '', description: appointmentText(appointment) })}
          gmailAdds={message.gmailAdds}
          {...props}
        />
      ))}
    </section>
  )
}

/** Bookings other than flights and hotel stays: a card per kind for trains, buses, tables, tickets and appointments. */
export function BookingsCard(props: Props) {
  const has = (kind: keyof Booked) => Boolean(props.message[kind]?.length)
  return (
    <>
      {has('trains') && <JourneysCard kind="trains" {...props} />}
      {has('buses') && <JourneysCard kind="buses" {...props} />}
      {has('restaurants') && <RestaurantsCard {...props} />}
      {has('tickets') && <TicketsCard {...props} />}
      {has('appointments') && <AppointmentsCard {...props} />}
    </>
  )
}
