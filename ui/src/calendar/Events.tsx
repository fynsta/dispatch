import { AlignLeft, Bell, CalendarPlus, ChevronDown, Clock, MapPin, Repeat, Sun, Users, Video, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import { AddressInput } from '../compose/AddressInput'
import { PlaceInput } from './PlaceInput'
import { call, formatPerson, type Account, type CalendarEvent, type CalendarInfo, type EventDraft, type Person, type Rsvp, type Which as Occurrences } from '../api'
import { addDays, dayKey, endOf, hereZone, instantIn, linkOf, meetingName, msOf, repeatChoices, ruleText, sameRule, startOfDay, wallOf, whenOf, withoutEnd, type Occurrence } from './calendar'
import { colorOf } from './Calendars'
import { Confirm } from '../components/Confirm'
import { DatePicker } from '../components/DatePicker'
import { TimePicker } from '../components/TimePicker'
import { locale, phrase, t, tn, tx } from '../i18n'
import { shown } from '../keys'
import { computer } from '../platform'
import { parseEvent, type EventLine } from '../times'

/*
 * Making and changing events: a line that reads what it is given ("Lunch with Anna tomorrow 12:30 at Café Rosa"), the
 * whole editor, and what the calendar asks before changing or deleting, such as whether a change to a repeating event is
 * to this one, this one and those after it, or all of them. `useEventActions` holds the dialogs, for the calendar, the
 * day beside the mail and the palette to share.
 */

/** A new event's time, drawn while it is being made; `made` once it is, until the calendar shows it. */
export type Pending = { start: string; end: string; made: boolean }

// The type of the dialog below, which shares its name.
export type Which = Occurrences

export type EventActions = {
  /** A new event, from a line, or in the editor with what `draft` fills in. */
  create: (draft?: Partial<EventDraft> & { calendar?: string }, editor?: boolean) => void
  edit: (id: string) => void
  /**
   * Deletes an event after asking; `now`, at once, as Outlook removes a meeting called off, and of a repeating one only
   * this occurrence; `then`, what else happens once it is gone.
   */
  remove: (o: Pick<Occurrence, 'id' | 'summary' | 'repeats'>, how?: { now?: boolean; then?: () => void }) => void
  answer: (o: Pick<Occurrence, 'id' | 'summary' | 'repeats'>, answer: Rsvp) => void
  /** Moves an occurrence, or changes how long it is, by dragging it; `allDay` to other days, all day still. */
  move: (o: Occurrence, start: Date, end: Date, allDay?: boolean) => Promise<boolean>
  /** A copy of an event at another time, by dragging it with ⌥ held: once, in its calendar if it can have events. */
  copy: (o: Pick<Occurrence, 'id'>, start: Date, end: Date) => Promise<boolean>
  /** The editor, with a copy of an event filled in. */
  duplicate: (id: string) => void
}

const LAST_CALENDAR = 'event-calendar'
export const REMINDERS: [number, string][] = [
  [0, phrase('When it starts')],
  [5, phrase('5 minutes before')],
  [10, phrase('10 minutes before')],
  [15, phrase('15 minutes before')],
  [30, phrase('30 minutes before')],
  [60, phrase('1 hour before')],
  [120, phrase('2 hours before')],
  [1440, phrase('1 day before')],
  [10080, phrase('1 week before')],
]
// An all-day event's, by minutes before its day's midnight.
export const DAY_REMINDERS: [number, string][] = [
  [-540, phrase('On the day at 9:00')],
  [900, phrase('The day before at 9:00')],
  [2340, phrase('Two days before at 9:00')],
  [9540, phrase('A week before at 9:00')],
]
const MOST_REMINDERS = 5

/** The reminders an event has unless it says: a timed one ten minutes before it, an all-day one none. */
export const defaultReminders = (allDay: boolean): number[] => (allDay ? [] : [10])

/**
 * Whether Google or Microsoft keeps every reminder given (as the server's `keptBy` says): Google five before it starts,
 * Microsoft one; Dispatch keeps the others, and only it reminds of them.
 */
const keepsAll = (kind: string | undefined, reminders: number[]) => {
  const before = reminders.filter((m) => m >= 0).length
  return kind === 'google' ? before === reminders.length : kind === 'microsoft' ? reminders.length <= 1 && before === reminders.length : true
}
const SAID = { accepted: phrase('You said yes to {event}'), tentative: phrase('You said maybe to {event}'), declined: phrase('You said no to {event}') }
// What the calendar asks before changing a repeating event, by what it is to do; how it repeats is never one's alone.
const ASKS = {
  delete: phrase('Delete {event}?'),
  move: phrase('Move {event}?'),
  change: phrase('Change {event}?'),
  repeat: phrase('Change how {event} repeats?'),
}

/** The calendars events can be made in: an account's that it may write to, those shown first. */
export const writableOf = (calendars: CalendarInfo[]) => calendars.filter((c) => c.writable && c.source !== 'subscription').sort((a, b) => Number(a.hidden) - Number(b.hidden))

/** The calendar a new event goes in: the one last used, while it can still have events, or else the first. */
function defaultCalendar(calendars: CalendarInfo[]) {
  const writable = writableOf(calendars)
  let last: string | null = null
  try {
    last = localStorage.getItem(LAST_CALENDAR)
  } catch {
    // Remembering the calendar is a convenience only.
  }
  return writable.find((c) => c.id === last) ?? writable[0] ?? null
}

const remember = (calendar: string) => {
  try {
    localStorage.setItem(LAST_CALENDAR, calendar)
  } catch {
    // As above.
  }
}

/** The people in a list typed into an address field: "Anna <anna@example.com>, ben@example.com". */
export function peopleIn(text: string): Person[] {
  const parts = text.match(/("[^"]*"|[^,;])+/g) ?? []
  return parts
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const angled = part.match(/^(.*?)\s*<([^>]+)>$/)
      return angled
        ? {
            name: angled[1].replace(/^"|"$/g, '').trim(),
            address: angled[2].trim().toLowerCase(),
          }
        : { name: '', address: part.toLowerCase() }
    })
    .filter((p) => /^[^\s@]+@[^\s@]+$/.test(p.address))
}

