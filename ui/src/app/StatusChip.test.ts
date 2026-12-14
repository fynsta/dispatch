import { describe, expect, it } from 'vitest'
import { nextEvent } from './StatusChip'
import { Occurrence } from '../../../server/api/calendar.ts'

const NOW = new Date('2026-11-24T10:00:00Z')
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000).toISOString()
const event = (summary: string, from: number, to: number, more: Partial<Occurrence> = {}) =>
  new Occurrence({ id: summary, calendar: 'c', uid: summary, start: at(from), end: at(to), allDay: false, summary, location: '', status: 'confirmed', busy: true, answer: null, repeats: false, mine: true, reschedulable: true, color: null, ...more })

describe('nextEvent', () => {
  it('picks what is on now, or else what starts within half an hour', () => {
    expect(nextEvent([event('Later', 20, 50), event('Now', -10, 15)], NOW)?.summary).toBe('Now')
    expect(nextEvent([event('Later', 20, 50), event('Soon', 5, 50)], NOW)?.summary).toBe('Soon')
    expect(nextEvent([event('Too far', 31, 60)], NOW)).toBeNull()
    expect(nextEvent([event('Over', -30, 0)], NOW)).toBeNull()
  })

  it('leaves out all-day, declined and cancelled events', () => {
    expect(nextEvent([event('Birthday', -60, 600, { allDay: true }), event('Visit', -1500, 3600), event('No', 5, 30, { answer: 'declined' }), event('Off', 5, 30, { status: 'cancelled' })], NOW)).toBeNull()
  })
})
