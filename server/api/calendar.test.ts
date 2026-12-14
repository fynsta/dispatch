import { describe, expect, it } from 'vitest'
import { CalendarEvent, Occurrence } from './calendar.ts'

const me = { address: 'me@example.com', name: 'Me', status: 'accepted', me: true }
const anna = { address: 'anna@example.com', name: 'Anna', status: 'needs-action' }
const event = (fields) => new CalendarEvent({ summary: 'Review', start: '2026-09-12T11:00:00Z', end: '2026-09-12T12:00:00Z', attendees: [], files: [], mine: true, ...fields })
const occurrence = (fields) => new Occurrence({ start: '2026-09-12T11:00:00Z', end: '2026-09-12T12:00:00Z', allDay: false, status: 'confirmed', answer: null, ...fields })

describe('an event', () => {
  it('counts everyone on the event but me as its guests', () => {
    expect(event({ attendees: [me] }).guests()).toEqual([])
    expect(event({ organizer: null, attendees: [me, anna] }).guests()).toEqual([anna])
  })

  it('drafts the guests of my own events only', () => {
    expect(event({ attendees: [me, anna] }).draft().guests).toEqual([anna])
    expect(event({ mine: false, attendees: [me, anna] }).draft().guests).toEqual([])
  })

  it('may be deleted by whoever made it, or once it is called off', () => {
    expect([event({ mine: true }), event({ mine: false, cancelled: true }), event({ mine: false, cancelled: false })].map((e) => e.mayDelete())).toEqual([true, true, false])
  })

  it('keeps its class when changed', () => {
    const changed = event({ description: 'Old' }).with({ description: 'New' })
    expect(changed).toBeInstanceOf(CalendarEvent)
    expect(changed.description).toBe('New')
  })
})

describe('a time', () => {
  const lunch = occurrence({ start: '2026-09-12T11:00:00Z', end: '2026-09-12T12:00:00Z' })

  it('overlaps what it is not just next to', () => {
    const [start, end] = [Date.parse('2026-09-12T11:00:00Z'), Date.parse('2026-09-12T12:00:00Z')]
    expect([lunch.overlaps(start - 3600_000, start), lunch.overlaps(start + 1, end), lunch.overlaps(end, end + 3600_000)]).toEqual([false, true, false])
  })

  it('takes up the instant of an event without length', () => {
    const at = '2026-09-12T11:00:00Z'
    expect(occurrence({ start: at, end: at }).overlaps(Date.parse(at), Date.parse(at) + 1)).toBe(true)
  })

  it('ends where it starts when it has no end', () => {
    expect(event({ end: null }).endMs).toBe(Date.parse('2026-09-12T11:00:00Z'))
  })

  it('is over once it has ended', () => {
    expect([lunch.isOver(Date.parse('2026-09-12T11:59:59Z')), lunch.isOver(Date.parse('2026-09-12T12:00:00Z'))]).toEqual([false, true])
  })

  it('orders by where it starts, whatever the offset', () => {
    const early = occurrence({ start: '2026-09-12T08:00:00Z' })
    const late = occurrence({ start: '2026-09-12T09:30:00+02:00' })
    expect([early, late].sort(Occurrence.byStart)).toEqual([late, early])
  })
})

describe('an occurrence', () => {
  it('is live unless called off or declined', () => {
    expect([occurrence({}), occurrence({ status: 'cancelled' }), occurrence({ answer: 'declined' })].map((o) => o.isLive)).toEqual([true, false, false])
  })

  it('tells a stay’s check-in from the stay', () => {
    expect([occurrence({ id: 'stay' }).key, occurrence({ id: 'stay', part: 'checkIn' }).key]).toEqual(['stay', 'stay checkIn'])
  })
})
