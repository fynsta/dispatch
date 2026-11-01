import { listAccounts } from './accounts/accounts.js'
import { settings } from './settings.js'
import * as calendars from './calendar/calendars.js'
import { calendarColor, listColor } from './colors.js'
import { soundOf } from './notifications.js'
import * as log from './log.js'
import * as scheduler from './scheduler.js'
import * as tasks from './tasks/tasks.js'

/**
 * Events remind before they start, while the calendar is on, unless their reminders are turned off, whether mail notifies or not; what came due while Dispatch was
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
    const sound = soundOf(settings(), { reminder: true })
    try {
      if (calendarOn() && notifications.events !== false) {
        const due = [...calendars.due(since, now), ...snoozedReminders.filter((s) => s.at <= now).map((s) => s.occurrence)]
        snoozedReminders = snoozedReminders.filter((s) => s.at > now)
        // Each in its calendar's color, which its notification's icon is drawn in.
        const shown = due.length ? calendars.list() : []
        for (const o of due) onReminder?.({ ...o, color: calendarColor(shown.find((c) => c.id === o.calendar), listAccounts()) }, sound)
      }
    } catch (error) {
      log.warn('calendars: could not look for reminders', { error })
    }
    // Tasks remind at their time, and each morning, at nine unless set otherwise or turned off, say what is due today.
    if (!tasksOn()) return
    try {
      const due = tasks.due(since, now)
      const lists = due.length ? tasks.lists() : []
      for (const task of due) onTaskReminder?.({ ...task, color: listColor(lists.find((l) => l.id === task.list), listAccounts()) }, sound)
      const morning = notifications.tasksAt === undefined ? '09:00' : notifications.tasksAt
      if (morning && onTasksDue && tasks.morningDue(morning, new Date(now))) {
        const today = tasks.dueToday(new Date(now))
        if (today.length) onTasksDue(today, sound)
      }
    } catch (error) {
      log.warn('tasks: could not look for reminders', { error })
    }
  })
  return { snoozeReminder }
}
