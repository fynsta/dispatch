import { CalendarClock } from 'lucide-react'
import { useEffect, useMemo, useState, type KeyboardEvent } from 'react'
import { api, type BookingLink, type BookingState, type CalendarInfo, type FreeTimes } from '../api'
import { lengthText } from './BookingSettings'
import { locale, t } from '../i18n'
import { Switch } from '../settings/Settings'

const DAYS = 14

/**
 * Share availability, over the composer (see AVAILABILITY.md): the next two weeks, a day to a row, with what is busy drawn
 * in and the free times within the user's hours light; a length and the calendar to book into to pick, that of the account
 * the message goes from to begin with, else Settings → Booking's, and days to leave out by a click. ↵ makes a link for
 * this message on the server, for the people it goes to, and puts it in with `onInsert`; with *Also as text*, the next
 * free times beneath it. With `copying`, from the calendar, the link is for anyone and goes to the clipboard instead, and
 * `ownLink`, the user's booking link, can be copied in its place with `onCopyOwn`.
 */
export function Availability({
  to,
  accountId,
  copying = false,
  ownLink,
  onInsert,
  onCopyOwn,
  onClose,
}: {
  to: string[]
  accountId: string
  copying?: boolean
  ownLink?: string | null
  onInsert: (text: string, link: BookingLink) => void
  onCopyOwn?: () => void
  onClose: () => void
}) {
  const [lengths, setLengths] = useState<number[] | null>(null)
  const [length, setLength] = useState(30)
  const [calendars, setCalendars] = useState<CalendarInfo[]>([])
  const [calendar, setCalendar] = useState<string | null>(null)
  const [times, setTimes] = useState<FreeTimes | null>(null)
  const [left, setLeft] = useState<Set<string>>(new Set())
  const [asText, setAsText] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    Promise.all([api<BookingState>('booking'), api<CalendarInfo[]>('calendars/writable')])
      .then(([state, writable]) => {
        if (!state.available) return setError(t('Booking needs a Dispatch server with a public address, in Settings → Dispatch server.'))
        setCalendars(writable)
        setCalendar(state.main[accountId] ?? state.settings.bookedIn ?? writable[0]?.id ?? null)
        setLengths(state.settings.lengths)
        setLength(state.settings.lengths[0] ?? 30)
      })
      .catch((e) => setError(e.message))
  }, [])
  useEffect(() => {
    if (!lengths) return
    setTimes(null)
    api<FreeTimes>(`booking/free?length=${length}${calendar ? `&calendar=${encodeURIComponent(calendar)}` : ''}`)
      .then(setTimes)
      .catch((e) => setError(e.message))
  }, [length, lengths, calendar])

  const days = useMemo(() => {
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    return Array.from({ length: DAYS }, (_, i) => {
      const start = new Date(today)
      start.setDate(today.getDate() + i)
      return { key: start.toLocaleDateString('sv'), start: start.getTime(), weekday: start.getDay() }
    })
  }, [])

  // The hours the rows span: from the earliest any day opens to the latest any closes, or nine to five.
  const [from, until] = useMemo(() => {
    const ranges = Object.values(times?.hours ?? {}).flat()
    const minutes = (wall: string) => Number(wall.slice(0, 2)) * 60 + Number(wall.slice(3, 5))
    if (!ranges.length) return [9 * 60, 17 * 60]
    return [Math.min(...ranges.map((r) => minutes(r[0]))), Math.max(...ranges.map((r) => minutes(r[1])))]
  }, [times])

  const freeOn = (key: string) => (times?.free ?? []).filter((x) => new Date(x.start).toLocaleDateString('sv') === key)
  const offered = days.filter((d) => freeOn(d.key).length && !left.has(d.key))

  function toggle(key: string) {
    setLeft((was) => {
      const next = new Set(was)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  async function insert() {
    if (!offered.length || busy) return
    setBusy(true)
    setError(null)
    try {
      const link = await api<BookingLink>('booking/links', { length, days: offered.map((d) => d.key), to, calendar })
      // Copied alone, the link is what goes wherever it is pasted; with the times, a line to go with them.
      const lines = [copying && !asText ? link.url : `${t('Pick a time that suits you:')} ${link.url}`]
      if (asText) {
        // The first free time of each of the first three days offered.
        const next = offered.slice(0, 3).map((d) => freeOn(d.key)[0])
        lines.push('', ...next.map((x) => `- ${timeRange(x.start, x.end)}`))
      }
      onInsert(lines.join('\n'), link)
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape') (e.preventDefault(), e.stopPropagation(), onClose())
    else if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) (e.preventDefault(), insert())
  }

  const span = until - from
  const place = (start: number, end: number, day: number) => {
    const left = Math.max(0, ((start - day) / 60_000 - from) / span)
    const right = Math.min(1, ((end - day) / 60_000 - from) / span)
    return right > left ? { left: `${left * 100}%`, width: `${(right - left) * 100}%` } : null
  }

  return (
    <div className="scrim" onMouseDown={onClose}>
      <div className="sheet availability" role="dialog" aria-label={copying ? t('Get a booking link') : t('Share availability')} tabIndex={-1} ref={(el) => el?.focus()} onKeyDown={onKeyDown} onMouseDown={(e) => e.stopPropagation()}>
        <h2>
          <CalendarClock size={16} /> {copying ? t('Get a booking link') : t('Share availability')}
        </h2>
        {copying && <p className="muted small">{t('Booked once, then closed, and gone after two weeks if nobody books.')}</p>}
        {lengths && lengths.length > 1 && (
          <div className="choice" role="radiogroup" aria-label={t('How long')}>
            {lengths.map((n) => (
              <button key={n} type="button" role="radio" aria-checked={n === length} onClick={() => setLength(n)}>
                {lengthText(n)}
              </button>
            ))}
          </div>
        )}
        {calendars.length > 1 && (
          <label className="availability-calendar">
            <span>{t('Booked in')}</span>
            <select value={calendar ?? ''} onChange={(e) => setCalendar(e.target.value)}>
              {calendars.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="availability-days" aria-busy={!times || undefined}>
          {days.map((d) => {
            const free = freeOn(d.key)
            const out = left.has(d.key)
            return (
              <button
                key={d.key}
                type="button"
                className={`availability-day${out ? ' out' : ''}${free.length ? '' : ' none'}`}
                disabled={!free.length}
                aria-pressed={free.length ? !out : undefined}
                title={free.length ? (out ? t('Offer this day') : t('Leave this day out')) : t('Nothing free')}
                onClick={() => toggle(d.key)}
              >
                <span className="availability-date">{new Date(d.start).toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' })}</span>
                <span className="availability-bar">
                  {free.map((x) => {
                    const at = place(Date.parse(x.start), Date.parse(x.end), d.start)
                    return at && <i key={x.start} className="free" style={at} />
                  })}
                  {(times?.busy ?? []).map((b, i) => {
                    if (b.allDay) return b.start.slice(0, 10) <= d.key && d.key < (b.end ?? b.start).slice(0, 10) ? <i key={i} className="busy" style={{ left: 0, width: '100%' }} /> : null
                    const at = place(Date.parse(b.start), Date.parse(b.end), d.start)
                    return at && <i key={i} className="busy" style={at} />
                  })}
                </span>
                <span className="availability-count muted small">{free.length && !out ? String(free.length) : ''}</span>
              </button>
            )
          })}
        </div>
        <Switch label={t('Also as text')} checked={asText} onChange={setAsText} />
        {error && <p className="setting-warning">{error}</p>}
        <div className="sheet-buttons">
          {copying && ownLink && onCopyOwn && (
            <button className="ghost" onClick={onCopyOwn}>
              {t('Copy your own link instead')}
            </button>
          )}
          <button className="ghost" onClick={onClose}>
            {t('Cancel')}
          </button>
          <button className="primary" disabled={!offered.length || busy} onClick={insert}>
            {busy ? t('Making the link…') : copying ? t('Copy link  ↵') : t('Put in  ↵')}
          </button>
        </div>
      </div>
    </div>
  )
}

/** A meeting's time as the message says it: Tue 28 Oct, 10:00–11:00. */
function timeRange(start: string, end: string) {
  const day = new Date(start).toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' })
  const time = (iso: string) => new Date(iso).toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' })
  return `${day}, ${time(start)}–${time(end)}`
}
