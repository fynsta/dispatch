import { useEffect, useLayoutEffect, useMemo, useRef, useState, type HTMLAttributes, type MouseEvent, type ReactNode, type RefObject } from 'react'
import { useCalled } from '../useCalled'
import { locale, t } from '../i18n'
import { colorOf } from '../placing'
import { calendarName, eventStyle, HOUR, HOUR_LINES, isAllDay, movableIn, stateOf, withStayTimes, type ZoneHours } from './calendar'
import { spanText } from '../times'
import { zoneName } from '../dates'
import { msOf, onDay } from '../../../server/text/dates.ts'
import { EventName } from './EventName'
import { dayDraft, rangeDraft, slotDraft, writableOf, type Pending } from './eventDrafts'
import type { EmptyMenu } from './EventDetail'
import type { EventActions } from './Events'
import type { Account } from '../../../server/api/accounts.js'
import type { CalendarInfo, Occurrence } from '../../../server/api/calendar.js'

export function useDayGrid({ from, to, calendars, accounts, version, renamed, declinedHidden, actions, pending, onSettled }: {
  from: Date
  to: Date
  calendars: CalendarInfo[]
  accounts: Account[]
  version: number
  renamed?: Record<string, string>
  declinedHidden?: boolean
  actions: EventActions
  pending?: Pending | null
  onSettled?: () => void
}) {
  const { occurrences, error } = useOccurrences(from, to, version, renamed, declinedHidden)
  const list = occurrences ?? []
  useSettled(list, pending, onSettled)
  const writable = new Set(writableOf(calendars).map((c) => c.id))
  return {
    list,
    loaded: occurrences !== null,
    error,
    ...useCalendarLooks(calendars, accounts),
    writable,
    movable: movableIn(writable),
    onNew: writable.size ? (day: Date) => actions.create(dayDraft(day), true) : undefined,
    onSlot: (at: Date) => actions.create(slotDraft(at), true),
    onRange: writable.size ? (start: Date, end: Date) => actions.create(rangeDraft(start, end), true) : undefined,
  }
}

function useOccurrences(from: Date, to: Date, version: number, renamed?: Record<string, string>, declinedHidden = false) {
  const spans = useRef(new Map<string, Occurrence[]>())
  const [last, setLast] = useState<Occurrence[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const span = `${from.toISOString()} ${to.toISOString()}`
  const loaded = (list: Occurrence[]) => {
    spans.current.set(span, list)
    setLast(list)
    setError(null)
  }
  useCalled('GET /api/occurrences', [{ from: from.toISOString(), to: to.toISOString() }], [span, version], loaded, { failed: (e) => setError(e.message) })
  const found = spans.current.get(span) ?? last
  const occurrences = useMemo(
    () => (found ? withStayTimes(found.filter((o) => !(declinedHidden && o.answer === 'declined')).map((o) => (renamed?.[o.id] ? { ...o, id: renamed[o.id] } : o))) : null),
    [found, renamed, declinedHidden],
  )
  return { occurrences, error }
}

export function useFollow(renamed: Record<string, string> | undefined, follow: (renamed: Record<string, string>) => void) {
  const [followed, setFollowed] = useState(renamed)
  if (followed !== renamed) {
    setFollowed(renamed)
    if (renamed) follow(renamed)
  }
}

function useSettled(list: Occurrence[], pending: Pending | null | undefined, onSettled?: () => void) {
  useEffect(() => {
    if (pending?.made && list.some((o) => msOf(o.start) === msOf(pending.start) && msOf(o.end) === msOf(pending.end))) onSettled?.()
  }, [list, pending?.made])
}

export function useCalendarLooks(calendars: CalendarInfo[], accounts: Account[]) {
  const byId = useMemo(() => new Map(calendars.map((c) => [c.id, c])), [calendars])
  return {
    colors: (o: Occurrence) => colorOf(byId.get(o.calendar), accounts),
    named: (o: Occurrence) => {
      const calendar = byId.get(o.calendar)
      return calendar && calendarName(calendar, accounts)
    },
  }
}

export function useScrolledTo(grid: RefObject<HTMLDivElement | null>, hour: number, when: unknown[]) {
  useLayoutEffect(() => {
    if (grid.current) grid.current.scrollTop = Math.max(0, hour * HOUR - HOUR / 4)
  }, when)
}

export function Hours({ second }: { second: ZoneHours | null }) {
  const label = new Intl.DateTimeFormat(locale(), { hour: 'numeric' })
  return (
    <div className="hours" style={{ height: 24 * HOUR }}>
      {HOUR_LINES.map((h, i) => (
        <span key={h} style={{ top: h * HOUR }}>
          {label.format(new Date(2000, 0, 1, h))}
          {second && <small title={zoneName(second.zone)}>{second.shared[i]}</small>}
        </span>
      ))}
    </div>
  )
}

export const eventTip = (o: Occurrence) => [o.summary || t('Untitled event'), spanText(o, { within: true }), o.location].filter(Boolean).join('\n')

export const emptyMenuOn = (day: Date, onEmptyMenu?: EmptyMenu) => (e: MouseEvent) => {
  if (!onEmptyMenu || e.target !== e.currentTarget) return
  e.preventDefault()
  onEmptyMenu(day, null, e.clientX, e.clientY)
}

export function AllDay({
  day,
  occurrences,
  colors,
  selected,
  onOpen,
  onNew,
  onMenu,
  onEmptyMenu,
  drag,
  extra,
}: {
  day: Date
  occurrences: Occurrence[]
  colors: (o: Occurrence) => string
  selected: string | null
  onOpen: (o: Occurrence) => void
  onNew?: (day: Date) => void
  onMenu?: (o: Occurrence, x: number, y: number) => void
  onEmptyMenu?: EmptyMenu
  drag?: (o: Occurrence) => HTMLAttributes<HTMLElement>
  extra?: ReactNode
}) {
  return (
    <div className="all-day" onDoubleClick={(e) => e.target === e.currentTarget && onNew?.(day)} onContextMenu={emptyMenuOn(day, onEmptyMenu)}>
      {extra}
      {occurrences
        .filter((o) => onDay(o, day) && isAllDay(o, day))
        .map((o) => (
          <button key={o.id} className={['event', 'all-day-event', o.id === selected && 'selected', ...stateOf(o)].filter(Boolean).join(' ')} style={eventStyle(colors(o))} title={o.summary} {...drag?.(o)} onClick={() => onOpen(o)} onContextMenu={onMenu && ((e) => (e.preventDefault(), onMenu(o, e.clientX, e.clientY)))}>
            <EventName o={o} />
          </button>
        ))}
    </div>
  )
}
