import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type HTMLAttributes, type MouseEvent, type ReactNode, type RefObject } from 'react'
import { menuPlace, type MenuPlace } from '../components/ContextMenu'
import { store, stored } from '../stored'
import { clamp } from '../../../server/numbers.ts'
import { useCalled } from '../useCalled'
import { locale, t } from '../i18n'
import { eventClass, HOUR_LINES, movableIn, useCalendarLooks, withStayTimes } from './calendar'
import type { ZoneHours } from './zones'
import { spanWithinDay } from '../times'
import { zoneName } from '../dates'
import { msOf } from '../../../server/text/dates.ts'
import { EventName } from './EventName'
import { dayDraft, rangeDraft, slotDraft, writableOf, type Pending } from './eventDrafts'
import type { EmptyMenu } from './EventMenu'
import type { EventActions } from './Events'
import type { CalendarTasks } from '../tasks/DayTasks'
import type { Account } from '../../../server/api/accounts.ts'
import type { CalendarInfo, Occurrence } from '../../../server/api/calendar.ts'
import type { TaskMail } from '../../../server/api/tasks.ts'

export type CalendarScope = {
  calendars: CalendarInfo[]
  accounts: Account[]
  version: number
  renamed: Record<string, string>
  declinedHidden: boolean
  actions: EventActions
  pending: Pending | null
  onSettled: () => void
  tasks?: CalendarTasks
  onPerson: (address: string) => void
  onOpenMail: (mail: TaskMail) => void
}

export function useDayGrid(from: Date, to: Date, { calendars, accounts, version, renamed, declinedHidden, actions, pending, onSettled, onPerson, onOpenMail }: CalendarScope) {
  const { occurrences, error } = useOccurrences(from, to, version, renamed, declinedHidden)
  const list = occurrences ?? []
  useSettled(list, pending, onSettled)
  const writable = new Set(writableOf(calendars).map((c) => c.id))
  const { styleOf, cardOf } = useCalendarLooks(calendars, accounts)
  return {
    list,
    loaded: occurrences !== null,
    error,
    styleOf,
    detailOf: (o: Occurrence) => ({ id: o.id, occurrence: o, ...cardOf(o), version, renamed, actions, onPerson, onOpenMail }),
    writable,
    movable: movableIn(writable),
    onNew: writable.size ? (day: Date) => actions.create(dayDraft(day), true) : undefined,
    onSlot: (at: Date) => actions.create(slotDraft(at), true),
    onRange: writable.size ? (start: Date, end: Date) => actions.create(rangeDraft(start, end), true) : undefined,
  }
}

function useOccurrences(from: Date, to: Date, version: number, renamed: Record<string, string>, declinedHidden: boolean) {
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
    () => (found ? withStayTimes(found.filter((o) => !(declinedHidden && o.isDeclined)).map((o) => (renamed[o.id] ? o.with({ id: renamed[o.id] }) : o))) : null),
    [found, renamed, declinedHidden],
  )
  return { occurrences, error }
}

export function useFollow(renamed: Record<string, string>, follow: (renamed: Record<string, string>) => void) {
  const [followed, setFollowed] = useState(renamed)
  if (followed !== renamed) {
    setFollowed(renamed)
    follow(renamed)
  }
}

function useSettled(list: Occurrence[], pending: Pending | null, onSettled: () => void) {
  useEffect(() => {
    if (pending?.made && list.some((o) => o.startMs === msOf(pending.start) && o.endMs === msOf(pending.end))) onSettled()
  }, [list, pending?.made])
}

export const STANDARD_HOUR = 64
const HOUR_HEIGHTS = [32, 40, 48, STANDARD_HOUR, 80, 96, 128]
const KEPT_HOUR = 'calendar.hour'

export const HourHeight = createContext(STANDARD_HOUR)

const hourInMiddle = (hours: HTMLElement, height: number) => (hours.scrollTop + hours.clientHeight / 2) / height

