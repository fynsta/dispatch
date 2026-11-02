import { useEffect, useState } from 'react'
import { call, type Booked, type EventDraft, type Flight, type Message, type Summary } from '../api'
import { locale, t, tx } from '../i18n'
import { AddToCalendar, at, BookedMail, dayIn, dayOf, said, whenIn } from './Booked'
import { EventKindIcon } from '../components/EventKindIcon'

/** The bookings of one kind in a message; refetched when the calendars change (`version`) while one has no event yet, since Gmail adds events shortly after the mail arrives. */
export function useBooked<K extends keyof Booked>(kind: K, message: Message, summary: Summary, version: number) {
  const [booked, setBooked] = useState<Booked[K]>((message[kind] ?? []) as Booked[K])
  useEffect(() => setBooked((message[kind] ?? []) as Booked[K]), [message])
  const waiting = booked.some((b) => !b.event)
  useEffect(() => {
    if (!version || !waiting) return
    let current = true
    call('GET /api/bookings', { account: summary.accountId, folder: summary.folder, uid: String(summary.uid) })
      .then((found) => current && found[kind]?.length && setBooked(found[kind]))
      .catch(() => {})
    return () => {
      current = false
    }
  }, [version])
  return booked
}

/** A flight endpoint in words: its city, else the airport's name or code. */
const city = (p: Flight['from']) => p.city ?? p.name ?? p.code ?? '?'

/** A duration as "5 h 40", or "45 min" under an hour. */
export const length = (minutes: number) =>
  minutes < 60 ? t('{n} min', { n: minutes }) : minutes % 60 ? t('{h} h {m}', { h: Math.floor(minutes / 60), m: String(minutes % 60).padStart(2, '0') }) : t('{h} h', { h: minutes / 60 })

/** Days between departure and arrival by the local clocks at the airports: "+1" for the next day, '' for the same day. */
function later(flight: Flight) {
  if (!flight.arrives) return ''
  const days = Math.round((dayOf(flight.arrives).getTime() - dayOf(flight.departs).getTime()) / 86_400_000)
  return days > 0 ? `+${days}` : ''
}

/** Minutes of layover between `flight` and `next` at the connecting airport (by that airport's clock); null if not a connection or times are unknown. */
function change(flight: Flight, next: Flight) {
  const same = flight.to.code ? flight.to.code === next.from.code : city(flight.to) === city(next.from)
  // Use the current times: those from later mail where it changed them.
  const lands = flight.change?.arrives ?? flight.arrives
  const leaves = next.change?.departs ?? next.departs
  if (!same || !lands || lands.length < 16 || leaves.length < 16) return null
  const minutes = (new Date(leaves).getTime() - new Date(lands).getTime()) / 60_000
  return minutes > 0 && minutes < 24 * 60 ? minutes : null
}

/** A changed time: the old one struck through and the new one below it, with its day if that differs. */
function Moved({ was, now }: { was?: string; now?: string }) {
  if (!now || !was) return <>{at(now ?? was)}</>
  return (
    <span className="flight-stub-moved">
      {at(was) && <s>{at(was)}</s>}
      <span className="flight-stub-new">{[now.slice(0, 10) !== was.slice(0, 10) && dayIn(now), at(now)].filter(Boolean).join(' ')}</span>
    </span>
  )
}

/**
 * For a flight's number, departure and arrival, a [was, is] pair: this mail's value and the later mail's, or the
 * earlier mail's value and this mail's; [undefined, is] when nothing changed.
 */
function changesOf(flight: Flight) {
  const pair = (key: 'number' | 'departs' | 'arrives') => {
    if (flight.change?.[key]) return [flight[key], flight.change[key]]
    if (flight.was?.[key]) return [flight.was[key], flight[key]]
    return [undefined, flight[key]]
  }
  return { number: pair('number'), departs: pair('departs'), arrives: pair('arrives') }
}

