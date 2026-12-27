import { readData, writeData } from '../files.ts'
import * as log from '../log.ts'
import { refusal } from '../refusal.ts'
import { every, oneAtATime, pool } from '../scheduler.ts'
import { isOn, settings, updateSettings } from '../settings.ts'
import { DAY_MS, MINUTE_MS, hereZone, isDay, isTime, later, msOf, nextDay, weekdayOf, weekdaysFrom } from '../text/dates.ts'
import { describe } from '../text/days.ts'
import { locale, t } from '../text/words.ts'
import { dayIn } from '../text/zones.ts'
import { freeTimes, isDayOff, makeSense, type Hours } from './availability.ts'
import { between, refreshAndTell } from './calendars.ts'
import { calendarRow, fromId } from './copy.ts'
import { MOVE_HOURS, STARTS_EVERY, batchMinutes, keepsList, unmarked } from './plan.ts'
import { listOf, midnight, pickedCalendar, planCalendar, takenIn, thisOccurrence, todoOf, withTodos } from './planning.ts'
import { event } from './reading.ts'
import * as writing from './writing.ts'
import type { CalendarEvent, Occurrence } from '../api/calendar.ts'

const STAYS_AFTER_ITS_END = 10 * MINUTE_MS
const DAYS_LOOKED_BACK = 7
const DAYS_LOOKED_AHEAD = 7
const FURTHEST_DAY_AHEAD = 60
const KEPT = 14 * DAY_MS
const CHECKED_EVERY = 5 * MINUTE_MS

type Span = { start: string; end: string }
type Move = { uid: string; key: string; was: Span; to: Span; at: string; stays?: true }
type Told = { summary: string; start: string }
type Replanned = Pick<Move, 'uid' | 'key' | 'was' | 'to'> & { summary: string }
type Placed = Pick<Occurrence, 'id' | 'uid' | 'repeats' | 'start'>

const moves = (): Move[] => readData('moved.json', [])

const keyOf = ({ id, repeats }: Placed) => (repeats ? (fromId(id)?.key ?? '') : '')

const isOf = (o: Placed) => (move: Pick<Move, 'uid' | 'key'>) => move.uid === o.uid && move.key === keyOf(o)

function moveOf(o: Placed) {
  const move = moves().find(isOf(o))
  return move && msOf(o.start) === msOf(move.to.start) ? move : undefined
}

const isAway = ({ was, to }: Move) => msOf(was.start) !== msOf(to.start)

function keepMove(o: Placed, move: Pick<Move, 'was' | 'to' | 'stays'>, now: number) {
  const recent = moves().filter((kept) => Date.parse(kept.at) > now - KEPT && !isOf(o)(kept))
  writeData('moved.json', [...recent, { uid: o.uid, key: keyOf(o), at: new Date(now).toISOString(), ...move }])
}

function stretches(hours: Hours[] = []) {
  const joined: Hours[] = []
  for (const [from, until] of hours.filter(makeSense).toSorted(([a], [b]) => a.localeCompare(b))) {
    const last = joined.at(-1)
    if (!last || from > last[1]) joined.push([from, until])
    else if (until > last[1]) last[1] = until
  }
  return joined
}

const usualHours = (weekday: number) => stretches(settings().planMoveHours[weekday])

function hoursOf(uid: string) {
  const own = stretches(settings().planMoveHoursOf[uid])
  const hoursOn = (weekday: number) => {
    const usual = usualHours(weekday)
    return usual.length && own.length ? own : usual
  }
  return Object.fromEntries(weekdaysFrom(0).map((weekday) => [weekday, hoursOn(weekday)]))
}

const daysOff = () => settings().planDaysOff.filter(({ from, to }) => isDay(from) && isDay(to))

const movesOn = (day: string) => !isDayOff(daysOff(), day) && usualHours(weekdayOf(day)).length > 0

function daysToLookAt(today: string, o: Occurrence) {
  if (o.repeats) return [today]
  const ahead = Array.from({ length: FURTHEST_DAY_AHEAD }, (_, i) => later(today, (i + 1) * DAY_MS)).filter(movesOn)
  return [today, ...ahead.slice(0, DAYS_LOOKED_AHEAD)]
}

function freeFor(plan: string, o: Occurrence, read: CalendarEvent, now: number, except = [o.id]): Span | undefined {
  const zone = hereZone()
  const days = daysToLookAt(dayIn(now, zone), o)
  const { lines } = listOf(read)
  return freeTimes(
    { hours: hoursOf(o.uid), zone, gap: 0, notice: 0, ahead: FURTHEST_DAY_AHEAD + 1, perDay: null, daysOff: daysOff() },
    {
      busy: takenIn(plan, midnight(days[0]), midnight(nextDay(days.at(-1) as string)), { except }),
      now,
      days,
      length: lines.length ? batchMinutes(lines) : Math.round((o.endMs - o.startMs) / MINUTE_MS),
      step: STARTS_EVERY,
    },
  )[0]
}

function movable(from: number, to: number) {
  return withTodos(between(from, to, { hidden: true })).flatMap((o) => {
    if (o.todo !== 'open' || !o.isLive || o.allDay || !o.reschedulable || o.startMs < from || !movesOn(dayIn(o.startMs, hereZone()))) return []
    const read = event(o.id)
    return read && keepsList(read) ? [{ o, read }] : []
  })
}

