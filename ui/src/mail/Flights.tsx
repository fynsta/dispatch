import { CalendarCheck2 } from 'lucide-react'
import { t } from '../i18n'
import { BookedFoot, bookingCode, ChangedMail, ChangedValue, ChangeOver, useBooked, type BookedCardProps } from './Booked'
import { at, city, dayIn, dayOf, flightText, layover } from './bookingText'
import { EventKindIcon } from '../components/EventKindIcon'
import type { Flight } from '../../../server/api/mail.js'
import type { EventDraft } from '../../../server/api/calendar.js'
import { daysBetween } from '../../../server/text/dates.ts'
import { lengthText } from '../times'

function daysLater(flight: Flight) {
  if (!flight.arrives) return ''
  const days = daysBetween(dayOf(flight.departs), dayOf(flight.arrives))
  return days > 0 ? `+${days}` : ''
}

function layoverAfter(flight: Flight, next: Flight) {
  const same = flight.to.code ? flight.to.code === next.from.code : city(flight.to) === city(next.from)
  return same ? layover(flight.change?.arrives ?? flight.arrives, next.change?.departs ?? next.departs, flight.span?.endTimeZone, next.span?.timeZone) : null
}

function Moved({ was, now }: { was?: string; now?: string }) {
  if (!now || !was) return <>{at(now ?? was)}</>
  const dated = (time: string) => [now.slice(0, 10) !== was.slice(0, 10) && dayIn(time), at(time)].filter(Boolean).join(' ')
  return (
    <span className="flight-stub-moved">
      <ChangedValue was={at(was) ? dated(was) : ''} now={dated(now)} />
    </span>
  )
}

function changesOf(flight: Flight) {
  const pair = (key: 'number' | 'departs' | 'arrives') => {
    if (flight.change?.[key]) return [flight[key], flight.change[key]]
    if (flight.was?.[key]) return [flight.was[key], flight[key]]
    return [undefined, flight[key]]
  }
  return { number: pair('number'), departs: pair('departs'), arrives: pair('arrives') }
}

function Stub({ flight, onShow }: { flight: Flight; onShow?: () => void }) {
  const change = flight.change
  const cancelled = flight.cancelled || change?.cancelled
  const moved = changesOf(flight)
  const whose = [cancelled ? t('Flight cancelled') : flight.name, flight.seat && t('Seat {seat}', { seat: flight.seat })].filter(Boolean).join(' · ')
  const label = t('Flight {number}, {from} to {to}', { number: `${flight.airline} ${moved.number[1]}`, from: city(flight.from), to: city(flight.to) })
  return (
    <div className={cancelled ? 'flight-stub flight-stub-cancelled' : 'flight-stub'} aria-label={cancelled ? `${label}, ${t('Flight cancelled')}` : label}>
      <span className="flight-stub-route">
        <span className="flight-stub-end">
          <span className="flight-stub-code" title={flight.from.name ?? city(flight.from)}>
            {flight.from.code ?? city(flight.from)}
          </span>
          <span className="flight-stub-time">
            <Moved was={moved.departs[0]} now={moved.departs[1]} />
          </span>
        </span>
        <span className="flight-stub-length">{flight.minutes && !change?.departs && !change?.arrives ? lengthText(flight.minutes) : ''}</span>
        <span className="flight-stub-end flight-stub-to">
          <span className="flight-stub-code" title={flight.to.name ?? city(flight.to)}>
            {flight.to.code ?? city(flight.to)}
          </span>
          <span className="flight-stub-time">
            <Moved was={moved.arrives[0]} now={moved.arrives[1]} /> {!moved.arrives[0] && daysLater(flight) && <sup>{daysLater(flight)}</sup>}
          </span>
        </span>
      </span>
      <span className="flight-stub-whose">
        <b>
          <EventKindIcon kind="flights" size={13} className="booked-icon" />
          <ChangedValue was={moved.number[0] && `${flight.airline} ${moved.number[0]}`} now={`${flight.airline} ${moved.number[1]}`} />
        </b>
        {whose && <span>{whose}</span>}
      </span>
      {onShow && (
        <button type="button" className="icon flight-stub-calendar" title={t('Show in calendar')} aria-label={t('Show in calendar')} onClick={onShow}>
          <CalendarCheck2 size={16} />
        </button>
      )}
    </div>
  )
}

const draftOf = (flight: Flight, span: NonNullable<Flight['span']>): Partial<EventDraft> => ({
  summary: t('Flight to {city} ({number})', { city: city(flight.to), number: `${flight.airline} ${flight.number}` }),
  location: [city(flight.from), flight.from.code].filter((p, k) => p && (k === 0 || p !== city(flight.from))).join(' '),
  description: flightText(flight),
  start: span.start,
  end: span.end,
  allDay: false,
  timeZone: span.timeZone,
  ...(span.endTimeZone !== span.timeZone && { endTimeZone: span.endTimeZone }),
})

export function FlightsCard({ message, summary, version, onShowEvent, onAddEvents, onOpenMail }: BookedCardProps) {
  const flights = useBooked('flights', message, summary, version)
  if (!flights.length) return null
  const references = [...new Set(flights.map((f) => f.reference).filter(Boolean))]
  const missing = flights.filter((f) => !f.event && f.span && !f.change && !f.cancelled)
  const mails = (of: 'change' | 'was') => [...new Map(flights.flatMap((f) => (f[of] ? [[f[of]!.mail.messageId, f[of]!.mail] as const] : []))).values()]
  const cancelledBy = (id: string) => flights.every((f) => f.change?.mail.messageId !== id || f.change.cancelled)
  const adds = missing.length > 0 && onAddEvents
  return (
    <section className={onShowEvent && flights.some((f) => f.event) ? 'booked-cards flight-stubs flight-stubs-shown' : 'booked-cards flight-stubs'} aria-label={flights.length === 1 ? t('Flight') : t('{n} flights', { n: flights.length })}>
      {flights.map((flight, k) => {
        const next = flights[k + 1]
        const waits = next && layoverAfter(flight, next)
        const newDay = k === 0 || flights[k - 1].departs.slice(0, 10) !== flight.departs.slice(0, 10)
        const event = flight.event
        return (
          <div key={`${flight.airline}${flight.number}${flight.departs}`} className="booked">
            {newDay && <div className="flight-stub-day">{dayIn(flight.departs)}</div>}
            <Stub flight={flight} onShow={event && onShowEvent && (() => onShowEvent(event))} />
            {waits && <ChangeOver city={city(flight.to)} minutes={waits} />}
          </div>
        )
      })}
      {onOpenMail && <ChangedMail before={mails('was')} since={mails('change').map((mail) => ({ mail, cancelled: cancelledBy(mail.messageId) }))} onOpen={onOpenMail} />}
      <BookedFoot
        details={bookingCode(references.join(', '))}
        gmailAdds={message.gmailAdds}
        onAdd={adds ? () => adds(missing.map((f) => draftOf(f, f.span!))) : undefined}
      />
    </section>
  )
}
