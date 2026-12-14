import { Fragment, type ReactNode } from 'react'
import { t, tx } from '../i18n'
import { BookedFoot, bookingCode, ChangedMail, ChangedValue, ChangeOver, detailLine, isPast, useBooked, type BookedCardProps } from './Booked'
import { at, city, dayIn, flightText, layover, minutesBetween } from './bookingText'
import { EventKindIcon } from '../components/EventKindIcon'
import { flightNumber, type Flight } from '../../../server/api/bookings.ts'
import type { EventDraft } from '../../../server/api/calendar.ts'
import { dayOf, daysBetween } from '../../../server/text/dates.ts'
import { lengthText } from '../times'

type Changed = { was?: string; now?: string }

type Changing = 'number' | 'departs' | 'arrives' | 'seat'

function changesOf(flight: Flight): Record<Changing, Changed> {
  const changed = (key: Changing) => {
    if (flight.change?.[key]) return { was: flight[key], now: flight.change[key] }
    if (flight.was?.[key]) return { was: flight.was[key], now: flight[key] }
    return { now: flight[key] }
  }
  return { number: changed('number'), departs: changed('departs'), arrives: changed('arrives'), seat: changed('seat') }
}

function timeOf(time: string | undefined, departs?: string) {
  if (!time) return undefined
  const days = departs ? daysBetween(dayOf(departs.slice(0, 10)), dayOf(time.slice(0, 10))) : 0
  return days > 0 ? `${at(time)} +${days}` : at(time)
}

function lengthOf(flight: Flight, { departs, arrives }: Record<'departs' | 'arrives', Changed>) {
  if (!departs.was && !arrives.was) return flight.minutes
  return minutesBetween(departs.now, arrives.now, flight.span?.timeZone, flight.span?.endTimeZone)
}

const departureDay = (flight: Flight) => dayIn(flight.change?.departs ?? flight.departs)

function layoverAfter(flight: Flight, next: Flight) {
  const connects = flight.to.code ? flight.to.code === next.from.code : city(flight.to) === city(next.from)
  return connects ? layover(flight.change?.arrives ?? flight.arrives, next.change?.departs ?? next.departs, flight.span?.endTimeZone, next.span?.timeZone) : null
}

function FlightTime({ was, now }: Changed) {
  if (!now || !was) return <>{now ?? was}</>
  return (
    <span className="flight-stub-moved">
      <ChangedValue was={was} now={now} />
    </span>
  )
}

function End({ place, arrives, children }: { place: Flight['from']; arrives?: boolean; children: ReactNode }) {
  return (
    <span className={arrives ? 'flight-stub-end flight-stub-to' : 'flight-stub-end'}>
      <span className="flight-stub-code" title={place.name ?? city(place)}>
        {place.code ?? city(place)}
      </span>
      <span className="flight-stub-city">{place.code && (place.city ?? place.name)}</span>
      <span className="flight-stub-time">{children}</span>
    </span>
  )
}

function FlightArc({ minutes }: { minutes: number | null | undefined }) {
  return (
    <span className="flight-stub-arc">
      <svg className="flight-stub-path" viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true">
        <path d="M2 22 Q50 -8 98 22" vectorEffect="non-scaling-stroke" />
      </svg>
      <EventKindIcon kind="flights" size={14} className="flight-stub-plane" />
      <span>{minutes ? lengthText(minutes) : ''}</span>
    </span>
  )
}

function Stub({ flight, changed, onShow }: { flight: Flight; changed: ReturnType<typeof changesOf>; onShow?: () => void }) {
  const cancelled = flight.cancelled || flight.change?.cancelled
  const minutes = lengthOf(flight, changed)
  const seat = changed.seat.now && tx('Seat {seat}', { seat: <ChangedValue key="seat" was={changed.seat.was} now={changed.seat.now} /> })
  const details = detailLine(cancelled ? t('Flight canceled') : flight.name, seat)
  const label = t('Flight {number}, {from} to {to}', { number: flightNumber(flight, changed.number.now), from: city(flight.from), to: city(flight.to) })
  const Row = onShow ? 'button' : 'div'
  return (
    <Row
      {...(onShow && { type: 'button', title: t('Show in calendar'), onClick: onShow })}
      className={cancelled ? 'flight-stub flight-stub-cancelled' : 'flight-stub'}
      aria-label={cancelled ? `${label}, ${t('Flight canceled')}` : label}
    >
      <End place={flight.from}>
        <FlightTime was={timeOf(changed.departs.was)} now={timeOf(changed.departs.now)} />
      </End>
      <FlightArc minutes={minutes} />
      <End place={flight.to} arrives>
        <FlightTime was={timeOf(changed.arrives.was, changed.departs.was ?? changed.departs.now)} now={timeOf(changed.arrives.now, changed.departs.now)} />
      </End>
      <span className="flight-stub-whose">
        <b>
          <ChangedValue was={changed.number.was && flightNumber(flight, changed.number.was)} now={flightNumber(flight, changed.number.now)} />
        </b>
        {details.length > 0 && <span>{details}</span>}
      </span>
    </Row>
  )
}

