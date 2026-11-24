import { readData, writeData } from '../files.ts'
import { handOver } from '../link.ts'

export type Subscription = { id: string; url: string; added: string }

export type CalendarChoices = { subscriptions: Subscription[]; names: Record<string, string>; colors: Record<string, string>; hidden: string[]; reminders?: Record<string, Record<string, number[]>> }

export const calendarChoices = (): CalendarChoices => ({ subscriptions: [], names: {}, colors: {}, hidden: [], ...readData('calendars.json', {}) })
export const saveCalendarChoices = (changes: Partial<CalendarChoices>) => writeData('calendars.json', { ...calendarChoices(), ...changes })

handOver('calendars', () => ({ choices: calendarChoices() }))
