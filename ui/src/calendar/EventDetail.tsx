import { AlignLeft, Cake, Copy, Mail, MapPin, Paperclip, Pencil, Repeat, Trash2, UserRound, Users, Video, X } from 'lucide-react'
import { turns } from '../../../server/contacts/details.ts'
import { useEffect, useState } from 'react'
import { call, type Booking, type CalendarEvent, type TaskMail } from '../api'
import { eventStyle, meetingName, msOf, ruleText, whenOf, type Occurrence } from './calendar'
import { FileLinks } from './EventFiles'
import { bookingText, type EventActions } from './Events'
import { locale, phrase, t, tn } from '../i18n'
import { initialsOf } from '../../../server/colors.ts'
import { ContextMenu } from '../components/ContextMenu'
import { MailCard } from '../components/MailCard'
import { named } from '../components/Palette'
import { HeadActions } from '../components/SectionHead'
import { titled, useKey } from '../keys'
import { linkify } from '../mail/links'
import { Action } from '../mail/Toolbar'
import { mac } from '../platform'

/** An event's place: web addresses in it as links; else the place itself, which shows in Maps, or off the Mac on Google Maps, when clicked. */
function placeOf(place: string, meeting: string | null) {
  const parts = linkify(place)
  if (parts.some((part) => typeof part !== 'string')) return parts
  if (meeting) {
    const name = meetingName(meeting)
    if (name !== t('the meeting') && place.toLowerCase().includes(name.toLowerCase()))
      return <a href={meeting} target="_blank" rel="noreferrer">{place}</a>
  }
  return (
    <button type="button" className="event-place" title={mac ? t('Show in Maps') : t('Show on Google Maps')} onClick={() => call('POST /api/maps', { place }).catch(() => {})}>
      {place}
    </button>
  )
}

export const ANSWERS: Record<string, string> = { accepted: phrase('Going'), tentative: phrase('Maybe'), declined: phrase('Not going'), 'needs-action': phrase('Not answered yet') }

/**
 * One occurrence in full, beside the calendar or in the day panel, what is done to it in the window's head where it has
 * one; a guest clicked shows in People.
 */