function departureOf({ from }: Flight) {
  const place = city(from)
  return from.code && from.code !== place ? `${place} ${from.code}` : place
}

const eventDraftOf = (flight: Flight, span: NonNullable<Flight['span']>): Partial<EventDraft> => ({
  summary: t('Flight to {city} ({number})', { city: city(flight.to), number: flightNumber(flight) }),
  location: departureOf(flight),
  description: flightText(flight),
  start: span.start,
  end: span.end,
  allDay: false,
  timeZone: span.timeZone,
  ...(span.endTimeZone !== span.timeZone && { endTimeZone: span.endTimeZone }),
})

function mailsTelling(flights: Flight[]) {
  const mailsOf = (told: 'change' | 'was') => [...new Map(flights.flatMap((f) => (f[told] ? [[f[told].mail.messageId, f[told].mail] as const] : []))).values()]
  const cancelledBy = (id: string) => flights.every((f) => f.change?.mail.messageId !== id || f.change.cancelled)
  return { before: mailsOf('was'), since: mailsOf('change').map((mail) => ({ mail, cancelled: cancelledBy(mail.messageId) })) }
}

function TripHead({ flights }: { flights: Flight[] }) {
  const [first, last] = [flights[0], flights[flights.length - 1]]
  const stops = flights.length - 1
  const minutes = first.span && last.span && minutesBetween(first.change?.departs ?? first.departs, last.change?.arrives ?? last.arrives, first.span.timeZone, last.span.endTimeZone)
  return (
    <div className="flight-trip">
      <b>
        {city(first.from)} → {city(last.to)}
      </b>
      <span>{detailLine(stops === 1 ? t('1 stop') : t('{n} stops', { n: stops }), minutes && lengthText(minutes))}</span>
    </div>
  )
}

export function FlightsCard({ message, summary, version, onShowEvent, onAddEvents, onOpenMail }: BookedCardProps) {
  const flights = useBooked('flights', message, summary, version)
  if (!flights.length) return null
  const references = [...new Set(flights.map((f) => f.reference).filter(Boolean))]
  const missing = flights.filter((f) => !f.event && f.span && !f.change && !f.cancelled && !isPast(f.span.end))
  const layovers = flights.slice(1).map((next, k) => layoverAfter(flights[k], next))
  return (
    <section className="booked-cards flight-stubs" aria-label={flights.length === 1 ? t('Flight') : t('{n} flights', { n: flights.length })}>
      {layovers.length > 0 && layovers.every(Boolean) && <TripHead flights={flights} />}
      {flights.map((flight, k) => {
        const waits = layovers[k]
        const changed = changesOf(flight)
        const day = departureDay(flight)
        const event = flight.event
        return (
          <Fragment key={`${flightNumber(flight)}${flight.departs}`}>
            <div className="booked">
              {(k === 0 || day !== departureDay(flights[k - 1])) && (
                <div className="flight-stub-day">
                  <ChangedValue was={changed.departs.was && dayIn(changed.departs.was)} now={day} />
                </div>
              )}
              <Stub flight={flight} changed={changed} onShow={event && onShowEvent && (() => onShowEvent(event))} />
            </div>
            {waits && <ChangeOver city={city(flight.to)} minutes={waits} />}
          </Fragment>
        )
      })}
      {onOpenMail && <ChangedMail {...mailsTelling(flights)} onOpen={onOpenMail} />}
      <BookedFoot
        details={bookingCode(references.join(', '))}
        gmailAdds={message.gmailAdds}
        onAdd={missing.length && onAddEvents ? () => onAddEvents(missing.map((f) => eventDraftOf(f, f.span!))) : undefined}
      />
    </section>
  )
}
