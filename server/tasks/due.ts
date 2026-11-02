// When a task counts as due: what the morning's notification tells of (when.ts) and the sidebar's and the rail's count of
// Today, in the window (ui/src/tasks/tasks.ts), count alike.

/** A day here, as YYYY-MM-DD, as a task due on a day and an all-day event keep it. */
export const dayKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

/** The day a task is due on, here: its day, or the day of the time it is due at. */
export const dueDayKey = (due: string) => (due.length === 10 ? due : dayKey(new Date(due)))

/** Whether a task is open and due on `today` (a dayKey) or before. A step counts with its task, not alone. */
export const isDueBy = (task: { due: string | null; done: string | null; parent: string | null }, today: string) =>
  !task.done && !task.parent && task.due !== null && dueDayKey(task.due) <= today
