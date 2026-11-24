export const defaultReminders = (allDay: boolean): number[] => (allDay ? [] : [10])

export const MOST_REMINDERS = 5

export function keptBy(most: number | undefined, reminders: number[]) {
  const theirs = most == null ? reminders : reminders.filter((m) => m >= 0).sort((a, b) => a - b).slice(0, most)
  return { theirs, ours: reminders.filter((m) => !theirs.includes(m)) }
}
