import { call, type EventDraft, type Hotel, type Message, type Summary } from '../api'
import { addDays, dayKey } from '../calendar/calendar'
import { locale, t, tx } from '../i18n'
import { mac } from '../platform'
import { clock } from '../times'
import { useBooked } from './Flights'

/** A day by the hotel's clock, '2026-12-03', in local time so its weekday and date are that day's. */
const dayOf = (time: string) => new Date(`${time.slice(0, 10)}T12:00`)

/** A time of a stay's, as the hotel's clock says it; '' for a day without one. */
const at = (time: string) => (time.length > 10 ? clock(new Date(time)) : '')

/** How many nights between the day in and the day out. */
const nightsOf = (stay: Hotel) => Math.round((dayOf(stay.checkOut).getTime() - dayOf(stay.checkIn).getTime()) / 86_400_000)

/** The day one checks in or out, with from or by when. */
function End({ label, time, when, out }: { label: string; time: string; when: string; out?: boolean }) {
  const day = dayOf(time)
  return (
    <span className={out ? 'hotel-stay-end hotel-stay-out' : 'hotel-stay-end'}>
      <span className="hotel-stay-label">{label}</span>
      <span className="hotel-stay-day">{day.toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' })}</span>
      <span className="hotel-stay-time">{when}</span>
    </span>
  )
}

/** A stay's event, titled as Gmail titles them, which is how it is found again. */
const draftOf = (stay: Hotel): Partial<EventDraft> => ({
  summary: t('Stay at {hotel}', { hotel: stay.name }),
  location: stay.address ?? '',
  description: [stay.reference && t('Booking {codes}', { codes: stay.reference }), stay.phone].filter(Boolean).join('\n'),
  start: stay.checkIn.slice(0, 10),
  end: dayKey(addDays(dayOf(stay.checkOut), 1)),
  allDay: true,
})

/** One stay: the hotel and where it is, the days in and out either side of how many nights, and the booking's number. */
function Stay({ stay, onShowEvent, onAddEvent }: { stay: Hotel; onShowEvent?: (start: string, id: string) => void; onAddEvent?: (draft: Partial<EventDraft>) => void }) {
  const nights = nightsOf(stay)
  const shown = stay.event && onShowEvent ? stay.event : null
  const adds = !stay.event && onAddEvent
  return (
    <div className="hotel-stay" aria-label={t('Stay at {hotel}', { hotel: stay.name })}>
      <div className="hotel-stay-head">
        <b>{stay.name}</b>
        {stay.address && <span>{stay.address}</span>}
      </div>
      <div className="hotel-stay-days">
        <End label={t('Check-in')} time={stay.checkIn} when={at(stay.checkIn) && t('from {time}', { time: at(stay.checkIn) })} />
        <span className="hotel-stay-nights">{nights === 1 ? t('1 night') : t('{n} nights', { n: nights })}</span>
        <End label={t('Check-out')} time={stay.checkOut} when={at(stay.checkOut) && t('by {time}', { time: at(stay.checkOut) })} out />
      </div>
      {(stay.reference || stay.phone || stay.address || shown || adds) && (
        <div className="hotel-stay-foot">
          <span>
            {stay.reference && tx('Booking {codes}', { codes: <b key="codes">{stay.reference}</b> })}
            {stay.reference && stay.phone && ' · '}
            {stay.phone}
          </span>
          <span className="hotel-stay-actions">
            {stay.address && (
              <button type="button" className="ghost" title={mac ? t('Show in Maps') : t('Show on Google Maps')} onClick={() => call('POST /api/maps', { place: stay.address! }).catch(() => {})}>
                {t('Directions')}
              </button>
            )}
            {shown && (
              <button className="ghost" onClick={() => onShowEvent!(shown.start, shown.id)}>
                {t('Show in calendar')}
              </button>
            )}
            {adds && (
              <button type="button" className="ghost" onClick={() => adds(draftOf(stay))}>
                {t('Add to calendar')}
              </button>
            )}
          </span>
        </div>
      )}
    </div>
  )
}

/** The hotel stays a message books, a card each above it, as Gmail shows them, with Show in calendar for those it put there. */
export function HotelsCard({ message, summary, version, onShowEvent, onAddEvent }: { message: Message; summary: Summary; version: number; onShowEvent?: (start: string, id: string) => void; onAddEvent?: (draft: Partial<EventDraft>) => void }) {
  const hotels = useBooked('hotels', message, summary, version) as Hotel[]
  if (!hotels.length) return null
  return (
    <section className="hotel-stays" aria-label={hotels.length === 1 ? t('Hotel') : t('{n} hotels', { n: hotels.length })}>
      {hotels.map((stay) => (
        <Stay key={`${stay.name}${stay.checkIn}`} stay={stay} onShowEvent={onShowEvent} onAddEvent={onAddEvent} />
      ))}
    </section>
  )
}
