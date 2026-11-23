import { AlignLeft, Cake, Copy, FolderInput, Mail, MapPin, Paperclip, Pencil, Phone, Repeat, Trash2, UserRound, Users, Video, X } from 'lucide-react'
import { splitNotes, type DialIn } from '../../../server/calendar/notes.ts'
import { NotesEditor } from '../compose/NotesEditor'
import { browse } from '../browser'
import { useCopied } from '../clipboard'
import { turns } from '../../../server/contacts/details.ts'
import { useState, type ReactElement } from 'react'
import { MapsButton } from '../components/MapsButton'
import { useCalled } from '../useCalled'
import { eventStyle, meetingName } from './calendar'
import { msOf } from '../../../server/text/dates.ts'
import { repeatText } from './repeat'
import { ANSWERS, GUEST_ANSWERS } from './answers'
import { EventFileCards } from './EventFiles'
import { dayDraft, slotDraft } from './eventDrafts'
import { clock, dayText, spanText } from '../times'
import { type EventActions } from './Events'
import { bookingText } from '../mail/bookingText'
import { t, tn } from '../i18n'
import { Avatar } from '../components/Avatar'
import { ContextMenu } from '../components/ContextMenu'
import { MailCard } from '../components/MailCard'
import { named, type Command } from '../components/Palette'
import { titled, useKey } from '../keys'
import { linkify } from '../mail/links'
import { Action } from '../components/Action'
import type { Booking, CalendarEvent, Occurrence } from '../../../server/api/calendar.js'
import type { TaskMail } from '../../../server/api/tasks.js'
import { answerable, movable } from '../../../server/calendar/drafted.ts'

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
    <MapsButton className="event-place" place={place}>
      {place}
    </MapsButton>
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
  const { copied, copy } = useCopied(copies)
  return (
    <button className="event-dial-code" title={t('Copy')} onClick={() => void copy(copies)}>
      {label && <span className="muted">{label}</span>} {copied ? t('Copied') : shown}
    </button>
  )
}


type EventActionId = 'calendar-edit' | 'calendar-move' | 'calendar-duplicate' | 'calendar-delete'
const ICONS: Record<EventActionId, ReactElement> = {
  'calendar-edit': <Pencil size={16} />,
  'calendar-move': <FolderInput size={16} />,
  'calendar-duplicate': <Copy size={16} />,
  'calendar-delete': <Trash2 size={16} />,
}

/**
 * What may be done to an event, by shortcut ID: its page's buttons and its menu take it from here. Its keys run the same
 * actions whatever this says, and they say why where they can't.
 */
function onEvent(event: CalendarEvent, actions: EventActions): Record<EventActionId, { label: string; available: boolean; run: () => void }> {
  return {
    'calendar-edit': { label: t('Edit'), available: event.writable, run: () => actions.edit(event.id) },
    'calendar-move': { label: t('Move to calendar…'), available: event.writable && movable(event), run: () => actions.moveTo(event.id) },
    'calendar-duplicate': { label: t('Duplicate'), available: true, run: () => actions.duplicate(event.id) },
    'calendar-delete': { label: t('Delete'), available: event.writable && (event.mine || event.cancelled), run: () => actions.remove(event) },
  }
}

/**
 * One occurrence in full, beside the calendar or in the day panel, with its actions at the top. Clicking a guest shows
 * them in People. `keyed` shows the calendar's keys, which do other things in the day panel beside the mail.
 */
