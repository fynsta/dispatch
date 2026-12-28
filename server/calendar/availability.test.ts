import { describe, expect, it } from 'vitest'
import { freeTimes, hoursFrom, hoursUntil, instantAt, isDayOff, isFree, withDefaults } from './availability.ts'
import { dayIn } from '../text/zones.ts'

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

  it('keeps that days off come back every year', () => {
    const christmas = { from: '2026-12-24', to: '2026-12-26', yearly: true }
    expect(withDefaults({ daysOff: [christmas] }).daysOff).toEqual([christmas])
  })

  it('hands on nothing of days off but the days and a true yearly', () => {
    const day = { from: '2026-12-24', to: '2026-12-24' }
    expect(withDefaults({ daysOff: [{ ...day, yearly: 'false', name: 'Christmas' }] }).daysOff).toEqual([day])
  })
})

describe('instantAt', () => {
  it('finds a wall time in a zone', () => {
    expect(new Date(instantAt('2026-10-21', '09:00', 'Europe/Zurich')).toISOString()).toBe('2026-10-21T07:00:00.000Z')
    expect(new Date(instantAt('2026-10-26', '09:00', 'Europe/Zurich')).toISOString()).toBe('2026-10-26T08:00:00.000Z')
    expect(instantAt('2026-03-29', '02:30', 'Europe/Zurich')).toBeNull()
    expect(new Date(instantAt('2026-10-25', '02:30', 'Europe/Zurich')).toISOString()).toBe('2026-10-25T00:30:00.000Z')
    expect(new Date(instantAt('2026-11-02', '09:00', 'America/New_York')).toISOString()).toBe('2026-11-02T14:00:00.000Z')
  })
})

