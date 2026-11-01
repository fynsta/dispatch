import { readData, writeData } from '../files.js'

// Calendars as the user keeps them: { subscriptions: [{ id, url, added }] that Dispatch follows itself, and for every
// calendar, by its ID in calendars.js: names: { [id]: name } and colors: { [id]: '#rrggbb' } set in Dispatch, hidden: [ids] }.
export const calendarChoices = () => ({ subscriptions: [], names: {}, colors: {}, hidden: [], ...readData('calendars.json', {}) })
export const saveCalendarChoices = (changes) => writeData('calendars.json', { ...calendarChoices(), ...changes })
