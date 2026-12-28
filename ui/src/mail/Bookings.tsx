import type { ReactNode } from 'react'
import { t } from '../i18n'
import { BookedBetween, BookedCard, BookedEnd, bookingCode, ChangeOver, detailLine, useBooked, type BookedCardProps } from './Booked'
import { appointmentText, at, dayIn, journeyText, layover, minutesBetween, platformOf, seated, stopLocation, tableText, ticketText } from './bookingText'
import { lengthText } from '../times'
import type { Appointment, Booked, Journey, Restaurant, Ticket } from '../../../server/api/bookings.ts'
import { phrase } from '../../../server/text/i18n.ts'
import type { EventDraft } from '../../../server/api/calendar.ts'
import { hereZone, HOUR_MS } from '../../../server/text/dates.ts'
import { instantOf } from '../../../server/text/zones.ts'

type Props = Omit<BookedCardProps, 'onOpenMail'>

type Clocks = { timeZone?: string; endTimeZone?: string }

const timed = (summary: string, start: string, end: string | undefined, hours: number, rest: Partial<EventDraft>, { timeZone, endTimeZone = timeZone }: Clocks = {}): Partial<EventDraft> => {
  const from = instantOf(start, timeZone ?? hereZone())
  return {
    summary,
    location: '',
    description: '',
    ...rest,
    start: new Date(from).toISOString(),
    end: new Date(end && end.length > 10 ? instantOf(end, endTimeZone ?? hereZone()) : from + hours * HOUR_MS).toISOString(),
    allDay: false,
    ...(timeZone && { timeZone }),
    ...(endTimeZone !== timeZone && { endTimeZone }),
  }
}

type JourneyKind = 'trains' | 'buses'

const JOURNEYS: Record<JourneyKind, { one: string; many: string; to: string }> = {
  trains: { one: phrase('Train'), many: phrase('{n} trains'), to: phrase('Train to {station}') },
  buses: { one: phrase('Bus'), many: phrase('{n} buses'), to: phrase('Bus to {station}') },
}

function Leg({ kind, journey, ...props }: { kind: JourneyKind; journey: Journey; gmailAdds?: string } & Omit<Props, 'message' | 'summary' | 'version'>) {
  const to = t(JOURNEYS[kind].to, { station: journey.to.name })
  const minutes = minutesBetween(journey.departs, journey.arrives, journey.from.timeZone, journey.to.timeZone)
  return (
    <BookedCard
      kind={kind}
      label={to}
      title={journey.line ?? t(JOURNEYS[kind].one)}
      sub={detailLine(dayIn(journey.departs), journey.operator)}
      cancelled={journey.cancelled && t('Booking canceled')}
      details={detailLine(journey.coach && t('Coach {coach}', { coach: journey.coach }), journey.seat && t('Seat {seat}', { seat: journey.seat }), bookingCode(journey.reference))}
      ends={journey.arrives ?? journey.departs}
      event={journey.event}
      draft={() => timed(to, journey.departs, journey.arrives, 1, { location: stopLocation(journey.from), description: journeyText(journey) }, { timeZone: journey.from.timeZone, endTimeZone: journey.from.timeZone && journey.to.timeZone })}
      {...props}
    >
      <BookedEnd label={journey.from.name} main={at(journey.departs)} sub={platformOf(journey.from.platform)} />
      <BookedBetween>{minutes ? lengthText(minutes) : ''}</BookedBetween>
      <BookedEnd label={journey.to.name} main={at(journey.arrives) || '–'} sub={platformOf(journey.to.platform)} out />
    </BookedCard>
  )
}

function layoverAfter(journey: Journey, next: Journey) {
  return journey.to.name === next.from.name ? layover(journey.arrives, next.departs, journey.to.timeZone, next.from.timeZone) : null
}

function JourneysCard({ kind, message, summary, version, ...props }: Props & { kind: JourneyKind }) {
  const journeys = useBooked(kind, message, summary, version)
  if (!journeys.length) return null
  return (
    <section className="booked-cards" aria-label={journeys.length === 1 ? t(JOURNEYS[kind].one) : t(JOURNEYS[kind].many, { n: journeys.length })}>
      {journeys.map((journey, k) => {
        const waits = journeys[k + 1] && layoverAfter(journey, journeys[k + 1])
        return [
          <Leg key={`${journey.departs}${journey.from.name}`} kind={kind} journey={journey} gmailAdds={message.gmailAdds} {...props} />,
          waits && <ChangeOver key={`change${k}`} city={journey.to.name} minutes={waits} />,
        ]
      })}
    </section>
  )
}

function Visit({ type, label, kind, booked, party, details, draft, ...props }: { type: 'restaurants' | 'tickets' | 'appointments'; label: string; kind: string; booked: Restaurant | Ticket | Appointment; party?: string; details: ReactNode[]; draft: () => Partial<EventDraft>; gmailAdds?: string } & Omit<Props, 'message' | 'summary' | 'version'>) {
  const venue = 'venue' in booked ? booked.venue : undefined
  return (
    <BookedCard kind={type} label={label} title={booked.name} sub={detailLine(venue, booked.address)} details={detailLine(...details, bookingCode(booked.reference))} ends={booked.end ?? booked.start} address={booked.address ?? venue} event={booked.event} draft={draft} {...props}>
      <BookedEnd label={kind} main={dayIn(booked.start)} sub={[at(booked.start), at(booked.end)].filter(Boolean).join(' – ')} />
      <span />
      {party && <BookedEnd main={party} out />}
    </BookedCard>
  )
}

function RestaurantsCard({ message, summary, version, ...props }: Props) {
  const tables = useBooked('restaurants', message, summary, version)
  if (!tables.length) return null
  return (
    <section className="booked-cards" aria-label={tables.length === 1 ? t('Table', undefined, 'restaurant') : t('{n} tables', { n: tables.length })}>
      {tables.map((table) => (
        <Visit
          key={`${table.name}${table.start}`}
          type="restaurants"
          label={t('Reservation at {restaurant}', { restaurant: table.name })}
          kind={t('Table', undefined, 'restaurant')}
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
