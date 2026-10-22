import { CalendarDays, ChevronLeft, ChevronRight, MapPin, Repeat, Settings2, Video, X } from 'lucide-react'
import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { api, query, type Account, type CalendarEvent, type CalendarInfo } from './api'
import { daysOf, isAllDay, layoutDay, minutesOfDay, msOf, onDay, sameDay, spanOf, startOfDay, step, titleOf, whenOf, type Mode, type Occurrence } from './calendar'
import { colorOf } from './Calendars'
import { titled, useKey } from './keys'
import { linkify } from './Reader'

// An hour of the grid is this tall, in pixels; the grid opens at the hour before now, or at eight.
const HOUR = 48
const OPENS_AT = 8

const ANSWERS: Record<string, string> = { accepted: 'Going', tentative: 'Maybe', declined: 'Not going', 'needs-action': 'Not answered yet' }

/** The occurrences of the calendars shown in a span, loaded again when `version` says something changed. */
export function useOccurrences(from: Date, to: Date, version: number) {
  const [found, setFound] = useState<Occurrence[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const span = `${from.toISOString()} ${to.toISOString()}`
  useEffect(() => {
    let current = true
    api<Occurrence[]>(`occurrences?${query({ from: from.toISOString(), to: to.toISOString() })}`)
      .then((list) => current && (setFound(list), setError(null)))
      .catch((e) => current && setError(e.message))
    return () => {
      current = false
    }
  }, [span, version])
  return { occurrences: found, error }
}

const eventStyle = (color: string): CSSProperties => ({ '--event': color }) as CSSProperties

/** A day as a column of hours, its events where they happen, the time now across it today, and `proposed` drawn over it. */
export function DayColumn({
  day,
  occurrences,
  colors,
  selected,
  proposed,
  onOpen,
}: {
  day: Date
  occurrences: Occurrence[]
  colors: (o: Occurrence) => string
  selected?: string | null
  proposed?: { start: string; end: string; summary: string } | null
  onOpen: (o: Occurrence) => void
}) {
  const now = new Date()
  const placed = layoutDay(occurrences, day)
  const proposedAt = proposed && layoutDay([{ id: 'proposed', calendar: '', uid: '', start: proposed.start, end: proposed.end, allDay: false, summary: proposed.summary, location: '', status: '', busy: true, answer: null, repeats: false }], day)[0]
  return (
    <div className="day-column" style={{ height: 24 * HOUR }}>
      {placed.map(({ occurrence: o, top, height, column, columns }) => (
        <button
          key={o.id}
          className={['event', o.id === selected && 'selected', o.answer === 'declined' && 'declined', o.answer === 'tentative' && 'tentative', o.status === 'cancelled' && 'cancelled', height < 30 && 'short'].filter(Boolean).join(' ')}
          style={{ ...eventStyle(colors(o)), top: (top / 60) * HOUR, height: (height / 60) * HOUR - 2, left: `${(column / columns) * 100}%`, width: `calc(${100 / columns}% - 4px)` }}
          title={`${o.summary || 'Untitled event'}\n${whenOf(o)}${o.location ? `\n${o.location}` : ''}`}
          onClick={() => onOpen(o)}
        >
          <span className="event-title">{o.summary || 'Untitled event'}</span>
          {height >= 45 && <span className="event-when">{whenOf(o, day)}</span>}
        </button>
      ))}
      {proposedAt && (
        <div className="event proposed" style={{ top: (proposedAt.top / 60) * HOUR, height: (proposedAt.height / 60) * HOUR - 2 }} aria-label={`Invitation: ${proposed!.summary}`}>
          <span className="event-title">{proposed!.summary || 'Invitation'}</span>
        </div>
      )}
      {sameDay(day, now) && <div className="now-line" style={{ top: (minutesOfDay(now) / 60) * HOUR }} />}
    </div>
  )
}

/** The hours down the side of the grid. */
export function Hours() {
  const label = new Intl.DateTimeFormat(undefined, { hour: 'numeric' })
  return (
    <div className="hours" style={{ height: 24 * HOUR }}>
      {Array.from({ length: 23 }, (_, h) => (
        <span key={h} style={{ top: (h + 1) * HOUR }}>
          {label.format(new Date(2000, 0, 1, h + 1))}
        </span>
      ))}
    </div>
  )
}

/** Opens the grid near now, or at eight. */
function useOpenAt(ref: React.RefObject<HTMLDivElement | null>, key: string) {
  useLayoutEffect(() => {
    const hour = new Date().getHours()
    // A little above that hour's line, so its label, which is centred on the line, isn't cut off by the header.
    if (ref.current) ref.current.scrollTop = Math.max(0, Math.min(hour - 1, OPENS_AT) * HOUR - HOUR / 4)
  }, [key])
}

/** All-day events above a day's hours. */
function AllDay({ day, occurrences, colors, selected, onOpen }: { day: Date; occurrences: Occurrence[]; colors: (o: Occurrence) => string; selected: string | null; onOpen: (o: Occurrence) => void }) {
  return (
    <div className="all-day">
      {occurrences
        .filter((o) => onDay(o, day) && isAllDay(o, day))
        .map((o) => (
          <button key={o.id} className={['event', 'all-day-event', o.id === selected && 'selected'].filter(Boolean).join(' ')} style={eventStyle(colors(o))} title={o.summary} onClick={() => onOpen(o)}>
            {o.summary || 'Untitled event'}
          </button>
        ))}
    </div>
  )
}

/** One occurrence in full, beside the calendar or in the day panel. */
export function EventDetail({ id, color, onClose }: { id: string; color: string; onClose: () => void }) {
  const [event, setEvent] = useState<CalendarEvent | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    setEvent(null)
    setError(null)
    api<CalendarEvent>(`event?${query({ id })}`)
      .then(setEvent)
      .catch((e) => setError(e.message))
  }, [id])
  return (
    <aside className="event-detail" aria-label="Event" style={eventStyle(color)}>
      <button className="icon close" onClick={onClose} title="Close  Esc">
        <X size={16} />
      </button>
      {error && <p className="error">{error}</p>}
      {!event && !error && <span className="spinner" />}
      {event && (
        <>
          <h2>{event.summary || 'Untitled event'}</h2>
          <p>
            {whenOf({ start: event.start, end: event.end ?? event.start, allDay: event.allDay }, new Date(msOf(event.start)))}
            {' · '}
            {new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(msOf(event.start)))}
            {event.repeats && (
              <span className="muted">
                {' '}
                · <Repeat size={12} /> repeats
              </span>
            )}
          </p>
          <p className="muted small calendar-name">
            <span className="dot" /> {event.calendarName}
          </p>
          {event.cancelled && <p className="tag">Cancelled</p>}
          {event.meeting && (
            <a className="button join" href={event.meeting} target="_blank" rel="noreferrer">
              <Video size={15} /> Join
            </a>
          )}
          {event.location && (
            <p>
              <MapPin size={13} /> {linkify(event.location)}
            </p>
          )}
          {event.organizer && (
            <p className="small">
              <span className="muted">Organizer</span> {event.organizer.name || event.organizer.address}
            </p>
          )}
          {event.attendees.length > 0 && (
            <ul className="attendees small">
              {event.attendees.map((a) => (
                <li key={a.address}>
                  {a.name || a.address} <span className="muted">{ANSWERS[a.status] ?? a.status}</span>
                </li>
              ))}
            </ul>
          )}
          {event.description && <div className="description small">{linkify(event.description)}</div>}
        </>
      )}
    </aside>
  )
}

