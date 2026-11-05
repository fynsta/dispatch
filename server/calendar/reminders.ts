/**
 * Splits reminders (minutes before the start) into those a calendar's provider stores (`theirs`: at most `most`, before
 * the start, the nearest first; every one when `most` is absent) and the rest, which Dispatch keeps and fires itself
 * (`ours`). For the server and the event editor alike.
 */
export function keptBy(most: number | undefined, reminders: number[]) {
  const theirs = most == null ? reminders : reminders.filter((m) => m >= 0).sort((a, b) => a - b).slice(0, most)
  return { theirs, ours: reminders.filter((m) => !theirs.includes(m)) }
}
