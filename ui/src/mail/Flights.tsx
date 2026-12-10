import type { ReactNode } from 'react'
import { CalendarCheck2 } from 'lucide-react'
import { t, tx } from '../i18n'
import { BookedBetween, BookedFoot, bookingCode, ChangedMail, ChangedValue, ChangeOver, detailLine, isPast, useBooked, type BookedCardProps } from './Booked'
import { at, city, dayIn, flightNumber, flightText, layover, minutesBetween } from './bookingText'
import { EventKindIcon } from '../components/EventKindIcon'
import type { Flight } from '../../../server/api/mail.js'
import type { EventDraft } from '../../../server/api/calendar.js'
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

function daysLaterMark({ departs, arrives }: Record<'departs' | 'arrives', Changed>) {
  if (!departs.now || !arrives.now) return ''
  const days = daysBetween(dayOf(departs.now.slice(0, 10)), dayOf(arrives.now.slice(0, 10)))
  return days > 0 ? `+${days}` : ''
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
  if (!now || !was) return <>{at(now ?? was)}</>
  return (
    <span className="flight-stub-moved">
      <ChangedValue was={at(was)} now={at(now)} />
    </span>
  )
}

function End({ place, arrives, children }: { place: Flight['from']; arrives?: boolean; children: ReactNode }) {
  return (
    <span className={arrives ? 'flight-stub-end flight-stub-to' : 'flight-stub-end'}>
      <span className="flight-stub-code" title={place.name ?? city(place)}>
        {place.code ?? city(place)}
      </span>
      <span className="flight-stub-time">{children}</span>
    </span>
  )
}

function Stub({ flight, changed, onShow }: { flight: Flight; changed: ReturnType<typeof changesOf>; onShow?: () => void }) {
  const cancelled = flight.cancelled || flight.change?.cancelled
  const minutes = lengthOf(flight, changed)
  const laterMark = daysLaterMark(changed)
  const seat = changed.seat.now && tx('Seat {seat}', { seat: <ChangedValue key="seat" was={changed.seat.was} now={changed.seat.now} /> })
  const details = detailLine(cancelled ? t('Flight canceled') : flight.name, seat)
  const label = t('Flight {number}, {from} to {to}', { number: flightNumber(flight, changed.number.now), from: city(flight.from), to: city(flight.to) })
  return (
    <div className={cancelled ? 'flight-stub flight-stub-cancelled' : 'flight-stub'} aria-label={cancelled ? `${label}, ${t('Flight canceled')}` : label}>
      <span className="flight-stub-route">
        <End place={flight.from}>
          <FlightTime {...changed.departs} />
        </End>
        <BookedBetween>{minutes ? lengthText(minutes) : ''}</BookedBetween>
        <End place={flight.to} arrives>
          <FlightTime {...changed.arrives} /> {laterMark && <sup>{laterMark}</sup>}
        </End>
      </span>
      <span className="flight-stub-whose">
        <b>
          <EventKindIcon kind="flights" size={13} className="booked-icon" />
          <ChangedValue was={changed.number.was && flightNumber(flight, changed.number.was)} now={flightNumber(flight, changed.number.now)} />
        </b>
        {details.length > 0 && <span>{details}</span>}
      </span>
      {onShow && (
        <button type="button" className="icon flight-stub-calendar" title={t('Show in calendar')} aria-label={t('Show in calendar')} onClick={onShow}>
          <CalendarCheck2 size={16} />
        </button>
      )}
    </div>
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

export function FlightsCard({ message, summary, version, onShowEvent, onAddEvents, onOpenMail }: BookedCardProps) {
  const flights = useBooked('flights', message, summary, version)
  if (!flights.length) return null
  const references = [...new Set(flights.map((f) => f.reference).filter(Boolean))]
  const missing = flights.filter((f) => !f.event && f.span && !f.change && !f.cancelled && !isPast(f.span.end))
  const showsEvents = onShowEvent && flights.some((f) => f.event)
  return (
    <section className={showsEvents ? 'booked-cards flight-stubs flight-stubs-shown' : 'booked-cards flight-stubs'} aria-label={flights.length === 1 ? t('Flight') : t('{n} flights', { n: flights.length })}>
      {flights.map((flight, k) => {
        const next = flights[k + 1]
        const waits = next && layoverAfter(flight, next)
        const changed = changesOf(flight)
        const day = departureDay(flight)
        const event = flight.event
        return (
          <div key={`${flightNumber(flight)}${flight.departs}`} className="booked">
            {(k === 0 || day !== departureDay(flights[k - 1])) && (
              <div className="flight-stub-day">
                <ChangedValue was={changed.departs.was && dayIn(changed.departs.was)} now={day} />
              </div>
            )}
            <Stub flight={flight} changed={changed} onShow={event && onShowEvent && (() => onShowEvent(event))} />
            {waits && <ChangeOver city={city(flight.to)} minutes={waits} />}
          </div>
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
