import { listAccounts } from './accounts/accounts.ts'
import { settings } from './settings.ts'
import * as calendars from './calendar/calendars.ts'
import { calendarColor, listColor } from './colors.ts'
import { soundOf } from './notifications.ts'
import * as log from './log.ts'
import * as scheduler from './scheduler.ts'
import * as tasks from './tasks/tasks.ts'

type Occurrence = import('./api/calendar.js').Occurrence
type Task = import('./api/tasks.js').Task
type Sound = ReturnType<typeof soundOf>

/**
 * Events remind before they start, while the calendar is on, unless their reminders are turned off, whether mail notifies or not; what came due while Dispatch was
 * closed is not told again. A reminder snoozed comes again five minutes on, while Dispatch runs. `onReminder`,
 * `onTaskReminder` and `onTasksDue` are the app's, as startServer says; `calendarOn` and `tasksOn` say what is shown.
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
