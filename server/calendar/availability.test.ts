import { describe, expect, it } from 'vitest'
import { freeTimes, instantAt, isFree, withDefaults } from './availability.ts'
import { dayIn } from '../text/zones.ts'

// Wednesday 21 October 2026, 10:00 in Zurich (CEST, UTC+2).
const NOW = Date.parse('2026-10-21T08:00:00Z')
const ZURICH = { zone: 'Europe/Zurich', notice: 0, ahead: 7, lengths: [30, 60] }
const startsOn = (times, day, zone = 'Europe/Zurich') => times.filter((t) => dayIn(Date.parse(t.start), zone) === day).map((t) => wall(t.start, zone))
const wall = (iso, zone) => new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit' }).format(new Date(iso))

describe('withDefaults', () => {
  it('fills in what is left out and drops what makes no sense', () => {
    const s = withDefaults({ hours: { 1: [['10:00', '09:00'], ['09:00', '12:00'], ['x', '10:00']] }, lengths: [60, 30, 30, 2, 9999], perDay: 0, notice: -5 })
    expect(s.hours[1]).toEqual([['09:00', '12:00']])
    expect(s.hours[2]).toEqual([])
    expect(s.lengths).toEqual([30, 60])
    expect(s.perDay).toBeNull()
    expect(s.notice).toBe(240)
  })

  it('drops days off on a day no calendar has', () => {
    const s = withDefaults({ daysOff: [{ from: '2026-02-30' }, { from: '2026-03-01', to: '2026-13-01' }, { from: '2026-03-02' }] })
    expect(s.daysOff).toEqual([{ from: '2026-03-02', to: '2026-03-02' }])
  })
})

describe('instantAt', () => {
  it('finds a wall time in a zone', () => {
    expect(new Date(instantAt('2026-10-21', '09:00', 'Europe/Zurich')).toISOString()).toBe('2026-10-21T07:00:00.000Z')
    expect(new Date(instantAt('2026-10-26', '09:00', 'Europe/Zurich')).toISOString()).toBe('2026-10-26T08:00:00.000Z')
    expect(instantAt('2026-03-29', '02:30', 'Europe/Zurich')).toBeNull()
    // A wall time the clocks show twice is its first time, as in iCalendar.
    expect(new Date(instantAt('2026-10-25', '02:30', 'Europe/Zurich')).toISOString()).toBe('2026-10-25T00:30:00.000Z')
    expect(new Date(instantAt('2026-11-02', '09:00', 'America/New_York')).toISOString()).toBe('2026-11-02T14:00:00.000Z')
  })
})

