import { Fragment, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { addDays, eventStyle, HOUR, keyOf, layoutDay, minuteOn, minutesOfDay, msOf, sameDay, startOfDay, whenOf, type Occurrence } from './calendar'
import type { Pending } from './eventDrafts'
import { EventName } from './EventName'
import { t } from '../i18n'

// Events move and change length by quarter hours.
export const SNAP = 15

export const DRAGS_AFTER = 4

/** An event dragged: by its bottom edge to change how long it is, or to move it, or with ⌥ to copy it. */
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
  // Let go, it stays where it was dragged to until the calendar has it there (`done`), or goes back if it is not.
  settling?: boolean
  done?: boolean
}

/** Empty time dragged over for a new event, as minutes of the day where it began and where the pointer is. */
export type Making = { from: number; to: number; moved: boolean }

export const snapped = (minutes: number) => Math.max(0, Math.min(24 * 60, Math.round(minutes / SNAP) * SNAP))

export const clockOf = (d: Date) =>
  new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  }).format(d)

/** When an event dragged would be, moved or made longer or shorter as `drag` says. */
export function dragged(o: Occurrence, drag: Drag): [Date, Date] {
  const [start, end] = [new Date(msOf(o.start)), new Date(msOf(o.end))]
  if (drag.resize) return [start, new Date(Math.max(end.getTime() + drag.minutes * 60_000, start.getTime() + SNAP * 60_000))]
  const shift = (d: Date) => {
    const moved = addDays(d, drag.days)
    moved.setHours(d.getHours(), d.getMinutes() + drag.minutes, 0, 0)
    return moved
  }
  return [shift(start), shift(end)]
}

/**
 * A day as a column of hours, its events where they happen, the time now across it today, and `proposed` drawn over it.
 * With `onMove`, an event that `movable` allows is dragged to another time, or another day of the week beside it, its
 * bottom edge changes how long it is, and with ⌥ held it is copied there (`onCopy`); the time it would have shows as it
 * goes, and Esc calls the drag off. Dragging over empty time asks `onRange` for a new event then, and double-clicking an
 * empty hour `onSlot`; a right-click on an event `onMenu`.
 */
export function DayColumn({
  day,
  occurrences,
  colors,
  selected,
  proposed,
  onOpen,
  onMove,
  onCopy,
  onSlot,
  onRange,
  onMenu,
  movable,
  pending,
}: {
  day: Date
  occurrences: Occurrence[]
  colors: (o: Occurrence) => string
  selected?: string | null
  proposed?: { start: string; end: string; summary: string } | null
  onOpen: (o: Occurrence) => void
  onMove?: (o: Occurrence, start: Date, end: Date) => Promise<boolean> | void
  onCopy?: (o: Occurrence, start: Date, end: Date) => Promise<boolean> | void
  onSlot?: (at: Date) => void
  onRange?: (start: Date, end: Date) => void
  onMenu?: (o: Occurrence, x: number, y: number) => void
  movable?: (o: Occurrence) => boolean
  pending?: Pending | null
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
  // The events as they were, to know when they have loaded again after a move.
  const shown = useRef(occurrences)
  useEffect(() => {
    shown.current = occurrences
    if (drag?.settling && drag.done) setDrag(null)
  }, [occurrences])
  // A drag ends in a click, which is not to open the event.
  const justDragged = useRef(false)
  const swallowClick = () => {
    // The click that follows letting go comes before this.
    justDragged.current = true
    setTimeout(() => (justDragged.current = false))
  }
  const at = (minutes: number) => {
    const d = startOfDay(day)
    d.setMinutes(minutes)
    return d
  }

  // Esc calls a drag off, before it reaches the calendar's own Esc, which closes the event open.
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
      // A pointer that is not the Mac's own, as a script's, cannot be captured, and moves over the element anyway.
    }
  }

  function down(e: ReactPointerEvent, o: Occurrence) {
    // An event that cannot be moved can still be copied, with ⌥; a stay's check-in or check-out is neither.
    if (o.part || drag?.settling || e.button !== 0 || !onMove || !(movable?.(o) || (e.altKey && onCopy))) return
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
    // The day under the pointer, in a week; a day alone keeps its day.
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
    if (!drag || drag.settling) return
    const copying = drag.copy && onCopy
    if (!drag.moved || (!drag.minutes && !drag.days) || (!copying && !movable?.(o))) return setDrag(null)
    swallowClick()
    const [start, end] = dragged(o, drag)
    const before = shown.current
    setDrag({ ...drag, settling: true })
    Promise.resolve(copying ? onCopy(o, start, end) : onMove!(o, start, end)).then((ok) => {
      // Not moved, or the calendar already loaded again with it moved.
      if (!ok || shown.current !== before) setDrag(null)
      else setDrag((d) => d && { ...d, done: true })
    })
  }

  // Dragging over empty time: from the quarter hour it began at to the one the pointer is at, either way.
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
  // What is dragged over, or else the time of a new event in the editor, or just made, until it shows.
  const pendingSpan = (() => {
    if (!pending) return null
    const [from, to] = [minuteOn(day, msOf(pending.start)), minuteOn(day, msOf(pending.end))]
    return to > 0 && from < 24 * 60 ? [from, to] : null
  })()
  const makingSpan = making?.moved ? [Math.min(making.from, making.to), Math.max(making.from, making.to)] : pendingSpan

  function slot(e: React.MouseEvent<HTMLDivElement>) {
    if (!onSlot || e.target !== e.currentTarget) return
    onSlot(at(Math.floor(((e.nativeEvent.offsetY / HOUR) * 60) / 30) * 30))
  }

  return (
    <div
      className={making?.moved ? 'day-column making' : 'day-column'}
      data-day={startOfDay(day).toISOString()}
      style={{ height: 24 * HOUR }}
      onDoubleClick={slot}
      onPointerDown={makeFrom}
      onPointerMove={makeTo}
      onPointerUp={made}
      onPointerCancel={() => setMaking(null)}
    >
      {placed.map(({ occurrence: o, top, height, column, columns }) => {
        const moving = drag?.id === o.id && drag.moved ? drag : null
        const shownHeight = moving?.resize ? Math.max(SNAP, height + moving.minutes) : height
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
                o.answer === 'declined' && 'declined',
                o.answer === 'tentative' && 'tentative',
                o.status === 'cancelled' && 'cancelled',
                shownHeight < 30 && 'short',
                moving?.resize && 'dragging',
                moving && !moving.resize && !moving.copy && 'dragged-from',
                onMove && movable?.(o) && 'movable',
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
              {shownHeight < 30 && !moving && <span className="event-when">{clockOf(new Date(msOf(o.start)))}</span>}
              {shownHeight >= 45 && <span className="event-when">{when && moving?.resize ? `${clockOf(when[0])} – ${clockOf(when[1])}` : whenOf(o, day)}</span>}
              {onMove && movable?.(o) && <span className="event-resize" aria-hidden />}
            </button>
            {moving && !moving.resize && when && (
              // Where it goes, and when that is, while the event stays where it was until let go.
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
                  {clockOf(when[0])} – {clockOf(when[1])}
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
            {clockOf(at(makingSpan[0]))} – {clockOf(at(makingSpan[1]))}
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
