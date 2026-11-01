import type { ReactNode } from 'react'
import type { Appointment, Booked, EventDraft, Message, Restaurant, Summary, Ticket, Train } from '../api'
import { t, tx } from '../i18n'
import { at, BookedCard, Between, dayIn, End, said, whenIn } from './Booked'
import { length, useBooked } from './Flights'

type Props = { message: Message; summary: Summary; version: number; onShowEvent?: (start: string, id: string) => void; onAddEvent?: (draft: Partial<EventDraft>) => void }

/** How long between two times by the same clock, as "3 h 16"; '' where either has no time. */
function between(from: string, to?: string) {
  if (!to || from.length <= 10 || to.length <= 10) return ''
  const minutes = Math.round((new Date(to).getTime() - new Date(from).getTime()) / 60_000)
  return minutes > 0 ? length(minutes) : ''
}

/** Details in a line, " · " between them, those not given left out. */
const line = (...details: (ReactNode | false | undefined | '')[]) => details.filter(Boolean).flatMap((d, k) => (k ? [' · ', d] : [d]))

const booking = (reference?: string) => reference && tx('Booking {codes}', { codes: <b key="codes">{reference}</b> })

/**
 * An event of something booked at a time, as Gmail titles them, which is how it is found again: from its start by this
 * Mac's clock for `hours`, or to its end.
 */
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

/** What an event of a train says: the train, its stations, times and platforms, where one sits and the booking. */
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

/** What an event of a table says: the restaurant, when, for how many, and the booking. */
export const tableText = (table: Restaurant) =>
  said([table.name, table.address, table.phone], [whenIn(table.start), table.party && t('{n} people', { n: table.party }), table.reference && t('Booking {codes}', { codes: table.reference })])

/** What an event of a ticket says: what and where, when, where one sits, and the booking. */
export const ticketText = (ticket: Ticket) =>
  said([ticket.name, ticket.venue, ticket.address], [whenIn(ticket.start), seated(ticket), ticket.reference && t('Booking {codes}', { codes: ticket.reference })])

/** What an event of an appointment says: with whom and where, when, and the booking. */
export const appointmentText = (appointment: Appointment) =>
  said([appointment.name, appointment.address, appointment.phone], [whenIn(appointment.start), appointment.reference && t('Booking {codes}', { codes: appointment.reference })])

/** One train: where it leaves and arrives, at what times and platforms, how long between, and the train and where one sits. */
function Leg({ train, ...props }: { train: Train; gmailAdds?: string } & Omit<Props, 'message' | 'summary' | 'version'>) {
  return (
    <BookedCard
      kind="trains"
      label={t('Train to {station}', { station: train.to.name })}
      title={train.train ?? t('Train')}
      sub={line(dayIn(train.departs), train.operator)}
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

/** How long a train waits for the next where it arrives; null where that isn't one station or isn't known. */
function change(train: Train, next: Train) {
  if (train.to.name !== next.from.name || !train.arrives) return null
  return between(train.arrives, next.departs) || null
}

/** The trains a message books, a card each, with where one waits for the next between them. */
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

/**
 * A table, a ticket or an appointment: what or whom it is with and where, its day and time under a word for it, how many
 * it is for at the right, and its details.
 */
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

/** The tables a message books at restaurants. */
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

/** Where a ticket sits, as "Section 112 · Row 10 · Seats 5, 6". */
const seated = (ticket: Ticket) =>
  line(ticket.section && t('Section {section}', { section: ticket.section }), ticket.row && t('Row {row}', { row: ticket.row }), ticket.seats && (/[,–-]/.test(ticket.seats) ? t('Seats {seats}', { seats: ticket.seats }) : t('Seat {seat}', { seat: ticket.seats }))).join('')

/** The tickets a message books, to games, concerts and the like; their events are titled by their own names. */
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

/** The appointments a message books. */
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

/** What a message books besides flights and stays: its trains, tables, tickets and appointments, a card for each kind. */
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
