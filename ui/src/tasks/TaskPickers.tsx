import { Bell, CalendarDays } from 'lucide-react'
import { Choose, type Option } from '../components/Choose'
import { t, tn } from '../i18n'
import { on, read } from '../times'
import { dueDay, dueText, snoozes } from './tasks'
import { timed } from '../../../server/tasks/due.ts'
import type { Task } from '../../../server/api/tasks.js'
import { addDays, dayKey } from '../../../server/text/dates.ts'

/** Picker for a due date: today, tomorrow, the weekend, next week, none, or a typed day or time such as "fri 10:00". */
export function DuePicker({ tasks, onPick, onClose }: { tasks: Task[]; onPick: (due: string | null) => void; onClose: () => void }) {
  const now = new Date()
  return (
    <Choose
      icon={<CalendarDays size={16} />}
      label={t('When it is due')}
      placeholder={tasks.length > 1 ? tn(tasks.length, 'When is {n} task due? Or type “fri”, “3.11. 10:00”', 'When are {n} tasks due? Or type “fri”, “3.11. 10:00”') : t('When is “{title}” due? Or type “fri”, “3.11. 10:00”', { title: tasks[0].title })}
      options={[...snoozes(now), { label: t('No day'), due: null }].map((c) => timeOption(c.label, c.due, now))}
      read={(typed) => {
        const found = read(typed, now, { past: true })
        return found && timeOption('', found.timed ? found.at.toISOString() : dayKey(found.at), now)
      }}
      nothing={t('That is not a day: try “tomorrow”, “fri 10:00” or “3.11.”')}
      onPick={onPick}
      onClose={onClose}
    />
  )
}

/** A due or remind time to pick, with its full date and time as the hint, or as the label for a typed one. */
const timeOption = (label: string, value: string | null, now: Date): Option<string | null> => {
  const full = value ? dueText(value, now, { full: true }) : undefined
  return { label: label || full!, value, hint: full }
}

/** Picker for a reminder: at the due time (if timed), that day's morning, this evening, tomorrow morning, none, or a typed time such as "fri 9:00". */
export function RemindPicker({ task, onPick, onClose }: { task: Task; onPick: (remind: string | null) => void; onClose: () => void }) {
  const now = new Date()
  const at = (day: Date, hour: number) => on(day, 0, hour)
  const day = dueDay(task)
  const choices = [
    ...(timed(task) && Date.parse(task.due!) > now.getTime() ? [{ label: t('When it is due'), remind: task.due }] : []),
    ...(day && at(day, 9) > now ? [{ label: t('That morning'), remind: at(day, 9).toISOString() }] : []),
    ...(now.getHours() < 18 ? [{ label: t('This evening'), remind: at(now, 18).toISOString() }] : []),
    { label: t('Tomorrow morning'), remind: at(addDays(now, 1), 9).toISOString() },
    { label: t('No reminder'), remind: null },
  ]
  return (
    <Choose
      icon={<Bell size={16} />}
      label={t('When to remind')}
      placeholder={t('When to remind of “{title}”? Or type “fri 9:00”', { title: task.title })}
      options={choices.map((c) => timeOption(c.label, c.remind, now))}
      read={(typed) => {
        const found = read(typed, now)
        return found && timeOption('', (found.timed ? found.at : at(found.at, 9)).toISOString(), now)
      }}
      nothing={t('That is not a time: try “tomorrow 9:00” or “fri 18:00”.')}
      onPick={onPick}
      onClose={onClose}
    />
  )
}