/** One flight as a ticket-stub row: the day at the left, origin and destination with the duration between, and whose flight it is. */
function Stub({ flight }: { flight: Flight }) {
  const day = dayOf(flight.departs)
  const change = flight.change
  const moved = changesOf(flight)
  const whose = [change?.cancelled ? t('Flight cancelled') : flight.name, flight.seat && t('Seat {seat}', { seat: flight.seat })].filter(Boolean).join(' · ')
  const label = t('Flight {number}, {from} to {to}', { number: `${flight.airline} ${moved.number[1]}`, from: city(flight.from), to: city(flight.to) })
  return (
    <div className={change?.cancelled ? 'flight-stub flight-stub-cancelled' : 'flight-stub'} aria-label={change?.cancelled ? `${label}, ${t('Flight cancelled')}` : label}>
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
          <span className="flight-stub-time">
            <Moved was={moved.departs[0]} now={moved.departs[1]} />
          </span>
        </span>
        <span className="flight-stub-length">{flight.minutes && !change?.departs && !change?.arrives ? length(flight.minutes) : ''}</span>
        <span className="flight-stub-end flight-stub-to">
          <span className="flight-stub-code" title={flight.to.name ?? city(flight.to)}>
            {flight.to.code ?? city(flight.to)}
          </span>
          <span className="flight-stub-time">
            <Moved was={moved.arrives[0]} now={moved.arrives[1]} /> {!moved.arrives[0] && later(flight) && <sup>{later(flight)}</sup>}
          </span>
        </span>
      </span>
      <span className="flight-stub-whose">
        <b>
          <EventKindIcon kind="flights" size={13} className="booked-icon" />
          {moved.number[0] ? (
            <>
              <s>
                {flight.airline} {moved.number[0]}
              </s>{' '}
              <span className="flight-stub-new">
                {flight.airline} {moved.number[1]}
              </span>
            </>
          ) : (
            `${flight.airline} ${flight.number}`
          )}
        </b>
        {whose && <span>{whose}</span>}
      </span>
    </div>
  )
}

/** An airport on one line: "Zurich Airport (ZRH)". */
const airport = (p: Flight['from']) => [p.name ?? city(p), p.code && p.code !== (p.name ?? city(p)) && `(${p.code})`].filter(Boolean).join(' ')

/** The calendar event description for a flight: flight, airports and times, booking reference and seat. */
export const flightText = (flight: Flight) =>
  said(
    [[flight.name, `${flight.airline} ${flight.number}`].filter(Boolean).join(' '), `${airport(flight.from)} → ${airport(flight.to)}`],
    [`${t('Departs')}: ${whenIn(flight.departs)}`, flight.arrives && `${t('Arrives')}: ${whenIn(flight.arrives)}`, flight.reference && t('Booking {codes}', { codes: flight.reference }), flight.seat && t('Seat {seat}', { seat: flight.seat })],
  )

/** A flight's calendar event. The title matches Gmail's, which is how an existing event is found again. */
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

/**
 * The flights a message books, as stub rows in one card with the layover between connecting flights, links to earlier
 * mail this one changes and later mail that changed or cancelled them, and a foot with the booking code and Show in
 * calendar (for the first flight that has an event).
 */
export function FlightsCard({ message, summary, version, onShowEvent, onAddEvent, onOpenMail }: { message: Message; summary: Summary; version: number; onShowEvent?: (start: string, id: string) => void; onAddEvent?: (draft: Partial<EventDraft>) => void; onOpenMail?: (messageId: string) => void }) {
  const flights = useBooked('flights', message, summary, version)
  if (!flights.length) return null
  const references = [...new Set(flights.map((f) => f.reference).filter(Boolean))]
  const shown = flights.find((f) => f.event)?.event
  // First flight without a calendar event that can be added; a changed flight is skipped since this mail's details no longer hold.
  const missing = onAddEvent ? flights.find((f) => !f.event && f.span && !f.change) : undefined
  // The mails that changed the flights (later ones via `change`, earlier ones via `was`), each listed once.
  const mails = (of: 'change' | 'was') => [...new Map(flights.flatMap((f) => (f[of] ? [[f[of]!.mail.messageId, f[of]!.mail] as const] : []))).values()]
  const cancelledBy = (id: string) => flights.every((f) => f.change?.mail.messageId !== id || f.change.cancelled)
  const told = [
    ...mails('was').map((mail) => ({ mail, label: t('Changed from') })),
    ...mails('change').map((mail) => ({ mail, label: cancelledBy(mail.messageId) ? t('Cancelled since') : t('Changed since') })),
  ]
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
      {onOpenMail && told.map(({ mail, label }) => <BookedMail key={mail.messageId} label={label} mail={mail} onOpen={onOpenMail} />)}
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
              <AddToCalendar label={flights.length > 1 ? t('Add {flight} to calendar', { flight: `${missing.airline} ${missing.number}` }) : t('Add to calendar')} gmailAdds={message.gmailAdds} onAdd={() => onAddEvent!(draftOf(missing, missing.span!))} />
            )}
          </span>
        </div>
      )}
    </section>
  )
}
