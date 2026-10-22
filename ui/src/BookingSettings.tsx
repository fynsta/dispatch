import { Copy, Plus, RotateCw, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api, type BookingSettings as Settings, type BookingState, type CalendarInfo } from './api'
import { locale, t, tn } from './i18n'
import { Hint, Switch } from './Settings'

/**
 * Settings → Booking, once Dispatch is linked to a server with a public address (see AVAILABILITY.md): the user's own
 * booking link, when they may be booked, for how long, which calendars count and which one a booking goes into, and what
 * the page says. Saved as each changes; the server is handed it at once.
 */
export function BookingSettings({ onCopy }: { onCopy: (url: string) => void }) {
  const [state, setState] = useState<BookingState | null>(null)
  const [calendars, setCalendars] = useState<CalendarInfo[]>([])
  const [writable, setWritable] = useState<CalendarInfo[]>([])
  const [error, setError] = useState<string | null>(null)
  const [renewing, setRenewing] = useState(false)
  const [dayOff, setDayOff] = useState({ from: '', to: '' })

  const reload = () =>
    api<BookingState>('booking')
      .then(setState)
      .catch((e) => setError(e.message))
  useEffect(() => {
    reload()
    api<CalendarInfo[]>('calendars').then(setCalendars).catch(() => {})
    api<CalendarInfo[]>('calendars/writable').then(setWritable).catch(() => {})
  }, [])

  if (!state) return <div className="booking-settings">{error ? <p className="setting-warning">{error}</p> : <span className="spinner" />}</div>
  if (!state.available)
    return (
      <div className="booking-settings">
        <h2>{t('Booking')}</h2>
        <p className="muted">{t('Booking needs a Dispatch server with a public address, in Settings → Dispatch server.')}</p>
      </div>
    )

  const s = state.settings
  async function save(changes: Partial<Settings> & { personal?: { open: boolean } }) {
    setError(null)
    setState((st) => (st?.available ? { ...st, settings: { ...st.settings, ...changes }, ...(changes.personal && { personal: { ...st.personal, ...changes.personal } }) } : st))
    try {
      await api('booking', changes, 'PUT')
    } catch (e) {
      setError((e as Error).message)
      reload()
    }
  }
  async function renew() {
    setRenewing(false)
    await api('booking/renew', {}).catch((e) => setError(e.message))
    reload()
  }

  const setHours = (day: number, ranges: [string, string][]) => save({ hours: { ...s.hours, [day]: ranges } })
  const lengths = [15, 20, 30, 45, 60, 90, 120]
  const counting = s.busyIn ?? calendars.filter((c) => !c.hidden).map((c) => c.id)

  return (
    <div className="booking-settings">
      <h2>{t('Booking')}</h2>
      <Hint>{t('People pick a time you are free on a page your Dispatch server shows, and the event is made in your calendar, with them as a guest.')}</Hint>

      <h3>{t('Your booking link')}</h3>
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
      <Hint>{t('Whoever has the link sees when you are free in the weeks it offers, never what fills the rest. {booking_link} in a signature, snippet or template puts it in.')}</Hint>

      <h3>{t('When')}</h3>
      <div className="booking-week">
        {WEEK.map((day) => {
          const ranges = s.hours[day] ?? []
          return (
            <div key={day} className="booking-day">
              <label className="booking-day-name">
                <input type="checkbox" checked={ranges.length > 0} onChange={(e) => setHours(day, e.target.checked ? [['09:00', '17:00']] : [])} />
                {weekdayName(day)}
              </label>
              <div className="booking-ranges">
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
      </div>
      <div className="booking-numbers">
        <label className="stacked">
          <span>{t('Notice')}</span>
          <select value={s.notice} onChange={(e) => save({ notice: Number(e.target.value) })}>
            {[0, 60, 120, 240, 1440, 2880].map((n) => (
              <option key={n} value={n}>
                {n === 0 ? t('None') : n < 1440 ? tn(n / 60, '{n} hour', '{n} hours') : tn(n / 1440, '{n} day', '{n} days')}
              </option>
            ))}
          </select>
        </label>
        <label className="stacked">
          <span>{t('How far ahead')}</span>
          <select value={s.ahead} onChange={(e) => save({ ahead: Number(e.target.value) })}>
            {[7, 14, 21, 28, 42, 60, 90].map((n) => (
              <option key={n} value={n}>
                {n % 7 ? tn(n, '{n} day', '{n} days') : tn(n / 7, '{n} week', '{n} weeks')}
              </option>
            ))}
          </select>
        </label>
        <label className="stacked">
          <span>{t('At most a day')}</span>
          <select value={s.perDay ?? 0} onChange={(e) => save({ perDay: Number(e.target.value) || null })}>
            <option value={0}>{t('No limit')}</option>
            {[1, 2, 3, 4, 5, 6, 8].map((n) => (
              <option key={n} value={n}>
                {tn(n, '{n} booking', '{n} bookings')}
              </option>
            ))}
          </select>
        </label>
      </div>

      <h3>{t('Days off')}</h3>
      {s.daysOff.length > 0 && (
        <ul className="booking-days-off">
          {s.daysOff.map((d, i) => (
            <li key={`${d.from}${d.to}`}>
              <span>{d.from === d.to ? longDay(d.from) : `${longDay(d.from)} – ${longDay(d.to)}`}</span>
              <button className="icon small" aria-label={t('Remove')} onClick={() => save({ daysOff: s.daysOff.filter((_, j) => j !== i) })}>
                <Trash2 size={13} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="booking-day-off">
        <input type="date" aria-label={t('First day off')} value={dayOff.from} onChange={(e) => setDayOff({ from: e.target.value, to: dayOff.to && dayOff.to >= e.target.value ? dayOff.to : e.target.value })} />
        –
        <input type="date" aria-label={t('Last day off')} value={dayOff.to} min={dayOff.from} onChange={(e) => setDayOff({ ...dayOff, to: e.target.value })} />
        <button
          className="ghost"
          disabled={!dayOff.from}
          onClick={() => (save({ daysOff: [...s.daysOff, { from: dayOff.from, to: dayOff.to || dayOff.from }].sort((a, b) => a.from.localeCompare(b.from)) }), setDayOff({ from: '', to: '' }))}
        >
          {t('Add')}
        </button>
      </div>
      <Hint>{t('Busy days in your calendar count anyway; these are for the days it doesn’t show, such as holidays.')}</Hint>

      <h3>{t('How long')}</h3>
      <div className="choice" role="group" aria-label={t('How long')}>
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
      <label className="stacked">
        <span>{t('Kept free before and after')}</span>
        <select value={s.gap} onChange={(e) => save({ gap: Number(e.target.value) })}>
          {[0, 5, 10, 15, 30].map((n) => (
            <option key={n} value={n}>
              {n ? tn(n, '{n} minute', '{n} minutes') : t('None')}
            </option>
          ))}
        </select>
      </label>

      <h3>{t('Busy in')}</h3>
      <div className="booking-calendars">
        {calendars.map((c) => (
          <label key={c.id} className="switch-row">
            <input
              type="checkbox"
              checked={counting.includes(c.id)}
              onChange={(e) => save({ busyIn: e.target.checked ? [...counting, c.id] : counting.filter((id) => id !== c.id) })}
            />
            <span>{c.name}</span>
          </label>
        ))}
      </div>
      <Hint>{t('Events marked busy count, all-day ones too; those marked free, cancelled or declined don’t.')}</Hint>

      <h3>{t('Booked in')}</h3>
      {writable.length ? (
        <>
          <label className="stacked">
            <span>{t('Calendar')}</span>
            <select value={s.bookedIn ?? ''} onChange={(e) => save({ bookedIn: e.target.value })}>
              {writable.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label className="stacked">
            <span>{t('Title')}</span>
            <input defaultValue={s.title} onBlur={(e) => e.target.value.trim() && e.target.value !== s.title && save({ title: e.target.value.trim() })} />
          </label>
          <Hint>{t('{name} is the name of whoever books.')}</Hint>
          <label className="stacked">
            <span>{t('Where')}</span>
            <select value={s.place === 'meeting' ? 'meeting' : s.place ? 'place' : ''} onChange={(e) => save({ place: e.target.value === 'meeting' ? 'meeting' : e.target.value === 'place' ? s.place || ' ' : '' })}>
              <option value="">{t('Nowhere in particular')}</option>
              <option value="meeting">{t('A Meet or Teams link')}</option>
              <option value="place">{t('A place')}</option>
            </select>
          </label>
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

      <h3>{t('What the page says')}</h3>
      <label className="stacked">
        <span>{t('Your name')}</span>
        <input defaultValue={s.name} onBlur={(e) => e.target.value !== s.name && save({ name: e.target.value.trim() })} />
      </label>
      <label className="stacked">
        <span>{t('A sentence')}</span>
        <input defaultValue={s.line} placeholder={t('Pick a time for a call.')} onBlur={(e) => e.target.value !== s.line && save({ line: e.target.value.trim() })} />
      </label>

      {error && <p className="setting-warning">{error}</p>}
    </div>
  )
}

// Monday first, as the calendar's week is.
const WEEK = [1, 2, 3, 4, 5, 6, 0]
const weekdayName = (day: number) => new Date(Date.UTC(2026, 0, 4 + day)).toLocaleDateString(locale(), { weekday: 'long', timeZone: 'UTC' })
const longDay = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })

/** A meeting's length: 30 min, 1 h, 1½ h. */
export const lengthText = (n: number) => (n < 60 ? t('{n} min', { n }) : n % 60 ? t('{n} h', { n: (n / 60).toLocaleString(locale(), { maximumFractionDigits: 1 }) }) : t('{n} h', { n: n / 60 }))
