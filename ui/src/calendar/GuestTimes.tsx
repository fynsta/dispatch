import { useEffect, useState, type MouseEvent } from 'react'
import { call, displayName, type Account, type FreeBusy, type Person, type Span } from '../api'
import { locale, t } from '../i18n'
import { AllowAccess } from '../settings/Access'
import { describe } from '../times'
import { addDays, dayKey, minuteOn, msOf, startOfDay } from './calendar'

const HOUR = 3_600_000
const HALF_HOUR = HOUR / 2
// The hours the day shows at least; more where the event lies outside them.
const FIRST = 8
const LAST = 19

// `spans` null where their calendar can't be seen, undefined for a guest just added, until the answer for them comes.
type Row = { key: string; name: string; spans: (Span & { allDay?: boolean })[] | null | undefined }

const overlaps = (spans: Span[], from: number, to: number) => spans.some((s) => msOf(s.start) < to && msOf(s.end) > from)

/**
 * When the user and an event's guests are busy on its day, under the guests in the event editor: a row each, the event's
 * time across them, red where someone is busy then; a click on a row moves the event there, and *Next free* to the next
 * time all are free that week. Guests whose calendars can't be seen say so; when none can be, it doesn't show. Shown for
 * Google's and Microsoft's calendars.
 */
export function GuestTimes({
  calendar,
  account,
  guests,
  start,
  end,
  uid,
  onMove,
}: {
  calendar: string
  account: Account
  guests: (Person & { address: string })[]
  start: Date
  end: Date
  uid?: string
  onMove: (start: Date) => void
}) {
  const [found, setFound] = useState<FreeBusy | null>(null)
  const [refused, setRefused] = useState<string | null>(null)
  const [asked, setAsked] = useState(0)
  const addresses = guests.map((g) => g.address)
  const length = end.getTime() - start.getTime()
  const inWeek = found && start.getTime() >= msOf(found.from) && end.getTime() <= msOf(found.to)
  // Asked again for other guests, another length or a day outside the week asked for; not as the time moves within it.
  const week = inWeek ? dayKey(new Date(found.from)) : dayKey(start)

  useEffect(() => {
    let current = true
    const timer = setTimeout(() => {
      call('POST /api/free-busy', { calendar, guests: addresses, start: start.toISOString(), end: end.toISOString(), uid })
        .then((answer) => current && (setFound(answer), setRefused(null)))
        .catch((e: { access?: string; permission?: string }) => current && e.access && setRefused(e.permission ?? 'calendars'))
    }, 300)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [calendar, addresses.join(), length, week, asked])

  if (refused)
    return (
      <div className="guest-times">
        <p className="muted small">{t('Dispatch may not see when guests are free yet.')}</p>
        <AllowAccess account={account} permission={refused} onAllowed={() => setAsked((n) => n + 1)} />
      </div>
    )
  // With no guest's calendar to see, there is no time to find with them.
  if (!found || guests.every((g) => !found.guests[g.address])) return null

  const day = startOfDay(start)
  const spansDays = end.getTime() > addDays(day, 1).getTime()
  const first = Math.min(FIRST, start.getHours())
  const last = spansDays ? 24 : Math.max(LAST, Math.ceil(minuteOn(day, end.getTime()) / 60))
  const at = (ms: number) => `${((Math.min(Math.max(minuteOn(day, ms) / 60, first), last) - first) / (last - first)) * 100}%`
  const width = (from: number, to: number) => `calc(${at(to)} - ${at(from)})`
  const [from, to] = [start.getTime(), end.getTime()]

  const rows: Row[] = [
    { key: 'you', name: t('You'), spans: found.you },
    ...guests.map((g) => ({ key: g.address, name: displayName(g), spans: found.guests[g.address] })),
  ]
  const busy = rows.filter((r) => r.spans && overlaps(r.spans, from, to))
  const unknown = rows.filter((r) => r.spans === null)
  const next = found.free.find((f) => msOf(f.start) > from)
  const hour = new Intl.DateTimeFormat(locale(), { hour: 'numeric' })
  const hours = Array.from({ length: Math.floor((last - first) / 2) + 1 }, (_, i) => first + i * 2).filter((h) => h < last)

  // A click on a row moves the event's start there, to the half hour.
  function moveTo(e: MouseEvent<HTMLDivElement>) {
    const box = e.currentTarget.getBoundingClientRect()
    const ms = day.getTime() + (first + ((e.clientX - box.left) / box.width) * (last - first)) * HOUR
    onMove(new Date(Math.min(Math.round(ms / HALF_HOUR) * HALF_HOUR, addDays(day, 1).getTime() - length)))
  }

  return (
    <div className="guest-times">
      <div className="guest-times-grid">
        <span />
        <div className="guest-times-hours" aria-hidden>
          {hours.map((h) => (
            <span key={h} style={{ left: at(day.getTime() + h * HOUR) }}>
              {hour.format(new Date(day.getTime() + h * HOUR))}
            </span>
          ))}
        </div>
        {rows.map((row) => {
          const clash = row.spans && overlaps(row.spans, from, to)
          return [
            <span key={`${row.key}-name`} className="guest-times-name" title={row.key === 'you' ? undefined : row.key}>
              {row.name}
            </span>,
            <div
              key={row.key}
              className={row.spans === null ? 'guest-times-track guest-times-unknown' : row.spans ? 'guest-times-track' : 'guest-times-track guest-times-loading'}
              aria-busy={row.spans === undefined || undefined}
              onClick={moveTo}
            >
              {row.spans?.map((s) => (
                <span
                  key={`${s.start} ${s.end}`}
                  className={s.allDay ? 'guest-times-busy guest-times-all-day' : 'guest-times-busy'}
                  style={{ left: at(msOf(s.start)), width: width(msOf(s.start), msOf(s.end)) }}
                />
              ))}
              {row.spans === null && <span className="guest-times-unseen">{t('Calendar not shared')}</span>}
              <span className={clash ? 'guest-times-event guest-times-clash' : 'guest-times-event'} style={{ left: at(from), width: width(from, to) }} />
            </div>,
          ]
        })}
      </div>
      <div className="guest-times-foot">
        <span className="muted small" role="status">
          {busy.length
            ? t('Busy then: {names}', { names: busy.map((r) => r.name).join(', ') })
            : unknown.length
              ? t('Everyone whose calendar shows is free then.')
              : t('Everyone is free then.')}
        </span>
        <button type="button" className="link" disabled={!next} onClick={() => next && onMove(new Date(next.start))}>
          {next ? t('Next free: {time}', { time: describe(new Date(next.start)) }) : t('No free time this week')}
        </button>
      </div>
    </div>
  )
}
