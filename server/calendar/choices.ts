import { readData, writeData } from '../files.ts'
import { handOver } from '../link.ts'
import { MINUTE_MS } from '../text/dates.ts'

export type Subscription = { id: string; url: string; added: string }

export type CalendarChoices = { subscriptions: Subscription[]; names: Record<string, string>; colors: Record<string, string>; hidden: string[]; reminders?: Record<string, Record<string, number[]>> }

export const calendarChoices = (): CalendarChoices => ({ subscriptions: [], names: {}, colors: {}, hidden: [], ...readData('calendars.json', {}) })
export const saveCalendarChoices = (changes: Partial<CalendarChoices>) => writeData('calendars.json', { ...calendarChoices(), ...changes })

export const ownReminders = (calendar: string, uid: string) => calendarChoices().reminders?.[calendar]?.[uid] ?? []

export function remindersOf(calendar: string, uid: string, alarms: number[] | null) {
  const ours = ownReminders(calendar, uid).map((minutes) => minutes * MINUTE_MS)
  return alarms || ours.length ? [...(alarms ?? []), ...ours] : null
}

export function keepReminders(calendar: string, uid: string, minutes: number[]) {
  const all = calendarChoices().reminders ?? {}
  const kept = { ...all[calendar] }
  if (minutes.length) kept[uid] = minutes
  else delete kept[uid]
  saveCalendarChoices({ reminders: { ...all, [calendar]: kept } })
}

handOver('calendars', () => ({ choices: calendarChoices() }))
