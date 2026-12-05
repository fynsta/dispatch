import { AlignLeft, Cake, ChevronRight, Mail, MapPin, Paperclip, Phone, Repeat, Trash2, UserRound, Users, X } from 'lucide-react'
import { splitNotes } from '../../../server/calendar/notes.ts'
import { dialInOf, placeOf, type DialIn } from '../../../server/calendar/meetings.ts'
import { NotesEditor } from '../compose/NotesEditor'
import { useCopied } from '../clipboard'
import { turns } from '../../../server/contacts/details.ts'
import { useState, type CSSProperties, type ReactNode } from 'react'
import { MapsButton } from '../components/MapsButton'
import { useCalled } from '../useCalled'
import { useEvent } from './openEvent'
import { msOf } from '../../../server/text/dates.ts'
import { repeatText } from './repeat'
import { GUEST_ANSWERS } from './answers'
import { answeredBy, COUNTED } from '../../../server/calendar/answerWords.ts'
import { EventFileCards } from './EventFiles'
import { GoingButtons } from './GoingButtons'
import { JoinMeeting } from './JoinMeeting'
import { notesOf } from './eventDrafts'
import { dayText, spanWithinDay } from '../times'
import { type EventActions } from './Events'
import { EVENT_ICONS, actionsOn, type EventActionId } from './EventMenu'
import { t, tn } from '../i18n'
import { Avatar } from '../components/Avatar'
import { MailCard } from '../components/MailCard'
import { useKey } from '../keys'
import { linkify } from '../mail/links'
import { Action } from '../components/Action'
import type { Booking, EventData, Occurrence } from '../../../server/api/calendar.js'
import type { CalendarEvent } from '../../../server/calendar/calendarEvent.ts'
import type { TaskMail } from '../../../server/api/tasks.js'

function Place({ location, meeting }: { location: string; meeting: string | null }) {
  const { place, online } = placeOf(location, meeting)
  const parts = linkify(place)
  return (
    <>
      {place &&
        (parts.some((part) => typeof part !== 'string') ? (
          parts
        ) : (
          <MapsButton className="event-place" place={place}>
            {place}
          </MapsButton>
        ))}
      {place && online && ' · '}
      {online && meeting && (
        <a href={meeting} target="_blank" rel="noreferrer">
          {online}
        </a>
      )}
    </>
  )
}

function Fact({ icon, label, className, children }: { icon: ReactNode; label: string; className?: string; children: ReactNode }) {
  return (
    <div>
      <dt aria-label={label}>{icon}</dt>
      <dd className={className}>{children}</dd>
    </div>
  )
}

