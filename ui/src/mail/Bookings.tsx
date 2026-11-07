import type { ReactNode } from 'react'
import { t, tx } from '../i18n'
import { at, BookedCard, Between, dayIn, End, said, whenIn } from './Booked'
import { length, useBooked } from './Flights'
import type { Appointment, Booked, Message, Restaurant, Summary, Ticket, Train } from '../../../server/api/mail.js'
import type { EventDraft } from '../../../server/api/calendar.js'

type Props = { message: Message; summary: Summary; version: number; onShowEvent?: (start: string, id: string) => void; onAddEvents?: (drafts: Partial<EventDraft>[]) => void }

/** Duration between two times on the same clock, e.g. "3 h 16"; '' if either has no time of day. */
function between(from: string, to?: string) {
  if (!to || from.length <= 10 || to.length <= 10) return ''
  const minutes = Math.round((new Date(to).getTime() - new Date(from).getTime()) / 60_000)
  return minutes > 0 ? length(minutes) : ''
}

/** Details joined with " · ", skipping empty ones. */
const line = (...details: (ReactNode | false | undefined | '')[]) => details.filter(Boolean).flatMap((d, k) => (k ? [' · ', d] : [d]))

const booking = (reference?: string) => reference && tx('Booking {codes}', { codes: <b key="codes">{reference}</b> })

/** A calendar event for a timed booking, titled like Gmail's (which is how an existing event is found again). It runs from the start to `end`, or for `hours` if there is no end time; the start uses the local clock. */
const timed = (summary: string, start: string, end: string | undefined, hours: number, rest: Partial<EventDraft>): Partial<EventDraft> => {
  const from = new Date(start)
  return {
    summary,
    location: '',
    description: '',
    ...rest,
    start: from.toISOString(),
    end: (end && end.length > 10 ? new Date(end) : new Date(from.getTime() + hours * 3_600_000)).toISOString(),
    allDay: false,
  }
}

const platformOf = (p?: string) => (p ? t('Platform {platform}', { platform: p }) : '')

/** The calendar event description for a train: train, stations, times, platforms, coach and seat, booking reference. */
export const trainText = (train: Train) =>
  said(
    [[train.operator, train.train].filter(Boolean).join(' '), `${train.from.name} → ${train.to.name}`],
    [
      [`${t('Departs')}: ${whenIn(train.departs)}`, platformOf(train.from.platform)].filter(Boolean).join(' · '),
      train.arrives && [`${t('Arrives')}: ${whenIn(train.arrives)}`, platformOf(train.to.platform)].filter(Boolean).join(' · '),
      train.coach && t('Coach {coach}', { coach: train.coach }),
      train.seat && t('Seat {seat}', { seat: train.seat }),
      train.reference && t('Booking {codes}', { codes: train.reference }),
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

/** One train card: origin and destination with times and platforms, the duration between, the train, coach and seat. */
function Leg({ train, ...props }: { train: Train; gmailAdds?: string } & Omit<Props, 'message' | 'summary' | 'version'>) {
  return (
    <BookedCard
      kind="trains"
      label={t('Train to {station}', { station: train.to.name })}
      title={train.train ?? t('Train')}
      sub={line(dayIn(train.departs), train.operator)}
      cancelled={train.cancelled && t('Booking cancelled')}
      details={line(train.coach && t('Coach {coach}', { coach: train.coach }), train.seat && t('Seat {seat}', { seat: train.seat }), booking(train.reference))}
      event={train.event}
      draft={() =>
        timed(t('Train to {station}', { station: train.to.name }), train.departs, train.arrives, 1, { location: train.from.name, description: trainText(train) })
      }
      {...props}
    >
      <End label={train.from.name} main={at(train.departs)} sub={platformOf(train.from.platform)} />
      <Between>{between(train.departs, train.arrives)}</Between>
      <End label={train.to.name} main={at(train.arrives) || '–'} sub={platformOf(train.to.platform)} out />
    </BookedCard>
  )
}

/** Layover between a train's arrival and the next train's departure; null if they aren't at the same station or the time is unknown. */
function change(train: Train, next: Train) {
  if (train.to.name !== next.from.name || !train.arrives) return null
  return between(train.arrives, next.departs) || null
}

/** A card for each train a message books, with the layover shown between connecting trains. */
export function TrainsCard({ message, summary, version, ...props }: Props) {
  const trains = useBooked('trains', message, summary, version)
  if (!trains.length) return null
  return (
    <section className="booked-cards" aria-label={trains.length === 1 ? t('Train') : t('{n} trains', { n: trains.length })}>
      {trains.map((train, k) => {
        const waits = trains[k + 1] && change(train, trains[k + 1])
        return [
          <Leg key={`${train.departs}${train.from.name}`} train={train} gmailAdds={message.gmailAdds} {...props} />,
          waits && <div key={`change${k}`} className="booked-change">{t('Change in {city} · {length}', { city: train.to.name, length: waits })}</div>,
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
export function RestaurantsCard({ message, summary, version, ...props }: Props) {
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
export function TicketsCard({ message, summary, version, ...props }: Props) {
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
export function AppointmentsCard({ message, summary, version, ...props }: Props) {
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

/** Bookings other than flights and hotel stays: a card per kind for trains, tables, tickets and appointments. */
export function BookingsCard(props: Props) {
  const has = (kind: keyof Booked) => Boolean(props.message[kind]?.length)
  return (
    <>
      {has('trains') && <TrainsCard {...props} />}
      {has('restaurants') && <RestaurantsCard {...props} />}
      {has('tickets') && <TicketsCard {...props} />}
      {has('appointments') && <AppointmentsCard {...props} />}
    </>
  )
}
