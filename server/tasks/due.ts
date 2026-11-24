import { DAY_MS, dayKey } from '../text/dates.ts'
import type { TaskList } from '../api/tasks.js'

export const DONE_SHOWN = 30 * DAY_MS

export const timed = (task: { due?: string | null }) => Boolean(task.due && task.due.length > 10)

export const dueDayKey = (due: string) => (timed({ due }) ? dayKey(new Date(due)) : due)

export const keptDue = (due: string, keepsTime: boolean) => (keepsTime ? due : dueDayKey(due))

type Kept = { due?: string | null; important?: boolean; remind?: string | null; repeat?: string | null }

export function asKept<F extends Kept>(fields: F, keeps: TaskList['keeps']): F {
  const kept = { ...fields }
  if (kept.due) kept.due = keptDue(kept.due, keeps.time)
  if (!keeps.important && kept.important) kept.important = false
  if (!keeps.reminder && kept.remind) kept.remind = null
  if (!keeps.repeat && kept.repeat) kept.repeat = null
  return kept
}

export const isDueBy = (task: { due: string | null; done: string | null; parent: string | null }, today: string) =>
  !task.done && !task.parent && task.due !== null && dueDayKey(task.due) <= today
