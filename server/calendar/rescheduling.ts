import { readData, writeData } from '../files.ts'
import * as log from '../log.ts'
import { refusal } from '../refusal.ts'
import { every, oneAtATime } from '../scheduler.ts'
import { isOn, settings, updateSettings } from '../settings.ts'
import { DAY_MS, MINUTE_MS, hereZone, isDay, isTime, later, msOf, nextDay, weekdayOf, weekdaysFrom } from '../text/dates.ts'
import { describe } from '../text/days.ts'
import { locale, t } from '../text/words.ts'
import { dayIn } from '../text/zones.ts'
import { freeTimes, inOrder, isDayOff, makeSense, stretches, type Hours } from './availability.ts'
import { between, refreshAndTell } from './calendars.ts'
import { calendarRow, fromId } from './copy.ts'
import { STARTS_EVERY, batchMinutes, hoursToBeginWith, keepsList, unmarked } from './plan.ts'
import { listOf, midnight, planCalendar, takenIn, thisOccurrence, todoOf, withTodos } from './planning.ts'
import { event } from './reading.ts'
import * as writing from './writing.ts'
import type { CalendarEvent, DaysOff, Occurrence } from '../api/calendar.ts'
import type { SettingsChange } from '../api/settings.ts'

const STAYS_AFTER_ITS_END = 10 * MINUTE_MS
const DAYS_LOOKED_BACK = 7
const DAYS_LOOKED_AHEAD = 7
const FURTHEST_DAY_AHEAD = 60
const KEPT = 14 * DAY_MS
const CHECKED_EVERY = 5 * MINUTE_MS

type Span = { start: string; end: string }
type Move = { uid: string; key: string; was: Span; to: Span; at: string; stays?: true }
type Told = { summary: string; start: string }
type Placed = Pick<Occurrence, 'id' | 'uid' | 'repeats' | 'start'>

const moves = (): Move[] => readData('moved.json', [])

const keyOf = ({ id, repeats }: Placed) => (repeats ? (fromId(id)?.key ?? '') : '')

const isOf = (o: Placed) => (move: Move) => move.uid === o.uid && move.key === keyOf(o)

function moveOf(o: Placed) {
  const move = moves().find(isOf(o))
  return move && msOf(o.start) === msOf(move.to.start) ? move : undefined
}

const isAway = ({ was, to }: Move) => msOf(was.start) !== msOf(to.start)

