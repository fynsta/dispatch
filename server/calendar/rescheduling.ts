import { readData, writeData } from '../files.ts'
import * as log from '../log.ts'
import { refusal } from '../refusal.ts'
import { every, oneAtATime } from '../scheduler.ts'
import { isOn, settings } from '../settings.ts'
import { DAY_MS, MINUTE_MS, hereZone, isDay, isTime, msOf, nextDay } from '../text/dates.ts'
import { describe } from '../text/days.ts'
import { locale, t } from '../text/words.ts'
import { dayIn } from '../text/zones.ts'
import { freeTimes, isWall } from './availability.ts'
import { between, refreshAndTell } from './calendars.ts'
import { calendarRow, fromId } from './copy.ts'
import { MOVE_HOURS, STARTS_EVERY, batchMinutes, keepsList, unmarked, type Hours } from './plan.ts'
import { listOf, midnight, planCalendar, takenIn, thisOccurrence, todoOf, withTodos } from './planning.ts'
import { event } from './reading.ts'
import * as writing from './writing.ts'
import type { CalendarEvent, Occurrence } from '../api/calendar.ts'

const STAYS_AFTER_ITS_END = 10 * MINUTE_MS
const DAYS_LOOKED_BACK = 7
const DAYS_LOOKED_AHEAD = 7
const KEPT = 14 * DAY_MS
const CHECKED_EVERY = 5 * MINUTE_MS
const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6]

type Span = { start: string; end: string }
type Move = { uid: string; key: string; was: Span; to: Span; at: string; stays?: true }
type Placed = Pick<Occurrence, 'id' | 'uid' | 'repeats' | 'start'>

const moves = (): Move[] => readData('moved.json', [])

const keyOf = ({ id, repeats }: Placed) => (repeats ? (fromId(id)?.key ?? '') : '')

const isOf = (o: Placed) => (move: Move) => move.uid === o.uid && move.key === keyOf(o)

function moveOf(o: Placed) {
  const move = moves().find(isOf(o))
  return move && msOf(o.start) === msOf((move.stays ? move.was : move.to).start) ? move : undefined
}

function keepMove(o: Placed, move: Pick<Move, 'was' | 'to' | 'stays'>, now: number) {
  const recent = moves().filter((kept) => Date.parse(kept.at) > now - KEPT && !isOf(o)(kept))
  writeData('moved.json', [...recent, { uid: o.uid, key: keyOf(o), at: new Date(now).toISOString(), ...move }])
}

function hours(): Hours {
  const [from, until] = settings().planMoveHours
  return isWall(from) && isWall(until) && from < until ? [from, until] : MOVE_HOURS
}

function freeFor(plan: string, o: Occurrence, read: CalendarEvent, now: number): Span | undefined {
  const zone = hereZone()
  const days = [dayIn(now, zone)]
  if (!o.repeats) for (let ahead = 0; ahead < DAYS_LOOKED_AHEAD; ahead++) days.push(nextDay(days[ahead]))
  const { lines } = listOf(read)
  return freeTimes(
    { hours: Object.fromEntries(WEEKDAYS.map((weekday) => [weekday, [hours()]])), zone, gap: 0, notice: 0, ahead: days.length, perDay: null, daysOff: [] },
    {
      busy: takenIn(plan, midnight(days[0]), midnight(nextDay(days.at(-1) as string))),
      now,
      days,
      length: lines.length ? batchMinutes(lines) : Math.round((o.endMs - o.startMs) / MINUTE_MS),
      step: STARTS_EVERY,
    },
  )[0]
}

function overdue(now: number) {
  const zone = hereZone()
  const today = dayIn(now, zone)
  const since = settings().planMovesFrom
  const from = Math.max(midnight(today) - DAYS_LOOKED_BACK * DAY_MS, isDay(since) || isTime(since) ? msOf(since) : midnight(today))
  return withTodos(between(from, now, { hidden: true })).flatMap((o) => {
    if (o.todo !== 'open' || !o.isLive || o.allDay || !o.reschedulable || o.startMs < from || o.endMs + STAYS_AFTER_ITS_END > now) return []
    if (o.repeats && dayIn(o.startMs, zone) !== today) return []
    const moved = moveOf(o)
    if (moved?.stays || (moved && dayIn(Date.parse(moved.at), zone) === today)) return []
    const read = event(o.id)
    return read && keepsList(read) ? [{ o, read, was: moved?.was ?? { start: o.start, end: o.end } }] : []
  })
}

async function fetched(plan: string) {
  const asked = Date.now()
  await refreshAndTell(plan)
  const row = calendarRow(plan)
  return Boolean(row?.checked) && !row?.failures && Date.parse(row?.checked as string) >= asked
}

export async function reschedule(now?: number) {
  const plan = planCalendar()
  if (!plan || !settings().planMoves || writing.held(plan)) return []
  const movable = (at: number) => overdue(at).some(({ o, read }) => freeFor(plan, o, read, at))
  if (!movable(now ?? Date.now()) || !(await fetched(plan))) return []
  const at = now ?? Date.now()
  const told: { summary: string; start: string }[] = []
  for (const { o, read, was } of overdue(at)) {
    const free = freeFor(plan, o, read, at)
    if (!free) continue
    const here = { start: o.start, end: o.end }
    const staysHere = () => keepMove(o, { was: here, to: here, stays: true }, Date.now())
    try {
      const { done } = await writing.change(o.id, { ...free, allDay: false, ...(read.timeZone && { timeZone: read.timeZone }) }, thisOccurrence(read))
      keepMove(o, { was, to: free }, at)
      done.catch(staysHere)
      told.push({ summary: unmarked(o.summary), start: free.start })
    } catch (error) {
      log.warn('plan: could not move a to-do', { error })
      staysHere()
    }
  }
  return told
}

export function movedFrom(id: string) {
  const move = moveOf(todoOf(id))
  return move && !move.stays ? move.was.start : null
}

export async function putBack(id: string, now = Date.now()) {
  const read = todoOf(id)
  const move = moveOf(read)
  if (!move || move.stays) throw refusal(404, t('That to-do was not moved.'))
  const back = await writing.change(id, { ...move.was, allDay: false }, thisOccurrence(read))
  keepMove(read, { ...move, stays: true }, now)
  return back
}

export function movedText(told: { summary: string; start: string }[], now = Date.now()) {
  if (told.length > 1) return t('Moved {n} to-dos that were not done.', { n: String(told.length) })
  const [{ summary, start }] = told
  return t('Moved {event} to {when}, as it was not done.', { event: summary, when: describe(new Date(start), new Date(now), { locale, t, timeZone: hereZone() }, true) })
}

let notice: (text: string) => void = () => {}

const round = oneAtATime(async () => {
  const told = isOn('calendar') ? await reschedule() : []
  if (told.length) notice(movedText(told))
})

export const rescheduleSoon = () => void round().catch((error) => log.warn('plan: could not move what was not done', { error }))

export function startRescheduling(tell: typeof notice) {
  notice = tell
  every(CHECKED_EVERY, rescheduleSoon)
  rescheduleSoon()
}
