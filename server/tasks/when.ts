import { localInstant } from '../calendar/ical.ts'
import { parseRule, untilOf, walls } from '../calendar/recur.ts'
import { clamped } from '../calendar/rrule.ts'
import { DAY_MS, day, dayKey, dayOf, minutesOfWall } from '../text/dates.ts'
import { t } from '../text/words.ts'
import { data, type TypedRow } from './db.ts'
import { dueDayKey, isDueBy, timed } from './due.ts'
import { all } from './reading.ts'
import type { Task } from '../api/tasks.js'

export const remindAt = (task: Pick<Task, 'remind' | 'due'>) => task.remind ?? (timed(task) ? task.due : null)

export function due(since: number, until: number) {
  return all(until).filter((t) => {
    const at = !t.done && remindAt(t) && Date.parse((remindAt(t) as string))
    return at && at > since && at <= until
  })
}

export function dueToday(now = new Date()) {
  const today = dayKey(now)
  return (all(now.getTime()).filter((t) => isDueBy(t, today)) as (Task & { due: string })[]).sort((a, b) => a.due.localeCompare(b.due))
}

export function morningDue(at: unknown, now = new Date()) {
  const minutes = minutesOfWall(String(at))
  if (!Number.isInteger(minutes)) return false
  const time = new Date(now)
  time.setHours(0, minutes, 0, 0)
  const today = dayKey(now)
  if (now < time || (data().prepare("SELECT value FROM meta WHERE key = 'morning'").get() as { value: string } | undefined)?.value === today) return false
  data().prepare("INSERT INTO meta (key, value) VALUES ('morning', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(today)
  return true
}

export function wallOf(due: string, typed?: string | null) {
  if (typed && timed({ due }) && new Date(typed).toISOString() === new Date(due).toISOString()) return Date.parse(`${typed}Z`)
  const at = timed({ due }) ? new Date(due) : dayOf(due)
  return Date.UTC(at.getFullYear(), at.getMonth(), at.getDate(), at.getHours(), at.getMinutes(), at.getSeconds())
}

export function fromWall(wall: number, timed: boolean) {
  const at = new Date(localInstant(wall))
  return timed ? at.toISOString() : dayKey(at)
}

export const typedOf = (wall: number) => (wallOf(fromWall(wall, true)) === wall ? undefined : new Date(wall).toISOString().slice(0, 19))

export function nextRepeat(due: string | null, rule: string, now = new Date(), typed?: string | null) {
  const today = dayKey(now)
  const atTime = timed({ due })
  const start = wallOf(due ?? today, typed)
  const kept = clamped(rule, day(start))
  const parsed = parseRule(kept)
  const ends = untilOf(parsed.until, { wall: start, allDay: !atTime, instant: localInstant })
  let seen = 0
  for (const wall of walls(parsed, start, Math.max(start, wallOf(today)) + 2000 * 366 * DAY_MS, ends)) {
    if (seen++ === 0) continue
    const next = fromWall(wall, atTime)
    if (dueDayKey(next) < today) continue
    const skipped = atTime && typedOf(wall)
    return { due: next, repeat: parsed.count == null ? kept : kept.replace(/COUNT=\d+/, `COUNT=${parsed.count - (seen - 1)}`), ...(skipped && { typed: skipped }) }
  }
  return null
}

export const nextDue = (due: string | null, rule: string, now = new Date()) => nextRepeat(due, rule, now)?.due ?? null

export function nextOf(done: Task, rule: string) {
  const typed = (data().prepare('SELECT due, remind FROM typed WHERE task = ?').get(done.id) as TypedRow | undefined)
  const next = nextRepeat(done.due, rule, new Date(), typed?.due)
  if (!next) return null
  const { due, repeat } = next
  const wallDay = (at: string, kept: string | null | undefined) => Math.floor(wallOf(at, kept) / DAY_MS)
  const from = done.due ? wallDay(done.due, typed?.due) : done.remind ? wallDay(done.remind, typed?.remind) : 0
  const remind = done.remind ? wallOf(done.remind, typed?.remind) + (wallDay(due, next.typed) - from) * DAY_MS : null
  return {
    title: done.title,
    notes: done.notes,
    important: done.important,
    due,
    repeat,
    remind: remind ? fromWall(remind, true) : null,
    typed: { due: next.typed ?? null, remind: (remind && typedOf(remind)) ?? null },
  }
}
