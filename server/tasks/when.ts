// When tasks are due: reminder times, tasks due today and this morning, and the next occurrence of a repeating task.
import { DAY, day } from '../calendar/ical.ts'
import { parseRule, walls } from '../calendar/recur.ts'
import { t } from '../words.ts'
import { data } from './db.ts'
import { all } from './reading.ts'

export type Task = import('../api/tasks.js').Task

// --- Reminders

/** When to remind of a task: its reminder, else its due time if it has one; null otherwise. */
export const remindAt = (task: Pick<Task, 'remind' | 'due'>) => task.remind ?? (task.due && task.due.length > 10 ? task.due : null)

/** Tasks whose reminder time falls in (`since`, `until`] (ms): not done, in shown lists, steps counted as tasks. */
export function due(since: number, until: number) {
  return all(until).filter((t) => {
    const at = !t.done && remindAt(t) && Date.parse((remindAt(t) as string))
    return at && at > since && at <= until
  })
}

export const dayKey = (date: Date) => date.toLocaleDateString('sv')

/** Top-level tasks not done and due today or earlier (what the morning notification counts), sorted by due. */
export function dueToday(now = new Date()) {
  const today = dayKey(now)
  return (all(now.getTime()).filter((t) => !t.done && !t.parent && t.due && (t.due.length === 10 ? t.due : dayKey(new Date(t.due))) <= today) as (Task & { due: string })[]).sort((a, b) => a.due.localeCompare(b.due))
}

/**
 * Whether the morning notification is due now: once a day, at `at` (HH:MM) or later, then recorded as sent. If the Mac
 * was asleep or Dispatch closed at `at`, it is sent later that day.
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
 * Converts a day or instant to a local wall time expressed as a UTC timestamp, which is what recur.ts computes with;
 * fromWall converts back. When the instant still equals the wall time it was `typed` as (see TYPED in db.ts), that
 * wall time is returned.
 */
export function wallOf(due: string, typed?: string | null) {
  if (typed && due.length > 10 && new Date(typed).toISOString() === new Date(due).toISOString()) return Date.parse(`${typed}Z`)
  const at = due.length > 10 ? new Date(due) : new Date(`${due}T00:00:00`)
  return Date.UTC(at.getFullYear(), at.getMonth(), at.getDate(), at.getHours(), at.getMinutes(), at.getSeconds())
}

export function fromWall(wall: number, timed: boolean) {
  const utc = new Date(wall)
  const at = new Date(utc.getUTCFullYear(), utc.getUTCMonth(), utc.getUTCDate(), utc.getUTCHours(), utc.getUTCMinutes(), utc.getUTCSeconds())
  return timed ? at.toISOString() : at.toLocaleDateString('sv')
}

/** The wall time as stored in TYPED when it doesn't exist locally that day (a DST gap); otherwise undefined. */
export const typedOf = (wall: number) => (wallOf(fromWall(wall, true)) === wall ? undefined : new Date(wall).toISOString().slice(0, 19))

/**
 * Anchors a rule that repeats on the day of the month it starts on, so short months clamp instead of skipping: from the
 * 31st, the last day of each month; from the 29th or 30th, the last of the days up to it; from February 29th, the last
 * day of February. Other rules are returned unchanged. The next occurrence returns to the original day after February.
 */
export function anchored(rule: string, wall: number) {
  const parsed = parseRule(rule)
  const date = new Date(wall)
  const [dayOfMonth, month] = [date.getUTCDate(), date.getUTCMonth()]
  if (parsed.byDay.length || parsed.byMonthDay.length || parsed.bySetPos.length || dayOfMonth < 29) return rule
  const days = dayOfMonth === 31 ? 'BYMONTHDAY=-1' : `BYMONTHDAY=${Array.from({ length: dayOfMonth - 27 }, (_, i) => 28 + i).join(',')};BYSETPOS=-1`
  if (parsed.freq === 'MONTHLY' && !parsed.byMonth.length) return `${rule};${days}`
  if (parsed.freq === 'YEARLY' && month === 1 && dayOfMonth === 29) return `${rule}${parsed.byMonth.length ? '' : ';BYMONTH=2'};${days}`
  return rule
}

/**
 * The next occurrence of a repeating task due `due`: { due, repeat }. It advances by the rule until the day is today or
 * later, so a task completed late doesn't come back overdue. With a COUNT, `repeat` has the count reduced by the
 * occurrences skipped. Returns null when the rule has run out. Without a due day it starts from today. A time that
 * doesn't exist that day (a DST gap) is due an hour later, with `typed` set to the wall time the rule gave.
 */
export function nextRepeat(due: string | null, rule: string, now = new Date(), typed?: string | null) {
  const today = now.toLocaleDateString('sv')
  const timed = Boolean(due && due.length > 10)
  const start = wallOf(due ?? today, typed)
  const kept = anchored(rule, start)
  const parsed = parseRule(kept)
  // For a timed task, an UNTIL with a time ends the rule at that time (an instant when it ends in Z, else a wall time).
  // A date-only UNTIL, or any UNTIL on a day-only task, ends the rule after that day.
  const until = parsed.until?.slice(0, 8)
  const at = timed ? parsed.until?.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/) : null
  const limit = at && Date.UTC(+at[1], +at[2] - 1, +at[3], +at[4], +at[5], +at[6])
  const ends = (wall: number) => {
    if (!until) return false
    if (!at) return day(wall).replace(/-/g, '') > until
    return (at[7] ? Date.parse(fromWall(wall, true)) : wall) > (limit as number)
  }
  let seen = 0
  for (const wall of walls(parsed, start, Math.max(start, wallOf(today)) + 2000 * 366 * DAY, ends)) {
    if (seen++ === 0) continue
    const next = fromWall(wall, timed)
    if ((timed ? new Date(next).toLocaleDateString('sv') : next) < today) continue
    const skipped = timed && typedOf(wall)
    return { due: next, repeat: parsed.count == null ? kept : kept.replace(/COUNT=\d+/, `COUNT=${parsed.count - (seen - 1)}`), ...(skipped && { typed: skipped }) }
  }
  return null
}

/** The next due day of a repeating task (see nextRepeat); null when the rule has run out. */
export const nextDue = (due: string | null, rule: string, now = new Date()) => nextRepeat(due, rule, now)?.due ?? null

/**
 * The next occurrence of a repeating task: its fields, the next due, the reminder moved by the same number of days, and
 * `typed`, their wall times for TYPED. Null when the rule has run out.
 */
export function nextOf(done: Task, rule: string) {
  const typed = (data().prepare('SELECT due, remind FROM typed WHERE task = ?').get(done.id) as import('./db.ts').TypedRow | undefined)
  const next = nextRepeat(done.due, rule, new Date(), typed?.due)
  if (!next) return null
  const { due, repeat } = next
  // Counts days by wall clock, so an 8:00 reminder stays at 8:00 across DST changes and 02:30 returns to 02:30 after the skipped night.
  const dayOf = (at: string, kept: string | null | undefined) => Math.floor(wallOf(at, kept) / DAY)
  // Without a due day, the reminder's own day is the baseline and moves to the next due day.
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
