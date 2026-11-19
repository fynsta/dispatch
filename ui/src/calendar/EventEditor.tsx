import { AlignLeft, Bell, ChevronDown, CircleAlert, Clock, MapPin, Paperclip, Repeat, Sun, Users, Video, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import { AddressInput } from '../compose/AddressInput'
import { NotesEditor } from '../compose/NotesEditor'
import { DatePicker } from '../components/DatePicker'
import { Dialog } from '../components/Dialog'
import { TimePicker } from '../components/TimePicker'
import { locale, t, tn } from '../i18n'
import { composingKey, shown } from '../keys'
import { addDays, instantIn, linkOf, meetingName, msOf, repeatChoices, repeatText, sameRule, wallOf, whenOf } from './calendar'
import { calendarName, colorOf } from './Calendars'
import { changes, defaultReminders, draftFrom, fieldsOf, KEPT, rezoned, type Fields } from './editorFields'
import { peopleIn } from '../compose/drafts'
import { defaultCalendar, remember, writableOf } from './eventDrafts'
import { useEventFiles } from './EventFiles'
import { useGuestClocks } from './GuestClocks'
import { GuestTimes } from './GuestTimes'
import { PlaceInput } from './PlaceInput'
import { ZonePicker } from './ZonePicker'
import { keptBy } from '../../../server/calendar/reminders.ts'
import type { Account } from '../../../server/api/accounts.js'
import type { CalendarEvent, CalendarInfo, EventDraft } from '../../../server/api/calendar.js'
import { phrase } from '../../../server/text/i18n.ts'
import { dayKey } from '../../../server/text/dates.ts'
import { mayChange, movable } from '../../../server/calendar/drafted.ts'
import { providerOf } from '../../../server/mail/providers.ts'

const REMINDERS: [number, string][] = [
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
// Reminder choices for all-day events, in minutes before the day's midnight.
const DAY_REMINDERS: [number, string][] = [
  [-540, phrase('On the day at 9:00')],
  [900, phrase('The day before at 9:00')],
  [2340, phrase('Two days before at 9:00')],
  [9540, phrase('A week before at 9:00')],
]
const MOST_REMINDERS = 5

/** Full event editor for a new event (`draft`) or an existing one (`event`): title, time and zone, place, guests, reminders, and a Meet or Teams link where the provider can create one. ⌘↵ saves. */
export function EventEditor({
  event,
  draft,
  calendars,
  accounts,
  onSave,
  onClose,
  replacing = false,
}: {
  event: CalendarEvent | null
  draft: (Partial<EventDraft> & { calendar?: string }) | null
  /** Whether saving creates the draft as a new event replacing one Gmail made, which Google doesn't let other apps change. */
  replacing?: boolean
  calendars: CalendarInfo[]
  accounts: Account[]
  onSave: (calendar: string, draft: EventDraft, patch: Partial<EventDraft>) => Promise<void>
  onClose: () => void
}) {
  const writable = writableOf(calendars)
  const moves = !event || (movable(event) && writable.some((c) => c.id === event.calendar))
  const content = !event || mayChange(event, 'summary')
  const invites = !event || mayChange(event, 'guests')
  const initial = useMemo(() => fieldsOf(event, draft, defaultCalendar(calendars)), [event?.id])
  const [fields, setFields] = useState<Fields>(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // A one-day timed event shows its end date only after the user asks for it.
  const [otherDay, setOtherDay] = useState(false)
  const title = useRef<HTMLInputElement>(null)
  useEffect(() => title.current?.focus(), [])
  const set = <K extends keyof Fields>(key: K, value: Fields[K]) => (setFields((f) => ({ ...f, [key]: value })), setError(null))
  const calendar = calendars.find((c) => c.id === fields.calendar)
  const account = accounts.find((a) => a.id === calendar?.source)
  const kind = account?.kind
  const guests = useMemo(() => peopleIn(fields.guests), [fields.guests])
  const { clock } = useGuestClocks(guests, instantIn(fields.startDate, fields.startTime, fields.zone), fields.zone)
  const maker = account ? providerOf(account).meetings : null
  // A Meet/Teams link created by the provider, managed by it: not a "Join:" line in the notes nor part of the place.
  const made = event?.meeting && !initial.link && !(event.location ?? '').includes(event.meeting) ? event.meeting : null
  const files = useEventFiles(account, fields.files, (changed) => set('files', changed))

  async function save(e?: FormEvent) {
    e?.preventDefault()
    if (busy || files.uploading) return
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
    if (composingKey(e)) return
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) save()
    // The guest suggestion list handles Esc before it gets here.
    else if (e.key === 'Escape') onClose()
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  // Moving the start keeps the event's length (the end follows).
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

  const shownAsOneDay = !otherDay && fields.endDate === fields.startDate

  // On an event shown as one day, an end before the start is on the next day.
  function setEndTime(time: string) {
    const overnight = shownAsOneDay && time < fields.startTime
    setFields((f) => ({ ...f, endTime: time, ...(overnight && { endDate: dayKey(addDays(new Date(`${f.startDate}T00:00:00`), 1)) }) }))
    setError(null)
  }

  const row = (icon: ReactNode, control: ReactNode, className = '') => (
    <div className={`event-row ${className}`.trim()}>
      <span className="event-row-icon" aria-hidden>
        {icon}
      </span>
      <div className="event-row-field">{control}</div>
    </div>
  )
  // Reminder options for the event's kind, plus any custom value it already has.
  const choices = fields.allDay ? DAY_REMINDERS : REMINDERS
  const reminderChoices = (minutes: number): [number, string][] =>
    choices.some(([m]) => m === minutes)
      ? choices
      : [...choices, [minutes, minutes < 0 ? tn(-minutes, '{n} minute after it starts', '{n} minutes after it starts') : tn(minutes, '{n} minute before', '{n} minutes before')]]
  // Toggling all-day switches default reminders to those of the new kind.
  const allDay = (on: boolean) => {
    set('allDay', on)
    if (fields.reminders.join() === defaultReminders(!on).join()) set('reminders', defaultReminders(on))
  }
  const setReminder = (i: number, minutes: number) => set('reminders', fields.reminders.map((m, j) => (j === i ? minutes : m)))
  const addReminder = () => set('reminders', [...fields.reminders, choices.find(([m]) => !fields.reminders.includes(m))?.[0] ?? choices[0][0]])

  return (
    <Dialog
      as="form"
      high
      className="sheet event-editor"
      label={event || replacing ? t('Edit event') : t('New event')}
      style={{ '--event': colorOf(calendar, accounts) } as CSSProperties}
      onClose={onClose}
      onKeyDown={onKeyDown}
      onSubmit={save}
      {...files.drop}
    >
      <div className="event-editor-head">
        <span className="event-editor-kind">{event || replacing ? t('Edit event') : t('New event')}</span>
        <label className="event-calendar-pick" title={t('Calendar')}>
          <span className="dot" />
          <select aria-label={t('Calendar')} value={fields.calendar} disabled={!moves} onChange={(e) => set('calendar', e.target.value)}>
            {(moves ? writable : calendars.filter((c) => c.id === event?.calendar)).map((c) => (
              <option key={c.id} value={c.id}>
                {calendarName(c, accounts)}
              </option>
            ))}
          </select>
          {moves && <ChevronDown size={13} />}
        </label>
      </div>
      {replacing && (
        <p className="small event-editor-replacing" role="note">
          <CircleAlert size={14} /> {t('Saving makes it an event of your own in place of the one Gmail made.')}
        </p>
      )}
      {content ? (
        <input ref={title} className="event-title-input" aria-label={t('Title')} placeholder={t('Add a title')} value={fields.summary} onChange={(e) => set('summary', e.target.value)} />
      ) : (
        <h2 className="event-title-input">{fields.summary || t('Untitled event')}</h2>
      )}

      {!content && event && row(<Clock size={16} />, <p>{new Intl.DateTimeFormat(locale(), { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(msOf(event.start)))} · {whenOf({ ...event, end: event.end ?? event.start })}</p>)}
      {content && row(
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
            {(fields.allDay || !shownAsOneDay) && (
              <DatePicker label={t('End date')} value={fields.endDate} min={fields.startDate} onChange={(day) => set('endDate', day)} />
            )}
            {!fields.allDay && (
              <span className="event-when-time">
                <TimePicker label={t('End time')} value={fields.endTime} onChange={setEndTime} />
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
      {content && row(
        <Sun size={16} />,
        <div className="event-allday">
          <label className="switch">
            <input type="checkbox" role="switch" checked={fields.allDay} onChange={(e) => allDay(e.target.checked)} />
            <span>{t('All day')}</span>
          </label>
          {!fields.allDay && shownAsOneDay && (
            <button type="button" className="link" onClick={() => setOtherDay(true)}>
              {t('Ends another day')}
            </button>
          )}
        </div>,
      )}
      {content && row(<Repeat size={16} />, <RepeatField fields={fields} onChange={(changed) => (setFields((f) => ({ ...f, ...changed })), setError(null))} />, 'event-row-repeat')}
      {content && row(<MapPin size={16} />, <PlaceInput label={t('Where')} placeholder={t('Add a place or link')} value={fields.location} onChange={(v) => set('location', v)} />)}
      {invites &&
        row(
          <Users size={16} />,
          <>
            <AddressInput label={t('Guests')} placeholder={t('Add guests')} value={fields.guests} onChange={(v) => set('guests', v)} aside={fields.allDay ? undefined : clock} />
            {account && (kind === 'google' || kind === 'microsoft') && !fields.allDay && guests.length > 0 && (
              <GuestTimes
                calendar={fields.calendar}
                account={account}
                guests={guests}
                start={instantIn(fields.startDate, fields.startTime, fields.zone)}
                end={instantIn(fields.endDate, fields.endTime, fields.endZone)}
                uid={event?.uid}
                onMove={(at) => {
                  const wall = wallOf(at, fields.zone)
                  setStart(wall.date, wall.time)
                }}
              />
            )}
          </>,
        )}
      {content && row(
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
          {keptBy(calendar?.reminders, fields.reminders).ours.length > 0 && (
            <p className="muted small event-reminders-note">
              {kind === 'google' ? t('Google keeps only reminders before an event starts.') : t('Outlook keeps only one reminder.')}
            </p>
          )}
        </div>,
      )}
      {content && row(<AlignLeft size={16} />, <NotesEditor value={fields.description} onChange={(notes) => set('description', notes)} />, 'event-row-notes')}
      {content && files.shown && row(<Paperclip size={16} />, files.field, 'event-row-files')}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="confirm-actions">
        <button type="button" className="ghost" onClick={onClose}>
          {t('Cancel')} <kbd>Esc</kbd>
        </button>
        <button type="submit" className="primary" disabled={busy || files.uploading}>
          {busy ? <span className="spinner inline" /> : event || replacing ? t('Save') : t('Make event')} <kbd>{shown('⌘↵')}</kbd>
        </button>
      </div>
    </Dialog>
  )
}

/** The editor's repeat row: frequency options derived from the start, and the end. */
function RepeatField({ fields, onChange }: { fields: Fields; onChange: (changed: Partial<Fields>) => void }) {
  const start = new Date(`${fields.startDate}T00:00:00`)
  const choices = repeatChoices(start)
  // A rule equivalent to a choice shows as that choice; any other rule is listed as itself.
  const chosen = choices.find(([rule]) => fields.repeat && fields.repeat !== KEPT && sameRule(rule, fields.repeat, start))?.[0] ?? fields.repeat
  const own = chosen && chosen !== KEPT && !choices.some(([rule]) => rule === chosen) ? [[chosen, repeatText(chosen, { start })] as [string, string]] : []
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
