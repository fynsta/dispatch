import { readData, writeData } from '../files.ts'

// Calendars as the user keeps them: { subscriptions: [{ id, url, added }] that Dispatch follows itself, and for every
// calendar, by its ID in calendars.js: names: { [id]: name } and colors: { [id]: '#rrggbb' } set in Dispatch, hidden: [ids] }.
// `reminders` are those Dispatch keeps of events itself, in minutes, by calendar and UID (see copy.js `keptBy`).
export type Subscription = { id: string; url: string; added: string }

export type CalendarChoices = { subscriptions: Subscription[]; names: Record<string, string>; colors: Record<string, string>; hidden: string[]; reminders?: Record<string, Record<string, number[]>> }

export const calendarChoices = (): CalendarChoices => ({ subscriptions: [], names: {}, colors: {}, hidden: [], ...readData('calendars.json', {}) })
export const saveCalendarChoices = (changes: Partial<CalendarChoices>) => writeData('calendars.json', { ...calendarChoices(), ...changes })
