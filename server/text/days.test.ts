import { describe, expect, it } from 'vitest'
import { clock, dateFormat, dayText, fixedDay } from './days.ts'

const english = { locale: () => 'en-GB', t: (text: string) => text }
const auckland = { ...english, timeZone: 'Pacific/Auckland' }
const now = new Date('2026-10-22T12:00:00Z')
const late = new Date('2026-10-22T23:30:00Z')

it('makes a format once for the same locale and options', () => {
  expect(dateFormat('en-GB', { weekday: 'long', timeZone: undefined })).toBe(dateFormat('en-GB', { weekday: 'long' }))
  expect(dateFormat('en-GB', { weekday: 'long' })).not.toBe(dateFormat('de', { weekday: 'long' }))
})

describe('in a time zone', () => {
  it('counts days and tells the time there', () => {
    expect(dayText(late, now, english)).toBe('Tomorrow')
    expect(dayText(late, now, auckland)).toBe('Today')
    expect(fixedDay(late, now, auckland)).toBe('Fri 23 Oct')
    expect(clock(late, auckland)).toBe(clock(new Date('2026-10-22T10:30:00Z'), english))
  })
})
