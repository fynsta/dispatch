import { CalendarDays } from 'lucide-react'
import { useState } from 'react'
import { msOf, whenOf, type Occurrence } from './calendar'
import type { CalendarInfo } from '../api'
import { locale, t, tn } from '../i18n'

// How many events show before the rest are asked for.
const SHOWN = 3

/**
 * The events a search finds, over the mail it finds: each with its calendar's colour, its day and time and where, those
 * to come first. A click, or ↵ on one, opens it in the calendar.
 */
export function FoundEvents({ events, calendars, onOpen }: { events: Occurrence[]; calendars: CalendarInfo[]; onOpen: (event: Occurrence) => void }) {
  const [all, setAll] = useState(false)
  const shown = all ? events : events.slice(0, SHOWN)
  const colorOf = (id: string) => calendars.find((c) => c.id === id)?.color ?? 'var(--accent)'
  const dayOf = (o: Occurrence) => {
    const start = new Date(msOf(o.start))
    const year = start.getFullYear() === new Date().getFullYear() ? undefined : 'numeric'
    return new Intl.DateTimeFormat(locale(), { weekday: 'short', day: 'numeric', month: 'short', year }).format(start)
  }
  return (
    <section className="found-events" aria-label={t('Events')}>
      <h2 className="found-events-title">
        <CalendarDays size={14} aria-hidden /> {tn(events.length, '{n} event', '{n} events')}
      </h2>
      {shown.map((o) => {
        const past = msOf(o.end) <= Date.now()
        return (
          <button key={o.id} className={`found-event${past ? ' past' : ''}${o.status === 'cancelled' ? ' cancelled' : ''}`} onClick={() => onOpen(o)}>
            <span className="found-event-color" style={{ background: colorOf(o.calendar) }} aria-hidden />
            <span className="found-event-what">{o.summary || t('Untitled event')}</span>
            <span className="found-event-when muted">
              {dayOf(o)} · {whenOf(o)}
              {o.location && ` · ${o.location}`}
            </span>
          </button>
        )
      })}
      {events.length > SHOWN && (
        <button className="link found-events-more" onClick={() => setAll(!all)}>
          {all ? t('Show fewer') : tn(events.length - SHOWN, 'Show {n} more', 'Show {n} more')}
        </button>
      )}
    </section>
  )
}
