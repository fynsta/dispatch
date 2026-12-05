import { expect, it } from 'vitest'
import { CalendarEvent } from './calendarEvent.ts'

const me = { address: 'me@example.com', name: 'Me', status: 'accepted', me: true }
const anna = { address: 'anna@example.com', name: 'Anna', status: 'needs-action' }
const event = (fields) => new CalendarEvent({ summary: 'Review', start: '2026-09-12T11:00:00Z', end: '2026-09-12T12:00:00Z', attendees: [], files: [], mine: true, ...fields })

it('counts everyone on the event but me as its guests', () => {
  expect(event({ attendees: [me] }).guests()).toEqual([])
  expect(event({ organizer: null, attendees: [me, anna] }).guests()).toEqual([anna])
})

it('drafts the guests of my own events only', () => {
  expect(event({ attendees: [me, anna] }).draft().guests).toEqual([anna])
  expect(event({ mine: false, attendees: [me, anna] }).draft().guests).toEqual([])
})
