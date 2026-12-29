import { AlignLeft, Bell, ChevronDown, CircleAlert, Clock, MapPin, Palette, Paperclip, Repeat, Sun, Users, Video, X, type LucideIcon } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import { classes } from '../classes'
import { useContextMenu } from '../components/ContextMenu'
import { useCalled } from '../useCalled'
import { AddressInput } from '../compose/AddressInput'
import { NotesEditor } from '../compose/NotesEditor'
import { Action } from '../components/Action'
import { Switch } from '../components/Controls'
import { DatePicker } from '../components/DatePicker'
import { Dialog } from '../components/Dialog'
import { TimePicker } from '../components/TimePicker'
import { t, tn } from '../i18n'
import { spanText } from '../times'
import { composingKey, keyOf } from '../keys'
import { Kbd } from '../components/Kbd'
import { calendarName, meetingName, ownedEventStyle } from './calendar'
import { wallOf } from '../dates'
import { repeatText } from './repeat'
import { RepeatPicker } from './RepeatPicker'
import { changes, draftFrom, endsAt, fieldsOf, KEPT, MOST_TIMES, problemWith, rezoned, startingOn, startsAt, timesOf, type Fields } from './editorFields'
import { entriesIn, peopleOnLine } from '../../../server/text/addresses.ts'
import { notAddresses } from '../people/notAddresses'
import { colorCommands, defaultCalendar, remember, writableOf } from './eventDrafts'
import { useEventFiles } from './EventFiles'
import { useGuestClocks } from './GuestClocks'
import { GuestTimes } from './GuestTimes'
import { PlaceInput } from './PlaceInput'
import { ZonePicker } from './ZonePicker'
import { defaultReminders, keptBy, MOST_REMINDERS } from '../../../server/calendar/reminders.ts'
import type { Account } from '../../../server/api/accounts.ts'
import type { CalendarEvent, CalendarInfo, EventColor, EventDraft } from '../../../server/api/calendar.ts'
import { useWork } from '../useWork'
import { phrase } from '../../../server/text/i18n.ts'
import { dayOf, nextDay } from '../../../server/text/dates.ts'
import { providerOf, type MailProvider } from '../../../server/mail/providers.ts'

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
const DAY_REMINDERS: [number, string][] = [
  [-540, phrase('On the day at 9:00')],
  [900, phrase('The day before at 9:00')],
  [2340, phrase('Two days before at 9:00')],
  [9540, phrase('A week before at 9:00')],
]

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
  replacing?: boolean
  calendars: CalendarInfo[]
  accounts: Account[]
  onSave: (calendar: string, draft: EventDraft, patch: Partial<EventDraft>) => Promise<boolean>
  onClose: () => void
}) {
  const writable = writableOf(calendars)
  const moves = !event || (event.movable() && writable.some((c) => c.id === event.calendar))
  const content = !event || event.mayChange('summary')
  const invites = !event || event.mayChange('guests')
  const initial = useMemo(() => fieldsOf(event, draft, defaultCalendar(calendars)), [event?.id])
  const [fields, setFields] = useState<Fields>(initial)
  const { busy, error, setError, run } = useWork()
  const [otherDay, setOtherDay] = useState(false)
  const title = useRef<HTMLInputElement>(null)
  useEffect(() => void title.current?.focus(), [])
  const change = (changed: Partial<Fields>) => (setFields((f) => ({ ...f, ...changed })), setError(null))
  const calendar = calendars.find((c) => c.id === fields.calendar)
  const account = accounts.find((a) => a.id === calendar?.source)
  const provider = account && providerOf(account)
  const guests = useMemo(() => peopleOnLine(fields.guests), [fields.guests])
  const { clock } = useGuestClocks(guests, startsAt(fields), fields.zone)
  const made = event?.meeting && !initial.link && !event.location.includes(event.meeting) ? event.meeting : null
  const files = useEventFiles(account, fields.files, (files) => change({ files }))
  const [offered, setOffered] = useState<EventColor[]>([])
  useCalled('GET /api/calendars/:id/colors', fields.calendar ? [{ id: fields.calendar }] : null, [fields.calendar], (found) => {
    setOffered(found)
    if (fields.calendar !== initial.calendar && !found.some((c) => c.color === fields.color?.color)) change({ color: null })
  })
  const colorMenu = useContextMenu()
  const [pickingRepeat, setPickingRepeat] = useState(false)

  function save(e?: FormEvent) {
    e?.preventDefault()
    if (busy || files.uploading) return
    const problem = problemWith(fields)
    if (problem) return setError(problem)
    const wrongGuests = (!event || fields.guests !== initial.guests) && notAddresses(entriesIn(fields.guests))
    if (wrongGuests) return setError(wrongGuests)
    const after = draftFrom(fields)
    run(async () => {
      if (!(await onSave(fields.calendar, after, changes(draftFrom(initial), after)))) return title.current?.focus()
      remember(fields.calendar)
      onClose()
    })
  }

  function onKeyDown(e: KeyboardEvent) {
    if (composingKey(e)) return
    if (keyOf(e) === '⌘↵') save()
    else if (e.key === 'Escape') onClose()
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  const setStart = ({ date = fields.startDate, time = fields.startTime }) => change(startingOn(fields, date, time))
  const setZones = (zone: string, endZone: string) => change(rezoned(fields, zone, endZone))

  const shownAsOneDay = !otherDay && fields.endDate === fields.startDate

  function setEndTime(endTime: string) {
    const endsOvernight = fields.endDate === nextDay(fields.startDate) && fields.endTime < fields.startTime
    const followsStart = !otherDay && (endsOvernight || fields.endDate === fields.startDate)
    change({ endTime, ...(followsStart && { endDate: endTime < fields.startTime ? nextDay(fields.startDate) : fields.startDate }) })
  }

  function setAllDay(allDay: boolean) {
    const untouched = fields.reminders.join() === defaultReminders(fields.allDay).join()
    change({ allDay, ...(untouched && { reminders: defaultReminders(allDay) }) })
  }

  const heading = event || replacing ? t('Edit event') : t('New event')
  return (
    <>
    <Dialog
      as="form"
      high
      className="sheet event-editor"
      label={heading}
      style={ownedEventStyle({ color: fields.color?.color ?? null }, calendar, accounts)}
      onClose={onClose}
      onKeyDown={onKeyDown}
      onSubmit={save}
      {...files.drop}
    >
      <div className="event-editor-head">
        <span className="caps-label">{heading}</span>
        <label className="event-calendar-pick" title={t('Calendar')}>
          <span className="calendar-dot" />
          <select aria-label={t('Calendar')} value={fields.calendar} disabled={!moves} onChange={(e) => change({ calendar: e.target.value })}>
            {(moves ? writable : calendars.filter((c) => c.id === event?.calendar)).map((c) => (
              <option key={c.id} value={c.id}>
                {calendarName(c, accounts)}
              </option>
            ))}
          </select>
          {moves && <ChevronDown size={13} />}
        </label>
        {offered.length > 0 && (
          <button
            type="button"
            className="event-color-pick"
            title={t('Color')}
            aria-label={t('Color')}
            aria-haspopup="menu"
            onClick={(e) => colorMenu.open(e, colorCommands(offered, '', (c) => change({ color: c && { id: c.id, color: c.color } })))}
          >
            <Palette size={15} />
          </button>
        )}
        {colorMenu.menu}
      </div>
      {replacing && (
        <p className="small event-editor-replacing" role="note">
          <CircleAlert size={14} /> {t('Saving makes it an event of your own in place of the one Gmail made.')}
        </p>
      )}
      {content ? (
        <input ref={title} className="event-title-input" aria-label={t('Title')} placeholder={t('Add a title')} value={fields.summary} onChange={(e) => change({ summary: e.target.value })} />
      ) : (
        <h2 className="event-title-input">{fields.summary || t('Untitled event')}</h2>
      )}

      {content ? (
        <>
          <EventRow icon={Clock} className="event-row-when">
            <div className="event-when-line">
              <DatePicker label={t('Start date')} value={fields.startDate} onChange={(date) => setStart({ date })} />
              {!fields.allDay && (
                <span className="event-when-time">
                  <TimePicker label={t('Start time')} value={fields.startTime} onChange={(time) => setStart({ time })} />
                  {fields.endZone !== fields.zone && <ZonePicker label={t('Start time zone')} value={fields.zone} onChange={(zone) => setZones(zone, fields.endZone)} />}
                </span>
              )}
              <span className="event-when-to">–</span>
              {(fields.allDay || !shownAsOneDay) && <DatePicker label={t('End date')} value={fields.endDate} min={fields.startDate} onChange={(endDate) => (setOtherDay(true), change({ endDate }))} />}
              {!fields.allDay && (
                <span className="event-when-time">
                  <TimePicker label={t('End time')} value={fields.endTime} onChange={setEndTime} />
                  {fields.endZone === fields.zone ? (
                    <ZonePicker label={t('Time zone')} value={fields.zone} onChange={(zone) => setZones(zone, zone)} />
                  ) : (
                    <ZonePicker label={t('End time zone')} value={fields.endZone} onChange={(zone) => setZones(fields.zone, zone)} />
                  )}
                </span>
              )}
            </div>
          </EventRow>
          <EventRow icon={Sun}>
            <div className="event-allday">
              <Switch label={t('All day')} checked={fields.allDay} onChange={setAllDay} />
              {!fields.allDay && shownAsOneDay && (
                <button type="button" className="link" onClick={() => setOtherDay(true)}>
                  {t('Ends another day')}
                </button>
              )}
            </div>
          </EventRow>
          <EventRow icon={Repeat} className="event-row-repeat">
            <RepeatField fields={fields} onChange={change} onPick={() => setPickingRepeat(true)} />
          </EventRow>
          <EventRow icon={MapPin}>
            <PlaceInput label={t('Where')} placeholder={t('Add a place or link')} value={fields.location} onChange={(location) => change({ location })} />
          </EventRow>
        </>
      ) : (
        event && (
          <EventRow icon={Clock}>
            <p>{spanText(event)}</p>
          </EventRow>
        )
      )}
      {invites && (
        <EventRow icon={Users}>
          <AddressInput label={t('Guests')} placeholder={t('Add guests')} value={fields.guests} onChange={(guests) => change({ guests })} aside={fields.allDay ? undefined : clock} />
          {account && provider?.company && !fields.allDay && guests.length > 0 && (
            <GuestTimes
              calendar={fields.calendar}
              account={account}
              guests={guests}
              start={startsAt(fields)}
              end={endsAt(fields)}
              uid={event?.uid}
              onMove={(at) => setStart(wallOf(at, fields.zone))}
            />
          )}
        </EventRow>
      )}
      {content && (
        <EventRow icon={Video}>
          <MeetingField fields={fields} made={made} provider={provider} onChange={change} />
        </EventRow>
      )}
      <EventRow icon={Bell}>
        <RemindersField fields={fields} most={calendar?.reminders} provider={provider} onChange={change} />
      </EventRow>
      {content && (
        <EventRow icon={AlignLeft} className="event-row-notes">
          <NotesEditor value={fields.description} onChange={(description) => change({ description })} />
        </EventRow>
      )}
      {content && files.shown && (
        <EventRow icon={Paperclip} className="event-row-files">
          {files.field}
        </EventRow>
      )}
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
          {busy ? <span className="spinner inline" /> : event || replacing ? t('Save') : t('Make event')} <Kbd keys="⌘↵" />
        </button>
      </div>
    </Dialog>
    {pickingRepeat && (
      <RepeatPicker
        title={fields.summary || t('Untitled event')}
        start={dayOf(fields.startDate)}
        rule={fields.repeat === KEPT ? null : fields.repeat || null}
        onPick={(rule) => change({ repeat: rule ?? '' })}
        onClose={() => setPickingRepeat(false)}
      />
    )}
    </>
  )
}

function EventRow({ icon: Icon, className, children }: { icon: LucideIcon; className?: string; children: ReactNode }) {
  return (
    <div className={classes('event-row', className)}>
      <span className="event-row-icon" aria-hidden>
        <Icon size={16} />
      </span>
      <div className="event-row-field">{children}</div>
    </div>
  )
}

type FieldProps = { fields: Fields; onChange: (changed: Partial<Fields>) => void }

function MeetingField({ fields, made, provider, onChange }: FieldProps & { made: string | null; provider: MailProvider | undefined }) {
  if (made)
    return (
      <p className="event-made-link">
        <a href={made} target="_blank" rel="noreferrer">
          {meetingName(made)}
        </a>
        {provider?.company && <span className="muted"> · {t('made by {company}', { company: provider.company })}</span>}
      </p>
    )
  const meeting = provider?.meetings
  if (meeting && fields.meeting)
    return (
      <p className="event-made-link">
        {t('A {meeting} link is made with the event.', { meeting })}{' '}
        <button type="button" className="link" onClick={() => onChange({ meeting: false })}>
          {t('Don’t')}
        </button>
      </p>
    )
  return (
    <>
      <input inputMode="url" spellCheck={false} aria-label={t('Meeting link')} placeholder={t('Add a Zoom, Teams or Meet link')} value={fields.link} onChange={(e) => onChange({ link: e.target.value, meeting: false })} />
      {meeting && !fields.link.trim() && (
        <button type="button" className="link event-make-link" onClick={() => onChange({ meeting: true })}>
          {t('Or make a {meeting} link', { meeting })}
        </button>
      )}
    </>
  )
}

function RemindersField({ fields: { reminders, allDay }, most, provider, onChange }: FieldProps & { most: number | undefined; provider: MailProvider | undefined }) {
  const usual = allDay ? DAY_REMINDERS : REMINDERS
  const isUsual = (minutes: number) => usual.some(([m]) => m === minutes)
  const oddly = (minutes: number) => (minutes < 0 ? tn(-minutes, '{n} minute after it starts', '{n} minutes after it starts') : tn(minutes, '{n} minute before', '{n} minutes before'))
  const free = usual.find(([m]) => !reminders.includes(m))
  return (
    <div className="event-reminders">
      {reminders.map((minutes, i) => (
        <span key={i} className="event-reminder">
          <select aria-label={t('Reminder {n}', { n: i + 1 })} value={minutes} onChange={(e) => onChange({ reminders: reminders.with(i, Number(e.target.value)) })}>
            {usual.map(([m, label]) => (
              <option key={m} value={m}>
                {t(label)}
              </option>
            ))}
            {!isUsual(minutes) && <option value={minutes}>{oddly(minutes)}</option>}
          </select>
          <Action className="small" icon={<X size={14} />} label={t('Remove reminder {n}', { n: i + 1 })} tip={t('Remove')} onClick={() => onChange({ reminders: reminders.toSpliced(i, 1) })} />
        </span>
      ))}
      {!reminders.length && <span className="muted">{t('No reminder')}</span>}
      {free && reminders.length < MOST_REMINDERS && (
        <button type="button" className="link" onClick={() => onChange({ reminders: [...reminders, free[0]] })}>
          {reminders.length ? t('Add another') : t('Add a reminder')}
        </button>
      )}
      {keptBy(most, reminders).ours.length > 0 && (
        <p className="muted small event-reminders-note">{provider?.company === 'Google' ? t('Google keeps only reminders before an event starts.') : t('Outlook keeps only one reminder.')}</p>
      )}
    </div>
  )
}

function RepeatField({ fields, onChange, onPick }: FieldProps & { onPick: () => void }) {
  return (
    <div className="event-repeat-line">
      <button type="button" aria-haspopup="dialog" title={t('How it repeats')} onClick={onPick}>
        {fields.repeat === KEPT ? t('Repeats as set elsewhere') : fields.repeat ? repeatText(fields.repeat, { start: dayOf(fields.startDate) }) : t('Doesn’t repeat')}
      </button>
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
              <input type="number" aria-label={t('Times')} min={1} max={MOST_TIMES} value={fields.count || ''} onChange={(e) => onChange({ count: Number(e.target.value) })} onBlur={() => onChange({ count: timesOf(fields.count) })} /> {tn(fields.count, 'time', 'times')}
            </label>
          )}
        </>
      )}
    </div>
  )
}
