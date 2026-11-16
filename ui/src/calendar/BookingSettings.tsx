import { CalendarClock, Copy, Plus, RotateCw, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { call } from '../api'
import { locale, t, tn } from '../i18n'
import { useCalled } from '../useCalled'
import { Choice, Group, Hint, Switch } from '../components/Controls'
import { calendarName } from './Calendars'
import type { SectionEntry } from '../settings/sections'
import { phrase } from '../../../server/text/i18n.ts'
import type { Account } from '../../../server/api/accounts.js'
import type { BookingChanges, BookingState } from '../../../server/api/link.js'
import type { CalendarInfo } from '../../../server/api/calendar.js'

export const bookingSection: SectionEntry = {
  id: 'booking',
  label: phrase('Booking'),
  icon: CalendarClock,
  find: [
    { label: phrase('Your booking link'), also: 'availability appointment schedule calendly book time free' },
    { label: phrase('Days off'), also: 'holidays vacation availability' },
  ],
}

/**
 * Settings → Booking, available once Dispatch is linked to a server with a public address (see AVAILABILITY.md):
 * the booking link, bookable hours and lengths, which calendars count as busy, the calendar bookings go into, and the
 * page text. Every change is saved and sent to the server immediately.
 */
export function BookingSettings({ calendars, accounts, onCopy }: { calendars: CalendarInfo[]; accounts: Account[]; onCopy: (url: string) => void }) {
  const [state, setState] = useState<BookingState | null>(null)
  const [writable, setWritable] = useState<CalendarInfo[]>([])
  const [error, setError] = useState<string | null>(null)
  const [renewing, setRenewing] = useState(false)
  const [dayOff, setDayOff] = useState({ from: '', to: '' })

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
        <p className="muted">{t('Booking needs a Dispatch server with a public address, in Settings → Dispatch server.')}</p>
      </div>
    )

  const s = state.settings
  async function save(changes: BookingChanges) {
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

  const setHours = (day: number, ranges: [string, string][]) => save({ hours: { ...s.hours, [day]: ranges } })
  const lengths = [15, 20, 30, 45, 60, 90, 120]
  // Stored only where it differs from the default (shown calendars count, hidden ones don't), so calendars added later follow the default.
  const counts = (c: CalendarInfo) => s.busy?.[c.id] ?? !c.hidden
  function setCounts(c: CalendarInfo, on: boolean) {
    const busy = { ...s.busy }
    if (on === !c.hidden) delete busy[c.id]
    else busy[c.id] = on
    save({ busy })
  }

  return (
    <div className="booking-settings">
      <h2>{t('Booking')}</h2>

      <Group title={t('Your booking link')} hint={t('{booking_link} in a signature, snippet or template puts it in.')}>
        <div className="booking-link">
          <code className={state.personal.open ? '' : 'closed'}>{state.url}</code>
          <button className="icon" title={t('Copy')} aria-label={t('Copy booking link')} disabled={!state.personal.open} onClick={() => onCopy(state.url)}>
            <Copy size={15} />
          </button>
          {renewing ? (
            <button className="ghost danger" onClick={renew}>
              {t('Make a new one')}
            </button>
          ) : (
            <button className="icon" title={t('Make a new one; the old one stops working')} aria-label={t('Make a new one')} onClick={() => setRenewing(true)}>
              <RotateCw size={15} />
            </button>
          )}
        </div>
        <Switch label={t('Open for booking')} checked={state.personal.open} onChange={(open) => save({ personal: { open } })} />
      </Group>

      <Group title={t('When')}>
        {WEEK.map((day) => {
          const ranges = s.hours[day] ?? []
          return (
            <div key={day} className="booking-day">
              <label className="check">
                <input type="checkbox" checked={ranges.length > 0} onChange={(e) => setHours(day, e.target.checked ? [['09:00', '17:00']] : [])} />
                {weekdayName(day)}
              </label>
              <div className="booking-ranges">
                {!ranges.length && <span className="muted small">{t('Not offered')}</span>}
                {ranges.map(([from, to], i) => (
                  <span key={i} className="booking-range">
                    <input type="time" aria-label={t('From')} value={from} onChange={(e) => setHours(day, ranges.map((r, j) => (j === i ? [e.target.value, r[1]] : r)))} />
                    –
                    <input type="time" aria-label={t('Until')} value={to} onChange={(e) => setHours(day, ranges.map((r, j) => (j === i ? [r[0], e.target.value] : r)))} />
                    {ranges.length > 1 && (
                      <button className="icon small" aria-label={t('Remove')} onClick={() => setHours(day, ranges.filter((_, j) => j !== i))}>
                        <Trash2 size={13} />
                      </button>
                    )}
                  </span>
                ))}
                {ranges.length > 0 && (
                  <button className="icon small" title={t('Add hours')} aria-label={t('Add hours on {day}', { day: weekdayName(day) })} onClick={() => setHours(day, [...ranges, ['13:00', '17:00']])}>
                    <Plus size={13} />
                  </button>
                )}
              </div>
            </div>
          )
        })}
        <Choice
          label={t('Notice')}
          value={s.notice}
          options={[0, 60, 120, 240, 1440, 2880].map((n) => [n, n === 0 ? t('None') : n < 1440 ? tn(n / 60, '{n} hour', '{n} hours') : tn(n / 1440, '{n} day', '{n} days')] as [number, string])}
          onChange={(notice) => save({ notice })}
        />
        <Choice
          label={t('How far ahead')}
          value={s.ahead}
          options={[7, 14, 21, 28, 42, 63].map((n) => [n, tn(n / 7, '{n} week', '{n} weeks')] as [number, string])}
          onChange={(ahead) => save({ ahead })}
        />
        <Choice
          label={t('At most a day')}
          value={s.perDay ?? 0}
          options={[[0, t('No limit')] as [number, string], ...[1, 2, 3, 4, 6].map((n) => [n, tn(n, '{n} booking', '{n} bookings')] as [number, string])]}
          onChange={(perDay) => save({ perDay: perDay || null })}
        />
      </Group>

      <Group title={t('Days off')} hint={t('Busy days in your calendar count anyway; these are for the days it doesn’t show, such as holidays.')}>
        {s.daysOff.map((d, i) => (
          <div key={`${d.from}${d.to}`} className="booking-day-off">
            <span>{d.from === d.to ? longDay(d.from) : `${longDay(d.from)} – ${longDay(d.to)}`}</span>
            <button className="icon small" aria-label={t('Remove')} onClick={() => save({ daysOff: s.daysOff.filter((_, j) => j !== i) })}>
              <Trash2 size={13} />
            </button>
          </div>
        ))}
        {!s.daysOff.length && <p className="settings-card-empty">{t('No days off yet.')}</p>}
        <div className="booking-day-off-add">
          <input type="date" aria-label={t('First day off')} value={dayOff.from} onChange={(e) => setDayOff({ from: e.target.value, to: dayOff.to && dayOff.to >= e.target.value ? dayOff.to : e.target.value })} />
          –
          <input type="date" aria-label={t('Last day off')} value={dayOff.to} min={dayOff.from} onChange={(e) => setDayOff({ ...dayOff, to: e.target.value })} />
          <button
            className="settings-card-add"
            disabled={!dayOff.from}
            onClick={() => (save({ daysOff: [...s.daysOff, { from: dayOff.from, to: dayOff.to || dayOff.from }].sort((a, b) => a.from.localeCompare(b.from)) }), setDayOff({ from: '', to: '' }))}
          >
            <Plus size={15} /> {t('Add days off')}
          </button>
        </div>
      </Group>

      <Group title={t('How long')}>
        <div className="stacked">
          <span>{t('Lengths offered')}</span>
          <div className="choice" role="group" aria-label={t('Lengths offered')}>
            {lengths.map((n) => (
              <button
                key={n}
                type="button"
                role="checkbox"
                aria-checked={s.lengths.includes(n)}
                onClick={() => {
                  const next = s.lengths.includes(n) ? s.lengths.filter((l) => l !== n) : [...s.lengths, n].sort((a, b) => a - b)
                  if (next.length) save({ lengths: next })
                }}
              >
                {lengthText(n)}
              </button>
            ))}
          </div>
        </div>
        <Choice
          label={t('Kept free before and after')}
          value={s.gap}
          options={[0, 5, 10, 15, 30].map((n) => [n, n ? tn(n, '{n} minute', '{n} minutes') : t('None')] as [number, string])}
          onChange={(gap) => save({ gap })}
        />
      </Group>

      <Group title={t('Busy in')}>
        {calendars.map((c) => (
          <Switch key={c.id} label={calendarName(c, accounts)} checked={counts(c)} onChange={(on) => setCounts(c, on)} />
        ))}
        {!calendars.length && <p className="settings-card-empty">{t('No calendars shown yet.')}</p>}
      </Group>

      <Group title={t('Booked in')}>
        {writable.length ? (
          <>
            <label className="stacked">
              <span>{t('Calendar')}</span>
              <select value={s.bookedIn ?? ''} onChange={(e) => save({ bookedIn: e.target.value })}>
                {writable.map((c) => (
                  <option key={c.id} value={c.id}>
                    {calendarName(c, accounts)}
                  </option>
                ))}
              </select>
            </label>
            <label className="stacked">
              <span>{t('Title')}</span>
              <input defaultValue={s.title} onBlur={(e) => e.target.value.trim() && e.target.value !== s.title && save({ title: e.target.value.trim() })} />
            </label>
            <Hint>{t('{name} is the name of whoever books.')}</Hint>
            <Choice
              label={t('Where')}
              value={s.place === 'meeting' ? 'meeting' : s.place ? 'place' : 'none'}
              options={[
                ['none', t('Nowhere in particular')],
                ['meeting', t('A Meet or Teams link')],
                ['place', t('A place')],
              ]}
              onChange={(where) => save({ place: where === 'meeting' ? 'meeting' : where === 'place' ? s.place && s.place !== 'meeting' ? s.place : ' ' : '' })}
            />
            {s.place && s.place !== 'meeting' && (
              <input aria-label={t('Place')} defaultValue={s.place.trim()} placeholder={t('Address or room')} onBlur={(e) => save({ place: e.target.value.trim() || ' ' })} />
            )}
            <label className="stacked">
              <span>{t('Notes')}</span>
              <input defaultValue={s.notes} onBlur={(e) => e.target.value !== s.notes && save({ notes: e.target.value })} />
            </label>
          </>
        ) : (
          <p className="setting-warning">{t('None of your calendars can be written to from Dispatch, so there is nowhere to book in.')}</p>
        )}
      </Group>

      <Group title={t('What the page says')}>
        <label className="stacked">
          <span>{t('Your name')}</span>
          <input defaultValue={s.name} onBlur={(e) => e.target.value !== s.name && save({ name: e.target.value.trim() })} />
        </label>
        <label className="stacked">
          <span>{t('A sentence')}</span>
          <input defaultValue={s.line} placeholder={t('Pick a time for a call.')} onBlur={(e) => e.target.value !== s.line && save({ line: e.target.value.trim() })} />
        </label>
      </Group>

      {error && <p className="setting-warning">{error}</p>}
    </div>
  )
}

const WEEK = [1, 2, 3, 4, 5, 6, 0]
const weekdayName = (day: number) => new Date(Date.UTC(2026, 0, 4 + day)).toLocaleDateString(locale(), { weekday: 'long', timeZone: 'UTC' })
const longDay = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })

/** Formats minutes: "30 min", "1 h", "1.5 h". */
export const lengthText = (n: number) => (n < 60 ? t('{n} min', { n }) : n % 60 ? t('{n} h', { n: (n / 60).toLocaleString(locale(), { maximumFractionDigits: 1 }) }) : t('{n} h', { n: n / 60 }))
