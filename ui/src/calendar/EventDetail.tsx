import { AlignLeft, Cake, ChevronRight, Circle, CircleCheck, ListChecks, Mail, MapPin, Paperclip, Phone, Repeat, Trash2, UserRound, Users, X } from 'lucide-react'
import { splitNotes } from '../../../server/calendar/notes.ts'
import { checklist, keepsList, QUICK_MINUTES } from '../../../server/calendar/plan.ts'
import type { Hours } from '../../../server/calendar/availability.ts'
import type { Answer } from '../../../server/api/routes.ts'
import { HourPairs } from './HourPairs'
import { Checkbox } from '../components/Controls'
import { shownSummary } from './calendar'
import { dialInOf, placeOf, type DialIn } from '../../../server/calendar/meetings.ts'
import { NotesEditor } from '../compose/NotesEditor'
import { useCopied } from '../clipboard'
import { turns } from '../../../server/contacts/details.ts'
import { useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { MapsButton } from '../components/MapsButton'
import { useCalled } from '../useCalled'
import { useEvent } from './openEvent'
import { repeatText } from './repeat'
import { GUEST_ANSWERS } from './answers'
import { answeredBy, COUNTED } from '../../../server/calendar/answerWords.ts'
import { EventFileCards } from './EventFiles'
import { GoingButtons } from './GoingButtons'
import { JoinMeeting } from './JoinMeeting'
import { notesOf } from './eventDrafts'
import { dayText, describe, spanWithinDay } from '../times'
import { type EventActions } from './Events'
import { EVENT_ICONS, TICK, actionsOn, type EventActionId } from './EventMenu'
import { t, tn } from '../i18n'
import { Avatar } from '../components/Avatar'
import { MailCard } from '../mail/MailCard'
import { useKey } from '../keys'
import { linkify } from '../mail/links'
import { Action } from '../components/Action'
import type { Booking, CalendarEvent, Occurrence } from '../../../server/api/calendar.ts'
import type { TaskMail } from '../../../server/api/tasks.ts'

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

type Guest = CalendarEvent['attendees'][number]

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
  const [streak, setStreak] = useState(0)
  const [moving, setMoving] = useState<Answer<'GET /api/plan/moving'> | null>(null)
  const [rereads, setRereads] = useState(0)
  const saving = useRef(0)
  const mail = booking?.mail
  const key = useKey()
  const [shown, setShown] = useState(id)
  if (shown !== id) {
    setShown(id)
    if (renamed?.[shown] !== id) (setEvent(null), setError(null), setBooking(null), setStreak(0), setMoving(null))
  }
  useCalled('GET /api/event/booking', [{ id }], [id], setBooking)
  useEvent(id, [id, version], (e) => (setEvent(e), setError(null)), (e) => setError(e.message))
  const head = event ?? occurrence
  const at = head ? new Date(head.startMs) : new Date()
  const organizes = (a: { address?: string }) => !!a.address && a.address === event?.organizer?.address
  const attendees = event?.attendees.toSorted((a, b) => Number(organizes(b)) - Number(organizes(a)) || Number(!!b.me) - Number(!!a.me)) ?? []
  const listed = attendees.some(organizes)
  const { notes: written, block } = splitNotes(event ? notesOf(event, booking) : '')
  const todo = occurrence?.todo && actions ? occurrence : null
  const { lines, rest: notes } = todo && event && keepsList(event) ? checklist(written) : { lines: [], rest: written }
  const repeated = todo?.repeats ? todo : null
  useCalled('GET /api/plan/streak', repeated && [{ id }], [id, version, repeated?.todo], (counted) => setStreak(counted.streak))
  useCalled('GET /api/plan/moving', todo && [{ id }], [id, version, todo?.todo, rereads], setMoving)
  async function moveBetween(hours: Hours[] | null) {
    setMoving(moving && { ...moving, hours })
    saving.current++
    await actions!.moveBetween(id, hours)
    if (!--saving.current) setRereads((n) => n + 1)
  }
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
            ([id, action]) => action.available && <Action key={id} icon={EVENT_ICONS[id as EventActionId]} label={action.label} keys={keyed ? key(id) : undefined} onClick={action.run} draggable={Boolean(action.onDragStart)} onDragStart={action.onDragStart} />,
          )}
        {todo && <Action icon={todo.todo === 'done' ? <CircleCheck size={16} /> : <Circle size={16} />} label={t(TICK[todo.todo!])} onClick={() => actions!.tick(todo)} />}
        <Action icon={<X size={16} />} label={t('Close')} keys="Esc" className="event-detail-close" onClick={onClose} />
      </div>
      {error && <p className="error">{error}</p>}
      {head && (
        <header className="event-detail-head">
          {event?.cancelled && <p className="event-detail-state">{t('Canceled')}</p>}
          <h2 className={event?.cancelled ? 'cancelled' : undefined}>
            {birthday ? <BirthdayPerson name={head.summary} address={event?.birthday?.of ?? null} onPerson={onPerson} /> : shownSummary({ summary: head.summary, todo: occurrence?.todo }) || t('Untitled event')}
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
                    {repeated && streak > 1 && <span>· {t('{n} in a row', { n: streak })}</span>}
                  </span>
                )}
              </>
            )}
          </p>
          {todo && moving?.from && (
            <p className="event-detail-moved muted">
              {t('Moved from {when}', { when: describe(new Date(moving.from), new Date(), { inSentence: true }) })}
              <button className="link" onClick={() => actions!.putBack(todo)}>
                {t('Put back')}
              </button>
            </p>
          )}
          {todo && moving?.moves && (
            <div className="event-detail-hours">
              <Checkbox label={t('Move only at certain hours')} checked={Boolean(moving.hours)} onChange={(own) => moveBetween(own ? moving.usual : null)} />
              {moving.hours && <HourPairs pairs={moving.hours} onChange={moveBetween} />}
            </div>
          )}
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
          {actions && event.cancelled && !event.inReadOnlyCalendar() && (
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
            {todo && lines.length > 0 && (
              <Fact icon={<ListChecks size={15} />} label={t('To do')}>
                <ul className="event-lines">
                  {lines.map((line, at) => (
                    <li key={at}>
                      <Checkbox label={line.minutes === QUICK_MINUTES ? line.title : t('{title} · {n} min', { title: line.title, n: line.minutes })} checked={line.done} onChange={(done) => actions!.tickLine(todo.id, at, done)} />
                    </li>
                  ))}
                </ul>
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