export function EventDetail({ id, occurrence, renamed, color, calendar, version, actions, keyed, onClose, onPerson, onOpenMail }: { id: string; occurrence?: Occurrence; renamed?: Record<string, string>; color: string; calendar?: string; version?: number; actions?: EventActions; keyed?: boolean; onClose: () => void; onPerson?: (address: string) => void; onOpenMail?: (mail: TaskMail) => void }) {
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
        {actions &&
          event &&
          Object.entries(onEvent(event, actions)).map(
            ([id, action]) => action.available && <Action key={id} icon={ICONS[id as EventActionId]} label={action.label} keys={keyed ? key(id) : undefined} onClick={action.run} />,
          )}
        <Action icon={<X size={16} />} label={t('Close')} keys="Esc" className="event-detail-close" onClick={onClose} />
      </div>
      {error && <p className="error">{error}</p>}
      {head && (
        <header className="event-detail-head">
          {event?.cancelled && <p className="event-detail-state">{t('Cancelled')}</p>}
          <h2 className={event?.cancelled ? 'cancelled' : undefined}>{head.summary || t('Untitled event')}</h2>
          <p className="event-detail-day">{dayText(at)}</p>
          <p className="event-detail-time">
            {spanText(head, { within: true })}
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
          {actions && answerable(event) && (
            <div className="event-going">
              <span>{t('Going?')}</span>
              <div className="segmented" role="group" aria-label={t('Going?')}>
                {ANSWERS.map(({ answer: value, label, key: shortcut }) => (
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
                        <span className="attendee-answer">{GUEST_ANSWERS[a.status] ? t(GUEST_ANSWERS[a.status]) : a.status}</span>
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

/** Right-click menu of an event, or `.`: open, join, what `onEvent` allows, and answer (for invitations), each with its key where `keyed`. */
function EventMenu({
  occurrence,
  x,
  y,
  keyed,
  actions,
  onOpen,
  onClose,
}: {
  occurrence: Occurrence
  x: number
  y: number
  keyed?: boolean
  actions: EventActions
  onOpen: (o: Occurrence) => void
  onClose: () => void
}) {
  const key = useKey()
  const [event, setEvent] = useState<CalendarEvent | null>(null)
  useCalled('GET /api/event', [{ id: occurrence.id }], [occurrence.id], setEvent, { failed: onClose })
  if (!event) return null
  const keys = (id: string) => (keyed ? key(id) : undefined)
  const on = onEvent(event, actions)
  const item = (id: EventActionId, more?: Partial<Command>): Command[] => (on[id].available ? [{ id, label: on[id].label, group: 'Event', keys: keys(id), run: on[id].run, ...more }] : [])
  const items: Command[] = [
    { id: 'event-open', label: t('Open'), group: 'Event', keys: keys('calendar-open'), run: () => onOpen(occurrence) },
    ...(event.meeting ? [{ id: 'event-join', ...named('Join {meeting}', { meeting: meetingName(event.meeting) }), group: 'Event', run: () => browse(event.meeting!) }] : []),
    ...item('calendar-edit'),
    ...item('calendar-move'),
    ...item('calendar-duplicate'),
    ...(answerable(event)
      ? ANSWERS.filter(({ answer }) => answer !== event.answer).map(({ answer: value, going, key: answerKey }) => ({
          id: `event-${value}`,
          label: t(going),
          group: 'Event',
          keys: keys(answerKey),
          run: () => actions.answer(event, value),
        }))
      : []),
    ...item('calendar-delete', { danger: true }),
  ]
  return <ContextMenu x={x} y={y} items={items} withKeys={keyed} onClose={onClose} />
}

/** A right-click on empty time (`at`) or on a day with no time (`at` null). */
export type EmptyMenu = (day: Date, at: Date | null, x: number, y: number) => void

/**
 * The right-click menus of a calendar's events and of its empty time and days, which offer a new event there; `menus`
 * renders the one open. Empty space has no menu while no calendar can take events.
 */
export function useEventMenus({ writable, keyed, actions, onOpen, onPick }: { writable: Set<string>; keyed?: boolean; actions: EventActions; onOpen: (o: Occurrence) => void; onPick?: (o: Occurrence) => void }) {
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
      {event && <EventMenu {...event} keyed={keyed} actions={actions} onOpen={onOpen} onClose={() => setEvent(null)} />}
      {empty && <ContextMenu {...empty} onClose={() => setEmpty(null)} />}
    </>
  )
  return { onMenu, onEmptyMenu, menus }
}
