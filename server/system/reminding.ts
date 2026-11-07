import { listAccounts } from '../accounts/accounts.ts'
import { settings } from '../settings.ts'
import * as calendars from '../calendar/calendars.ts'
import { calendarColor, listColor } from '../colors.ts'
import { soundOf } from './notifications.ts'
import * as log from '../log.ts'
import * as scheduler from '../scheduler.ts'
import * as tasks from '../tasks/tasks.ts'
import type { Occurrence } from '../api/calendar.js'
import type { Task } from '../api/tasks.js'
import * as copy from '../calendar/copy.ts'
import * as when from '../tasks/when.ts'
import * as reading from '../tasks/reading.ts'

type Sound = ReturnType<typeof soundOf>

/**
 * Fires event and task reminders every 20 seconds, independent of whether mail notifies. Event reminders need the calendar
 * on and event notifications not disabled; reminders that came due while Dispatch was closed aren't fired later. A
 * snoozed reminder repeats after five minutes while Dispatch runs. `onReminder`, `onTaskReminder` and `onTasksDue` are
 * the app's callbacks (see startServer); `calendarOn` and `tasksOn` say which parts are enabled.
 */
export function startReminding({
  onReminder,
  onTaskReminder,
  onTasksDue,
  calendarOn,
  tasksOn,
}: {
  onReminder?: (occurrence: Occurrence & { color?: string | null }, sound: Sound) => void
  onTaskReminder?: (task: Task & { color?: string | null }, sound: Sound) => void
  onTasksDue?: (due: Task[], sound: Sound) => void
  calendarOn: () => boolean
  tasksOn: () => boolean
}): { snoozeReminder: (occurrence: Occurrence, minutes?: number) => void } {
  let remindedTo = Date.now()
  let snoozedReminders: { occurrence: Occurrence; at: number }[] = []
  const snoozeReminder = (occurrence: Occurrence, minutes = 5) => void snoozedReminders.push({ occurrence, at: Date.now() + minutes * 60_000 })
  scheduler.every(20_000, () => {
    const now = Date.now()
    const since = remindedTo
    remindedTo = now
    const notifications = settings().notifications ?? {}
    const sound = soundOf(settings(), { reminder: true })
    try {
      if (calendarOn() && notifications.events !== false) {
        const due = [...calendars.due(since, now), ...snoozedReminders.filter((snoozed) => snoozed.at <= now).map((snoozed) => snoozed.occurrence)]
        snoozedReminders = snoozedReminders.filter((snoozed) => snoozed.at > now)
        // Each carries its calendar's color, which the notification icon is drawn in.
        const shown = due.length ? copy.list() : []
        for (const occurrence of due) onReminder?.({ ...occurrence, color: calendarColor(shown.find((calendar) => calendar.id === occurrence.calendar), listAccounts()) }, sound)
      }
    } catch (error) {
      log.warn('calendars: could not look for reminders', { error })
    }
    // Tasks remind at their time; each morning (09:00 unless set otherwise or turned off) the tasks due today are announced.
    if (!tasksOn()) return
    try {
      const due = when.due(since, now)
      const lists = due.length ? reading.lists() : []
      for (const task of due) onTaskReminder?.({ ...task, color: listColor(lists.find((list) => list.id === task.list), listAccounts()) }, sound)
      const morning = notifications.tasksAt === undefined ? '09:00' : notifications.tasksAt
      if (morning && onTasksDue && when.morningDue(morning, new Date(now))) {
        const today = when.dueToday(new Date(now))
        if (today.length) onTasksDue(today, sound)
      }
    } catch (error) {
      log.warn('tasks: could not look for reminders', { error })
    }
  })
  return { snoozeReminder }
}

/** A task reminder's button: 'done' marks the task done, anything else moves its due day and reminder one day on. */
export async function answerTaskReminder(id: string, action: string) {
  const task = reading.task(id)
  if (!task) return
  // Advance by a calendar day, not 24 hours, so the clock time survives daylight saving changes.
  const nextDay = (at: string | number) => {
    const day = new Date(at)
    day.setDate(day.getDate() + 1)
    return day.toISOString()
  }
  const later = (at: string) => at && (at.length === 10 ? new Date(Date.parse(`${at}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10) : nextDay(at))
  const today = new Date().toLocaleDateString('sv')
  if (action === 'done') await tasks.change(id, { done: true })
  else await tasks.change(id, { due: !task.due || task.due.slice(0, 10) < today ? new Date(nextDay(Date.now())).toLocaleDateString('sv') : later(task.due), ...(task.remind && { remind: later(task.remind) }) })
}
