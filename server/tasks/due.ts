// When a task counts as due: what the morning's notification tells of (when.ts) and the sidebar's and the rail's count of
// Today, in the window (ui/src/tasks/tasks.ts), count alike.
import { dayKey } from '../text/dates.ts'

/** The day a task is due on, here: its day, or the day of the time it is due at. */
const dueDayKey = (due: string) => (due.length === 10 ? due : dayKey(new Date(due)))

/** Whether a task is open and due on `today` (a dayKey) or before. A step counts with its task, not alone. */
export const isDueBy = (task: { due: string | null; done: string | null; parent: string | null }, today: string) =>
  !task.done && !task.parent && task.due !== null && dueDayKey(task.due) <= today
