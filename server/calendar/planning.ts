import { settings } from '../settings.ts'
import { hereZone, msOf, nextDay } from '../text/dates.ts'
import { t } from '../text/words.ts'
import { refusal } from '../refusal.ts'
import { instantAt, isWall } from './availability.ts'
import { between, busyBetween } from './calendars.ts'
import { BATCH_TIMES, QUICK_MINUTES, batchMinutes, batchStart, batchTitle, checklist, firstFree, isDone, marked, startOfSearch, withLines, type Line } from './plan.ts'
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
  return plan ? occurrences.map((o) => (o.calendar === plan ? o.with({ todo: isDone(o.summary) ? 'done' : 'open' }) : o)) : occurrences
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

function openBatch(calendar: string, day: string, now: number) {
  for (const o of between(midnight(day), midnight(nextDay(day)), { hidden: true })) {
    if (o.calendar !== calendar || o.allDay || msOf(o.end) <= now) continue
    const batch = event(o.id)
    if (!batch) continue
    const { lines, rest } = checklist(batch.description)
    if (lines.length) return { batch, lines, rest }
  }
  return null
}

export async function plan({ title, day, minutes = QUICK_MINUTES }: { title: string; day: string; minutes?: number }, now = Date.now()) {
  const calendar = planCalendar()
  if (!calendar) throw refusal(409, t('Pick a plan calendar in Settings → Calendar first.'))
  const slots = batchTimes().map((wall) => instantAt(day, wall, hereZone(), { forward: true }) as number)
  if (minutes > QUICK_MINUTES) return writing.create(calendar, { summary: title, ...freeSpan(day, startOfSearch(slots[0], now), minutes) })
  const line = { title, minutes, done: false }
  const open = openBatch(calendar, day, now)
  if (open) {
    await rewritten(open.batch, [...open.lines, line], open.rest)
    return { id: open.batch.id }
  }
  const start = batchStart(slots, now, midnight(nextDay(day)))
  return writing.create(calendar, { summary: batchTitle(t('Quick tasks'), [line]), description: withLines([line], ''), ...freeSpan(day, start, batchMinutes([line])) })
}

export async function tick(id: string, done: boolean, line?: number) {
  const read = event(id)
  if (!read || read.calendar !== planCalendar()) throw refusal(404, t('That event is not in the plan calendar.'))
  const { lines, rest } = checklist(read.description)
  if (!lines.length) return writing.change(id, { summary: marked(read.summary, done) }, thisOccurrence(read))
  if (line !== undefined && !lines[line]) throw refusal(404, t('That line is no longer in the batch.'))
  return rewritten(read, lines.map((each, i) => (line === undefined || i === line ? { ...each, done } : each)), rest)
}
