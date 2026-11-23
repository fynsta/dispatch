// When a task counts as due: what the morning's notification tells of (when.ts) and the sidebar's and the rail's count of
// Today, in the window (ui/src/tasks/tasks.ts), count alike.
import { DAY_MS, dayKey } from '../text/dates.ts'
import type { TaskList } from '../api/tasks.js'

// Tasks done longer ago than this are kept but not listed.
export const DONE_SHOWN = 30 * DAY_MS

/** Whether a task is due at a time, rather than on a day. */
export const timed = (task: { due?: string | null }) => Boolean(task.due && task.due.length > 10)

/** The day a task is due on, here: its day, or the day of the time it is due at. */
export const dueDayKey = (due: string) => (timed({ due }) ? dayKey(new Date(due)) : due)

/** `due` as a list keeps it: a time cut to its day where the list keeps no times (Google's). */
export const keptDue = (due: string, keepsTime: boolean) => (keepsTime ? due : dueDayKey(due))

type Kept = { due?: string | null; important?: boolean; remind?: string | null; repeat?: string | null }

/** Task fields as a list that `keeps` these keeps them: a time cut to its day, and a star, a reminder or a repeat left out, where it keeps none. */
export function asKept<F extends Kept>(fields: F, keeps: TaskList['keeps']): F {
  const kept = { ...fields }
  if (kept.due) kept.due = keptDue(kept.due, keeps.time)
  if (!keeps.important && kept.important) kept.important = false
  if (!keeps.reminder && kept.remind) kept.remind = null
  if (!keeps.repeat && kept.repeat) kept.repeat = null
  return kept
}

/** Whether a task is open and due on `today` (a dayKey) or before. A step counts with its task, not alone. */
export const isDueBy = (task: { due: string | null; done: string | null; parent: string | null }, today: string) =>
  !task.done && !task.parent && task.due !== null && dueDayKey(task.due) <= today