export function useHourHeight(hours: RefObject<HTMLDivElement | null>) {
  const [height, setHeight] = useState(() => stored<number>(KEPT_HOUR) ?? STANDARD_HOUR)
  const keptInMiddle = useRef<number | null>(null)
  useEffect(() => void store(KEPT_HOUR, height), [height])
  useLayoutEffect(() => {
    if (hours.current && keptInMiddle.current !== null) hours.current.scrollTop = keptInMiddle.current * height - hours.current.clientHeight / 2
    keptInMiddle.current = null
  }, [height])
  const zoom = (by: number) => {
    if (hours.current) keptInMiddle.current = hourInMiddle(hours.current, height)
    setHeight(HOUR_HEIGHTS[clamp(HOUR_HEIGHTS.indexOf(height) + by, 0, HOUR_HEIGHTS.length - 1)])
  }
  return { height, zoom }
}

export function useScrolledTo(hours: RefObject<HTMLDivElement | null>, hour: number, when: unknown[], height = STANDARD_HOUR) {
  useLayoutEffect(() => {
    if (hours.current) hours.current.scrollTop = Math.max(0, hour * height - height / 4)
  }, when)
}

export function Hours({ second }: { second: ZoneHours | null }) {
  const label = new Intl.DateTimeFormat(locale(), { hour: 'numeric' })
  const height = useContext(HourHeight)
  return (
    <div className="hours" style={{ height: 24 * height }}>
      {HOUR_LINES.map((h, i) => (
        <span key={h} style={{ top: h * height }}>
          {label.format(new Date(2000, 0, 1, h))}
          {second && <small title={zoneName(second.zone)}>{second.shared[i]}</small>}
        </span>
      ))}
    </div>
  )
}

export type EventMenuAt = (o: Occurrence, at: MenuPlace) => void

export type ShownEvents = {
  occurrences: Occurrence[]
  styleOf: (o: Occurrence) => CSSProperties
  selected?: string | null
  onOpen: (o: Occurrence) => void
  onMenu?: EventMenuAt
}

export const eventTip = (o: Occurrence) => [o.summary || t('Untitled event'), spanWithinDay(o), o.location].filter(Boolean).join('\n')

export const menuOn = (o: Occurrence, onMenu?: EventMenuAt) => onMenu && ((e: MouseEvent) => (e.preventDefault(), onMenu(o, menuPlace(e))))

export const emptyMenuOn = (day: Date, onEmptyMenu?: EmptyMenu) => (e: MouseEvent) => {
  if (!onEmptyMenu || e.target !== e.currentTarget) return
  e.preventDefault()
  onEmptyMenu(day, null, menuPlace(e))
}

export const newOn = (day: Date, onNew?: (day: Date) => void) => (e: MouseEvent) => e.target === e.currentTarget && onNew?.(day)

export function AllDay({
  day,
  occurrences,
  styleOf,
  selected,
  onOpen,
  onNew,
  onMenu,
  onEmptyMenu,
  drag,
  extra,
}: ShownEvents & {
  day: Date
  onNew?: (day: Date) => void
  onEmptyMenu?: EmptyMenu
  drag?: (o: Occurrence) => HTMLAttributes<HTMLElement>
  extra?: ReactNode
}) {
  return (
    <div className="all-day" onDoubleClick={newOn(day, onNew)} onContextMenu={emptyMenuOn(day, onEmptyMenu)}>
      {extra}
      {occurrences
        .filter((o) => o.onDay(day) && o.isAllDay(day))
        .map((o) => (
          <button key={o.id} className={eventClass(o, selected, 'event', 'all-day-event')} style={styleOf(o)} title={eventTip(o)} {...drag?.(o)} onClick={() => onOpen(o)} onContextMenu={menuOn(o, onMenu)}>
            <EventName o={o} />
          </button>
        ))}
    </div>
  )
}