describe('freeTimes', () => {
  it('offers the hours of each day from now on', () => {
    const times = freeTimes(ZURICH, { now: NOW, length: 60 })
    // Wednesday from now; Thursday and Friday whole; no weekend; Monday and Tuesday whole; then it stops.
    expect(startsOn(times, '2026-10-21')[0]).toBe('10:00')
    expect(startsOn(times, '2026-10-22')).toEqual(['09:00', '09:30', '10:00', '10:30', '11:00', '11:30', '12:00', '12:30', '13:00', '13:30', '14:00', '14:30', '15:00', '15:30', '16:00'])
    expect(startsOn(times, '2026-10-24')).toEqual([])
    expect(startsOn(times, '2026-10-25')).toEqual([])
    expect(startsOn(times, '2026-10-27').length).toBe(15)
    expect(startsOn(times, '2026-10-28')).toEqual([])
  })

  it('keeps the notice', () => {
    const times = freeTimes({ ...ZURICH, notice: 240 }, { now: NOW, length: 30 })
    expect(startsOn(times, '2026-10-21')[0]).toBe('14:00')
  })

  it('leaves out days off, single ones and ranges', () => {
    const times = freeTimes({ ...ZURICH, daysOff: [{ from: '2026-10-22' }, { from: '2026-10-26', to: '2026-10-27' }] }, { now: NOW, length: 60 })
    expect(startsOn(times, '2026-10-22')).toEqual([])
    expect(startsOn(times, '2026-10-23').length).toBe(15)
    expect(startsOn(times, '2026-10-26')).toEqual([])
    expect(startsOn(times, '2026-10-27')).toEqual([])
  })

  it('keeps busy times free, and a gap around them', () => {
    const busy = [{ start: '2026-10-22T08:00:00Z', end: '2026-10-22T09:00:00Z' }] // 10:00 to 11:00 in Zurich
    expect(startsOn(freeTimes(ZURICH, { now: NOW, length: 60, busy }), '2026-10-22')).toEqual(['09:00', '11:00', '11:30', '12:00', '12:30', '13:00', '13:30', '14:00', '14:30', '15:00', '15:30', '16:00'])
    expect(startsOn(freeTimes({ ...ZURICH, gap: 15 }, { now: NOW, length: 30, busy }), '2026-10-22').slice(0, 4)).toEqual(['09:00', '11:30', '12:00', '12:30'])
  })

  it('keeps a day an all-day event takes up', () => {
    const busy = [{ start: '2026-10-22', end: '2026-10-24', allDay: true }]
    const times = freeTimes(ZURICH, { now: NOW, length: 60, busy })
    expect(startsOn(times, '2026-10-22')).toEqual([])
    expect(startsOn(times, '2026-10-23')).toEqual([])
    expect(startsOn(times, '2026-10-26').length).toBe(15)
  })

  it('offers no more on a day than its limit allows', () => {
    const times = freeTimes({ ...ZURICH, perDay: 2 }, { now: NOW, length: 60, booked: ['2026-10-22T07:00:00Z', '2026-10-22T12:00:00Z', '2026-10-23T07:00:00Z'] })
    expect(startsOn(times, '2026-10-22')).toEqual([])
    expect(startsOn(times, '2026-10-23').length).toBe(15)
  })

  it('offers only the days a link for one message names', () => {
    const times = freeTimes(ZURICH, { now: NOW, length: 60, days: ['2026-10-23'] })
    expect(new Set(times.map((t) => dayIn(Date.parse(t.start), 'Europe/Zurich')))).toEqual(new Set(['2026-10-23']))
  })

  it('keeps the hours across the weeks the clocks change', () => {
    // Zurich goes back an hour on Sunday 25 October, New York on Sunday 1 November.
    const zurich = freeTimes({ ...ZURICH, ahead: 14 }, { now: NOW, length: 60 })
    expect(startsOn(zurich, '2026-10-23')[0]).toBe('09:00')
    expect(startsOn(zurich, '2026-10-26')[0]).toBe('09:00')
    expect(zurich.find((t) => t.start.startsWith('2026-10-26')).start).toBe('2026-10-26T08:00:00.000Z')
    const york = { zone: 'America/New_York', notice: 0, ahead: 14 }
    const times = freeTimes(york, { now: Date.parse('2026-10-26T12:00:00Z'), length: 30 })
    expect(times.find((t) => t.start.startsWith('2026-10-30')).start).toBe('2026-10-30T13:00:00.000Z')
    expect(times.find((t) => t.start.startsWith('2026-11-02')).start).toBe('2026-11-02T14:00:00.000Z')
    // In spring, the hour the clocks skip has no times, and those either side keep theirs.
    const night = { zone: 'Europe/Zurich', notice: 0, ahead: 3, hours: { 0: [['01:00', '04:00']] } }
    const spring = freeTimes(night, { now: Date.parse('2026-03-28T12:00:00Z'), length: 60 })
    expect(spring.map((t) => wall(t.start, 'Europe/Zurich'))).toEqual(['01:00', '01:30', '03:00'])
  })

  it('keeps hours that open or close at a skipped midnight', () => {
    // Havana goes forward at midnight, on Sunday 8 March: 00:00 is 01:00, so hours from 00:00 or to 24:00 still have their day.
    const midnight = { zone: 'America/Havana', notice: 0, ahead: 3, hours: { 0: [['00:00', '03:00']], 6: [['20:00', '24:00']] } }
    const times = freeTimes(midnight, { now: Date.parse('2026-03-07T12:00:00Z'), length: 60, step: 60 })
    expect(times.map((t) => wall(t.start, 'America/Havana'))).toEqual(['20:00', '21:00', '22:00', '23:00', '01:00', '02:00'])
  })
})

describe('isFree', () => {
  it('holds a booking to the same rules as the times shown', () => {
    const context = { now: NOW, busy: [{ start: '2026-10-22T08:00:00Z', end: '2026-10-22T09:00:00Z' }] }
    expect(isFree(ZURICH, '2026-10-22T07:00:00Z', 60, context)).toBe(true)
    expect(isFree(ZURICH, '2026-10-22T08:00:00Z', 60, context)).toBe(false) // busy
    expect(isFree(ZURICH, '2026-10-22T07:00:00Z', 45, context)).toBe(false) // a length not offered
    expect(isFree(ZURICH, '2026-10-22T07:10:00Z', 30, context)).toBe(false) // not a time offered
    expect(isFree(ZURICH, '2026-10-24T08:00:00Z', 60, context)).toBe(false) // Saturday
    expect(isFree(ZURICH, '2026-10-21T07:00:00Z', 60, context)).toBe(false) // past
    expect(isFree(ZURICH, '2026-11-20T08:00:00Z', 60, context)).toBe(false) // too far ahead
    expect(isFree(ZURICH, 'nonsense', 60, context)).toBe(false)
  })
})
