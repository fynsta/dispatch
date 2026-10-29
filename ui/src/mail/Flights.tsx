import { useEffect, useState } from 'react'
import { call, type EventDraft, type Flight, type Message, type Summary } from '../api'
import { locale, t, tx } from '../i18n'
import { clock } from '../times'

/**
 * The flights or hotel stays a message books, asked again as the calendars change (`version`) while one has no event yet:
 * Gmail puts them in the calendar a little after the mail comes.
 */
export function useBooked<K extends 'flights' | 'hotels'>(kind: K, message: Message, summary: Summary, version: number) {
  type Booked = NonNullable<Message[K]>
  const [booked, setBooked] = useState<Booked>((message[kind] ?? []) as Booked)
  useEffect(() => setBooked((message[kind] ?? []) as Booked), [message])
  const waiting = booked.some((b) => !b.event)
  useEffect(() => {
    if (!version || !waiting) return
    let current = true
    call(kind === 'flights' ? 'GET /api/flights' : 'GET /api/hotels', { account: summary.accountId, folder: summary.folder, uid: String(summary.uid) })
      .then((found) => current && found.length && setBooked(found as Booked))
      .catch(() => {})
    return () => {
      current = false
    }
  }, [version])
  return booked
}

/** Where a flight goes from or to, in words: its city, else its airport's name or code. */
const city = (p: Flight['from']) => p.city ?? p.name ?? p.code ?? '?'

/** A time of a flight's, as the clock at its airport says it; '' for a day without one. */
const at = (time?: string) => (time && time.length > 10 ? clock(new Date(time)) : '')

/** How long between two times, as "5 h 40". */
const length = (minutes: number) => (minutes % 60 ? t('{h} h {m}', { h: Math.floor(minutes / 60), m: String(minutes % 60).padStart(2, '0') }) : t('{h} h', { h: minutes / 60 }))

/** A day by the clock of the place it is at, an airport or a hotel, '2026-12-09', in local time so its weekday and date are that day's. */
export const dayOf = (time: string) => new Date(`${time.slice(0, 10)}T12:00`)

/** How many days after it leaves a flight lands, by the clocks at its airports: "+1" for the next day. */
function later(flight: Flight) {
  if (!flight.arrives) return ''
  const days = Math.round((dayOf(flight.arrives).getTime() - dayOf(flight.departs).getTime()) / 86_400_000)
  return days > 0 ? `+${days}` : ''
}

/** How long a flight waits for the next where it lands, both by that airport's clock; null where that isn't known. */
function change(flight: Flight, next: Flight) {
  const same = flight.to.code ? flight.to.code === next.from.code : city(flight.to) === city(next.from)
  if (!same || !flight.arrives || flight.arrives.length < 16 || next.departs.length < 16) return null
  const minutes = (new Date(next.departs).getTime() - new Date(flight.arrives).getTime()) / 60_000
  return minutes > 0 && minutes < 24 * 60 ? minutes : null
}

/** One flight, a row like a ticket's stub: its day torn off at the left, from and to with how long between, and whose. */
function Stub({ flight }: { flight: Flight }) {
  const day = dayOf(flight.departs)
  const whose = [flight.name, flight.seat && t('Seat {seat}', { seat: flight.seat })].filter(Boolean).join(' · ')
  return (
    <div className="flight-stub" aria-label={t('Flight {number}, {from} to {to}', { number: `${flight.airline} ${flight.number}`, from: city(flight.from), to: city(flight.to) })}>
      <span className="flight-stub-day">
        <span className="flight-stub-weekday">{day.toLocaleDateString(locale(), { weekday: 'short' })}</span>
        <span className="flight-stub-date">{day.getDate()}</span>
        <span className="flight-stub-month">{day.toLocaleDateString(locale(), { month: 'short' })}</span>
      </span>
      <span className="flight-stub-route">
        <span className="flight-stub-end">
          <span className="flight-stub-code" title={flight.from.name ?? city(flight.from)}>
            {flight.from.code ?? city(flight.from)}
          </span>
          <span className="flight-stub-time">{at(flight.departs)}</span>
        </span>
        <span className="flight-stub-length">{flight.minutes ? length(flight.minutes) : ''}</span>
        <span className="flight-stub-end flight-stub-to">
          <span className="flight-stub-code" title={flight.to.name ?? city(flight.to)}>
            {flight.to.code ?? city(flight.to)}
          </span>
          <span className="flight-stub-time">
            {at(flight.arrives)} {later(flight) && <sup>{later(flight)}</sup>}
          </span>
        </span>
      </span>
      <span className="flight-stub-whose">
        <b>
          {flight.airline} {flight.number}
        </b>
        {whose && <span>{whose}</span>}
      </span>
    </div>
  )
}

/** A flight's event, titled as Gmail titles them, which is how it is found again. */
const draftOf = (flight: Flight, span: NonNullable<Flight['span']>): Partial<EventDraft> => ({
  summary: t('Flight to {city} ({number})', { city: city(flight.to), number: `${flight.airline} ${flight.number}` }),
  location: [city(flight.from), flight.from.code].filter((p, k) => p && (k === 0 || p !== city(flight.from))).join(' '),
  description: [flight.reference && t('Booking {codes}', { codes: flight.reference }), flight.seat && t('Seat {seat}', { seat: flight.seat })].filter(Boolean).join('\n'),
  start: span.start,
  end: span.end,
  allDay: false,
  timeZone: span.timeZone,
  ...(span.endTimeZone !== span.timeZone && { endTimeZone: span.endTimeZone }),
})

/**
 * The flights a message books, as stubs in one card: a row each, with where one waits for the next between them, and
 * under them the booking's code and Show in calendar, for the first the user's calendar has.
 */
export function FlightsCard({ message, summary, version, onShowEvent, onAddEvent }: { message: Message; summary: Summary; version: number; onShowEvent?: (start: string, id: string) => void; onAddEvent?: (draft: Partial<EventDraft>) => void }) {
  const flights = useBooked('flights', message, summary, version) as Flight[]
  if (!flights.length) return null
  const references = [...new Set(flights.map((f) => f.reference).filter(Boolean))]
  const shown = flights.find((f) => f.event)?.event
  const missing = onAddEvent ? flights.find((f) => !f.event && f.span) : undefined
  return (
    <section className="flight-stubs" aria-label={flights.length === 1 ? t('Flight') : t('{n} flights', { n: flights.length })}>
      {flights.map((flight, k) => {
        const next = flights[k + 1]
        const waits = next && change(flight, next)
        return (
          <div key={`${flight.airline}${flight.number}${flight.departs}`} className="flight-stub-leg">
            <Stub flight={flight} />
            {waits && <div className="flight-stub-change">{t('Change in {city} · {length}', { city: city(flight.to), length: length(waits) })}</div>}
          </div>
        )
      })}
      {(references.length > 0 || (shown && onShowEvent) || missing) && (
        <div className="flight-stubs-foot">
          <span>{references.length > 0 && tx('Booking {codes}', { codes: <b key="codes">{references.join(', ')}</b> })}</span>
          <span className="flight-stubs-actions">
            {shown && onShowEvent && (
              <button className="ghost" onClick={() => onShowEvent(shown.start, shown.id)}>
                {t('Show in calendar')}
              </button>
            )}
            {missing && (
              <button type="button" className="ghost" onClick={() => onAddEvent!(draftOf(missing, missing.span!))}>
                {flights.length > 1 ? t('Add {flight} to calendar', { flight: `${missing.airline} ${missing.number}` }) : t('Add to calendar')}
              </button>
            )}
          </span>
        </div>
      )}
    </section>
  )
}
