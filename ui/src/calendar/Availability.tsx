import { CalendarClock } from 'lucide-react'
import { useEffect, useMemo, useState, type KeyboardEvent } from 'react'
import { call } from '../api'
import { useCalled } from '../useCalled'
import { useWork } from '../useWork'
import { calendarName } from './calendar'
import { NEEDS_SERVER } from './BookingSettings'
import type { Account } from '../../../server/api/accounts.ts'
import { t } from '../i18n'
import { clockSpan, dayText, keptDay, lengthText, type Span } from '../times'
import { ChoiceButtons, Switch } from '../components/Controls'
import { Dialog } from '../components/Dialog'
import { Select } from '../components/Select'
import type { BookingLink, FreeTimes } from '../../../server/api/link.ts'
import { Timed, type CalendarInfo } from '../../../server/api/calendar.ts'
import { addDays, dayKey, MINUTE_MS, minutesOfWall } from '../../../server/text/dates.ts'
import { DEFAULTS } from '../../../server/calendar/availability.ts'

const DAYS = 14

export function Availability({
  to,
  accounts,
  accountId,
  copying = false,
  ownLink,
  onInsert,
  onCopyOwn,
  onClose,
}: {
  to: string[]
  accounts: Account[]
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
  const [leftOut, setLeftOut] = useState<Set<string>>(new Set())
  const [asText, setAsText] = useState(false)
  const { busy, error, setError, run } = useWork()

  useEffect(() => {
    Promise.all([call('GET /api/booking'), call('GET /api/calendars/writable')])
      .then(([state, writable]) => {
        if (!state.available) return setError(t(NEEDS_SERVER))
        setCalendars(writable)
        setCalendar(state.main[accountId] ?? state.settings.bookedIn ?? writable[0]?.id ?? null)
        setLengths(state.settings.lengths)
        setLength(state.settings.lengths[0] ?? 30)
      })
      .catch((e) => setError(e.message))
  }, [])
  useEffect(() => void setTimes(null), [length, lengths, calendar])
  useCalled('GET /api/booking/free', lengths ? [{ length: String(length), calendar: calendar ?? undefined }] : null, [length, lengths, calendar], setTimes, { failed: (e) => setError(e.message) })

  const days = useMemo(() => Array.from({ length: DAYS }, (_, i) => addDays(new Date(), i)).map((day) => ({ key: dayKey(day), start: day.getTime() })), [])
  const opening = useMemo(() => openingOf(times), [times])

  const freeOn = (key: string) => (times?.free ?? []).filter((x) => dayKey(new Date(x.start)) === key)
  const offered = days.filter((d) => freeOn(d.key).length && !leftOut.has(d.key))
  const toggleDay = (key: string) => setLeftOut((was) => toggled(was, key))

  function insert() {
    if (!offered.length || busy) return
    run(async () => {
      const link = await call('POST /api/booking/links', { length, days: offered.map((d) => d.key), to, calendar })
      const slots = asText ? offered.slice(0, 3).map((d) => freeOn(d.key)[0]) : []
      onInsert(bookingText(link.url, { bare: copying && !asText, slots }), link)
    })
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape') (e.preventDefault(), e.stopPropagation(), onClose())
    else if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) (e.preventDefault(), insert())
  }

  const title = copying ? t('Get a booking link') : t('Share availability')

  return (
    <Dialog className="sheet availability" label={title} onClose={onClose} onKeyDown={onKeyDown}>
      <h2>
        <CalendarClock size={16} /> {title}
      </h2>
      {copying && <p className="muted small">{t('Booked once, then closed, and gone after two weeks if nobody books.')}</p>}
      {lengths && lengths.length > 1 && (
        <ChoiceButtons label={t('How long')} value={length} options={lengths.map((n) => [n, lengthText(n)])} onChange={setLength} />
      )}
      {calendars.length > 1 && (
        <label className="availability-calendar">
          <span>{t('Booked in')}</span>
          <Select value={calendar ?? ''} onChange={(e) => setCalendar(e.target.value)}>
            {calendars.map((c) => (
              <option key={c.id} value={c.id}>
                {calendarName(c, accounts)}
              </option>
            ))}
          </Select>
        </label>
      )}
      <div className="availability-days" aria-busy={!times || undefined}>
        {days.map((d) => {
          const free = freeOn(d.key)
          const out = leftOut.has(d.key)
          return (
            <button
              key={d.key}
              type="button"
              className={`availability-day${out ? ' out' : ''}${free.length ? '' : ' none'}`}
              disabled={!free.length}
              aria-pressed={free.length ? !out : undefined}
              title={free.length ? (out ? t('Offer this day') : t('Leave this day out')) : t('Nothing free')}
              onClick={() => toggleDay(d.key)}
            >
              <span className="availability-date">{dayText(new Date(d.start))}</span>
              <span className="availability-bar">
                {free.map((x) => {
                  const at = onBar(opening, Date.parse(x.start), Date.parse(x.end), d.start)
                  return at && <i key={x.start} className="free" style={at} />
                })}
                {(times?.busy ?? []).map((b, i) => {
                  const at = busyOnBar(opening, b, d.start)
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
          {t('Cancel')} <kbd>Esc</kbd>
        </button>
        <button className="primary" disabled={!offered.length || busy} onClick={insert}>
          {busy ? (
            t('Making the link…')
          ) : (
            <>
              {copying ? t('Copy link') : t('Put in')} <kbd>↵</kbd>
            </>
          )}
        </button>
      </div>
    </Dialog>
  )
}

const WHOLE_BAR = { left: 0, width: '100%' }

type Opening = { from: number; until: number }

function openingOf(times: FreeTimes | null): Opening {
  const open = Object.values(times?.hours ?? {}).flat()
  const ranges = open.length ? open : DEFAULTS.hours[1]
  return { from: Math.min(...ranges.map((r) => minutesOfWall(r[0]))), until: Math.max(...ranges.map((r) => minutesOfWall(r[1]))) }
}

function onBar({ from, until }: Opening, start: number, end: number, day: number) {
  const fraction = (at: number) => ((at - day) / MINUTE_MS - from) / (until - from)
  const [left, right] = [Math.max(0, fraction(start)), Math.min(1, fraction(end))]
  return right > left ? { left: `${left * 100}%`, width: `${(right - left) * 100}%` } : null
}

function busyOnBar(opening: Opening, busy: Span, day: number) {
  const end = busy.end ?? busy.start
  if (busy.allDay) return new Timed(busy).onDay(new Date(day)) ? WHOLE_BAR : null
  return onBar(opening, Date.parse(busy.start), Date.parse(end), day)
}

function toggled<T>(set: Set<T>, item: T) {
  const next = new Set(set)
  if (next.has(item)) next.delete(item)
  else next.add(item)
  return next
}

const keptRange = (start: string, end: string) => t('{day}, {time}', { day: keptDay(new Date(start)), time: clockSpan(new Date(start), new Date(end)) })

function bookingText(url: string, { bare, slots }: { bare: boolean; slots: { start: string; end: string }[] }) {
  const link = bare ? url : `${t('Pick a time that suits you:')} ${url}`
  return slots.length ? [link, '', ...slots.map((slot) => `- ${keptRange(slot.start, slot.end)}`)].join('\n') : link
}
