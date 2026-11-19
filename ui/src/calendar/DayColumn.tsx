import { Fragment, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { eventStyle, HOUR, HOUR_LINES, keyOf, layoutDay, minuteOn, minutesOfDay, msOf, sameDay, shiftedBy, startOfDay, stateOf, whenOf } from './calendar'
import type { Pending } from './eventDrafts'
import type { EventActions } from './Events'
import type { EmptyMenu } from './EventDetail'
import { EventName } from './EventName'
import { t } from '../i18n'
import { clock } from '../times'
import type { Occurrence } from '../../../server/api/calendar.js'

// Dragging snaps to this many minutes.
const SNAP = 15

const DRAGS_AFTER = 4

/** An event drag in progress: resizing by the bottom edge, moving, or copying (with ⌥). */
export type Drag = {
  id: string
  resize: boolean
  copy: boolean
  x: number
  y: number
  dx: number
  minutes: number
  days: number
  moved: boolean
  // After release, the event stays at the drop position until the calendar shows it there (`done`), or snaps back if the save failed.
  settling?: boolean
  done?: boolean
}

/** A drag over empty time to create an event: minutes of the day where it began and where the pointer is. */
export type Making = { from: number; to: number; moved: boolean }

const snapped = (minutes: number) => Math.max(0, Math.min(24 * 60, Math.round(minutes / SNAP) * SNAP))

/** The start and end an event would have after `drag`. */
function dragged(o: Occurrence, drag: Drag): [Date, Date] {
  const [start, end] = [new Date(msOf(o.start)), new Date(msOf(o.end))]
  if (drag.resize) return [start, new Date(Math.max(end.getTime() + drag.minutes * 60_000, start.getTime() + SNAP * 60_000))]
  return [shiftedBy(start, drag.days, drag.minutes), shiftedBy(end, drag.days, drag.minutes)]
}

/**
 * One day as a column of hours: events at their times, a now line today, and `proposed` drawn over it.
 * With `actions`, an event `movable` allows can be dragged to another time or day (in a week), resized by its bottom
 * edge, or copied with ⌥ held; the resulting time shows during the drag and Esc cancels it. Dragging over
 * empty time calls `onRange`, double-clicking an empty hour `onSlot`, right-clicking an event `onMenu` and empty time
 * `onEmptyMenu`.
 */
export function DayColumn({
  day,
  occurrences,
  colors,
  selected,
  proposed,
  onOpen,
  actions,
  onSlot,
  onRange,
  onMenu,
  onEmptyMenu,
  movable,
  pending,
  zoneHours,
}: {
  day: Date
  occurrences: Occurrence[]
  colors: (o: Occurrence) => string
  selected?: string | null
  proposed?: { start: string; end: string; summary: string } | null
  onOpen: (o: Occurrence) => void
  actions?: Pick<EventActions, 'move' | 'resize' | 'copy'>
  onSlot?: (at: Date) => void
  onRange?: (start: Date, end: Date) => void
  onMenu?: (o: Occurrence, x: number, y: number) => void
  onEmptyMenu?: EmptyMenu
  movable?: (o: Occurrence) => boolean
  pending?: Pending | null
  /** The second zone's time at each hour line where this day's differs from the side's (see zoneHours). */
  zoneHours?: (string | null)[]
}) {
  const now = new Date()
  const placed = layoutDay(occurrences, day)
  const proposedAt =
    proposed &&
    layoutDay(
      [
        {
          id: 'proposed',
          calendar: '',
          uid: '',
          start: proposed.start,
          end: proposed.end,
          allDay: false,
          summary: proposed.summary,
          location: '',
          status: '',
          busy: true,
          answer: null,
          repeats: false,
          mine: true,
        },
      ],
      day,
    )[0]
  const [drag, setDrag] = useState<Drag | null>(null)
  const [making, setMaking] = useState<Making | null>(null)
  // Previous occurrences, to detect when they reload after a move.
  const shown = useRef(occurrences)
  useEffect(() => {
    shown.current = occurrences
    if (drag?.settling && drag.done) setDrag(null)
  }, [occurrences])
  // The click that ends a drag must not open the event.
  const justDragged = useRef(false)
  const swallowClick = () => {
    // The click after release fires before the timeout resets the flag.
    justDragged.current = true
    setTimeout(() => (justDragged.current = false))
  }
  const at = (minutes: number) => {
    const d = startOfDay(day)
    d.setMinutes(minutes)
    return d
  }

  // Esc cancels a drag before it reaches the calendar's own Esc handler, which closes the open event.
  useEffect(() => {
    if ((!drag?.moved || drag.settling) && !making?.moved) return
    const cancel = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopImmediatePropagation()
      setDrag(null)
      setMaking(null)
      swallowClick()
    }
    window.addEventListener('keydown', cancel, true)
    return () => window.removeEventListener('keydown', cancel, true)
  }, [drag?.moved, making?.moved])

  const capture = (e: ReactPointerEvent) => {
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // Synthetic pointers (scripts) can't be captured; they still move over the element.
    }
  }

  function down(e: ReactPointerEvent, o: Occurrence) {
    // An immovable event can still be copied with ⌥; stay check-in/check-out parts can do neither.
    if (o.part || drag?.settling || e.button !== 0 || !actions || !(movable?.(o) || e.altKey)) return
    e.stopPropagation()
    capture(e)
    setDrag({
      id: o.id,
      resize: (e.target as HTMLElement).classList.contains('event-resize'),
      copy: e.altKey,
      x: e.clientX,
      y: e.clientY,
      dx: 0,
      minutes: 0,
      days: 0,
      moved: false,
    })
  }

  function moveTo(e: ReactPointerEvent) {
    if (!drag || drag.settling) return
    const [dx, dy] = [e.clientX - drag.x, e.clientY - drag.y]
    if (!drag.moved && Math.hypot(dx, dy) < DRAGS_AFTER) return
    const minutes = Math.round(((dy / HOUR) * 60) / SNAP) * SNAP
    // Day column under the pointer (week view); a single-day view keeps its day.
    const column = document.elementsFromPoint(e.clientX, e.clientY).find((el) => el.classList.contains('day-column')) as HTMLElement | undefined
    const over = column?.dataset.day ? Math.round((new Date(column.dataset.day).getTime() - startOfDay(day).getTime()) / 86_400_000) : drag.days
    const width = (e.currentTarget.closest('.day-column') as HTMLElement | null)?.clientWidth ?? 0
    setDrag({
      ...drag,
      copy: !drag.resize && e.altKey,
      dx: drag.resize ? 0 : over * width,
      minutes,
      days: drag.resize ? 0 : over,
      moved: true,
    })
  }

  function up(o: Occurrence) {
    if (!drag || drag.settling || !actions) return
    if (!drag.moved || (!drag.minutes && !drag.days) || (!drag.copy && !movable?.(o))) return setDrag(null)
    swallowClick()
    const [start, end] = dragged(o, drag)
    const before = shown.current
    setDrag({ ...drag, settling: true })
    const saved = drag.resize ? actions.resize(o, end) : drag.copy ? actions.copy(o, start, end) : actions.move(o, start, end)
    saved.then((ok) => {
      // The move failed, or the calendar already reloaded with the event moved.
      if (!ok || shown.current !== before) setDrag(null)
      else setDrag((d) => d && { ...d, done: true })
    })
  }

  // Dragging over empty time spans from the quarter hour it began at to the pointer's, in either direction.
  const minutesAt = (e: ReactPointerEvent) => ((e.clientY - e.currentTarget.getBoundingClientRect().top) / HOUR) * 60
  function makeFrom(e: ReactPointerEvent<HTMLDivElement>) {
    if (!onRange || e.button !== 0 || e.target !== e.currentTarget) return
    capture(e)
    const from = Math.floor(minutesAt(e) / SNAP) * SNAP
    setMaking({ from, to: from + SNAP, moved: false })
  }
  function makeTo(e: ReactPointerEvent<HTMLDivElement>) {
    if (!making) return
    const to = snapped(minutesAt(e))
    if (!making.moved && Math.abs(to - making.from) < SNAP) return
    setMaking({
      ...making,
      to: to === making.from ? making.from + SNAP : to,
      moved: true,
    })
  }
  function made() {
    if (!making) return
    setMaking(null)
    if (!making.moved) return
    const [from, to] = [Math.min(making.from, making.to), Math.max(making.from, making.to)]
    onRange!(at(from), at(Math.max(to, from + SNAP)))
  }
  // Time range to highlight: the drag-over range, else the time of a new event being edited or just created, until it loads.
  const pendingSpan = (() => {
    if (!pending) return null
    const [from, to] = [minuteOn(day, msOf(pending.start)), minuteOn(day, msOf(pending.end))]
    return to > 0 && from < 24 * 60 ? [from, to] : null
  })()
  const makingSpan = making?.moved ? [Math.min(making.from, making.to), Math.max(making.from, making.to)] : pendingSpan

  /** The half hour clicked in empty time; null on an event. */
  const slotOf = (e: React.MouseEvent<HTMLDivElement>) => (e.target === e.currentTarget ? at(Math.floor(((e.nativeEvent.offsetY / HOUR) * 60) / 30) * 30) : null)
  function slot(e: React.MouseEvent<HTMLDivElement>) {
    const time = slotOf(e)
    if (onSlot && time) onSlot(time)
  }
  function emptyMenu(e: React.MouseEvent<HTMLDivElement>) {
    const time = slotOf(e)
    if (!onEmptyMenu || !time) return
    e.preventDefault()
    onEmptyMenu(day, time, e.clientX, e.clientY)
  }

  return (
    <div
      className={making?.moved ? 'day-column making' : 'day-column'}
      data-day={startOfDay(day).toISOString()}
      style={{ height: 24 * HOUR }}
      onDoubleClick={slot}
      onContextMenu={emptyMenu}
      onPointerDown={makeFrom}
      onPointerMove={makeTo}
      onPointerUp={made}
      onPointerCancel={() => setMaking(null)}
    >
      {zoneHours?.map(
        (label, i) =>
          label && (
            <small key={i} className="zone-hour" style={{ top: HOUR_LINES[i] * HOUR }}>
              {label}
            </small>
          ),
      )}
      {placed.map(({ occurrence: o, top, height, column, columns }) => {
        const moving = drag?.id === o.id && drag.moved ? drag : null
        const draggable = Boolean(actions && movable?.(o))
        const shownHeight = moving?.resize ? Math.max(SNAP, height + moving.minutes) : height
        // Under 45 minutes there is room for one line: the title, then when it starts.
        const short = shownHeight < 45
        const box = {
          top: (top / 60) * HOUR,
          left: `${(column / columns) * 100}%`,
          width: `calc(${100 / columns}% - 4px)`,
        }
        const when = moving ? dragged(o, moving) : null
        return (
          <Fragment key={keyOf(o)}>
            <button
              className={[
                'event',
                o.id === selected && 'selected',
                ...stateOf(o),
                short && 'short',
                moving?.resize && 'dragging',
                moving && !moving.resize && !moving.copy && 'dragged-from',
                draggable && 'movable',
              ]
                .filter(Boolean)
                .join(' ')}
              style={{ ...eventStyle(colors(o)), ...box, height: (shownHeight / 60) * HOUR - 2 }}
              title={[o.summary || t('Untitled event'), whenOf(o), o.location].filter(Boolean).join('\n')}
              onPointerDown={(e) => down(e, o)}
              onPointerMove={moveTo}
              onPointerUp={() => up(o)}
              onPointerCancel={() => setDrag(null)}
              onClick={() => (justDragged.current ? (justDragged.current = false) : onOpen(o))}
              onContextMenu={onMenu && ((e) => (e.preventDefault(), onMenu(o, e.clientX, e.clientY)))}
            >
              <span className="event-title">
                <EventName o={o} />
              </span>
              {short && !moving && <span className="event-when">{clock(new Date(msOf(o.start)))}</span>}
              {!short && <span className="event-when">{when && moving?.resize ? `${clock(when[0])} – ${clock(when[1])}` : whenOf(o, day)}</span>}
              {draggable && <span className="event-resize" aria-hidden />}
            </button>
            {moving && !moving.resize && when && (
              // Ghost at the drop target; the real event stays put until release.
              <div
                className={moving.copy ? 'event ghost copying' : 'event ghost'}
                aria-hidden
                style={{ ...eventStyle(colors(o)), ...box, height: (height / 60) * HOUR - 2, transform: `translate(${moving.dx}px, ${(moving.minutes / 60) * HOUR}px)` }}
              >
                <span className="event-title">
                  {moving.copy ? '+ ' : ''}
                  <EventName o={o} />
                </span>
                <span className="event-when">
                  {clock(when[0])} – {clock(when[1])}
                </span>
              </div>
            )}
          </Fragment>
        )
      })}
      {makingSpan && (
        <div
          className="event making-event"
          aria-hidden
          style={{
            top: (makingSpan[0] / 60) * HOUR,
            height: ((makingSpan[1] - makingSpan[0]) / 60) * HOUR - 2,
          }}
        >
          <span className="event-title">{t('New event')}</span>
          <span className="event-when">
            {clock(at(makingSpan[0]))} – {clock(at(makingSpan[1]))}
          </span>
        </div>
      )}
      {proposedAt && (
        <div className="event proposed" style={{ top: (proposedAt.top / 60) * HOUR, height: (proposedAt.height / 60) * HOUR - 2 }} aria-label={t('Invitation: {summary}', { summary: proposed!.summary })}>
          <span className="event-title">{proposed!.summary || t('Invitation')}</span>
        </div>
      )}
      {sameDay(day, now) && <div className="now-line" style={{ top: (minutesOfDay(now) / 60) * HOUR }} />}
    </div>
  )
}
