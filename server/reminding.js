import { settings } from './accounts/accounts.js'
import * as calendars from './calendar/calendars.js'
import * as log from './log.js'
import * as scheduler from './scheduler.js'
import * as tasks from './tasks/tasks.js'

/**
 * Events remind before they start, while the calendar is on and notifications are, unless their reminders are turned off; what came due while Dispatch was
 * closed is not told again. A reminder snoozed comes again five minutes on, while Dispatch runs. `onReminder`,
 * `onTaskReminder` and `onTasksDue` are the app's, as startServer says; `calendarOn` and `tasksOn` say what is shown.
 * @returns {{ snoozeReminder: (occurrence: any, minutes?: number) => void }}
 */
export function startReminding({ onReminder, onTaskReminder, onTasksDue, calendarOn, tasksOn }) {
  let remindedTo = Date.now()
  let snoozedReminders = []
  const snoozeReminder = (occurrence, minutes = 5) => void snoozedReminders.push({ occurrence, at: Date.now() + minutes * 60_000 })
  scheduler.every(20_000, () => {
    const now = Date.now()
    const since = remindedTo
    remindedTo = now
    const notifications = settings().notifications ?? {}
    if (notifications.on === false) return
    const sound = notifications.sound !== false
    try {
      if (calendarOn() && notifications.events !== false) {
        for (const occurrence of calendars.due(since, now)) onReminder?.(occurrence, { sound })
        for (const { occurrence } of snoozedReminders.filter((s) => s.at <= now)) onReminder?.(occurrence, { sound })
        snoozedReminders = snoozedReminders.filter((s) => s.at > now)
      }
    } catch (error) {
      log.warn('calendars: could not look for reminders', { error })
    }
    // Tasks remind at their time, and each morning, at nine unless set otherwise or turned off, say what is due today.
    if (!tasksOn()) return
    try {
      for (const task of tasks.due(since, now)) onTaskReminder?.(task, { sound })
      const morning = notifications.tasksAt === undefined ? '09:00' : notifications.tasksAt
      if (morning && onTasksDue && tasks.morningDue(morning, new Date(now))) {
        const today = tasks.dueToday(new Date(now))
        if (today.length) onTasksDue(today, { sound })
      }
    } catch (error) {
      log.warn('tasks: could not look for reminders', { error })
    }
  })
  return { snoozeReminder }
}
