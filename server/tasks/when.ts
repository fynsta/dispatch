// When tasks are due: their reminders, what is due today and this morning, and the next time a repeating task comes.
import { DAY, day } from '../calendar/ical.ts'
import { parseRule, walls } from '../calendar/recur.ts'
import { t } from '../words.ts'
import { data } from './db.ts'
import { all } from './reading.ts'

export type Task = import('../api/tasks.js').Task

// --- Reminders

/**
 * When to remind of a task: its reminder, or the time it is due at; null for neither.
 */
export const remindAt = (task: Pick<Task, 'remind' | 'due'>) => task.remind ?? (task.due && task.due.length > 10 ? task.due : null)

/**
 * The tasks to remind of whose time came after `since` and by `until` (ms): not done, in the lists shown, a step's as its own.
 */
export function due(since: number, until: number) {
  return all(until).filter((t) => {
    const at = !t.done && remindAt(t) && Date.parse((remindAt(t) as string))
    return at && at > since && at <= until
  })
}

export const dayKey = (date: Date) => date.toLocaleDateString('sv')

/** The tasks due today or before and not done, but steps, as the morning's notification counts them, by when they are due. */
export function dueToday(now = new Date()) {
  const today = dayKey(now)
  return (all(now.getTime()).filter((t) => !t.done && !t.parent && t.due && (t.due.length === 10 ? t.due : dayKey(new Date(t.due))) <= today) as (Task & { due: string })[]).sort((a, b) => a.due.localeCompare(b.due))
}

/**
 * Whether the morning's notification is due now: once a day, at `at` (HH:MM) or later that day, which it then keeps as
 * told; a Mac that was asleep or a Dispatch that was closed tells it when it can, that same day.
 */
