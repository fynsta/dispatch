import { Copy, Plus, RotateCw, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api, type BookingSettings as Settings, type BookingState, type CalendarInfo } from './api'
import { locale, t, tn } from './i18n'
import { Choice, Hint, Switch } from './Settings'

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
  // Kept only where it differs from the default, a calendar shown counting and a hidden one not, so one added later follows it.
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
      <div className="settings-card booking-week">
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
      </div>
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

      <h3>{t('Days off')}</h3>
      <Hint>{t('Busy days in your calendar count anyway; these are for the days it doesn’t show, such as holidays.')}</Hint>
      <div className="settings-card">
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
      </div>

      <h3>{t('How long')}</h3>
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

      <h3>{t('Busy in')}</h3>
      <Hint>{t('Events marked busy count, all-day ones too; those marked free, cancelled or declined don’t.')}</Hint>
      <div className="settings-card">
        {calendars.map((c) => (
          <label key={c.id} className="check">
            <input
              type="checkbox"
              checked={counts(c)}
              onChange={(e) => setCounts(c, e.target.checked)}
            />
            <span>{c.name}</span>
          </label>
        ))}
        {!calendars.length && <p className="settings-card-empty">{t('No calendars shown yet.')}</p>}
      </div>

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