export type CalendarHandle = {
  /** Runs one of the calendar's shortcuts, by its ID (see keys.ts); returns whether it did anything. */
  act: (id: string) => boolean
  setMode: (mode: Mode) => void
  today: () => void
}

/**
 * The calendar: a week, a day or a fortnight's agenda of the calendars shown, the one in the middle of the view's period
 * to move back and ahead from, and the event opened beside it.
 */
export const CalendarView = forwardRef<CalendarHandle, { calendars: CalendarInfo[]; accounts: Account[]; version: number; onManage: () => void }>(function CalendarView(
  { calendars, accounts, version, onManage },
  ref,
) {
  const [mode, setMode] = useState<Mode>(() => {
    try {
      return (localStorage.getItem('calendar-mode') as Mode) || 'week'
    } catch {
      return 'week'
    }
  })
  const [anchor, setAnchor] = useState(() => startOfDay(new Date()))
  const [selected, setSelected] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const days = useMemo(() => daysOf(mode, anchor), [mode, anchor.getTime()])
  const { from, to } = spanOf(days)
  const { occurrences, error } = useOccurrences(from, to, version)
  const grid = useRef<HTMLDivElement>(null)
  useOpenAt(grid, mode)

  const byId = useMemo(() => new Map(calendars.map((c) => [c.id, c])), [calendars])
  const colors = (o: Occurrence) => colorOf(byId.get(o.calendar), accounts)
  const list = occurrences ?? []

  function changeMode(next: Mode) {
    setMode(next)
    try {
      localStorage.setItem('calendar-mode', next)
    } catch {
      // Remembering the view is a convenience only.
    }
  }

  // J and K go from event to event, in the order they happen, from the first that has not ended.
  function move(by: number) {
    if (!list.length) return
    const at = list.findIndex((o) => o.id === selected)
    const next = at < 0 ? Math.max(0, list.findIndex((o) => msOf(o.end) > Date.now())) : Math.min(list.length - 1, Math.max(0, at + by))
    setSelected(list[next].id)
    if (open) setOpen(list[next].id)
    requestAnimationFrame(() => document.querySelector('.calendar .selected')?.scrollIntoView({ block: 'nearest' }))
  }

  useImperativeHandle(ref, () => ({
    act(id) {
      switch (id) {
        case 'calendar-back':
          setAnchor((a) => step(mode, a, -1))
          return true
        case 'calendar-ahead':
          setAnchor((a) => step(mode, a, 1))
          return true
        case 'calendar-today':
          setAnchor(startOfDay(new Date()))
          return true
        case 'calendar-next':
          move(1)
          return true
        case 'calendar-previous':
          move(-1)
          return true
        case 'calendar-open':
          if (selected) setOpen(selected)
          return Boolean(selected)
        case 'calendar-close':
          if (!open) return false
          setOpen(null)
          return true
        case 'calendar-day':
        case 'calendar-week':
        case 'calendar-agenda':
          changeMode(id.slice('calendar-'.length) as Mode)
          return true
        default:
          return false
      }
    },
    setMode: changeMode,
    today: () => setAnchor(startOfDay(new Date())),
  }))

  const key = useKey()
  const openOne = (o: Occurrence) => (setSelected(o.id), setOpen(o.id))
  const opened = open ? list.find((o) => o.id === open) : null
  const shown = calendars.filter((c) => !c.hidden)

  return (
    <div className="calendar">
      <div className="calendar-head">
        <h1>{titleOf(mode, days)}</h1>
        <div className="calendar-nav">
          <button className="icon" title={titled('Back', key('calendar-back'))} aria-label="Back" onClick={() => setAnchor((a) => step(mode, a, -1))}>
            <ChevronLeft size={16} />
          </button>
          <button className="ghost" title={titled('Today', key('calendar-today'))} onClick={() => setAnchor(startOfDay(new Date()))}>
            Today
          </button>
          <button className="icon" title={titled('Ahead', key('calendar-ahead'))} aria-label="Ahead" onClick={() => setAnchor((a) => step(mode, a, 1))}>
            <ChevronRight size={16} />
          </button>
        </div>
        <div className="segmented" role="group" aria-label="View">
          {(['day', 'week', 'agenda'] as Mode[]).map((m) => (
            <button key={m} aria-pressed={mode === m} title={titled(m[0].toUpperCase() + m.slice(1), key(`calendar-${m}`))} onClick={() => changeMode(m)}>
              {m[0].toUpperCase() + m.slice(1)}
            </button>
          ))}
        </div>
        <button className="icon" title="Manage calendars" aria-label="Manage calendars" onClick={onManage}>
          <Settings2 size={16} />
        </button>
      </div>
      {error && <p className="error">{error}</p>}
      {!calendars.length ? (
        <div className="calendar-empty">
          <CalendarDays size={28} />
          <p>No calendars yet.</p>
          <p className="muted small">Show an IMAP account’s calendars, or subscribe to one by its address.</p>
          <button className="ghost" onClick={onManage}>
            Set up calendars
          </button>
        </div>
      ) : (
        <div className="calendar-body">
          {mode === 'agenda' ? (
            <div className="agenda" role="list">
              {days.map((day) => {
                const events = list.filter((o) => onDay(o, day))
                return (
                  <section key={day.getTime()} className={sameDay(day, new Date()) ? 'agenda-day today' : 'agenda-day'}>
                    <h3>{new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' }).format(day)}</h3>
                    {events.length === 0 && <p className="muted small">Nothing</p>}
                    {events.map((o) => (
                      <button key={o.id} role="listitem" className={['agenda-row', o.id === selected && 'selected', o.answer === 'declined' && 'declined'].filter(Boolean).join(' ')} style={eventStyle(colors(o))} onClick={() => openOne(o)}>
                        <span className="dot" />
                        <span className="agenda-when">{isAllDay(o, day) ? 'All day' : whenOf(o, day)}</span>
                        <span className="agenda-what">{o.summary || 'Untitled event'}</span>
                        {o.location && <span className="muted agenda-where">{o.location}</span>}
                      </button>
                    ))}
                  </section>
                )
              })}
            </div>
          ) : (
            <div className={`week days-${days.length}`}>
              <div className="week-head">
                <span className="gutter" />
                {days.map((day) => (
                  <div key={day.getTime()} className={sameDay(day, new Date()) ? 'week-day today' : 'week-day'}>
                    <span className="weekday">{new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(day)}</span>
                    <span className="date">{day.getDate()}</span>
                    <AllDay day={day} occurrences={list} colors={colors} selected={selected} onOpen={openOne} />
                  </div>
                ))}
              </div>
              <div className="week-grid" ref={grid}>
                <Hours />
                {days.map((day) => (
                  <DayColumn key={day.getTime()} day={day} occurrences={list} colors={colors} selected={selected} onOpen={openOne} />
                ))}
              </div>
            </div>
          )}
          {opened && <EventDetail id={opened.id} color={colors(opened)} onClose={() => setOpen(null)} />}
        </div>
      )}
      {calendars.length > 0 && !shown.length && <p className="muted small calendar-note">Every calendar is hidden; Manage calendars shows them.</p>}
    </div>
  )
})
