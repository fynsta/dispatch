import { AlignLeft, Cake, Copy, Mail, MapPin, Paperclip, Pencil, Phone, Repeat, Trash2, UserRound, Users, Video, X } from 'lucide-react'
import { splitNotes, type DialIn } from '../../../server/calendar/notes.ts'
import { NotesEditor } from '../compose/NotesEditor'
import { copyCode } from '../mail/Code'
import { turns } from '../../../server/contacts/details.ts'
import { useState } from 'react'
import { call } from '../api'
import { useCalled } from '../useCalled'
import { eventStyle, meetingName, msOf, repeatText, whenOf } from './calendar'
import { EventFileCards } from './EventFiles'
import { dayDraft, slotDraft } from './eventDrafts'
import { clock } from '../times'
import { bookingText, type EventActions } from './Events'
import { locale, t, tn } from '../i18n'
import { Avatar } from '../components/Avatar'
import { ContextMenu } from '../components/ContextMenu'
import { MailCard } from '../components/MailCard'
import { named, type Command } from '../components/Palette'
import { titled, useKey } from '../keys'
import { linkify } from '../mail/links'
import { Action } from '../mail/Toolbar'
import { mac } from '../platform'
import type { Booking, CalendarEvent, Occurrence } from '../../../server/api/calendar.js'
import type { TaskMail } from '../../../server/api/tasks.js'
import { phrase } from '../../../server/text/i18n.ts'
import { movable } from '../../../server/calendar/drafted.ts'

/** Renders an event's place: URLs become links, a place naming the meeting service links to the meeting, otherwise it opens in the map app. */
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

/** How to join the meeting by phone: the number and the codes it asks for, each copied with a click. */
function DialInFacts({ dialIn }: { dialIn: DialIn }) {
  return (
    <div>
      <dt aria-label={t('Dial in')}>
        <Phone size={15} />
      </dt>
      <dd className="event-dial-in">
        {(dialIn.phone || dialIn.numbers) && (
          <span>
            {dialIn.phone && <CopiedOnClick shown={dialIn.phone.number} copies={dialIn.phone.dial} />}
            {dialIn.numbers && (
              <a href={dialIn.numbers} target="_blank" rel="noreferrer">
                {t('More numbers')}
              </a>
            )}
          </span>
        )}
        <span>
          {dialIn.id && <CopiedOnClick label={t('Meeting ID')} shown={dialIn.id} />}
          {dialIn.passcode && <CopiedOnClick label={t('Passcode')} shown={dialIn.passcode} />}
          {dialIn.pin && <CopiedOnClick label={t('PIN')} shown={dialIn.pin} />}
        </span>
      </dd>
    </div>
  )
}

function CopiedOnClick({ label, shown, copies = shown }: { label?: string; shown: string; copies?: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button className="event-dial-code" title={t('Copy')} onClick={() => void copyCode(copies).then(setCopied)}>
      {label && <span className="muted">{label}</span>} {copied ? t('Copied') : shown}
    </button>
  )
}

const ANSWERS: Record<string, string> = { accepted: phrase('Going'), tentative: phrase('Maybe'), declined: phrase('Not going'), 'needs-action': phrase('Not answered yet') }

