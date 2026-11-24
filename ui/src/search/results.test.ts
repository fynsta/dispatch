import { describe, expect, it } from 'vitest'
import { merged, ranked, type Other } from './results'
import type { Occurrence } from '../../../server/api/calendar.js'
import type { Task } from '../../../server/api/tasks.js'

const NOW = new Date('2026-11-24T12:00:00Z')
const event = (summary: string, start: string): Other => ({ kind: 'event', id: summary, event: { id: summary, summary, start, end: start, allDay: false } as Occurrence })
const task = (title: string, due: string | null, created = '2026-11-01T00:00:00Z'): Other => ({ kind: 'task', id: title, task: { id: title, title, due, created } as Task })
const titles = (others: Other[]) => others.map((o) => (o.kind === 'event' ? o.event.summary : o.kind === 'task' ? o.task.title : o.person.name))

describe('ranked', () => {
  it('puts title matches first, then the newest, with what is still to come counting as now', () => {
    const others = [event('Lunch', '2026-11-20T12:00:00Z'), task('Notes on the offsite budget', null, '2026-11-02T00:00:00Z'), event('Offsite planning', '2026-11-10T09:00:00Z'), event('Dinner', '2026-12-01T19:00:00Z')]
    expect(titles(ranked(others, 'offsite', 'best', NOW))).toEqual(['Offsite planning', 'Notes on the offsite budget', 'Dinner', 'Lunch'])
    expect(titles(ranked(others, 'offsite', 'newest', NOW))).toEqual(['Dinner', 'Lunch', 'Offsite planning', 'Notes on the offsite budget'])
    expect(titles(ranked(others, 'offsite', 'oldest', NOW))).toEqual(['Notes on the offsite budget', 'Offsite planning', 'Lunch', 'Dinner'])
  })
})

describe('merged', () => {
  it('slots each result in before the first conversation it ranks above, keeping the conversations’ order', () => {
    const threads = [{ subject: 'Offsite in May', date: '2026-11-23T10:00:00Z' }, { subject: 'Re: lunch', date: '2026-11-21T10:00:00Z' }, { subject: 'Hello', date: '2026-11-01T10:00:00Z' }]
    const others = [event('Offsite planning', '2026-11-22T09:00:00Z'), task('Call the bank', '2026-11-30')]
    const slots = merged(threads, ranked(others, 'offsite', 'best', NOW), 'offsite', 'best', NOW)
    expect(slots.map((slot) => slot.map((o) => o.id))).toEqual([[], ['Offsite planning', 'Call the bank'], [], []])
  })
})
