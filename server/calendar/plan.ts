import { clamp } from '../numbers.ts'
import { MINUTE_MS } from '../text/dates.ts'
import type { EventLine } from '../text/typedTimes.ts'
import type { Hours } from './availability.ts'

const DONE = '✓'

export const isDone = (summary: string) => summary.startsWith(DONE)

export const unmarked = (summary: string) => (isDone(summary) ? summary.slice(DONE.length).trimStart() : summary)

export const marked = (summary: string, done: boolean) => (done ? `${DONE} ${unmarked(summary)}` : unmarked(summary))

export const withMarkOf = (own: string, summary: string) => marked(summary, isDone(own))

const OPEN = '☐'
const TICKED = '☑'
export const QUICK_MINUTES = 5
export const LONGEST_TODO = 12 * 60
const BOXED = new RegExp(`^[-*+•]\\s+([${OPEN}${TICKED}])`, 'u')
const MINUTES = /^(\d{1,5})\s?m$/
const BEFORE_MINUTES = '·'
const LONGEST_LINE = 600
const COUNT = /\s·\s\d+$/

export type Line = { title: string; minutes: number; done: boolean }

export const joinsBatch = (todo: { minutes: number; repeat?: string | null }) => !todo.repeat && todo.minutes <= QUICK_MINUTES

export function streak(days: { summary: string; over: boolean }[]) {
  const counted = days.filter((day) => day.over || isDone(day.summary))
  return counted.length - 1 - counted.findLastIndex((day) => !isDone(day.summary))
}

function minutesSaid(said: string) {
  const at = said.lastIndexOf(BEFORE_MINUTES)
  const minutes = at > 0 && !said[at - 1].trim() && said[at + 1] === ' ' ? said.slice(at + 2).match(MINUTES) : null
  return minutes ? { title: said.slice(0, at).trimEnd(), minutes: clamp(Number(minutes[1]), 1, LONGEST_TODO) } : { title: said, minutes: QUICK_MINUTES }
}

function lineOf(written: string): Line | null {
  const text = written.trim()
  const boxed = text.length <= LONGEST_LINE ? text.match(BOXED) : null
  if (!boxed) return null
  const said = minutesSaid(text.slice(boxed[0].length).trimStart())
  return said.title ? { ...said, done: boxed[1] === TICKED } : null
}

export const keepsList = (event: { mine: boolean; guests(): unknown[] }) => event.mine && !event.guests().length

export function checklist(notes: string): { lines: Line[]; rest: string } {
  const written = notes.split('\n')
  const lines: Line[] = []
  let read = 0
  for (const each of written) {
    const line = lineOf(each)
    if (!line && each.trim()) break
    if (line) lines.push(line)
    read++
  }
  return { lines, rest: lines.length ? written.slice(read).join('\n').trim() : notes }
}

const lineText = ({ title, minutes, done }: Line) => `- ${done ? TICKED : OPEN} ${title}${minutes === QUICK_MINUTES ? '' : ` · ${minutes}m`}`

export const withLines = (lines: Line[], rest: string) => [lines.map(lineText).join('\n'), rest].filter(Boolean).join('\n\n')

const open = (lines: Line[]) => lines.filter((line) => !line.done)

export const batchMinutes = (lines: Line[]) => Math.max(1, Math.ceil(open(lines).reduce((sum, line) => sum + line.minutes, 0) / QUICK_MINUTES)) * QUICK_MINUTES

export function batchTitle(summary: string, lines: Line[]) {
  const name = unmarked(summary).replace(COUNT, '')
  const left = open(lines).length
  return left ? `${name} · ${left}` : marked(name, true)
}

export const BATCH_TIMES = ['09:00', '13:30']

export const MOVE_HOURS: Hours[] = [['08:00', '22:00']]

export const STARTS_EVERY = 15

const QUARTER = STARTS_EVERY * 60_000

const nextQuarter = (ms: number) => Math.ceil(ms / QUARTER) * QUARTER

export function batchStart(slots: number[], now: number, dayEnds: number) {
  const ahead = slots.find((slot) => slot >= now)
  return ahead ?? (now < dayEnds ? nextQuarter(now) : slots[0])
}

export type Taken = { start: number; end: number }

export function firstFree(taken: Taken[], from: number, until: number, length: number) {
  for (let start = from; start + length <= until; start += QUARTER) if (!taken.some((t) => t.start < start + length && t.end > start)) return start
  return from
}

export const startOfSearch = (slot: number, now: number) => Math.max(slot, nextQuarter(now))

export const isAppointment = (line: { repeat: string | null; timed: boolean; location: string }) => Boolean(line.location) || Boolean(line.repeat && line.timed)

export type Placed = { day: Date; from: Date | null; minutes: number; repeat: string | null; joinsBatch: boolean }

export function whatLineMakes<Calendar>(line: EventLine, { plan, other, flipped }: { plan?: Calendar; other?: Calendar; flipped: boolean }, now = new Date()) {
  const timed = Boolean(line.start) && !line.allDay
  const atClock = timed && !line.around
  const todo = Boolean(plan) && isAppointment({ ...line, timed: atClock }) === flipped
  const minutes = line.length ? Math.round(line.length / MINUTE_MS) : QUICK_MINUTES
  const isPlaced = todo && !line.location && minutes <= LONGEST_TODO && (line.repeat ? !atClock : !timed)
  const placed: Placed | null = isPlaced
    ? {
        day: (line.repeat && !line.dated ? null : line.start) ?? now,
        from: timed ? line.start : null,
        minutes,
        repeat: line.repeat,
        joinsBatch: joinsBatch({ minutes, repeat: line.repeat }),
      }
    : null
  const needs: 'name' | 'time' | null = !line.summary.trim() ? 'name' : !placed && !line.start ? 'time' : null
  return { todo, calendar: todo ? plan : (other ?? plan), placed, needs }
}
