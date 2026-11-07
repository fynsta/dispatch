import { readData, writeData } from '../files.ts'
import { handOver } from '../link.ts'

// Calendar settings stored in calendars.json: subscriptions, plus per calendar ID (see calendars.ts) the name and color
// set in Dispatch and whether it is hidden. `reminders` are the ones Dispatch keeps itself (see reminders.ts `keptBy`),
// in minutes, by calendar and event UID.
export type Subscription = { id: string; url: string; added: string }

export type CalendarChoices = { subscriptions: Subscription[]; names: Record<string, string>; colors: Record<string, string>; hidden: string[]; reminders?: Record<string, Record<string, number[]>> }

export const calendarChoices = (): CalendarChoices => ({ subscriptions: [], names: {}, colors: {}, hidden: [], ...readData('calendars.json', {}) })
export const saveCalendarChoices = (changes: Partial<CalendarChoices>) => writeData('calendars.json', { ...calendarChoices(), ...changes })

// The linked Dispatch server follows the same calendars, so it works out the same free times for booking.
handOver('calendars', () => ({ choices: calendarChoices() }))