function overdue(now: number) {
  const zone = hereZone()
  const today = dayIn(now, zone)
  const since = settings().planMovesFrom
  const from = Math.max(midnight(today) - DAYS_LOOKED_BACK * DAY_MS, isTime(since) ? msOf(since) : midnight(today))
  return movable(from, now).flatMap(({ o, read }) => {
    if (o.endMs + STAYS_AFTER_ITS_END > now || (o.repeats && dayIn(o.startMs, zone) !== today)) return []
    const moved = moveOf(o)
    if (moved?.stays) return []
    return [{ o, read, was: moved?.was ?? { start: o.start, end: o.end }, toldToday: moved !== undefined && dayIn(Date.parse(moved.at), zone) === today }]
  })
}

async function fetched(plan: string) {
  const asked = Date.now()
  await refreshAndTell(plan)
  const row = calendarRow(plan)
  return Boolean(row?.checked && !row.failures && Date.parse(row.checked) >= asked)
}

const moveTo = (read: CalendarEvent, span: Span) =>
  writing.change(read.id, { ...span, allDay: false, ...(read.timeZone && { timeZone: read.timeZone }) }, thisOccurrence(read))

const couldNotMove = (error: unknown) => log.warn('plan: could not move a to-do', { error })

const alone = pool(1)

export const reschedule = (now?: number) => alone(() => moveOverdue(now))

async function moveOverdue(now?: number) {
  const plan = planCalendar()
  if (!plan || !settings().planMoves || writing.held(plan)) return []
  const anyMoves = (at: number) => overdue(at).some(({ o, read }) => freeFor(plan, o, read, at))
  if (!anyMoves(now ?? Date.now()) || !(await fetched(plan))) return []
  const at = now ?? Date.now()
  const told: Told[] = []
  for (const { o, read, was, toldToday } of overdue(at)) {
    const free = freeFor(plan, o, read, at)
    if (!free) continue
    const staysHere = () => keepMove(o, { was, to: { start: o.start, end: o.end }, stays: true }, Date.now())
    try {
      const { done } = await moveTo(read, free)
      keepMove(o, { was, to: free }, at)
      done.catch(staysHere)
      if (!toldToday) told.push({ summary: unmarked(o.summary), start: free.start })
    } catch (error) {
      couldNotMove(error)
      staysHere()
    }
  }
  return told
}

let replanned: Replanned[] = []

export const replan = (now?: number) => alone(() => layOutToday(now))

async function layOutToday(now?: number): Promise<Told[]> {
  const plan = pickedCalendar()
  await writing.settled()
  if (!(await fetched(plan))) throw refusal(409, t('The plan calendar could not be fetched. Try again later.'))
  const at = now ?? Date.now()
  const today = dayIn(at, hereZone())
  const open = movable(midnight(today), midnight(nextDay(today))).filter(({ o }) => o.endMs <= at || o.startMs > at)
  const moved: Replanned[] = []
  for (const [i, { o, read }] of open.entries()) {
    const free = freeFor(plan, o, read, at, open.slice(i).map((each) => each.o.id))
    if (!free || msOf(free.start) === o.startMs) continue
    try {
      await moveTo(read, free)
      moved.push({ summary: unmarked(o.summary), uid: o.uid, key: keyOf(o), was: { start: o.start, end: o.end }, to: free })
    } catch (error) {
      couldNotMove(error)
    }
  }
  if (moved.length) replanned = moved
  return moved.map(({ summary, to }) => ({ summary, start: to.start }))
}

const isAt = (o: Occurrence, { start, end }: Span) => o.startMs === msOf(start) && o.endMs === msOf(end)

const whereReplanPutIt = (move: Replanned) =>
  withTodos(between(msOf(move.to.start), msOf(move.to.end), { hidden: true })).find((o) => o.todo === 'open' && isOf(o)(move) && isAt(o, move.to))

export const replanBack = () => alone(putReplannedBack)

async function putReplannedBack() {
  let back = 0
  for (const move of replanned) {
    const o = whereReplanPutIt(move)
    if (!o) continue
    try {
      await moveTo(todoOf(o.id), move.was)
      back++
    } catch (error) {
      couldNotMove(error)
    }
  }
  replanned = []
  if (!back) throw refusal(404, t('There is nothing to put back.'))
  return back
}

export function movingOf(id: string) {
  const read = todoOf(id)
  const move = moveOf(read)
  const usual = usualHours(weekdayOf(dayIn(msOf(read.start), hereZone())))
  return { from: move && isAway(move) ? move.was.start : null, moves: settings().planMoves, hours: settings().planMoveHoursOf[read.uid] ?? null, usual: usual.length ? usual : MOVE_HOURS }
}

export function moveBetween(id: string, hours: Hours[] | null) {
  const { uid } = todoOf(id)
  if (hours && !(hours.length && hours.every(makeSense))) throw refusal(400, t('Give hours that start before they end.'))
  const others = Object.entries(settings().planMoveHoursOf).filter(([of]) => of !== uid)
  updateSettings({ planMoveHoursOf: Object.fromEntries(hours ? [...others, [uid, hours]] : others) })
}

export async function putBack(id: string, now = Date.now()) {
  const read = todoOf(id)
  const move = moveOf(read)
  if (!move || !isAway(move)) throw refusal(404, t('That to-do was not moved.'))
  const back = await moveTo(read, move.was)
  keepMove(read, { was: move.was, to: move.was, stays: true }, now)
  return back
}

export function movedText(told: Told[],now = Date.now()) {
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