export function morningDue(at: unknown, now = new Date()) {
  const [hours, minutes] = String(at).split(':').map(Number)
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return false
  const time = new Date(now)
  time.setHours(hours, minutes, 0, 0)
  const today = dayKey(now)
  if (now < time || (data().prepare("SELECT value FROM meta WHERE key = 'morning'").get() as { value: string } | undefined)?.value === today) return false
  data().prepare("INSERT INTO meta (key, value) VALUES ('morning', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(today)
  return true
}

// --- Repeating

/**
 * A day or an instant, here on this Mac, as a wall time read as UTC, as recur.js works them out; and back. An instant
 * with the wall time it was `typed` as (see TYPED in db.js) is that wall time while it is still that instant.
 */
export function wallOf(due: string, typed?: string | null) {
  if (typed && due.length > 10 && new Date(typed).toISOString() === new Date(due).toISOString()) return Date.parse(`${typed}Z`)
  const at = due.length > 10 ? new Date(due) : new Date(`${due}T00:00:00`)
  return Date.UTC(at.getFullYear(), at.getMonth(), at.getDate(), at.getHours(), at.getMinutes(), at.getSeconds())
}

export function fromWall(wall: number, timed: boolean) {
  const w = new Date(wall)
  const at = new Date(w.getUTCFullYear(), w.getUTCMonth(), w.getUTCDate(), w.getUTCHours(), w.getUTCMinutes(), w.getUTCSeconds())
  return timed ? at.toISOString() : at.toLocaleDateString('sv')
}

/**
 * A wall time as it is kept in TYPED, where it isn't a time here that day; else undefined.
 */
export const typedOf = (wall: number) => (wallOf(fromWall(wall, true)) === wall ? undefined : new Date(wall).toISOString().slice(0, 19))

/**
 * A rule that repeats on the day of the month it starts on, kept there when a month is too short for it: from the 31st,
 * the last day of each month; from the 29th or 30th, the last of the days up to it; and from the 29th of February, the
 * last day of February. Otherwise as it was. The next of a task then comes back to its day after February has passed.
 */
export function anchored(rule: string, wall: number) {
  const parsed = parseRule(rule)
  const date = new Date(wall)
  const [d, month] = [date.getUTCDate(), date.getUTCMonth()]
  if (parsed.byDay.length || parsed.byMonthDay.length || parsed.bySetPos.length || d < 29) return rule
  const days = d === 31 ? 'BYMONTHDAY=-1' : `BYMONTHDAY=${Array.from({ length: d - 27 }, (_, i) => 28 + i).join(',')};BYSETPOS=-1`
  if (parsed.freq === 'MONTHLY' && !parsed.byMonth.length) return `${rule};${days}`
  if (parsed.freq === 'YEARLY' && month === 1 && d === 29) return `${rule}${parsed.byMonth.length ? '' : ';BYMONTH=2'};${days}`
  return rule
}

/**
 * The next of a repeating task due `due`: { due, repeat }, its next day by the rule, on again until it is today or
 * later, so that one done late doesn't come back overdue, with the rule it then repeats by, as many fewer times to go as
 * it was moved on when it has a COUNT. Null when the rule has run out. Without a due day, from today. A time that isn't
 * one that day is due an hour later, as the clocks go, with `typed` the time the rule gave, which `typed` takes again.
 */
export function nextRepeat(due: string | null, rule: string, now = new Date(), typed?: string | null) {
  const today = now.toLocaleDateString('sv')
  const timed = Boolean(due && due.length > 10)
  const start = wallOf(due ?? today, typed)
  const kept = anchored(rule, start)
  const parsed = parseRule(kept)
  // An UNTIL at a time ends the rule at that time, in UTC as an instant and else as a wall time, for a task due at a time; one
  // by its day, or for a task due on a day, ends it after that day.
  const until = parsed.until?.slice(0, 8)
  const at = timed ? parsed.until?.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/) : null
  const limit = at && Date.UTC(+at[1], +at[2] - 1, +at[3], +at[4], +at[5], +at[6])
  const ends = (wall: number) => {
    if (!until) return false
    if (!at) return day(wall).replace(/-/g, '') > until
    return (at[7] ? Date.parse(fromWall(wall, true)) : wall) > (limit as number)
  }
  let n = 0
  for (const wall of walls(parsed, start, Math.max(start, wallOf(today)) + 2000 * 366 * DAY, ends)) {
    if (n++ === 0) continue
    const next = fromWall(wall, timed)
    if ((timed ? new Date(next).toLocaleDateString('sv') : next) < today) continue
    const skipped = timed && typedOf(wall)
    return { due: next, repeat: parsed.count == null ? kept : kept.replace(/COUNT=\d+/, `COUNT=${parsed.count - (n - 1)}`), ...(skipped && { typed: skipped }) }
  }
  return null
}

/**
 * The day a repeating task is due next (see nextRepeat), or null when its rule has run out.
 */
export const nextDue = (due: string | null, rule: string, now = new Date()) => nextRepeat(due, rule, now)?.due ?? null

/**
 * The next of a repeating task: what it says, due next, its reminder moved on as far, and `typed`, their times as TYPED
 * keeps them; null when its rule has run out.
 */
export function nextOf(done: Task, rule: string) {
  const typed = (data().prepare('SELECT due, remind FROM typed WHERE task = ?').get(done.id) as import('./db.ts').TypedRow | undefined)
  const next = nextRepeat(done.due, rule, new Date(), typed?.due)
  if (!next) return null
  const { due, repeat } = next
  // Moved on as many days as it is due later, by the clock, so that one at 8:00 stays at 8:00 when the clocks change, and
  // one at 02:30 comes back to it after the night they skip it.
  const dayOf = (at: string, kept: string | null | undefined) => Math.floor(wallOf(at, kept) / DAY)
  // Without a due day, the reminder is the day it is made for, and moves to the day the next is due.
  const from = done.due ? dayOf(done.due, typed?.due) : done.remind ? dayOf(done.remind, typed?.remind) : 0
  const remind = done.remind ? wallOf(done.remind, typed?.remind) + (dayOf(due, next.typed) - from) * DAY : null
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
