import { settings } from '../settings.ts'
import { MINUTE_MS, hereZone, later, msOf, nextDay } from '../text/dates.ts'
import { t } from '../text/words.ts'
import { refusal } from '../refusal.ts'
import { dayIn } from '../text/zones.ts'
import { instantAt, isWall } from './availability.ts'
import { between, busyBetween, counted, type Except } from './calendars.ts'
import { keptSpan } from './copy.ts'
import { BATCH_TIMES, QUICK_MINUTES, batchMinutes, batchStart, batchTitle, checklist, firstFree, isDone, joinsBatch, keepsList, marked, startOfSearch, streak, withLines, type Line } from './plan.ts'
import { event } from './reading.ts'
import { writableCalendars } from './sources.ts'
import * as writing from './writing.ts'
import type { CalendarEvent, Occurrence } from '../api/calendar.ts'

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

const instantOn = (day: string, wall: string) => instantAt(day, wall, hereZone(), { forward: true }) as number

export const midnight = (day: string) => instantOn(day, '00:00')

const span = (start: number, minutes: number) => ({ start: new Date(start).toISOString(), end: new Date(start + minutes * MINUTE_MS).toISOString(), allDay: false })

export const thisOccurrence = (read: CalendarEvent) => ({ which: read.repeats ? ('one' as const) : ('all' as const) })

export function takenIn(calendar: string, from: number, to: number, { except, minutesApart = settings().planGap }: { except?: Except; minutesApart?: number } = {}) {
  const gap = minutesApart * MINUTE_MS
  return busyBetween(from - gap, to + gap, { except, calendars: counted().add(calendar) })
    .filter((busy) => !busy.allDay)
    .map(({ start, end }) => ({ start: later(start, -gap), end: later(end, gap) }))
}

function freeSpan(calendar: string, day: string, from: number, minutes: number) {
  const [start, end] = [midnight(day), midnight(nextDay(day))]
  const freeApart = (minutesApart?: number) => {
    const taken = takenIn(calendar, start, end, { minutesApart }).map((busy) => ({ start: msOf(busy.start), end: msOf(busy.end) }))
    return firstFree(taken, from, end, minutes * MINUTE_MS)
  }
  return span(freeApart() ?? freeApart(0) ?? from, minutes)
}

const rewritten = (batch: CalendarEvent, lines: Line[], rest: string) =>
  writing.change(batch.id, { summary: batchTitle(batch.summary, lines), description: withLines(lines, rest), ...span(msOf(batch.start), batchMinutes(lines)) }, thisOccurrence(batch))

const NO_LIST = { lines: [], rest: '' }

export const listOf = (read: CalendarEvent) => (keepsList(read) ? checklist(read.description) : NO_LIST)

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

const slotsOn = (day: string) => batchTimes().map((wall) => instantOn(day, wall))

async function addLine(calendar: string, day: string, line: Line, now: number) {
  const open = openBatch(calendar, day, now)
  if (open) {
    await rewritten(open.batch, [...open.lines, line], open.rest)
    return { id: open.batch.id }
  }
  const start = batchStart(slotsOn(day), now, midnight(nextDay(day)))
  return writing.create(calendar, { summary: batchTitle(t('Quick tasks'), [line]), description: withLines([line], ''), ...freeSpan(calendar, day, start, batchMinutes([line])) })
}

export async function plan({ title, day, minutes = QUICK_MINUTES, repeat, at }: { title: string; day: string; minutes?: number; repeat?: string; at?: string }, now = Date.now()) {
  const calendar = pickedCalendar()
  const wanted = at ? instantOn(day, at) : slotsOn(day)[0]
  if (joinsBatch({ minutes, repeat })) return addLine(calendar, day, { title, minutes, done: false }, at ? Math.max(now, wanted) : now)
  return writing.create(calendar, { summary: title, ...(repeat && { repeat }), ...freeSpan(calendar, day, repeat ? wanted : startOfSearch(wanted, now), minutes) })
}

export function todoOf(id: string) {
  const read = event(id)
  if (!read || read.calendar !== planCalendar() || !read.mine) throw refusal(404, t('That event is not in the plan calendar.'))
  return read
}

export async function tick(id: string, done: boolean, line?: number) {
  const read = todoOf(id)
  const { lines, rest } = listOf(read)
  if (line !== undefined && !lines[line]) throw refusal(404, t('That line is no longer in the batch.'))
  if (!lines.length) return writing.change(id, { summary: marked(read.summary, done) }, thisOccurrence(read))
  return rewritten(read, lines.map((each, at) => (line === undefined || at === line ? { ...each, done } : each)), rest)
}

export function streakOf(id: string, now = Date.now()) {
  const { calendar, uid } = todoOf(id)
  const today = dayIn(now, hereZone())
  const [todayStarts, todayEnds] = [midnight(today), midnight(nextDay(today))]
  const days = between(keptSpan(now).from, todayEnds, { hidden: true }).filter((o) => o.calendar === calendar && o.uid === uid)
  return streak(days.map((o) => ({ summary: o.summary, over: o.startMs < todayStarts })))
}
