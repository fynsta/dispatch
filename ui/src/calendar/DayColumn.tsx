import { Fragment, useContext, useEffect, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { DAY_MINUTES, eventClass, HOUR_LINES, layoutDay, minuteOn, shownSummary } from './calendar'
import { Tick } from '../tasks/TaskPage'
import { classes } from '../classes'
import { clamp } from '../../../server/numbers.ts'
import { daysBetween, MINUTE_MS, minutesOfDay, msOf, on, sameDay, shiftedBy, startOfDay } from '../../../server/text/dates.ts'
import type { Pending } from './eventDrafts'
import type { EventActions } from './Events'
import type { EmptyMenu } from './EventMenu'
import { EventName } from './EventName'
import { eventTip, HourHeight, menuOn, type ShownEvents } from './grid'
import { t } from '../i18n'
import { clock, clockSpan, spanWithinDay } from '../times'
import { useNow } from '../useNow'
import type { Occurrence } from '../../../server/api/calendar.ts'

const SNAP = 15
const SLOT = 30

const DRAGS_AFTER = 4

const GAP = 2
const ONE_LINE = 16
const TWO_LINES = 46

type Drag = {
  id: string
  resize: boolean
  copy: boolean
  x: number
  y: number
  dx: number
  minutes: number
  days: number
  moved: boolean
  settling?: boolean
  done?: boolean
}

type Making = { from: number; to: number; moved: boolean }

const snapped = (minutes: number) => clamp(Math.round(minutes / SNAP) * SNAP, 0, DAY_MINUTES)

const ordered = ({ from, to }: Making) => [Math.min(from, to), Math.max(from, to)]

function minutesOn(day: Date, { start, end }: { start: string; end: string }) {
  const [from, to] = [minuteOn(day, msOf(start)), minuteOn(day, msOf(end))]
  return to > 0 && from < DAY_MINUTES ? [from, to] : null
}

function capturePointer(e: ReactPointerEvent) {
  try {
    e.currentTarget.setPointerCapture(e.pointerId)
  } catch {
    // Synthetic pointers (scripts) can't be captured
  }
}

const dayColumnAt = (x: number, y: number) => document.elementsFromPoint(x, y).find((el) => el.classList.contains('day-column')) as HTMLElement | undefined

function Block({ className, style, label, title, when }: { className: string; style: CSSProperties; label?: string; title: ReactNode; when?: string }) {
  return (
    <div className={`event ${className}`} aria-hidden={!label || undefined} aria-label={label} style={style}>
      <span className="event-title">{title}</span>
      {when && <span className="event-when">{when}</span>}
    </div>
  )
}

function dragged(o: Occurrence, drag: Drag): [Date, Date] {
  const [start, end] = [new Date(o.startMs), new Date(o.endMs)]
  if (drag.resize) return [start, new Date(Math.max(end.getTime() + drag.minutes * MINUTE_MS, start.getTime() + SNAP * MINUTE_MS))]
  return [shiftedBy(start, drag.days, drag.minutes), shiftedBy(end, drag.days, drag.minutes)]
}

export function DayColumn({
  day,
  occurrences,
  styleOf,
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
}: ShownEvents & {
  day: Date
  proposed?: { start: string; end: string; summary: string } | null
  actions?: Pick<EventActions, 'move' | 'resize' | 'copy' | 'tick'>
  onSlot?: (at: Date) => void
  onRange?: (start: Date, end: Date) => void
  onEmptyMenu?: EmptyMenu
  movable?: (o: Occurrence) => boolean
  pending?: Pending | null
  zoneHours?: (string | null)[]
}) {
  const now = useNow()
  const hour = useContext(HourHeight)
  const pixelsFor = (minutes: number) => (minutes / 60) * hour
  const minutesFor = (pixels: number) => (pixels / hour) * 60
  const boxFor = (minutes: number) => Math.max(ONE_LINE, pixelsFor(minutes) - GAP)
  const placed = layoutDay(occurrences, day)
  const proposedAt = proposed && minutesOn(day, proposed)
  const [drag, setDrag] = useState<Drag | null>(null)
  const [making, setMaking] = useState<Making | null>(null)
  const shown = useRef(occurrences)
  useEffect(() => {
    shown.current = occurrences
    if (drag?.settling && drag.done) setDrag(null)
  }, [occurrences])
  const justDragged = useRef(false)
  const swallowClick = () => {
    justDragged.current = true
    setTimeout(() => (justDragged.current = false))
  }
  const at = (minutes: number) => on(day, 0, 0, minutes)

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

  function down(e: ReactPointerEvent, o: Occurrence) {
    if (o.part || drag?.settling || e.button !== 0 || !actions || !(movable?.(o) || e.altKey)) return
    e.stopPropagation()
    capturePointer(e)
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
    const minutes = Math.round(minutesFor(dy) / SNAP) * SNAP
    const column = dayColumnAt(e.clientX, e.clientY)
    const over = column?.dataset.day ? daysBetween(day, new Date(column.dataset.day)) : drag.days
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
      if (!ok || shown.current !== before) setDrag(null)
      else setDrag((d) => d && { ...d, done: true })
    })
  }

  const minutesAt = (e: ReactPointerEvent) => minutesFor(e.clientY - e.currentTarget.getBoundingClientRect().top)
  function makeFrom(e: ReactPointerEvent<HTMLDivElement>) {
    if (!onRange || e.button !== 0 || e.target !== e.currentTarget) return
    capturePointer(e)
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
    const [from, to] = ordered(making)
    onRange!(at(from), at(Math.max(to, from + SNAP)))
  }
  const makingSpan = making?.moved ? ordered(making) : pending && minutesOn(day, pending)

  const slotOf = (e: ReactMouseEvent<HTMLDivElement>) => (e.target === e.currentTarget ? at(Math.floor(minutesFor(e.nativeEvent.offsetY) / SLOT) * SLOT) : null)
  function slot(e: ReactMouseEvent<HTMLDivElement>) {
    const time = slotOf(e)
    if (onSlot && time) onSlot(time)
  }
  function emptyMenu(e: ReactMouseEvent<HTMLDivElement>) {
    const time = slotOf(e)
    if (!onEmptyMenu || !time) return
    e.preventDefault()
    onEmptyMenu(day, time, e.clientX, e.clientY)
  }

  return (
    <div
      className={making?.moved ? 'day-column making' : 'day-column'}
      data-day={startOfDay(day).toISOString()}
      style={{ height: pixelsFor(DAY_MINUTES) }}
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
            <small key={i} className="zone-hour" style={{ top: pixelsFor(HOUR_LINES[i] * 60) }}>
              {label}
            </small>
          ),
      )}
      {placed.map(({ occurrence: o, top, height, column, columns }) => {
        const moving = drag?.id === o.id && drag.moved ? drag : null
        const draggable = Boolean(actions && movable?.(o))
        const boxHeight = boxFor(moving?.resize ? Math.max(SNAP, height + moving.minutes) : height)
        const short = boxHeight < TWO_LINES
        const box = {
          top: pixelsFor(top),
          left: `${(column / columns) * 100}%`,
          width: `calc(${100 / columns}% - 4px)`,
        }
        const when = moving ? dragged(o, moving) : null
        return (
          <Fragment key={o.key}>
            <button
              className={eventClass(o, selected, 'event', short && 'short', moving?.resize && 'dragging', moving && !moving.resize && !moving.copy && 'dragged-from', draggable && 'movable')}
              style={{ ...styleOf(o), ...box, '--height': `${boxHeight}px`, height: 'var(--height)' } as CSSProperties}
              title={eventTip(o)}
              onPointerDown={(e) => down(e, o)}
              onPointerMove={moveTo}
              onPointerUp={() => up(o)}
              onPointerCancel={() => setDrag(null)}
              onClick={() => (justDragged.current ? (justDragged.current = false) : onOpen(o))}
              onContextMenu={menuOn(o, onMenu)}
            >
              <span className="event-title">
                <EventName o={o} />
              </span>
              {short && !moving && <span className="event-when">{clock(new Date(o.startMs))}</span>}
              {!short && <span className="event-when">{when && moving?.resize ? clockSpan(when[0], when[1]) : spanWithinDay(o)}</span>}
              {draggable && <span className="event-resize" aria-hidden />}
            </button>
            {o.todo && actions && !moving && (
              <span className={classes('event-tick', short && 'short')} style={{ ...styleOf(o), top: box.top, left: box.left }}>
                <Tick task={{ done: o.todo === 'done', title: shownSummary(o) }} onToggle={() => actions.tick(o)} size="step" keyed={false} />
              </span>
            )}
            {moving && !moving.resize && when && (
              <Block
                className={moving.copy ? 'ghost copying' : 'ghost'}
                style={{ ...styleOf(o), ...box, height: boxFor(height), transform: `translate(${moving.dx}px, ${pixelsFor(moving.minutes)}px)` }}
                title={
                  <>
                    {moving.copy ? '+ ' : ''}
                    <EventName o={o} />
                  </>
                }
                when={clockSpan(when[0], when[1])}
              />
            )}
          </Fragment>
        )
      })}
      {makingSpan && (
        <Block
          className="making-event"
          style={{ top: pixelsFor(makingSpan[0]), height: boxFor(makingSpan[1] - makingSpan[0]) }}
          title={t('New event')}
          when={clockSpan(at(makingSpan[0]), at(makingSpan[1]))}
        />
      )}
      {proposed && proposedAt && (
        <Block
          className="proposed"
          style={{ top: pixelsFor(proposedAt[0]), height: boxFor(Math.max(proposedAt[1] - proposedAt[0], SNAP)) }}
          label={t('Invitation: {summary}', { summary: proposed.summary })}
          title={proposed.summary || t('Invitation')}
        />
      )}
      {sameDay(day, now) && <div className="now-line" style={{ top: pixelsFor(minutesOfDay(now)) }} />}
    </div>
  )
}