/** A line read as a draft: an hour, or the day, from its start, and how it repeats. */
function draftOf(line: EventLine): Partial<EventDraft> {
  if (!line.start || !line.end) return { summary: line.summary, location: line.location }
  return {
    summary: line.summary,
    location: line.location,
    allDay: line.allDay,
    start: line.allDay ? dayKey(line.start) : line.start.toISOString(),
    end: line.allDay ? dayKey(line.end) : line.end.toISOString(),
    ...(line.repeat && { repeat: line.repeat }),
  }
}

/** When a draft is, as the views say it. */
const whenText = (draft: Pick<EventDraft, 'start' | 'end' | 'allDay'>) =>
  `${new Intl.DateTimeFormat(locale(), { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(msOf(draft.start)))}, ${whenOf(draft, new Date(msOf(draft.start)))}`

/** A new event in one line, read as it is typed; ↵ makes it, Tab opens the editor with it. */
export function QuickEvent({
  calendars,
  accounts,
  onMake,
  onEditor,
  onClose,
}: {
  calendars: CalendarInfo[]
  accounts: Account[]
  onMake: (calendar: string, draft: Partial<EventDraft>) => Promise<void>
  onEditor: (draft: Partial<EventDraft> & { calendar?: string }) => void
  onClose: () => void
}) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const calendar = defaultCalendar(calendars)
  const line = useMemo(() => parseEvent(text), [text])
  const draft = draftOf(line)

  async function make() {
    if (!calendar || busy) return
    if (!line.summary.trim()) return setError(t('Give the event a name, as “Lunch with Anna tomorrow 12:30”.'))
    if (!draft.start) return setError(t('Give the event a time, as “tomorrow 12:30” or “fri 3pm”, or press Tab for the editor.'))
    setBusy(true)
    setError(null)
    try {
      await onMake(calendar.id, draft)
      onClose()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Enter') make()
    else if (e.key === 'Tab' && !e.shiftKey) (onClose(), onEditor({ ...draft, calendar: calendar?.id }))
    else if (e.key === 'Escape') onClose()
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <div className="scrim high" onMouseDown={onClose}>
      <div className="palette quick-event" onMouseDown={(e) => e.stopPropagation()} onKeyDown={onKeyDown}>
        <label className="palette-input">
          <CalendarPlus size={16} />
          <input
            autoFocus
            aria-label={t('New event')}
            value={text}
            disabled={busy}
            onChange={(e) => (setText(e.target.value), setError(null))}
            placeholder={t('New event… “Lunch with Anna tomorrow 12:30 for 1h at Café Rosa”')}
          />
        </label>
        <div className="palette-list">
          {!calendar ? (
            <div className="palette-item muted">{shown(t('No calendar can have events yet: ⌘K → Manage calendars shows an account’s.'))}</div>
          ) : (
            <>
              <div className="palette-item quick-event-read" aria-live="polite">
                <span className="dot" style={{ background: colorOf(calendar, accounts) }} />
                <span className="quick-event-what">{line.summary || <span className="muted">{t('Untitled event')}</span>}</span>
                <span className="muted">
                  <Clock size={12} /> {draft.start ? whenText(draft as EventDraft) : t('No time yet')}
                </span>
                {line.location && (
                  <span className="muted">
                    <MapPin size={12} /> {line.location}
                  </span>
                )}
                {line.repeat && line.start && (
                  <span className="muted">
                    <Repeat size={12} /> {ruleText(line.repeat, line.start)}
                  </span>
                )}
              </div>
              {error ? (
                <div className="palette-item danger" role="alert">
                  {error}
                </div>
              ) : (
                <div className="palette-item muted small">
                  {tx('{enter} in {calendar} · {tab} for the calendar, guests and more', {
                    enter: busy ? <span key="enter" className="spinner inline" /> : <kbd key="enter">↵</kbd>,
                    calendar: calendar.name,
                    tab: <kbd key="tab">Tab</kbd>,
                  })}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}

/** The fields of the editor, as typed: dates and times on the clock in `zone`. */
type Fields = {
  calendar: string
  summary: string
  location: string
  description: string
  allDay: boolean
  startDate: string
  startTime: string
  endDate: string
  endTime: string
  zone: string
  endZone: string
  guests: string
  reminders: number[]
  meeting: boolean
  /** A meeting link given, kept as a "Join:" line atop the notes, which the event view's Join takes. */
  link: string
  /** How it repeats, without its end: '' for not at all, KEPT for a way the editor can't show, kept as it is. */
  repeat: string
  ends: 'never' | 'on' | 'after'
  /** The last day it repeats on, and how many times, as `ends` says. */
  until: string
  count: number
}

const KEPT = 'kept'

function fieldsOf(event: CalendarEvent | null, draft: (Partial<EventDraft> & { calendar?: string }) | null, calendar: CalendarInfo | null): Fields {
  const zone = event?.timeZone ?? draft?.timeZone ?? hereZone()
  const endZone = event?.endTimeZone ?? draft?.endTimeZone ?? zone
  const nextHour = new Date(Math.ceil(Date.now() / 3600_000) * 3600_000)
  const source = event ?? draft
  // A link given before, in the notes, shows in its own field.
  const given = Boolean(event?.meeting && joinLine(event.meeting).test(source?.description ?? ''))
  const notes = given ? (source!.description ?? '').replace(joinLine(event!.meeting!), '').trim() : (source?.description ?? '')
  const allDay = Boolean(source?.allDay)
  const start = source?.start ? new Date(msOf(source.start)) : nextHour
  const rule = event ? event.repeat : (draft?.repeat ?? null)
  const ending = rule ? endOf(rule, event?.timeZone ?? draft?.timeZone) : null
  const end = source?.end ? new Date(msOf(source.end)) : allDay ? addDays(start, 1) : new Date(start.getTime() + 3600_000)
  // An all-day event ends the day after its last, which the editor shows as its last day.
  const [from, to] = allDay
    ? [
        { date: dayKey(start), time: '09:00' },
        { date: dayKey(addDays(end, -1)), time: '10:00' },
      ]
    : [wallOf(start, zone), wallOf(end, endZone)]
  return {
    calendar: event?.calendar ?? draft?.calendar ?? calendar?.id ?? '',
    summary: source?.summary ?? '',
    location: source?.location ?? '',
    description: notes,
    allDay,
    startDate: from.date,
    startTime: from.time,
    endDate: to.date,
    endTime: to.time,
    zone,
    endZone,
    guests: (event?.attendees ?? draft?.guests ?? [])
      .filter((g) => g.address !== event?.organizer?.address || !event?.mine)
      .map((g) => formatPerson(g))
      .join(', '),
    reminders: (event ? event.reminders : draft?.reminders) ?? defaultReminders(allDay),
    meeting: false,
    link: given ? event!.meeting! : '',
    repeat: rule ? withoutEnd(rule) : event?.repeats ? KEPT : '',
    ends: ending ? ('count' in ending ? 'after' : 'on') : 'never',
    until: ending && 'until' in ending ? ending.until : dayKey(addDays(start, 28)),
    count: ending && 'count' in ending ? ending.count : 10,
  }
}

/** How the fields repeat, as a rule with its end; null for not at all, and undefined when it is kept as it was. */
function ruleFrom(fields: Fields) {
  if (fields.repeat === KEPT) return undefined
  if (!fields.repeat) return null
  const end = fields.ends === 'on' ? `;UNTIL=${fields.until.replace(/-/g, '')}` : fields.ends === 'after' ? `;COUNT=${Math.max(1, Math.round(fields.count) || 1)}` : ''
  return `${fields.repeat}${end}`
}

/** The fields as a draft: the times as instants, or days all day. */
function draftFrom(fields: Fields): EventDraft {
  const start = fields.allDay ? fields.startDate : instantIn(fields.startDate, fields.startTime, fields.zone).toISOString()
  const endDay = fields.endDate < fields.startDate ? fields.startDate : fields.endDate
  const end = fields.allDay ? dayKey(addDays(new Date(`${endDay}T00:00:00`), 1)) : instantIn(fields.endDate, fields.endTime, fields.endZone).toISOString()
  return {
    summary: fields.summary.trim(),
    location: fields.location.trim(),
    description: [linkOf(fields.link) && `Join: ${linkOf(fields.link)}`, fields.description.trim()].filter(Boolean).join('\n\n'),
    allDay: fields.allDay,
    start,
    end,
    ...(!fields.allDay && { timeZone: fields.zone }),
    ...(!fields.allDay && fields.endZone !== fields.zone && { endTimeZone: fields.endZone }),
    guests: peopleIn(fields.guests),
    reminders: fields.reminders,
    ...(fields.meeting && { meeting: true }),
    ...(ruleFrom(fields) !== undefined && { repeat: ruleFrom(fields) }),
  }
}

/** The "Join:" line that gives a meeting link in an event's notes, with what follows it. */
const joinLine = (link: string) => new RegExp(`^Join: ${link.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[ \t]*(\r?\n)*`, 'm')

/** What changed between the event as it was and the editor's draft, so a change sends only that. */
function changes(before: EventDraft, after: EventDraft): Partial<EventDraft> {
  const patch: Partial<EventDraft> = {}
  for (const field of ['summary', 'location', 'description'] as const) if (before[field] !== after[field]) patch[field] = after[field]
  if (before.start !== after.start || before.end !== after.end || before.allDay !== after.allDay || before.timeZone !== after.timeZone || before.endTimeZone !== after.endTimeZone) {
    Object.assign(patch, {
      start: after.start,
      end: after.end,
      allDay: after.allDay,
      timeZone: after.timeZone,
      ...(after.endTimeZone && { endTimeZone: after.endTimeZone }),
    })
  }
  if (before.guests.map((g) => g.address).join() !== after.guests.map((g) => g.address).join()) patch.guests = after.guests
  if (before.reminders?.join() !== after.reminders?.join()) patch.reminders = after.reminders
  if (after.meeting) patch.meeting = true
  if (before.repeat !== after.repeat && after.repeat !== undefined) patch.repeat = after.repeat
  return patch
}

function rezoned(fields: Fields, zone: string, endZone: string): Fields {
  const start = wallOf(instantIn(fields.startDate, fields.startTime, fields.zone), zone)
  const end = wallOf(instantIn(fields.endDate, fields.endTime, fields.endZone), endZone)
  return { ...fields, zone, endZone, startDate: start.date, startTime: start.time, endDate: end.date, endTime: end.time }
}

function ZonePicker({ label, value, onChange }: { label: string; value: string; onChange: (zone: string) => void }) {
  const named = (z: string) => z.replace(/_/g, ' ')
  return (
    <label className={value === hereZone() ? 'event-zone event-zone-here' : 'event-zone'} title={`${label}: ${named(value)}`}>
      <span className="event-zone-name" aria-hidden>
        {named(value.split('/').pop()!)}
      </span>
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
        {[...new Set([hereZone(), value, ...allZones()])].map((z) => (
          <option key={z} value={z}>
            {z === hereZone() ? computer(t('{zone} (this Mac)', { zone: named(z) })) : named(z)}
          </option>
        ))}
      </select>
    </label>
  )
}

let zones: string[] | null = null
const allZones = () => (zones ??= (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('timeZone') ?? [hereZone()])

/**
 * The whole editor, for a new event (`draft`) or one to change (`event`): what, when and in which zone, where, who comes,
 * when to remind, and a Meet or Teams link where the account's provider makes one. ⌘↵ saves.
 */
export function EventEditor({
  event,
  draft,
  calendars,
  accounts,
  onSave,
  onClose,
}: {
  event: CalendarEvent | null
  draft: (Partial<EventDraft> & { calendar?: string }) | null
  calendars: CalendarInfo[]
  accounts: Account[]
  onSave: (calendar: string, draft: EventDraft, patch: Partial<EventDraft>) => Promise<void>
  onClose: () => void
}) {
  const writable = writableOf(calendars)
  const initial = useMemo(() => fieldsOf(event, draft, defaultCalendar(calendars)), [event?.id])
  const [fields, setFields] = useState<Fields>(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // A timed event on one day shows its end date only once asked for.
  const [otherDay, setOtherDay] = useState(false)
  const title = useRef<HTMLInputElement>(null)
  useEffect(() => title.current?.focus(), [])
  const set = <K extends keyof Fields>(key: K, value: Fields[K]) => (setFields((f) => ({ ...f, [key]: value })), setError(null))
  const calendar = calendars.find((c) => c.id === fields.calendar)
  const kind = accounts.find((a) => a.id === calendar?.source)?.kind
  const maker = kind === 'google' ? 'Google Meet' : kind === 'microsoft' ? 'Teams' : null
  // A link Google or Microsoft made, which is theirs to keep: neither given in the notes nor in the place.
  const made = event?.meeting && !initial.link && !(event.location ?? '').includes(event.meeting) ? event.meeting : null

  async function save(e?: FormEvent) {
    e?.preventDefault()
    if (busy) return
    if (!fields.calendar) return setError(t('Pick a calendar for the event.'))
    if (fields.link.trim() && !linkOf(fields.link)) return setError(t('The meeting link is not a web address.'))
    const after = draftFrom(fields)
    if (msOf(after.end) < msOf(after.start)) return setError(t('The event ends before it starts.'))
    if (fields.repeat && fields.repeat !== KEPT && fields.ends === 'on' && fields.until < fields.startDate) return setError(t('It stops repeating before it starts.'))
    setBusy(true)
    setError(null)
    try {
      await onSave(fields.calendar, after, changes(draftFrom(initial), after))
      remember(fields.calendar)
      onClose()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) save()
    // The guests' suggestions close on Esc first, before it reaches here.
    else if (e.key === 'Escape') onClose()
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  // Moving the start moves the end with it, as long as it was.
  function setStart(date: string, time: string) {
    const length = instantIn(fields.endDate, fields.endTime, fields.endZone).getTime() - instantIn(fields.startDate, fields.startTime, fields.zone).getTime()
    const end = wallOf(new Date(instantIn(date, time, fields.zone).getTime() + Math.max(0, length)), fields.endZone)
    const days = Math.round((new Date(`${fields.endDate}T00:00:00`).getTime() - new Date(`${fields.startDate}T00:00:00`).getTime()) / 86_400_000)
    setFields((f) => ({
      ...f,
      startDate: date,
      startTime: time,
      ...(f.allDay
        ? {
            endDate: dayKey(addDays(new Date(`${date}T00:00:00`), Math.max(0, days))),
          }
        : { endDate: end.date, endTime: end.time }),
    }))
  }

  // A row of the editor: an icon for what it is, and its field.
  const row = (icon: ReactNode, control: ReactNode, className = '') => (
    <div className={`event-row ${className}`.trim()}>
      <span className="event-row-icon" aria-hidden>
        {icon}
      </span>
      <div className="event-row-field">{control}</div>
    </div>
  )
  // The reminders it can have, all day or not, and any other it has.
  const choices = fields.allDay ? DAY_REMINDERS : REMINDERS
  const reminderChoices = (minutes: number): [number, string][] =>
    choices.some(([m]) => m === minutes)
      ? choices
      : [...choices, [minutes, minutes < 0 ? tn(-minutes, '{n} minute after it starts', '{n} minutes after it starts') : tn(minutes, '{n} minute before', '{n} minutes before')]]
  // All day or not, the reminders it has unless it says become those of the other kind.
  const allDay = (on: boolean) => {
    set('allDay', on)
    if (fields.reminders.join() === defaultReminders(!on).join()) set('reminders', defaultReminders(on))
  }
  const setReminder = (i: number, minutes: number) => set('reminders', fields.reminders.map((m, j) => (j === i ? minutes : m)))
  const addReminder = () => set('reminders', [...fields.reminders, choices.find(([m]) => !fields.reminders.includes(m))?.[0] ?? choices[0][0]])

  return (
    <div className="scrim high" onMouseDown={onClose}>
      <form
        className="sheet event-editor"
        aria-label={event ? t('Edit event') : t('New event')}
        style={{ '--event': colorOf(calendar, accounts) } as CSSProperties}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
        onSubmit={save}
      >
        <div className="event-editor-head">
          <span className="event-editor-kind">{event ? t('Edit event') : t('New event')}</span>
          <label className="event-calendar-pick" title={t('Calendar')}>
            <span className="dot" />
            <select aria-label={t('Calendar')} value={fields.calendar} disabled={Boolean(event)} onChange={(e) => set('calendar', e.target.value)}>
              {(event ? calendars.filter((c) => c.id === event.calendar) : writable).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            {!event && <ChevronDown size={13} />}
          </label>
        </div>
        <input ref={title} className="event-title-input" aria-label={t('Title')} placeholder={t('Add a title')} value={fields.summary} onChange={(e) => set('summary', e.target.value)} />

        {row(
          <Clock size={16} />,
          <>
            <div className="event-when-line">
              <DatePicker label={t('Start date')} value={fields.startDate} onChange={(day) => setStart(day, fields.startTime)} />
              {!fields.allDay && (
                <span className="event-when-time">
                  <TimePicker label={t('Start time')} value={fields.startTime} onChange={(time) => setStart(fields.startDate, time)} />
                  {fields.endZone !== fields.zone && <ZonePicker label={t('Start time zone')} value={fields.zone} onChange={(zone) => setFields((f) => rezoned(f, zone, f.endZone))} />}
                </span>
              )}
              <span className="event-when-to">–</span>
              {(fields.allDay || otherDay || fields.endDate !== fields.startDate) && (
                <DatePicker label={t('End date')} value={fields.endDate} min={fields.startDate} onChange={(day) => set('endDate', day)} />
              )}
              {!fields.allDay && (
                <span className="event-when-time">
                  <TimePicker label={t('End time')} value={fields.endTime} onChange={(time) => set('endTime', time)} />
                  {fields.endZone === fields.zone ? (
                    <ZonePicker label={t('Time zone')} value={fields.zone} onChange={(zone) => setFields((f) => rezoned(f, zone, zone))} />
                  ) : (
                    <ZonePicker label={t('End time zone')} value={fields.endZone} onChange={(zone) => setFields((f) => rezoned(f, f.zone, zone))} />
                  )}
                </span>
              )}
            </div>
          </>,
          'event-row-when',
        )}
        {row(
          <Sun size={16} />,
          <div className="event-allday">
            <label className="switch">
              <input type="checkbox" role="switch" checked={fields.allDay} onChange={(e) => allDay(e.target.checked)} />
              <span>{t('All day')}</span>
            </label>
            {!fields.allDay && !otherDay && fields.endDate === fields.startDate && (
              <button type="button" className="link" onClick={() => setOtherDay(true)}>
                {t('Ends another day')}
              </button>
            )}
          </div>,
        )}
        {row(<Repeat size={16} />, <RepeatField fields={fields} onChange={(changed) => (setFields((f) => ({ ...f, ...changed })), setError(null))} />, 'event-row-repeat')}
        {row(<MapPin size={16} />, <PlaceInput label={t('Where')} placeholder={t('Add a place or link')} value={fields.location} onChange={(v) => set('location', v)} />)}
        {(!event || event.mine) && row(<Users size={16} />, <AddressInput label={t('Guests')} placeholder={t('Add guests')} value={fields.guests} onChange={(v) => set('guests', v)} />)}
        {row(
          <Video size={16} />,
          made ? (
            <p className="event-made-link">
              <a href={made} target="_blank" rel="noreferrer">
                {meetingName(made)}
              </a>
              <span className="muted"> · {kind === 'microsoft' ? t('made by Microsoft') : t('made by Google')}</span>
            </p>
          ) : fields.meeting ? (
            <p className="event-made-link">
              {t('A {meeting} link is made with the event.', { meeting: maker! })}{' '}
              <button type="button" className="link" onClick={() => set('meeting', false)}>
                {t('Don’t')}
              </button>
            </p>
          ) : (
            <>
              <input inputMode="url" spellCheck={false} aria-label={t('Meeting link')} placeholder={t('Add a Zoom, Teams or Meet link')} value={fields.link} onChange={(e) => set('link', e.target.value)} />
              {maker && !fields.link.trim() && (
                <button type="button" className="link event-make-link" onClick={() => set('meeting', true)}>
                  {t('Or make a {meeting} link', { meeting: maker })}
                </button>
              )}
            </>
          ),
        )}
        {row(
          <Bell size={16} />,
          <div className="event-reminders">
            {fields.reminders.map((minutes, i) => (
              <span key={i} className="event-reminder">
                <select aria-label={t('Reminder {n}', { n: i + 1 })} value={String(minutes)} onChange={(e) => setReminder(i, Number(e.target.value))}>
                  {reminderChoices(minutes).map(([m, label]) => (
                    <option key={m} value={String(m)}>
                      {t(label)}
                    </option>
                  ))}
                </select>
                <button type="button" className="icon small" aria-label={t('Remove reminder {n}', { n: i + 1 })} title={t('Remove')} onClick={() => set('reminders', fields.reminders.filter((_, j) => j !== i))}>
                  <X size={14} />
                </button>
              </span>
            ))}
            {!fields.reminders.length && <span className="muted">{t('No reminder')}</span>}
            {fields.reminders.length < MOST_REMINDERS && (
              <button type="button" className="link" onClick={addReminder}>
                {fields.reminders.length ? t('Add another') : t('Add a reminder')}
              </button>
            )}
            {!keepsAll(kind, fields.reminders) && (
              <p className="muted small event-reminders-note">
                {computer(kind === 'google' ? t('Google keeps only reminders before an event starts; the others remind on this Mac alone.') : t('Outlook keeps one reminder; the others remind on this Mac alone.'))}
              </p>
            )}
          </div>,
        )}
        {row(<AlignLeft size={16} />, <textarea aria-label={t('Notes')} placeholder={t('Add notes')} rows={3} value={fields.description} onChange={(e) => set('description', e.target.value)} />, 'event-row-notes')}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="confirm-actions">
          <button type="button" className="ghost" onClick={onClose}>
            {t('Cancel')} <kbd>Esc</kbd>
          </button>
          <button type="submit" className="primary" disabled={busy}>
            {busy ? <span className="spinner inline" /> : event ? t('Save') : t('Make event')} <kbd>{shown('⌘↵')}</kbd>
          </button>
        </div>
      </form>
    </div>
  )
}

/** The editor's row for how an event repeats: how often, from its start, and until when. */
function RepeatField({ fields, onChange }: { fields: Fields; onChange: (changed: Partial<Fields>) => void }) {
  const start = new Date(`${fields.startDate}T00:00:00`)
  const choices = repeatChoices(start)
  // A rule the choices say too shows as that choice, one they don't as itself.
  const chosen = choices.find(([rule]) => fields.repeat && fields.repeat !== KEPT && sameRule(rule, fields.repeat, start))?.[0] ?? fields.repeat
  const own = chosen && chosen !== KEPT && !choices.some(([rule]) => rule === chosen) ? [[chosen, ruleText(chosen, start)] as [string, string]] : []
  return (
    <div className="event-repeat-line">
      <select aria-label={t('Repeat')} value={chosen} onChange={(e) => onChange({ repeat: e.target.value })}>
        <option value="">{t('Doesn’t repeat')}</option>
        {fields.repeat === KEPT && <option value={KEPT}>{t('Repeats as set elsewhere')}</option>}
        {[...choices, ...own].map(([rule, label]) => (
          <option key={rule} value={rule}>
            {label}
          </option>
        ))}
      </select>
      {fields.repeat && fields.repeat !== KEPT && (
        <>
          <select aria-label={t('Ends')} value={fields.ends} onChange={(e) => onChange({ ends: e.target.value as Fields['ends'] })}>
            <option value="never">{t('Forever')}</option>
            <option value="on">{t('Until')}</option>
            <option value="after">{t('For')}</option>
          </select>
          {fields.ends === 'on' && <DatePicker label={t('Last day')} value={fields.until} min={fields.startDate} onChange={(day) => onChange({ until: day })} />}
          {fields.ends === 'after' && (
            <label className="event-repeat-count">
              <input type="number" aria-label={t('Times')} min={1} max={999} value={fields.count} onChange={(e) => onChange({ count: Number(e.target.value) })} /> {tn(fields.count, 'time', 'times')}
            </label>
          )}
        </>
      )}
    </div>
  )
}

/**
 * Asks which occurrences of a repeating event to change or delete: T this one, F this one and those after it, A all of
 * them, Esc none; `offered` leaves some out, as how it repeats is never one occurrence's alone.
 */
export function Which({
  title,
  question,
  offered = ['one', 'following', 'all'],
  onPick,
  onClose,
}: {
  title: string
  question: string
  offered?: Which[]
  onPick: (which: Which) => void
  onClose: () => void
}) {
  const first = useRef<HTMLButtonElement>(null)
  useEffect(() => first.current?.focus(), [])
  // Picked before it closes, which would otherwise say neither was.
  const pick = (which: Which) => (onPick(which), onClose())
  const KEYS: Record<string, Which> = { t: 'one', f: 'following', a: 'all' }
  function onKeyDown(e: KeyboardEvent) {
    const which = KEYS[e.key.toLowerCase()]
    if (e.key === 'Escape') onClose()
    else if (which && offered.includes(which)) pick(which)
    else return
    e.preventDefault()
    e.stopPropagation()
  }
  const button = (which: Which, label: string, key: string) =>
    offered.includes(which) && (
      <button ref={which === offered[0] ? first : undefined} className={which === offered[0] ? 'primary' : 'ghost'} onClick={() => pick(which)}>
        {label} <kbd>{key}</kbd>
      </button>
    )
  return (
    <div className="scrim high" onMouseDown={onClose}>
      <div className="sheet confirm which" role="alertdialog" aria-label={title} onMouseDown={(e) => e.stopPropagation()} onKeyDown={onKeyDown}>
        <h2>{title}</h2>
        {question && <p className="muted">{question}</p>}
        <div className="confirm-actions">
          <button className="ghost" onClick={onClose}>
            {t('Cancel')} <kbd>Esc</kbd>
          </button>
          {button('all', t('All events'), 'A')}
          {button('following', t('This and following'), 'F')}
          {button('one', t('This event'), 'T')}
        </div>
      </div>
    </div>
  )
}

type Dialog =
  | { name: 'quick' }
  | { name: 'editor'; event: CalendarEvent | null; draft: (Partial<EventDraft> & { calendar?: string }) | null }
  | { name: 'which'; title: string; question: string; offered?: Which[]; onPick: (which: Which) => void; onCancel: () => void }
  | { name: 'confirm'; title: string; detail: string; confirm: string; onConfirm: () => void }

/**
 * What the calendar does to events, and the dialogs it asks in; `notify` says what was done, or what went wrong. The
 * calendar is fetched again by the server's news of the change.
 */
export function useEventActions({ calendars, accounts, notify }: { calendars: CalendarInfo[]; accounts: Account[]; notify: (text: string) => void }) {
  const [dialog, setDialog] = useState<Dialog | null>(null)
  // The time a new event takes, drawn in the calendar while the editor is open and, once it is `made`, until the calendar
  // has loaded it and says so with `settle`, so that nothing goes missing in between, as when a drag over empty time is
  // let go.
  const [pending, setPending] = useState<Pending | null>(null)
  useEffect(() => {
    if (!pending?.made) return
    // A calendar that is hidden, say, never shows it.
    const timer = setTimeout(() => setPending(null), 8000)
    return () => clearTimeout(timer)
  }, [pending?.made])
  const settle = () => setPending((p) => (p?.made ? null : p))
  const close = () => {
    setDialog(null)
    setPending((p) => (p?.made ? p : null))
  }
  const named = (o: { summary: string }) => t('“{summary}”', { summary: o.summary || t('Untitled event') })
  const failed = (what: string) => (e: unknown) => notify(`${what}: ${(e as Error).message}`)

  /**
   * Runs `act` for this occurrence, those from it on, or all, asking first for a repeating one; what `act` does, or false
   * when not asked to. A change to how it repeats is from this one on or to all.
   */
  const which = <T,>(o: { summary: string; repeats: boolean }, ask: keyof typeof ASKS, act: (which: Which) => T): Promise<T | false> =>
    o.repeats
      ? new Promise((resolve) =>
          setDialog({
            name: 'which',
            title: t(ASKS[ask], { event: named(o) }),
            question: ask === 'repeat' ? '' : t('It repeats.'),
            ...(ask === 'repeat' && { offered: ['following', 'all'] as Which[] }),
            onPick: (w) => resolve(act(w)),
            onCancel: () => resolve(false),
          }),
        )
      : Promise.resolve(act('all'))

  const make = async (calendar: string, draft: Partial<EventDraft>) => {
    await call('POST /api/event', { calendar, ...draft })
    setPending((p) => p && { ...p, made: true })
    remember(calendar)
    const name = calendars.find((c) => c.id === calendar)?.name
    const event = named({ summary: draft.summary ?? '' })
    notify(name ? t('Made {event} in {calendar}', { event, calendar: name }) : t('Made {event}', { event }))
  }

  /**
   * A copy of an event as a new one's draft: what it says, how long it lasts and when it reminds; its guests only when it is
   * one's own, since a copy of an invitation invites nobody. It goes in the event's calendar while that can have events.
   */
  const copyOf = (event: CalendarEvent): Partial<EventDraft> & { calendar?: string } => ({
    calendar: writableOf(calendars).some((c) => c.id === event.calendar) ? event.calendar : defaultCalendar(calendars)?.id,
    summary: event.summary,
    location: event.location,
    description: event.description,
    start: event.start,
    end: event.end ?? event.start,
    allDay: event.allDay,
    ...(event.timeZone && { timeZone: event.timeZone }),
    ...(event.endTimeZone && { endTimeZone: event.endTimeZone }),
    guests: event.mine ? event.attendees.filter((a) => a.address !== event.organizer?.address) : [],
    ...(event.reminders && { reminders: event.reminders }),
  })
  const organizerOf = (event: CalendarEvent) => event.organizer?.name || event.organizer?.address || t('its organizer')
  const opened = (id: string) => call('GET /api/event', { id })

  const actions: EventActions = {
    create: (draft, editor) => {
      if (!writableOf(calendars).length) return notify(shown(t('No calendar can have events yet: ⌘K → Manage calendars shows an account’s.')))
      setPending(draft?.start && draft.end && !draft.allDay ? { start: draft.start, end: draft.end, made: false } : null)
      setDialog(editor || draft ? { name: 'editor', event: null, draft: draft ?? null } : { name: 'quick' })
    },
    edit: (id) =>
      call('GET /api/event', { id })
        .then((event) =>
          !event.writable
            ? notify(t('{event} is in a calendar Dispatch cannot change.', { event: named(event) }))
            : !event.mine
              ? notify(shown(t('Only {organizer} can change {event}. You can answer it, or ⌘D copies it into an event of your own.', { organizer: organizerOf(event), event: named(event) })))
              : setDialog({ name: 'editor', event, draft: null }),
        )
        .catch(failed(t('The event could not be opened'))),
    remove: (o, how) =>
      call('GET /api/event', { id: o.id })
        .then((event) => {
          if (!event.writable) return notify(t('{event} is in a calendar Dispatch cannot change.', { event: named(event) }))
          // An invitation is declined, as Google and Outlook do, rather than deleted, unless it was called off.
          if (!event.mine && !event.cancelled) {
            if (event.answer === 'declined') return notify(t('You already said no to {event}. Only {organizer} can delete it.', { event: named(event), organizer: organizerOf(event) }))
            return setDialog({
              name: 'confirm',
              title: t('Decline {event}?', { event: named(event) }),
              detail: t('Only {organizer} can delete it. Declining tells them; it stays struck through in your calendar.', { organizer: organizerOf(event) }),
              confirm: t('Decline'),
              onConfirm: () => actions.answer(event, 'declined'),
            })
          }
          const guests = event.mine && event.attendees.some((a) => a.address !== event.organizer?.address)
          const go = (w: Which) =>
            call('DELETE /api/event', { id: o.id, which: w })
              .then(() => {
                notify(guests ? t('Deleted {event}, and told its guests', { event: named(event) }) : t('Deleted {event}', { event: named(event) }))
                how?.then?.()
              })
              .catch(failed(t('The event was not deleted')))
          if (how?.now) return void go(event.repeats ? 'one' : 'all')
          if (event.repeats) return void which(event, 'delete', go)
          setDialog({
            name: 'confirm',
            title: t('Delete {event}?', { event: named(event) }),
            detail: guests ? t('It goes from the calendar, and its guests hear that it is called off.') : t('It goes from the calendar.'),
            confirm: t('Delete'),
            onConfirm: () => go('all'),
          })
        })
        .catch(failed(t('The event could not be opened'))),
    answer: (o, answer) =>
      call('POST /api/event/answer', { id: o.id, answer })
        .then(() => notify(t(SAID[answer], { event: named(o) })))
        .catch(failed(t('The invitation was not answered'))),
    move: (o, start, end, allDay = false) =>
      which(o, 'move', (w) =>
        call('PATCH /api/event', { id: o.id, which: w, ...(allDay ? { start: dayKey(start), end: dayKey(end) } : { start: start.toISOString(), end: end.toISOString() }), allDay })
          .then(() => {
            const when = new Intl.DateTimeFormat(locale(), allDay ? { weekday: 'short', day: 'numeric', month: 'short' } : { weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(start)
            notify(t('Moved {event} to {when}', { event: named(o), when }))
            return true
          })
          .catch((e) => (failed(t('The event was not moved'))(e), false)),
      ).then(Boolean),
    copy: (o, start, end) =>
      opened(o.id)
        .then((event) => {
          const { calendar, ...draft } = copyOf(event)
          if (!calendar) return (notify(shown(t('No calendar can have events yet: ⌘K → Manage calendars shows an account’s.'))), false)
          return make(calendar, { ...draft, allDay: false, start: start.toISOString(), end: end.toISOString() }).then(() => true)
        })
        .catch((e) => (failed(t('The event was not copied'))(e), false)),
    duplicate: (id) =>
      opened(id)
        .then((event) =>
          writableOf(calendars).length
            ? setDialog({ name: 'editor', event: null, draft: { ...copyOf(event), ...(event.repeat && { repeat: event.repeat }) } })
            : notify(shown(t('No calendar can have events yet: ⌘K → Manage calendars shows an account’s.'))),
        )
        .catch(failed(t('The event could not be opened'))),
  }

  const element =
    dialog?.name === 'quick' ? (
      <QuickEvent calendars={calendars} accounts={accounts} onMake={make} onEditor={(draft) => setDialog({ name: 'editor', event: null, draft })} onClose={close} />
    ) : dialog?.name === 'editor' ? (
      <EventEditor
        event={dialog.event}
        draft={dialog.draft}
        calendars={calendars}
        accounts={accounts}
        onClose={close}
        onSave={async (calendar, draft, patch) => {
          const event = dialog.event
          if (!event) return make(calendar, draft)
          if (!Object.keys(patch).length) return
          const save = (w: Which) =>
            call('PATCH /api/event', { id: event.id, which: w, ...patch })
              .then(() => notify(t('Saved {event}', { event: named({ summary: draft.summary }) })))
              .catch(failed(t('The event was not saved')))
          // Asked once the editor has closed, since it closes on saving.
          if (event.repeats) setTimeout(() => which(event, 'repeat' in patch ? 'repeat' : 'change', save))
          else await call('PATCH /api/event', { id: event.id, which: 'all', ...patch }).then(() => notify(t('Saved {event}', { event: named({ summary: draft.summary }) })))
        }}
      />
    ) : dialog?.name === 'which' ? (
      <Which title={dialog.title} question={dialog.question} offered={dialog.offered} onPick={dialog.onPick} onClose={() => (dialog.onCancel(), close())} />
    ) : dialog?.name === 'confirm' ? (
      <Confirm title={dialog.title} detail={dialog.detail} confirm={dialog.confirm} cancel={t('Cancel')} danger onConfirm={dialog.onConfirm} onClose={close} />
    ) : null

  return { actions, element, open: dialog !== null, pending, settle }
}

/** A new event's draft for a slot in the calendar: an hour from `at`. */
export const slotDraft = (at: Date): Partial<EventDraft> => ({
  start: at.toISOString(),
  end: new Date(at.getTime() + 3600_000).toISOString(),
  allDay: false,
})

/** A new all-day event's draft for a day. */
export const dayDraft = (day: Date): Partial<EventDraft> => ({
  start: dayKey(startOfDay(day)),
  end: dayKey(addDays(day, 1)),
  allDay: true,
})

/** A new event's draft for a span dragged over in the calendar. */
export const rangeDraft = (start: Date, end: Date): Partial<EventDraft> => ({
  start: start.toISOString(),
  end: end.toISOString(),
  allDay: false,
})