function DialInFacts({ dialIn }: { dialIn: DialIn }) {
  return (
    <Fact icon={<Phone size={15} />} label={t('Dial in')} className="event-dial-in">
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
    </Fact>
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

type Guest = EventData['attendees'][number]

function Attendees({ guests, organizes, onPerson }: { guests: Guest[]; organizes: (guest: Guest) => boolean; onPerson?: (address: string) => void }) {
  return (
    <>
      <span className="event-guests-count">
        {tn(guests.length, '{n} guest', '{n} guests')}
        <span className="muted"> · {t(COUNTED.accepted, { n: answeredBy(guests, 'accepted') })}</span>
      </span>
      <ul className="attendees">
        {guests.map((a) => (
          <li key={a.address} className={`answer-${a.status}${a.me ? ' attendee-me' : ''}`}>
            <Avatar small person={{ name: a.name || undefined, address: a.address || undefined }} />
            <span className="attendee-name">
              {a.me ? (
                <span title={a.address}>{t('Me')}</span>
              ) : (
                <PersonLink address={a.address} onPerson={onPerson}>
                  {a.name || a.address}
                </PersonLink>
              )}
              {organizes(a) && <span className="muted"> · {t('Organizer')}</span>}
            </span>
            <span className="attendee-answer">{GUEST_ANSWERS[a.status] ? t(GUEST_ANSWERS[a.status]) : a.status}</span>
          </li>
        ))}
      </ul>
    </>
  )
}

function PersonLink({ address, onPerson, className, children }: { address?: string | null; onPerson?: (address: string) => void; className?: string; children: ReactNode }) {
  if (!address || !onPerson) return <span className={className}>{children}</span>
  return (
    <button className={className} title={t('Show in People')} onClick={() => onPerson(address)}>
      {children}
    </button>
  )
}

function BirthdayPerson({ name, address, onPerson }: { name: string; address: string | null; onPerson?: (address: string) => void }) {
  return (
    <PersonLink className="event-detail-person" address={address} onPerson={onPerson}>
      <Avatar person={{ name, address: address ?? undefined }} />
      <span className="event-detail-person-name">{name}</span>
      {address && onPerson && <ChevronRight size={18} className="event-detail-person-go" />}
    </PersonLink>
  )
}

export function EventDetail({ id, occurrence, renamed, style, shownIn, version, actions, keyed, onClose, onPerson, onOpenMail }: { id: string; occurrence?: Occurrence; renamed?: Record<string, string>; style: CSSProperties; shownIn?: { id: string; name: string; color: string | null }[]; version?: number; actions?: EventActions; keyed?: boolean; onClose: () => void; onPerson?: (address: string) => void; onOpenMail?: (mail: TaskMail) => void }) {
  const [event, setEvent] = useState<CalendarEvent | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [booking, setBooking] = useState<Booking | null>(null)
  const mail = booking?.mail
  const key = useKey()
  const [shown, setShown] = useState(id)
  if (shown !== id) {
    setShown(id)
    if (renamed?.[shown] !== id) (setEvent(null), setError(null), setBooking(null))
  }
  useCalled('GET /api/event/booking', [{ id }], [id], setBooking)
  useEvent(id, [id, version], (e) => (setEvent(e), setError(null)), (e) => setError(e.message))
  const head = event ?? occurrence
  const at = head ? new Date(msOf(head.start)) : new Date()
  const organizes = (a: { address?: string }) => !!a.address && a.address === event?.organizer?.address
  const attendees = event?.attendees.toSorted((a, b) => Number(organizes(b)) - Number(organizes(a)) || Number(!!b.me) - Number(!!a.me)) ?? []
  const listed = attendees.some(organizes)
  const { notes, block } = splitNotes(event ? notesOf(event, booking) : '')
  const dialIn = block && dialInOf(block)
  const birthday = occurrence?.kind === 'birthday' || Boolean(event?.birthday)
  const age = event?.birthday && turns(event.birthday.born, at.getFullYear())
  const calendars = shownIn?.length ? shownIn : event ? [{ id: event.calendar, name: event.calendarName, color: null }] : []
  return (
    <aside className="event-detail" aria-label={t('Event')} style={style}>
      <div className="event-detail-tools" role="toolbar" aria-label={t('Event')}>
        {actions &&
          event &&
          Object.entries(actionsOn(event, actions)).map(
            ([id, action]) => action.available && <Action key={id} icon={EVENT_ICONS[id as EventActionId]} label={action.label} keys={keyed ? key(id) : undefined} onClick={action.run} />,
          )}
        <Action icon={<X size={16} />} label={t('Close')} keys="Esc" className="event-detail-close" onClick={onClose} />
      </div>
      {error && <p className="error">{error}</p>}
      {head && (
        <header className="event-detail-head">
          {event?.cancelled && <p className="event-detail-state">{t('Cancelled')}</p>}
          <h2 className={event?.cancelled ? 'cancelled' : undefined}>
            {birthday ? <BirthdayPerson name={head.summary} address={event?.birthday?.of ?? null} onPerson={onPerson} /> : head.summary || t('Untitled event')}
          </h2>
          <p className="event-detail-day">{dayText(at)}</p>
          <p className="event-detail-time">
            {birthday ? (
              <span className="event-detail-tag">
                <Cake size={12} /> {age ? t('Birthday · turns {n}', { n: age }) : t('Birthday')}
              </span>
            ) : (
              <>
                {spanWithinDay(head)}
                {head.repeats && (
                  <span className="event-detail-tag">
                    <Repeat size={12} /> {event?.repeat ? repeatText(event.repeat, { start: at, zone: event.timeZone }) : t('Repeats')}
                  </span>
                )}
              </>
            )}
          </p>
          {calendars.length > 0 && (
            <ul className="event-detail-calendars">
              {calendars.map(({ id, name, color }) => (
                <li key={id} className="event-detail-calendar">
                  <span className="calendar-dot" style={color ? ({ '--calendar': color } as CSSProperties) : undefined} /> {name}
                </li>
              ))}
            </ul>
          )}
        </header>
      )}
      {!event && !error && <span className="spinner" />}
      {event && (
        <>
          {actions && event.cancelled && event.writable && (
            <button className="ghost event-remove" onClick={() => actions.remove(event, { now: true })}>
              <Trash2 size={15} /> {t('Remove from calendar')}
            </button>
          )}
          {event.meeting && !event.cancelled && <JoinMeeting url={event.meeting} />}
          {actions && event.answerable() && (
            <div className="event-going">
              <span>{t('Going?')}</span>
              <GoingButtons answer={event.answer === 'needs-action' ? null : event.answer} organizer={event.organizer} keyOf={key} onAnswer={(value, tell) => actions.answer(event, value, tell)} />
            </div>
          )}
          <dl className="event-facts">
            {dialIn && !event.cancelled && <DialInFacts dialIn={dialIn} />}
            {event.location && (
              <Fact icon={<MapPin size={15} />} label={t('Where')}>
                <Place location={event.location} meeting={event.cancelled ? null : event.meeting} />
              </Fact>
            )}
            {event.organizer && !listed && (
              <Fact icon={<UserRound size={15} />} label={t('Organizer')}>
                {event.organizer.name || event.organizer.address}
                <span className="muted"> · {t('Organizer')}</span>
              </Fact>
            )}
            {event.guests().length > 0 && (
              <Fact icon={<Users size={15} />} label={t('Guests')}>
                <Attendees guests={attendees} organizes={organizes} onPerson={onPerson} />
              </Fact>
            )}
            {event.files.length > 0 && (
              <Fact icon={<Paperclip size={15} />} label={t('Files')}>
                <EventFileCards files={event.files} />
              </Fact>
            )}
            {mail && onOpenMail && (
              <Fact icon={<Mail size={15} />} label={t('From the conversation')} className="event-detail-mails">
                <MailCard mail={mail} onOpen={onOpenMail} />
                {booking.changed && <MailCard mail={booking.changed} onOpen={onOpenMail} />}
              </Fact>
            )}
            {notes && (
              <Fact icon={<AlignLeft size={15} />} label={t('Notes')}>
                <NotesEditor value={notes} readOnly />
              </Fact>
            )}
          </dl>
        </>
      )}
    </aside>
  )
}