describe('freeTimes', () => {
  it('offers the hours of each day from now on', () => {
    const times = freeTimes(ZURICH, { now: NOW, length: 60 })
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

  it('leaves out yearly days off set in an earlier year', () => {
    const times = freeTimes({ ...ZURICH, daysOff: [{ from: '2024-10-22', to: '2024-10-22', yearly: true }] }, { now: NOW, length: 60 })
    expect(startsOn(times, '2026-10-22')).toEqual([])
    expect(startsOn(times, '2026-10-23').length).toBe(15)
  })

  it('keeps busy times free, and a gap around them', () => {
    const busy = [{ start: '2026-10-22T08:00:00Z', end: '2026-10-22T09:00:00Z' }]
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
    const zurich = freeTimes({ ...ZURICH, ahead: 14 }, { now: NOW, length: 60 })
    expect(startsOn(zurich, '2026-10-23')[0]).toBe('09:00')
    expect(startsOn(zurich, '2026-10-26')[0]).toBe('09:00')
    expect(zurich.find((t) => t.start.startsWith('2026-10-26')).start).toBe('2026-10-26T08:00:00.000Z')
    const york = { zone: 'America/New_York', notice: 0, ahead: 14 }
    const times = freeTimes(york, { now: Date.parse('2026-10-26T12:00:00Z'), length: 30 })
    expect(times.find((t) => t.start.startsWith('2026-10-30')).start).toBe('2026-10-30T13:00:00.000Z')
    expect(times.find((t) => t.start.startsWith('2026-11-02')).start).toBe('2026-11-02T14:00:00.000Z')
    const night = { zone: 'Europe/Zurich', notice: 0, ahead: 3, hours: { 0: [['01:00', '04:00']] } }
    const spring = freeTimes(night, { now: Date.parse('2026-03-28T12:00:00Z'), length: 60 })
    expect(spring.map((t) => wall(t.start, 'Europe/Zurich'))).toEqual(['01:00', '01:30', '03:00'])
  })

  it('keeps hours that open or close at a skipped midnight', () => {
    const midnight = { zone: 'America/Havana', notice: 0, ahead: 3, hours: { 0: [['00:00', '03:00']], 6: [['20:00', '24:00']] } }
    const times = freeTimes(midnight, { now: Date.parse('2026-03-07T12:00:00Z'), length: 60, step: 60 })
    expect(times.map((t) => wall(t.start, 'America/Havana'))).toEqual(['20:00', '21:00', '22:00', '23:00', '01:00', '02:00'])
  })
})

describe('isFree', () => {
  it('holds a booking to the same rules as the times shown', () => {
    const context = { now: NOW, busy: [{ start: '2026-10-22T08:00:00Z', end: '2026-10-22T09:00:00Z' }] }
    expect(isFree(ZURICH, '2026-10-22T07:00:00Z', 60, context)).toBe(true)
    expect(isFree(ZURICH, '2026-10-22T08:00:00Z', 60, context)).toBe(false)
    expect(isFree(ZURICH, '2026-10-22T07:00:00Z', 45, context)).toBe(false)
    expect(isFree(ZURICH, '2026-10-22T07:10:00Z', 30, context)).toBe(false)
    expect(isFree(ZURICH, '2026-10-24T08:00:00Z', 60, context)).toBe(false)
    expect(isFree(ZURICH, '2026-10-21T07:00:00Z', 60, context)).toBe(false)
    expect(isFree(ZURICH, '2026-11-20T08:00:00Z', 60, context)).toBe(false)
    expect(isFree(ZURICH, 'nonsense', 60, context)).toBe(false)
  })
})

describe('a pair of hours', () => {
  it('keeps its end when the start picked lies before it', () => {
    expect(hoursFrom('09:30', ['08:00', '22:00'])).toEqual(['09:30', '22:00'])
    expect(hoursUntil('20:30', ['08:00', '22:00'])).toEqual(['08:00', '20:30'])
  })

  it('goes on to the end of the day when the start picked lies at or after its end', () => {
    expect(hoursFrom('22:00', ['08:00', '22:00'])).toEqual(['22:00', '23:45'])
    expect(hoursFrom('22:30', ['08:00', '22:00'])).toEqual(['22:30', '23:45'])
  })

  it('begins with the day when the end picked lies at or before its start', () => {
    expect(hoursUntil('08:00', ['08:00', '22:00'])).toEqual(['00:00', '08:00'])
    expect(hoursUntil('07:00', ['08:00', '22:00'])).toEqual(['00:00', '07:00'])
  })

  it('always leaves some time, whatever is picked', () => {
    expect(hoursFrom('23:45', ['08:00', '22:00'])).toEqual(['23:30', '23:45'])
    expect(hoursFrom('23:50', ['08:00', '22:00'])).toEqual(['23:30', '23:45'])
    expect(hoursUntil('00:00', ['08:00', '22:00'])).toEqual(['00:00', '00:15'])
  })
})

describe('a day off', () => {
  it('is any day from the first to the last of a range', () => {
    const christmas = [{ from: '2026-12-24', to: '2026-12-26' }]
    expect(['2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27'].map((day) => isDayOff(christmas, day))).toEqual([false, true, true, true, false])
  })

  const offAmong = (days, range) => days.filter((day) => isDayOff([range], day))

  it('is off in its own year alone unless it is yearly', () => {
    expect(offAmong(['2025-12-25', '2026-12-25', '2027-12-25'], { from: '2026-12-24', to: '2026-12-26' })).toEqual(['2026-12-25'])
  })

  it('is off on the same days of every year when it is yearly', () => {
    const days = ['2025-12-23', '2025-12-24', '2025-12-26', '2025-12-27', '2031-12-23', '2031-12-24', '2031-12-26', '2031-12-27']
    expect(offAmong(days, { from: '2026-12-24', to: '2026-12-26', yearly: true })).toEqual(['2025-12-24', '2025-12-26', '2031-12-24', '2031-12-26'])
  })

  it('wraps when it is yearly and set across New Year', () => {
    const days = ['2029-01-02', '2029-01-03', '2029-07-01', '2029-12-23', '2029-12-24', '2029-12-31']
    expect(offAmong(days, { from: '2026-12-24', to: '2027-01-02', yearly: true })).toEqual(['2029-01-02', '2029-12-24', '2029-12-31'])
  })

  it.each([
    ['2026-03-01', '2027-03-10'],
    ['2026-03-01', '2027-03-01'],
    ['2026-12-31', '2028-01-01'],
    ['2026-03-01', '2029-02-01'],
  ])('is every day when it is yearly and lasts a year or more, from %s to %s', (from, to) => {
    const days = ['2029-01-01', '2029-02-15', '2029-06-15', '2029-12-31']
    expect(offAmong(days, { from, to, yearly: true })).toEqual(days)
  })

  it.each([
    ['2027-01-05', '2026-12-24'],
    ['2026-12-26', '2026-12-24'],
  ])('is no day when its last day comes before its first, from %s to %s', (from, to) => {
    const days = ['2026-12-24', '2026-12-25', '2026-12-26', '2027-01-05', '2027-06-15']
    expect(offAmong(days, { from, to })).toEqual([])
    expect(offAmong(days, { from, to, yearly: true })).toEqual([])
  })

  it('is February 29 in leap years alone', () => {
    expect(offAmong(['2027-02-28', '2027-03-01', '2028-02-28', '2028-02-29', '2028-03-01'], { from: '2024-02-29', to: '2024-02-29', yearly: true })).toEqual(['2028-02-29'])
  })
})
