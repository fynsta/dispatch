/** The reminders, in minutes before the start, of an event without its own: ten minutes before a timed one, none for an all-day one. */
export const defaultReminders = (allDay: boolean): number[] => (allDay ? [] : [10])

export const MOST_REMINDERS = 5

/**
 * Splits reminders (minutes before the start) into those a calendar's provider stores (`theirs`: at most `most`, before
 * the start, the nearest first; every one when `most` is absent) and the rest, which Dispatch keeps and fires itself
 * (`ours`). For the server and the event editor alike.
 */
export function keptBy(most: number | undefined, reminders: number[]) {
  const theirs = most == null ? reminders : reminders.filter((m) => m >= 0).sort((a, b) => a - b).slice(0, most)
  return { theirs, ours: reminders.filter((m) => !theirs.includes(m)) }
}