export function EventDetail({ id, renamed, color, version, actions, onClose, onPerson, onOpenMail }: { id: string; renamed?: Record<string, string>; color: string; version?: number; actions?: EventActions; onClose: () => void; onPerson?: (address: string) => void; onOpenMail?: (mail: TaskMail) => void }) {
  const [event, setEvent] = useState<CalendarEvent | null>(null)
  const [error, setError] = useState<string | null>(null)
  // The mail that booked it, as Gmail puts flights and stays in the calendar without what the mail says.
  const [booking, setBooking] = useState<Booking | null>(null)
  const mail = booking?.mail
  const key = useKey()
  // Another event starts blank; this one under the ID its server gave it (`renamed`) stays as it is while it loads again.
  const [shown, setShown] = useState(id)
  if (shown !== id) {
    setShown(id)
    if (renamed?.[shown] !== id) (setEvent(null), setError(null), setBooking(null))
  }
  useEffect(() => {
    let current = true
    call('GET /api/event/booking', { id })
      .then((found) => current && setBooking(found))
      .catch(() => {})
    return () => {
      current = false
    }
  }, [id])
  useEffect(() => {
    let current = true
    call('GET /api/event', { id })
      .then((e) => current && (setEvent(e), setError(null)))
      .catch((e) => current && setError(e.message))
    return () => {
      current = false
    }
  }, [id, version])
  const invited = event && !event.mine && event.answer && event.writable && !event.cancelled
  const at = event && new Date(msOf(event.start))
  // The user's own line comes first.
  const guests = event?.attendees.filter((a) => a.address !== event.organizer?.address).sort((a, b) => Number(!!b.me) - Number(!!a.me)) ?? []
  const going = guests.filter((a) => a.status === 'accepted').length
  // The link given on a Join line is the Join button already.
  const notes = (event?.description || (booking ? bookingText(booking) : ''))
    .split(/\r?\n/)
    .filter((line) => !(event?.meeting && line.trim() === `Join: ${event.meeting}`))
    .join('\n')
    .trim()
  return (
    <aside className="event-detail" aria-label={t('Event')} style={eventStyle(color)}>
      <HeadActions label={t('Event')}>
        <Action icon={<X size={18} />} label={t('Close')} keys="Esc" onClick={onClose} />
        {actions && event?.writable && (
          <>
            <span className="divider" />
            {event.mine && <Action icon={<Pencil size={18} />} label={t('Edit')} keys={key('calendar-edit')} onClick={() => actions.edit(event.id)} />}
            <Action icon={<Copy size={18} />} label={t('Duplicate')} keys={key('calendar-duplicate')} onClick={() => actions.duplicate(event.id)} />
            {(event.mine || event.cancelled) && <Action icon={<Trash2 size={18} />} label={t('Delete')} keys={key('calendar-delete')} onClick={() => actions.remove(event)} />}
          </>
        )}
      </HeadActions>
      {error && <p className="error">{error}</p>}
      {!event && !error && <span className="spinner" />}
      {event && at && (
        <>
          <header className="event-detail-head">
            {event.cancelled && <p className="event-detail-state">{t('Cancelled')}</p>}
            <h2 className={event.cancelled ? 'cancelled' : undefined}>{event.summary || t('Untitled event')}</h2>
            <p className="event-detail-day">{new Intl.DateTimeFormat(locale(), { weekday: 'long', day: 'numeric', month: 'long' }).format(at)}</p>
            <p className="event-detail-time">
              {whenOf({ start: event.start, end: event.end ?? event.start, allDay: event.allDay }, at)}
              {event.repeats && (
                <span className="event-detail-repeats">
                  <Repeat size={12} /> {event.repeat ? ruleText(event.repeat, at, event.timeZone) : t('Repeats')}
                </span>
              )}
            </p>
            <p className="calendar-name">
              <span className="dot" /> {event.calendarName}
            </p>
          </header>
          {/* Called off, it is no meeting to join but one to remove, at once, as Outlook does. */}
          {actions && event.cancelled && event.writable && (
            <button className="ghost event-remove" onClick={() => actions.remove(event, { now: true })}>
              <Trash2 size={15} /> {t('Remove from calendar')}
            </button>
          )}
          {event.meeting && !event.cancelled && (
            <a className="button join" href={event.meeting} target="_blank" rel="noreferrer">
              <Video size={15} /> {t('Join {meeting}', { meeting: meetingName(event.meeting) })}
            </a>
          )}
          {actions && invited && (
            <div className="event-going">
              <span>{t('Going?')}</span>
              <div className="segmented" role="group" aria-label={t('Going?')}>
                {(
                  [
                    ['accepted', phrase('Yes'), 'calendar-yes'],
                    ['tentative', phrase('Maybe'), 'calendar-maybe'],
                    ['declined', phrase('No'), 'calendar-no'],
                  ] as const
                ).map(([value, label, shortcut]) => (
                  <button key={value} aria-pressed={event.answer === value} title={titled(t(label), key(shortcut))} onClick={(e) => actions.answer(event, value, !e.altKey)}>
                    {t(label)}
                  </button>
                ))}
              </div>
            </div>
          )}
          <dl className="event-facts">
            {event.birthday && (
              <div>
                <dt aria-label={t('Birthday')}>
                  <Cake size={15} />
                </dt>
                <dd>
                  {onPerson && event.birthday.of ? (
                    <button className="attendee-name" title={t('Show in People')} onClick={() => onPerson(event.birthday!.of!)}>
                      {event.summary}
                    </button>
                  ) : (
                    event.summary
                  )}
                  {turns(event.birthday.born, at.getFullYear()) && <span className="muted"> · {t('turns {n}', { n: turns(event.birthday.born, at.getFullYear())! })}</span>}
                </dd>
              </div>
            )}
            {event.location && (
              <div>
                <dt aria-label={t('Where')}>
                  <MapPin size={15} />
                </dt>
                <dd>{placeOf(event.location, event.cancelled ? null : event.meeting)}</dd>
              </div>
            )}
            {event.organizer && (
              <div>
                <dt aria-label={t('Organizer')}>
                  <UserRound size={15} />
                </dt>
                <dd>
                  {event.organizer.name || event.organizer.address}
                  <span className="muted"> · {t('Organizer')}</span>
                </dd>
              </div>
            )}
            {guests.length > 0 && (
              <div>
                <dt aria-label={t('Guests')}>
                  <Users size={15} />
                </dt>
                <dd>
                  <span className="event-guests-count">
                    {tn(guests.length, '{n} guest', '{n} guests')}
                    <span className="muted"> · {t('{n} going', { n: going })}</span>
                  </span>
                  <ul className="attendees">
                    {guests.map((a) => (
                      <li key={a.address} className={`answer-${a.status}${a.me ? ' attendee-me' : ''}`}>
                        <span className="initials" aria-hidden>
                          {initialsOf(a.name || a.address || '?')}
                        </span>
                        {a.me ? (
                          <span className="attendee-name" title={a.address}>
                            {t('Me')}
                          </span>
                        ) : onPerson && a.address ? (
                          <button className="attendee-name" title={t('Show in People')} onClick={() => onPerson(a.address!)}>
                            {a.name || a.address}
                          </button>
                        ) : (
                          <span className="attendee-name">{a.name || a.address}</span>
                        )}
                        <span className="attendee-answer">{ANSWERS[a.status] ? t(ANSWERS[a.status]) : a.status}</span>
                      </li>
                    ))}
                  </ul>
                </dd>
              </div>
            )}
            {event.files.length > 0 && (
              <div>
                <dt aria-label={t('Files')}>
                  <Paperclip size={15} />
                </dt>
                <dd>
                  <FileLinks files={event.files} />
                </dd>
              </div>
            )}
            {mail && onOpenMail && (
              <div>
                <dt aria-label={t('From the conversation')}>
                  <Mail size={15} />
                </dt>
                <dd>
                  <MailCard mail={mail} onOpen={onOpenMail} />
                </dd>
              </div>
            )}
            {notes && (
              <div>
                <dt aria-label={t('Notes')}>
                  <AlignLeft size={15} />
                </dt>
                <dd className="description">{linkify(notes)}</dd>
              </div>
            )}
          </dl>
        </>
      )}
    </aside>
  )
}

