import { settings } from '../settings.ts'
import { hereZone, msOf, nextDay } from '../text/dates.ts'
import { t } from '../text/words.ts'
import { refusal } from '../refusal.ts'
import * as log from '../log.ts'
import { every, oneAtATime, type Loop } from '../scheduler.ts'
import { dayIn } from '../text/zones.ts'
import { instantAt, isWall } from './availability.ts'
import { between, busyBetween } from './calendars.ts'
import { addedOn, habits, isDue, keepHabit, streak, tickedOn } from './habits.ts'
import { ruleOf } from './requested.ts'
import { BATCH_TIMES, QUICK_MINUTES, batchMinutes, batchStart, batchTitle, checklist, firstFree, isDone, keepsList, marked, startOfSearch, withLines, type Line } from './plan.ts'
import { event } from './reading.ts'
import { writableCalendars } from './sources.ts'
import * as writing from './writing.ts'
import type { CalendarEvent, Occurrence } from '../api/calendar.ts'

const MINUTE = 60_000

export function planCalendar() {
  const id = settings().planCalendar
  return typeof id === 'string' && writableCalendars().some((c) => c.id === id) ? id : null
}

export function withTodos(occurrences: Occurrence[]): Occurrence[] {
  const plan = planCalendar()
  return plan ? occurrences.map((o) => (o.calendar === plan && o.mine ? o.with({ todo: isDone(o.summary) ? 'done' : 'open' }) : o)) : occurrences
}

function batchTimes(): string[] {
  const given = settings().planBatches
  return given.length && given.every(isWall) ? [...given].sort() : BATCH_TIMES
}

const midnight = (day: string) => instantAt(day, '00:00', hereZone(), { forward: true }) as number

const span = (start: number, minutes: number) => ({ start: new Date(start).toISOString(), end: new Date(start + minutes * MINUTE).toISOString(), allDay: false })

const thisOccurrence = (read: CalendarEvent) => ({ which: read.repeats ? ('one' as const) : ('all' as const) })

function freeSpan(day: string, from: number, minutes: number) {
  const [start, end] = [midnight(day), midnight(nextDay(day))]
  const taken = busyBetween(start, end).filter((busy) => !busy.allDay).map((busy) => ({ start: msOf(busy.start), end: msOf(busy.end) }))
  return span(firstFree(taken, from, end, minutes * MINUTE), minutes)
}

const rewritten = (batch: CalendarEvent, lines: Line[], rest: string) =>
  writing.change(batch.id, { summary: batchTitle(batch.summary, lines), description: withLines(lines, rest), ...span(msOf(batch.start), batchMinutes(lines)) }, thisOccurrence(batch))

const NO_LIST = { lines: [], rest: '' }

const listOf = (read: CalendarEvent) => (keepsList(read) ? checklist(read.description) : NO_LIST)

function openBatch(calendar: string, day: string, now: number) {
  for (const o of between(midnight(day), midnight(nextDay(day)), { hidden: true })) {
    if (o.calendar !== calendar || o.allDay || msOf(o.end) <= now) continue
    const batch = event(o.id)
    if (!batch) continue
    const { lines, rest } = listOf(batch)
    if (lines.length) return { batch, lines, rest }
  }
  return null
}

function pickedCalendar() {
  const calendar = planCalendar()
  if (!calendar) throw refusal(409, t('Pick a plan calendar in Settings → Calendar first.'))
  return calendar
}

const instantOn = (day: string, wall: string) => instantAt(day, wall, hereZone(), { forward: true }) as number

const slotsOn = (day: string) => batchTimes().map((wall) => instantOn(day, wall))

async function addLine(calendar: string, day: string, line: Line, now: number) {
  const open = openBatch(calendar, day, now)
  if (open) {
    await rewritten(open.batch, [...open.lines, line], open.rest)
    return { id: open.batch.id }
  }
  const start = batchStart(slotsOn(day), now, midnight(nextDay(day)))
  return writing.create(calendar, { summary: batchTitle(t('Quick tasks'), [line]), description: withLines([line], ''), ...freeSpan(day, start, batchMinutes([line])) })
}

export async function plan({ title, day, minutes = QUICK_MINUTES }: { title: string; day: string; minutes?: number }, now = Date.now()) {
  const calendar = pickedCalendar()
  if (minutes > QUICK_MINUTES) return writing.create(calendar, { summary: title, ...freeSpan(day, startOfSearch(slotsOn(day)[0], now), minutes) })
  return addLine(calendar, day, { title, minutes, done: false }, now)
}

export const addDueHabits = oneAtATime(async () => {
  const calendar = planCalendar()
  if (!calendar) return
  const now = Date.now()
  const today = dayIn(now, hereZone())
  for (const habit of habits()) {
    if (habit.added === today || !isDue(habit, today)) continue
    await addLine(calendar, today, { title: habit.title, minutes: habit.minutes, done: false, habit: true }, Math.max(now, habit.at ? instantOn(today, habit.at) : 0))
    addedOn(habit.id, today)
  }
})

export async function startHabit({ title, day, minutes = QUICK_MINUTES, repeat, at }: { title: string; day: string; minutes?: number; repeat: string; at?: string }) {
  pickedCalendar()
  keepHabit({ title, minutes, repeat: ruleOf(repeat) as string, from: day, ...(at && isWall(at) && { at }) })
  await addDueHabits()
}

export const shownHabits = (now = Date.now()) => habits().map(({ id, title, minutes, repeat, from, ...kept }) => ({ id, title, minutes, repeat, from, streak: streak({ repeat, from, ...kept }, dayIn(now, hereZone())) }))

const HABITS_CHECKED_EVERY = 10 * MINUTE
let checking: Loop | null = null

export function startHabits() {
  const check = () => void addDueHabits().catch((error) => log.warn('plan: could not add the habits due', { error }))
  checking ??= every(HABITS_CHECKED_EVERY, check)
  check()
}

export function stopHabits() {
  checking?.stop()
  checking = null
}

export async function tick(id: string, done: boolean, line?: number) {
  const read = event(id)
  if (!read || read.calendar !== planCalendar() || !read.mine) throw refusal(404, t('That event is not in the plan calendar.'))
  const { lines, rest } = listOf(read)
  if (line !== undefined && !lines[line]) throw refusal(404, t('That line is no longer in the batch.'))
  if (!lines.length) return writing.change(id, { summary: marked(read.summary, done) }, thisOccurrence(read))
  const ticked = (at: number) => line === undefined || at === line
  for (const each of lines.filter((each, at) => each.habit && ticked(at))) tickedOn(each.title, dayIn(read.start, hereZone()), done)
  return rewritten(read, lines.map((each, at) => (ticked(at) ? { ...each, done } : each)), rest)
}
