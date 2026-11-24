import { useState, type MouseEvent } from 'react'
import { displayName } from '../../../server/text/addresses.ts'
import { useCalled } from '../useCalled'
import type { ServerError } from '../api'
import { locale, t } from '../i18n'
import { AllowAccess } from '../settings/Access'
import { describe } from '../times'
import { minuteOn } from './calendar'
import type { Account } from '../../../server/api/accounts.js'
import type { FreeBusy, Span } from '../../../server/api/calendar.js'
import type { Person } from '../../../server/api/mail.js'
import { clamp } from '../../../server/numbers.ts'
import { addDays, dayKey, msOf, startOfDay } from '../../../server/text/dates.ts'

const HOUR = 3_600_000
const HALF_HOUR = HOUR / 2
// The day always shows at least these hours; more when the event falls outside them.
const FIRST = 8
const LAST = 19

// `spans` is null when the guest's calendar can't be seen, undefined for a just-added guest until the answer arrives.
type Row = { key: string; name: string; spans: (Span & { allDay?: boolean })[] | null | undefined }

const overlaps = (spans: Span[], from: number, to: number) => spans.some((s) => msOf(s.start) < to && msOf(s.end) > from)

/**
 * Busy times of the user and the event's guests on its day, shown under the guests in the editor, one row each, with the
 * event's time marked across them in red where someone is busy. Clicking a row moves the event there; *Next free* jumps
 * to the next time everyone is free that week. Guests whose calendars can't be seen are marked; when none can be, nothing
 * is shown. Google and Microsoft calendars only.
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
  // Refetch when the guests, the length or the week change, but not when the time moves within the fetched week.
  const week = inWeek ? dayKey(new Date(found.from)) : dayKey(start)

  useCalled(
    'POST /api/free-busy',
    [{ calendar, guests: addresses, start: start.toISOString(), end: end.toISOString(), uid }],
    [calendar, addresses.join(), length, week, asked],
    (answer) => (setFound(answer), setRefused(null)),
    {
      delay: 300,
      failed: (e) => {
        const { access, permission } = e as ServerError
        if (access) setRefused(permission ?? 'calendars')
      },
    },
  )

  if (refused)
    return (
      <div className="guest-times">
        <p className="muted small">{t('Dispatch may not see when guests are free yet.')}</p>
        <AllowAccess account={account} permission={refused} onAllowed={() => setAsked((n) => n + 1)} />
      </div>
    )
  // Nothing to compare when no guest's calendar is visible.
  if (!found || guests.every((g) => !found.guests[g.address])) return null

  const day = startOfDay(start)
  const spansDays = end.getTime() > addDays(day, 1).getTime()
  const first = Math.min(FIRST, start.getHours())
  const last = spansDays ? 24 : Math.max(LAST, Math.ceil(minuteOn(day, end.getTime()) / 60))
  const at = (ms: number) => `${((clamp(minuteOn(day, ms) / 60, first, last) - first) / (last - first)) * 100}%`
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

  // Moves the event's start to the clicked position, rounded to the half hour.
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