/** One occurrence in full, beside the calendar or in the day panel, with its actions at the top. Clicking a guest shows them in People. */
export function EventDetail({ id, occurrence, renamed, color, calendar, version, actions, onClose, onPerson, onOpenMail }: { id: string; occurrence?: Occurrence; renamed?: Record<string, string>; color: string; calendar?: string; version?: number; actions?: EventActions; onClose: () => void; onPerson?: (address: string) => void; onOpenMail?: (mail: TaskMail) => void }) {
  const [event, setEvent] = useState<CalendarEvent | null>(null)
  const [error, setError] = useState<string | null>(null)
  // The booking mail behind the event; Gmail adds flights and stays to the calendar without the mail's details.
  const [booking, setBooking] = useState<Booking | null>(null)
  const mail = booking?.mail
  const key = useKey()
  // A different event starts blank; the same event under its new server ID (`renamed`) stays shown while reloading.
  const [shown, setShown] = useState(id)
  if (shown !== id) {
    setShown(id)
    if (renamed?.[shown] !== id) (setEvent(null), setError(null), setBooking(null))
  }
  useCalled('GET /api/event/booking', [{ id }], [id], setBooking)
  useCalled('GET /api/event', [{ id }], [id, version], (e) => (setEvent(e), setError(null)), { failed: (e) => setError(e.message) })
  const invited = event && !event.mine && event.answer && event.writable && !event.cancelled
  const head = event ?? occurrence
  const at = head ? new Date(msOf(head.start)) : new Date()
  const organizes = (a: { address?: string }) => !!a.address && a.address === event?.organizer?.address
  const guests = event?.attendees.toSorted((a, b) => Number(organizes(b)) - Number(organizes(a)) || Number(!!b.me) - Number(!!a.me)) ?? []
  const listed = guests.some(organizes)
  const going = guests.filter((a) => a.status === 'accepted').length
  const { notes, dialIn } = splitNotes(event?.description || (booking ? bookingText(booking) : ''))
  return (
    <aside className="event-detail" aria-label={t('Event')} style={eventStyle(color)}>
      <div className="event-detail-tools" role="toolbar" aria-label={t('Event')}>
        {actions && event?.writable && (
          <>
            <Action icon={<Pencil size={16} />} label={t('Edit')} keys={key('calendar-edit')} onClick={() => actions.edit(event.id)} />
            <Action icon={<Copy size={16} />} label={t('Duplicate')} keys={key('calendar-duplicate')} onClick={() => actions.duplicate(event.id)} />
            {(event.mine || event.cancelled) && <Action icon={<Trash2 size={16} />} label={t('Delete')} keys={key('calendar-delete')} onClick={() => actions.remove(event)} />}
          </>
        )}
        <Action icon={<X size={16} />} label={t('Close')} keys="Esc" className="event-detail-close" onClick={onClose} />
      </div>
      {error && <p className="error">{error}</p>}
      {head && (
        <header className="event-detail-head">
          {event?.cancelled && <p className="event-detail-state">{t('Cancelled')}</p>}
          <h2 className={event?.cancelled ? 'cancelled' : undefined}>{head.summary || t('Untitled event')}</h2>
          <p className="event-detail-day">{new Intl.DateTimeFormat(locale(), { weekday: 'long', day: 'numeric', month: 'long' }).format(at)}</p>
          <p className="event-detail-time">
            {whenOf({ start: head.start, end: head.end ?? head.start, allDay: head.allDay }, at)}
            {head.repeats && (
              <span className="event-detail-repeats">
                <Repeat size={12} /> {event?.repeat ? repeatText(event.repeat, { start: at, zone: event.timeZone }) : t('Repeats')}
              </span>
            )}
          </p>
          <p className="calendar-name">
            <span className="dot" /> {calendar ?? event?.calendarName}
          </p>
        </header>
      )}
      {!event && !error && <span className="spinner" />}
      {event && (
        <>
          {/* A cancelled event can't be joined; offer to remove it immediately (matches Outlook). */}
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
            {dialIn && !event.cancelled && <DialInFacts dialIn={dialIn} />}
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
            {event.organizer && !listed && (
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
                        <Avatar small person={{ name: a.name || undefined, address: a.address || undefined }} />
                        <span className="attendee-name">
                          {a.me ? (
                            <span title={a.address}>{t('Me')}</span>
                          ) : onPerson && a.address ? (
                            <button title={t('Show in People')} onClick={() => onPerson(a.address!)}>
                              {a.name || a.address}
                            </button>
                          ) : (
                            a.name || a.address
                          )}
                          {organizes(a) && <span className="muted"> · {t('Organizer')}</span>}
                        </span>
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
                  <EventFileCards files={event.files} />
                </dd>
              </div>
            )}
            {mail && onOpenMail && (
              <div>
                <dt aria-label={t('From the conversation')}>
                  <Mail size={15} />
                </dt>
                <dd className="event-detail-mails">
                  <MailCard mail={mail} onOpen={onOpenMail} />
                  {booking.changed && <MailCard mail={booking.changed} onOpen={onOpenMail} />}
                </dd>
              </div>
            )}
            {notes && (
              <div>
                <dt aria-label={t('Notes')}>
                  <AlignLeft size={15} />
                </dt>
                <dd>
                  <NotesEditor value={notes} readOnly />
                </dd>
              </div>
            )}
          </dl>
        </>
      )}
    </aside>
  )
}

/** Right-click menu of an event: open, edit, duplicate, delete, join, and answer (for invitations). Items depend on the loaded event, which says whether it is the user's own. */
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
  useCalled('GET /api/event', [{ id: occurrence.id }], [occurrence.id], setEvent, { failed: onClose })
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
          ...(movable(event) ? [{ id: 'event-move', label: t('Move to calendar…'), group: 'Event', run: () => actions.moveTo(event) }] : []),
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

/** A right-click on empty time (`at`) or on a day with no time (`at` null). */
export type EmptyMenu = (day: Date, at: Date | null, x: number, y: number) => void

/**
 * The right-click menus of a calendar's events and of its empty time and days, which offer a new event there; `menus`
 * renders the one open. Empty space has no menu while no calendar can take events.
 */
export function useEventMenus({ writable, actions, onOpen, onPick }: { writable: Set<string>; actions: EventActions; onOpen: (o: Occurrence) => void; onPick?: (o: Occurrence) => void }) {
  const [event, setEvent] = useState<{ occurrence: Occurrence; x: number; y: number } | null>(null)
  const [empty, setEmpty] = useState<{ items: Command[]; x: number; y: number } | null>(null)
  const onMenu = (occurrence: Occurrence, x: number, y: number) => (onPick?.(occurrence), setEvent({ occurrence, x, y }))
  const onEmptyMenu: EmptyMenu | undefined = writable.size
    ? (day, at, x, y) =>
        setEmpty({
          x,
          y,
          items: [
            ...(at ? [{ id: 'empty-event', label: t('New event at {time}', { time: clock(at) }), group: '', run: () => actions.create(slotDraft(at), true) }] : []),
            { id: 'empty-all-day', label: t('New all-day event'), group: '', run: () => actions.create(dayDraft(day), true) },
          ],
        })
    : undefined
  const menus = (
    <>
      {event && <EventMenu {...event} writable={writable.has(event.occurrence.calendar)} actions={actions} onOpen={onOpen} onClose={() => setEvent(null)} />}
      {empty && <ContextMenu {...empty} onClose={() => setEmpty(null)} />}
    </>
  )
  return { onMenu, onEmptyMenu, menus }
}
