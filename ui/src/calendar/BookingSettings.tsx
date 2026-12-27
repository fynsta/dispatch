import { CalendarClock, Copy, RotateCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { call } from '../api'
import { t, tn } from '../i18n'
import { lengthText, weekdayName } from '../times'
import { useCalled } from '../useCalled'
import { Action } from '../components/Action'
import { CardEmpty, Checkbox, Choice, ChoiceToggles, Group, Hint, Switch } from '../components/Controls'
import { Select } from '../components/Select'
import { TextBox } from '../components/TextBox'
import { DaysOffList } from './DaysOffList'
import { HourPairs } from './HourPairs'
import { calendarName } from './calendar'
import { useWeekStart } from '../weekStart'
import type { SectionEntry } from '../settings/sections'
import { phrase } from '../../../server/text/i18n.ts'
import { countsAsBusy, DEFAULTS, type Hours } from '../../../server/calendar/availability.ts'
import type { Account } from '../../../server/api/accounts.ts'
import type { BookingChange, BookingState } from '../../../server/api/link.ts'
import type { CalendarInfo } from '../../../server/api/calendar.ts'

export const NEEDS_SERVER = phrase('Booking needs a Dispatch server with a public address, in Settings → Dispatch server.')

export const bookingSection: SectionEntry = {
  id: 'booking',
  label: phrase('Booking'),
  icon: CalendarClock,
  find: [
    { label: phrase('Your booking link'), also: 'availability appointment schedule calendly book time free' },
    { label: phrase('Days off'), also: 'holidays vacation availability' },
  ],
}

const LENGTHS = [15, 20, 30, 45, 60, 90, 120]

const noticeText = (minutes: number) => (minutes === 0 ? t('None') : minutes < 1440 ? tn(minutes / 60, '{n} hour', '{n} hours') : tn(minutes / 1440, '{n} day', '{n} days'))

type Where = 'none' | 'meeting' | 'place'
const whereOf = (place: string): Where => (place === 'meeting' ? 'meeting' : place ? 'place' : 'none')
const placeFor = (where: Where, place: string) => (where === 'meeting' ? 'meeting' : where === 'none' ? '' : whereOf(place) === 'place' ? place : ' ')

function WeekdayHours({ day, ranges, onChange }: { day: number; ranges: Hours[]; onChange: (ranges: Hours[]) => void }) {
  return (
    <div className="booking-day">
      <Checkbox label={weekdayName(day)} checked={ranges.length > 0} onChange={(on) => onChange(on ? DEFAULTS.hours[1] : [])} />
      {ranges.length ? (
        <HourPairs pairs={ranges} addLabel={t('Add hours on {day}', { day: weekdayName(day) })} onChange={onChange} />
      ) : (
        <span className="muted small">{t('Not offered')}</span>
      )}
    </div>
  )
}

export function BookingSettings({ calendars, accounts, onCopy }: { calendars: CalendarInfo[]; accounts: Account[]; onCopy: (url: string) => void }) {
  const [state, setState] = useState<BookingState | null>(null)
  const [writable, setWritable] = useState<CalendarInfo[]>([])
  const [error, setError] = useState<string | null>(null)
  const [renewing, setRenewing] = useState(false)
  const weekStart = useWeekStart()

  const reload = () =>
    call('GET /api/booking')
      .then(setState)
      .catch((e) => setError(e.message))
  useEffect(() => void reload(), [])
  useCalled('GET /api/calendars/writable', [], [], setWritable)

  if (!state) return <div className="booking-settings">{error ? <p className="setting-warning">{error}</p> : <span className="spinner" />}</div>
  if (!state.available)
    return (
      <div className="booking-settings">
        <h2>{t('Booking')}</h2>
        <p className="muted">{t(NEEDS_SERVER)}</p>
      </div>
    )

  const s = state.settings
  async function save(changes: BookingChange) {
    setError(null)
    setState((st) => (st?.available ? { ...st, settings: { ...st.settings, ...changes }, ...(changes.personal && { personal: { ...st.personal, ...changes.personal } }) } : st))
    try {
      await call('PUT /api/booking', changes)
    } catch (e) {
      setError((e as Error).message)
      reload()
    }
  }
  async function renew() {
    setRenewing(false)
    await call('POST /api/booking/renew').catch((e) => setError(e.message))
    reload()
  }

  function setCountsAsBusy(c: CalendarInfo, on: boolean) {
    const busy = { ...s.busy }
    if (on === countsAsBusy({}, c)) delete busy[c.id]
    else busy[c.id] = on
    save({ busy })
  }
  function toggleLength(n: number) {
    const next = s.lengths.includes(n) ? s.lengths.filter((l) => l !== n) : [...s.lengths, n].sort((a, b) => a - b)
    if (next.length) save({ lengths: next })
  }

  return (
    <div className="booking-settings">
      <h2>{t('Booking')}</h2>

      <Group title={t('Your booking link')} hint={t('Type {booking_link} in a signature, snippet or template to insert it.')}>
        <div className="booking-link">
          <code className={state.personal.open ? '' : 'closed'}>{state.url}</code>
          <Action icon={<Copy size={15} />} label={t('Copy booking link')} tip={t('Copy')} disabled={!state.personal.open} onClick={() => onCopy(state.url)} />
          {renewing ? (
            <button className="ghost danger" onClick={renew}>
              {t('Make a new one')}
            </button>
          ) : (
            <Action icon={<RotateCw size={15} />} label={t('Make a new one')} tip={t('Make a new one; the old one stops working')} onClick={() => setRenewing(true)} />
          )}
        </div>
        <Switch label={t('Open for booking')} checked={state.personal.open} onChange={(open) => save({ personal: { open } })} />
      </Group>

      <Group title={t('When')}>
        {Array.from({ length: 7 }, (_, i) => (weekStart + i) % 7).map((day) => (
          <WeekdayHours key={day} day={day} ranges={s.hours[day] ?? []} onChange={(ranges) => save({ hours: { ...s.hours, [day]: ranges } })} />
        ))}
        <Choice label={t('Notice')} value={s.notice} options={[0, 60, 120, 240, 1440, 2880].map((n) => [n, noticeText(n)])} onChange={(notice) => save({ notice })} />
        <Choice label={t('How far ahead')} value={s.ahead} options={[7, 14, 21, 28, 42, 63].map((n) => [n, tn(n / 7, '{n} week', '{n} weeks')])} onChange={(ahead) => save({ ahead })} />
        <Choice
          label={t('At most a day')}
          value={s.perDay ?? 0}
          options={[0, 1, 2, 3, 4, 6].map((n) => [n, n ? tn(n, '{n} booking', '{n} bookings') : t('No limit')])}
          onChange={(perDay) => save({ perDay: perDay || null })}
        />
      </Group>

      <Group title={t('Days off')} hint={t('For days your calendar doesn’t show as busy, such as holidays.')}>
        <DaysOffList daysOff={s.daysOff} onChange={(daysOff) => save({ daysOff })} />
      </Group>

      <Group title={t('How long')}>
        <ChoiceToggles label={t('Lengths offered')} checked={s.lengths} options={LENGTHS.map((n) => [n, lengthText(n)])} onToggle={toggleLength} />
        <Choice label={t('Kept free before and after')} value={s.gap} options={[0, 5, 10, 15, 30].map((n) => [n, n ? tn(n, '{n} minute', '{n} minutes') : t('None')])} onChange={(gap) => save({ gap })} />
      </Group>

      <Group title={t('Busy in')}>
        {calendars.map((c) => (
          <Switch key={c.id} label={calendarName(c, accounts)} checked={countsAsBusy(s.busy, c)} onChange={(on) => setCountsAsBusy(c, on)} />
        ))}
        {!calendars.length && <CardEmpty>{t('No calendars shown yet.')}</CardEmpty>}
      </Group>

      <Group title={t('Booked in')}>
        {writable.length ? (
          <>
            <label className="stacked">
              <span>{t('Calendar')}</span>
              <Select value={s.bookedIn ?? ''} onChange={(e) => save({ bookedIn: e.target.value })}>
                {writable.map((c) => (
                  <option key={c.id} value={c.id}>
                    {calendarName(c, accounts)}
                  </option>
                ))}
              </Select>
            </label>
            <label className="stacked">
              <span>{t('Title')}</span>
              <TextBox defaultValue={s.title} onBlur={(e) => e.target.value.trim() && e.target.value !== s.title && save({ title: e.target.value.trim() })} />
            </label>
            <Hint>{t('{name} is the name of whoever books.')}</Hint>
            <Choice
              label={t('Where')}
              value={whereOf(s.place)}
              options={[
                ['none', t('Nowhere in particular')],
                ['meeting', t('A Meet or Teams link')],
                ['place', t('A place')],
              ]}
              onChange={(where) => save({ place: placeFor(where, s.place) })}
            />
            {whereOf(s.place) === 'place' && (
              <TextBox aria-label={t('Place')} defaultValue={s.place.trim()} placeholder={t('Address or room')} onBlur={(e) => save({ place: e.target.value.trim() || ' ' })} />
            )}
            <label className="stacked">
              <span>{t('Notes')}</span>
              <TextBox defaultValue={s.notes} onBlur={(e) => e.target.value !== s.notes && save({ notes: e.target.value })} />
            </label>
          </>
        ) : (
          <p className="setting-warning">{t('None of your calendars can be written to from Dispatch.')}</p>
        )}
      </Group>

      <Group title={t('What the page says')}>
        <label className="stacked">
          <span>{t('Your name')}</span>
          <TextBox defaultValue={s.name} onBlur={(e) => e.target.value !== s.name && save({ name: e.target.value.trim() })} />
        </label>
        <label className="stacked">
          <span>{t('A sentence')}</span>
          <TextBox defaultValue={s.line} placeholder={t('Pick a time for a call.')} onBlur={(e) => e.target.value !== s.line && save({ line: e.target.value.trim() })} />
        </label>
      </Group>

      {error && <p className="setting-warning">{error}</p>}
    </div>
  )
}
