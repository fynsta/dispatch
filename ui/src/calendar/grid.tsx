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

/*
 * What the calendar's views and the day panel beside the mail both draw a day's hours with.
 */

/**
 * The events of the visible calendars from `from` to `to`, as the calendar's views and the day panel show them: each
 * one's colour and calendar, which can be moved, and new ones made by a double-click, a click on an hour or a drag.
 */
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

/** Loads the occurrences of the visible calendars in a span, reloading when `version` changes. A span loaded before
 * shows what it held then until it has loaded again. */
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
  // Until the reload finishes, list events under the IDs the server has since assigned.
  const occurrences = useMemo(
    () => (found ? withStayTimes(found.filter((o) => !(declinedHidden && o.answer === 'declined')).map((o) => (renamed?.[o.id] ? { ...o, id: renamed[o.id] } : o))) : null),
    [found, renamed, declinedHidden],
  )
  return { occurrences, error }
}

/** Applies server-assigned IDs (`renamed`) to the view's event state (`follow`) in the same render, so an open event never closes. */
export function useFollow(renamed: Record<string, string> | undefined, follow: (renamed: Record<string, string>) => void) {
  const [followed, setFollowed] = useState(renamed)
  if (followed !== renamed) {
    setFollowed(renamed)
    if (renamed) follow(renamed)
  }
}

/** Calls `onSettled` once the new event has loaded at its time, so its placeholder can be removed. */
function useSettled(list: Occurrence[], pending: Pending | null | undefined, onSettled?: () => void) {
  useEffect(() => {
    if (pending?.made && list.some((o) => msOf(o.start) === msOf(pending.start) && msOf(o.end) === msOf(pending.end))) onSettled?.()
  }, [list, pending?.made])
}

/** Each occurrence's color and calendar name, by the calendar it is in. */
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

/** Scrolls a grid of hours to `hour`, slightly above its line so its label, centred on the line, isn't clipped by the header. */
export function useScrolledTo(grid: RefObject<HTMLDivElement | null>, hour: number, when: unknown[]) {
  useLayoutEffect(() => {
    if (grid.current) grid.current.scrollTop = Math.max(0, hour * HOUR - HOUR / 4)
  }, when)
}

/** The hour labels down the side of the grid, with the second time zone's clock (Settings → Calendars) when one is set. */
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

/** An event's tooltip: its title, its time on the day it shows under, and its place. */
export const eventTip = (o: Occurrence) => [o.summary || t('Untitled event'), spanText(o, { within: true }), o.location].filter(Boolean).join('\n')

/** A right-click on a day's own space, not on what it holds, opens `onEmptyMenu` for the day. */
export const emptyMenuOn = (day: Date, onEmptyMenu?: EmptyMenu) => (e: MouseEvent) => {
  if (!onEmptyMenu || e.target !== e.currentTarget) return
  e.preventDefault()
  onEmptyMenu(day, null, e.clientX, e.clientY)
}

/** The all-day row above a day's hours. */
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
  /** Makes an event draggable to another day (see `useDayDrag`). */
  drag?: (o: Occurrence) => HTMLAttributes<HTMLElement>
  /** Extra content for the row, such as the day's tasks. */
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