/**
 * What to do with an event, as a right-click on it offers: open it, edit, duplicate or delete it, join its meeting, and
 * answer it when it is an invitation. What it offers waits for the event, which says whether it is one's own.
 */
export function EventMenu({
  occurrence,
  x,
  y,
  writable,
  actions,
  onOpen,
  onClose,
}: {
  occurrence: Occurrence
  x: number
  y: number
  writable: boolean
  actions: EventActions
  onOpen: (o: Occurrence) => void
  onClose: () => void
}) {
  const [event, setEvent] = useState<CalendarEvent | null>(null)
  useEffect(() => {
    call('GET /api/event', { id: occurrence.id })
      .then(setEvent)
      .catch(onClose)
  }, [occurrence.id])
  if (!event) return null
  const items = [
    {
      id: 'event-open',
      label: t('Open'),
      group: 'Event',
      run: () => onOpen(occurrence),
    },
    ...(event.meeting
      ? [
          {
            id: 'event-join',
            ...named('Join {meeting}', { meeting: meetingName(event.meeting) }),
            group: 'Event',
            run: () => void window.open(event.meeting!, '_blank', 'noreferrer'),
          },
        ]
      : []),
    ...(writable && event.mine
      ? [
          {
            id: 'event-edit',
            label: t('Edit…'),
            group: 'Event',
            run: () => actions.edit(event.id),
          },
        ]
      : []),
    {
      id: 'event-duplicate',
      label: t('Duplicate…'),
      group: 'Event',
      run: () => actions.duplicate(event.id),
    },
    ...(writable && !event.mine && event.answer && !event.cancelled
      ? (
          [
            ['accepted', phrase('Going: Yes')],
            ['tentative', phrase('Going: Maybe')],
            ['declined', phrase('Going: No')],
          ] as const
        )
          .filter(([value]) => value !== event.answer)
          .map(([value, label]) => ({
            id: `event-${value}`,
            label: t(label),
            group: 'Event',
            run: () => actions.answer(event, value),
          }))
      : []),
    ...(writable && (event.mine || event.cancelled)
      ? [
          {
            id: 'event-delete',
            label: t('Delete…'),
            group: 'Event',
            run: () => actions.remove(event),
          },
        ]
      : []),
  ]
  return <ContextMenu x={x} y={y} items={items} onClose={onClose} />
}