function keepMove(o: Placed, move: Pick<Move, 'was' | 'to' | 'stays'>, now: number) {
  const recent = moves().filter((kept) => Date.parse(kept.at) > now - KEPT && !isOf(o)(kept))
  writeData('moved.json', [...recent, { uid: o.uid, key: keyOf(o), at: new Date(now).toISOString(), ...move }])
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

type MovesOn = (day: string) => boolean

function movingDays(): MovesOn {
  const off = daysOff()
  const open = weekdaysFrom(0).filter((weekday) => usualHours(weekday).length)
  return (day) => open.includes(weekdayOf(day)) && !isDayOff(off, day)
}

function daysToLookAt(today: string, o: Occurrence, movesOn: MovesOn) {
  if (o.repeats) return [today]
  const ahead = Array.from({ length: FURTHEST_DAY_AHEAD }, (_, i) => later(today, (i + 1) * DAY_MS)).filter(movesOn)
  return [today, ...ahead.slice(0, DAYS_LOOKED_AHEAD)]
}

function freeFor(plan: string, o: Occurrence, read: CalendarEvent, now: number, movesOn: MovesOn): Span | undefined {
  const zone = hereZone()
  const days = daysToLookAt(dayIn(now, zone), o, movesOn)
  const { lines } = listOf(read)
  return freeTimes(
    { hours: hoursOf(o.uid), zone, gap: 0, notice: 0, ahead: FURTHEST_DAY_AHEAD + 1, perDay: null, daysOff: daysOff() },
    {
      busy: takenIn(plan, midnight(days[0]), midnight(nextDay(days.at(-1) as string))),
      now,
      days,
      length: lines.length ? batchMinutes(lines) : Math.round((o.endMs - o.startMs) / MINUTE_MS),
      step: STARTS_EVERY,
    },
  )[0]
}

function overdue(now: number, movesOn: MovesOn) {
  const zone = hereZone()
  const today = dayIn(now, zone)
  const since = settings().planMovesFrom
  const from = Math.max(midnight(today) - DAYS_LOOKED_BACK * DAY_MS, isTime(since) ? msOf(since) : midnight(today))
  return withTodos(between(from, now, { hidden: true })).flatMap((o) => {
    if (o.todo !== 'open' || !o.isLive || o.allDay || !o.reschedulable || o.startMs < from || o.endMs + STAYS_AFTER_ITS_END > now) return []
    const day = dayIn(o.startMs, zone)
    if ((o.repeats && day !== today) || !movesOn(day)) return []
    const moved = moveOf(o)
    if (moved?.stays) return []
    const read = event(o.id)
    if (!read || !keepsList(read)) return []
    return [{ o, read, was: moved?.was ?? { start: o.start, end: o.end }, toldToday: moved !== undefined && dayIn(Date.parse(moved.at), zone) === today }]
  })
}

async function fetched(plan: string) {
  const asked = Date.now()
  await refreshAndTell(plan)
  const row = calendarRow(plan)
  return Boolean(row?.checked && !row.failures && Date.parse(row.checked) >= asked)
}

export async function reschedule(now?: number) {
  const plan = planCalendar()
  if (!plan || !settings().planMoves || writing.held(plan)) return []
  const movable = (at: number, movesOn: MovesOn) => overdue(at, movesOn).some(({ o, read }) => freeFor(plan, o, read, at, movesOn))
  if (!movable(now ?? Date.now(), movingDays()) || !(await fetched(plan))) return []
  const at = now ?? Date.now()
  const movesOn = movingDays()
  const told: Told[] = []
  for (const { o, read, was, toldToday } of overdue(at, movesOn)) {
    const free = freeFor(plan, o, read, at, movesOn)
    if (!free) continue
    const staysHere = () => keepMove(o, { was, to: { start: o.start, end: o.end }, stays: true }, Date.now())
    try {
      const { done } = await writing.change(o.id, { ...free, allDay: false, ...(read.timeZone && { timeZone: read.timeZone }) }, thisOccurrence(read))
      keepMove(o, { was, to: free }, at)
      done.catch(staysHere)
      if (!toldToday) told.push({ summary: unmarked(o.summary), start: free.start })
    } catch (error) {
      log.warn('plan: could not move a to-do', { error })
      staysHere()
    }
  }
  return told
}

export function movingOf(id: string) {
  const read = todoOf(id)
  const move = moveOf(read)
  const { planMoves, planMoveHours, planMoveHoursOf } = settings()
  return { from: move && isAway(move) ? move.was.start : null, moves: planMoves, hours: planMoveHoursOf[read.uid] ?? null, usual: hoursToBeginWith(planMoveHours, read.start) }
}

const backwards = () => refusal(400, t('Give hours that start before they end.'))

export function refuseBackwardsDays(daysOff: DaysOff[] = []) {
  if (!daysOff.every(inOrder)) throw refusal(400, t('The last day off can’t come before the first.'))
}

export function refuseBackwardsIn({ planMoveHours = {}, planMoveHoursOf = {}, planDaysOff }: SettingsChange) {
  if (![planMoveHours, planMoveHoursOf].flatMap((hours) => Object.values(hours).flat()).every(makeSense)) throw backwards()
  refuseBackwardsDays(planDaysOff)
}

export function moveBetween(id: string, hours: Hours[] | null) {
  const { uid } = todoOf(id)
  if (hours && !(hours.length && hours.every(makeSense))) throw backwards()
  const others = Object.entries(settings().planMoveHoursOf).filter(([of]) => of !== uid)
  updateSettings({ planMoveHoursOf: Object.fromEntries(hours ? [...others, [uid, hours]] : others) })
}

export async function putBack(id: string, now = Date.now()) {
  const read = todoOf(id)
  const move = moveOf(read)
  if (!move || !isAway(move)) throw refusal(404, t('That to-do was not moved.'))
  const back = await writing.change(id, { ...move.was, allDay: false }, thisOccurrence(read))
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
