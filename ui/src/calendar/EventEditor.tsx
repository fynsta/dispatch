import { AlignLeft, Bell, ChevronDown, CircleAlert, Clock, MapPin, Paperclip, Repeat, Sun, Users, Video, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import type { Account, CalendarEvent, CalendarInfo, EventDraft } from '../api'
import { AddressInput } from '../compose/AddressInput'
import { DatePicker } from '../components/DatePicker'
import { Dialog } from '../components/Dialog'
import { TimePicker } from '../components/TimePicker'
import { phrase, t, tn } from '../i18n'
import { composingKey, shown } from '../keys'
import { computer } from '../platform'
import { addDays, dayKey, hereZone, instantIn, linkOf, meetingName, msOf, repeatChoices, ruleText, sameRule, wallOf } from './calendar'
import { colorOf } from './Calendars'
import { changes, defaultReminders, draftFrom, fieldsOf, KEPT, peopleIn, rezoned, type Fields } from './editorFields'
import { defaultCalendar, remember, writableOf } from './eventDrafts'
import { useEventFiles } from './EventFiles'
import { GuestTimes } from './GuestTimes'
import { PlaceInput } from './PlaceInput'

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
// An all-day event's, by minutes before its day's midnight.
const DAY_REMINDERS: [number, string][] = [
  [-540, phrase('On the day at 9:00')],
  [900, phrase('The day before at 9:00')],
  [2340, phrase('Two days before at 9:00')],
  [9540, phrase('A week before at 9:00')],
]
const MOST_REMINDERS = 5

/**
 * Whether Google or Microsoft keeps every reminder given (as the server's `keptBy` says): Google five before it starts,
 * Microsoft one; Dispatch keeps the others, and only it reminds of them.
 */
const keepsAll = (kind: string | undefined, reminders: number[]) => {
  const before = reminders.filter((m) => m >= 0).length
  return kind === 'google' ? before === reminders.length : kind === 'microsoft' ? reminders.length <= 1 && before === reminders.length : true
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
  replacing = false,
}: {
  event: CalendarEvent | null
  draft: (Partial<EventDraft> & { calendar?: string }) | null
  /** Whether saving makes the draft in place of an event Gmail made, which Google lets no other app change. */
  replacing?: boolean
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
  const account = accounts.find((a) => a.id === calendar?.source)
  const kind = account?.kind
  const guests = useMemo(() => peopleIn(fields.guests), [fields.guests])
  const maker = kind === 'google' ? 'Google Meet' : kind === 'microsoft' ? 'Teams' : null
  // A link Google or Microsoft made, which is theirs to keep: neither given in the notes nor in the place.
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
      {replacing && (
        <p className="small event-editor-replacing" role="note">
          <CircleAlert size={14} /> {t('Saving makes it an event of your own in place of the one Gmail made.')}
        </p>
      )}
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
      {(!event || event.mine) &&
        row(
          <Users size={16} />,
          <>
            <AddressInput label={t('Guests')} placeholder={t('Add guests')} value={fields.guests} onChange={(v) => set('guests', v)} />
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
              {kind === 'google' ? t('Google keeps only reminders before an event starts.') : t('Outlook keeps only one reminder.')}
            </p>
          )}
        </div>,
      )}
      {row(<AlignLeft size={16} />, <textarea aria-label={t('Notes')} placeholder={t('Add notes')} rows={3} value={fields.description} onChange={(e) => set('description', e.target.value)} />, 'event-row-notes')}
      {files.shown && row(<Paperclip size={16} />, files.field, 'event-row-files')}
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
