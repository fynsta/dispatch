import { BarChart3 } from 'lucide-react'
import { useEffect, useId, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react'
import { ChoiceButtons, Switch } from '../components/Controls'
import { DatePicker } from '../components/DatePicker'
import { CloseButton, Dialog } from '../components/Dialog'
import { Select } from '../components/Select'
import { TextBox } from '../components/TextBox'
import { number, t, tn } from '../i18n'
import { keptDay, shortMonth, spanWithinDay, weekdayName } from '../times'
import { useCalled } from '../useCalled'
import { calendarName, shownSummary, useCalendarLooks } from './calendar'
import { EventName } from './EventName'
import { BEGUN, patternOf, type Search, type SearchMessage } from './matching'
import { DAYS_ASKED, MOST_DAYS, MOST_MONTHS, rangeOf, statistics, type Asked } from './statistics'
import type { Account } from '../../../server/api/accounts.ts'
import type { CalendarInfo, Occurrence } from '../../../server/api/calendar.ts'
import { OUTLOOK_BEHIND } from '../../../server/calendar/span.ts'
import { addMonths, dayKey } from '../../../server/text/dates.ts'
import { phrase } from '../../../server/text/i18n.ts'

const RANGES = { days: phrase('Last days'), months: phrase('Last months'), dates: phrase('Dates') }
type Mode = keyof typeof RANGES
const MODES = Object.keys(RANGES) as Mode[]
const MONTHS_ASKED = 6
const MOST = { days: MOST_DAYS, months: MOST_MONTHS }
const MOST_LISTED = 500
const TYPING_PAUSE = 300
const LONGEST_SEARCH = 1000

const wholeOf = (typed: string) => (/^\d+$/.test(typed) ? Number(typed) : NaN)

function startSearch(search: Search, found: (places: number[]) => void, failed: (problem: string) => void) {
  const worker = new Worker(new URL('./matchingTitles.ts', import.meta.url), { type: 'module' })
  let limit: ReturnType<typeof setTimeout> | undefined
  const stop = () => {
    clearTimeout(limit)
    worker.onmessage = worker.onerror = worker.onmessageerror = null
    worker.terminate()
  }
  const fail = (problem: string) => (stop(), failed(problem))
  worker.onmessage = ({ data }: MessageEvent<SearchMessage>) => {
    if (data === BEGUN) limit = setTimeout(() => fail(t('That pattern takes too long: try a simpler one.')), LONGEST_SEARCH)
    else (stop(), found(data))
  }
  worker.onerror = worker.onmessageerror = () => fail(t('The titles could not be searched. Restart Dispatch and try again.'))
  worker.postMessage(search)
  return stop
}

type Row = { label: string; length: number; shown: ReactNode }

function Bars({ title, rows }: { title: string; rows: Row[] }) {
  const id = useId()
  const longest = rows.reduce((most, row) => Math.max(most, row.length), 0)
  return (
    <section className="statistics-bars">
      <h3 id={id}>{title}</h3>
      <ul aria-labelledby={id}>
        {rows.map((row) => (
          <li key={row.label}>
            <span>{row.label}</span>
            <span className="statistics-bar" aria-hidden>
              <i style={{ width: `${longest ? (row.length / longest) * 100 : 0}%` }} />
            </span>
            <span className="statistics-number">{row.shown}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function CalendarStatistics({ calendars, accounts, version, onClose }: { calendars: CalendarInfo[]; accounts: Account[]; version: number; onClose: () => void }) {
  const [now] = useState(() => new Date())
  const [term, setTerm] = useState('')
  const [mode, setMode] = useState<Mode>('days')
  const [days, setDays] = useState(String(DAYS_ASKED))
  const [months, setMonths] = useState(String(MONTHS_ASKED))
  const [from, setFrom] = useState(() => dayKey(addMonths(now, -12)))
  const [until, setUntil] = useState(() => dayKey(now))
  const [calendar, setCalendar] = useState('')
  const [sinceFirst, setSinceFirst] = useState(false)
  const [listed, setListed] = useState(false)
  const [loaded, setLoaded] = useState<{ span: string; occurrences: Occurrence[] } | null>(null)
  const [failed, setFailed] = useState<{ span: string; message: string } | null>(null)
  const { styleOf } = useCalendarLooks(calendars, accounts)
  const eventsLabel = useId()

  const shown = calendars.filter((c) => !c.hidden)
  const askedBy: Record<Mode, Asked> = { days: { days: wholeOf(days) }, months: { months: wholeOf(months) }, dates: { from, to: until } }
  const asked = { ...askedBy[mode], sinceFirst }
  const range = rangeOf(asked, now)
  const readable = Boolean(term && patternOf(term))
  const unreadable = Boolean(term) && !readable
  const span = range && { from: range.start.toISOString(), to: range.end.toISOString() }
  const spanKey = span ? `${span.from}/${span.to}` : ''
  useCalled('GET /api/occurrences', span && term ? [span] : null, [spanKey, version, Boolean(term)], (occurrences) => (setLoaded({ span: spanKey, occurrences }), setFailed(null)), {
    delay: TYPING_PAUSE,
    failed: (e) => setFailed({ span: spanKey, message: e.message }),
  })

  const events = useMemo(
    () =>
      (loaded?.occurrences ?? [])
        .filter((o) => o.isLive && (!calendar || o.calendar === calendar || o.alsoIn?.includes(calendar)))
        .map((o) => ({ title: shownSummary(o), startMs: o.startMs, occurrence: o })),
    [loaded, calendar],
  )
  const ready = loaded?.span === spanKey
  const scope = `${spanKey} ${calendar}`
  const [answer, setAnswer] = useState<{ term: string; scope: string; events: typeof events; matches?: typeof events; problem?: string } | null>(null)
  useEffect(() => {
    if (!readable || !ready) return
    const settle = (found: Pick<NonNullable<typeof answer>, 'matches' | 'problem'>) => setAnswer({ term, scope, events, ...found })
    return startSearch(
      { term, titles: events.map((event) => event.title) },
      (found) => settle({ matches: found.map((at) => events[at]) }),
      (problem) => settle({ problem }),
    )
  }, [events, term, scope, readable, ready])
  const answered = answer?.term === term && answer.events === events && ready
  const problem = answered ? answer.problem : undefined
  const matches = readable && answer?.scope === scope ? answer.matches : undefined
  const stats = useMemo(() => (matches && range ? statistics(matches, range, asked) : null), [matches, spanKey, mode, days, months, sinceFirst])
  const error = failed?.span === spanKey ? failed.message : null
  const fromOutlook = (c: CalendarInfo) => !c.birthdays && accounts.find((a) => a.id === c.source)?.kind === 'microsoft'
  const outlookCut = range && range.start.getTime() < now.getTime() - OUTLOOK_BEHIND && shown.some((c) => (!calendar || c.id === calendar) && fromOutlook(c))
  const nameOf = (id: string) => {
    const found = calendars.find((c) => c.id === id)
    return found ? calendarName(found, accounts) : ''
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape') (e.preventDefault(), e.stopPropagation(), onClose())
  }

  const title = t('Calendar statistics')
  const found = stats?.matches.length ?? 0

  return (
    <Dialog className="sheet statistics" label={title} onClose={onClose} onKeyDown={onKeyDown}>
      <CloseButton onClick={onClose} />
      <h2>
        <BarChart3 size={16} /> {title}
      </h2>
      <TextBox autoFocus aria-label={t('Search term')} aria-invalid={unreadable || undefined} placeholder={t('A word or pattern in the title, as “Gym”')} value={term} onChange={(e) => setTerm(e.target.value)} />
      <div className="statistics-range">
        <ChoiceButtons label={t('Range')} value={mode} options={MODES.map((each) => [each, t(RANGES[each])])} onChange={setMode} />
        {mode === 'days' && <TextBox inputMode="numeric" aria-label={t('Number of days')} value={days} onChange={(e) => setDays(e.target.value)} />}
        {mode === 'months' && <TextBox inputMode="numeric" aria-label={t('Number of months')} value={months} onChange={(e) => setMonths(e.target.value)} />}
        {mode === 'dates' && (
          <>
            <DatePicker label={t('From')} value={from} onChange={setFrom} />
            <DatePicker label={t('Until')} value={until} onChange={setUntil} />
          </>
        )}
      </div>
      <label className="statistics-calendar">
        <span>{t('Calendar')}</span>
        <Select value={calendar} onChange={(e) => setCalendar(e.target.value)}>
          <option value="">{t('All calendars')}</option>
          {shown.map((c) => (
            <option key={c.id} value={c.id}>
              {calendarName(c, accounts)}
            </option>
          ))}
        </Select>
      </label>
      <Switch label={t('Count from the first match')} checked={sinceFirst} onChange={setSinceFirst} />
      <Switch label={t('Show events')} checked={listed} onChange={setListed} />
      {unreadable && (
        <p className="error" role="alert">
          {t('That is not a search pattern: try “gym” or “^gym$”.')}
        </p>
      )}
      {problem && (
        <p className="error" role="alert">
          {problem}
        </p>
      )}
      {!range && (
        <p className="error" role="alert">
          {mode === 'dates' ? t('The start must be before the end.') : t('Enter a whole number from 1 to {most}.', { most: number(MOST[mode]) })}
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {readable && range && !stats && !problem && !error && <span className="spinner" />}
      {stats && (
        <div className="statistics-results" aria-busy={!answered || undefined}>
          <p className="muted small">{t('{from} – {until} · {days}', { from: keptDay(stats.start), until: keptDay(new Date(stats.end.getTime() - 1)), days: tn(stats.days, '{n} day', '{n} days') })}</p>
          <p className="statistics-total">
            <strong>{tn(found, '{n} match', '{n} matches')}</strong>
            {found > 0 && (
              <>
                <span>{t('{n} a week', { n: number(stats.perWeek, 2) })}</span>
                <span>{t('{n} a month', { n: number(stats.perMonth, 2) })}</span>
              </>
            )}
          </p>
          {outlookCut && <p className="muted small">{t('Events in Outlook calendars from more than a year ago are not counted.')}</p>}
          {found > 0 && stats.months && (
            <Bars
              title={t('Average a week, by month')}
              rows={stats.months.map(({ year, month, count, perWeek }) => ({
                label: shortMonth(new Date(year, month, 1), stats.spansYears),
                length: perWeek,
                shown: (
                  <>
                    {number(perWeek, 1)} <span className="muted small">{tn(count, '{n} match', '{n} matches')}</span>
                  </>
                ),
              }))}
            />
          )}
          {found > 0 && <Bars title={t('By weekday')} rows={stats.weekdays.map(({ weekday, count }) => ({ label: weekdayName(weekday), length: count, shown: count }))} />}
          {found > 0 && listed && (
            <section className="statistics-events">
              <h3 id={eventsLabel}>{t('Matching events')}</h3>
              <ul aria-labelledby={eventsLabel}>
                {stats.matches.slice(0, MOST_LISTED).map(({ occurrence: o }) => (
                  <li key={o.id} style={styleOf(o)}>
                    <span className="calendar-dot" />
                    <span>{keptDay(new Date(o.startMs))}</span>
                    <span className="muted">{spanWithinDay(o)}</span>
                    <span className="statistics-what">
                      <EventName o={o} />
                    </span>
                    <span className="muted">{nameOf(calendar || o.calendar)}</span>
                  </li>
                ))}
              </ul>
              {found > MOST_LISTED && <p className="muted small">{tn(found - MOST_LISTED, 'and {n} more event', 'and {n} more events')}</p>}
            </section>
          )}
        </div>
      )}
    </Dialog>
  )
}
