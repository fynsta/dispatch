import { describe, expect, it } from 'vitest'
import { parse, parseEvent, parseTask, repeatOf } from './typedTimes.ts'

const now = new Date(2026, 9, 21, 10, 15)
const at = (month, day, hour, minute = 0, year = 2026) => new Date(year, month - 1, day, hour, minute)
const english = { language: 'en', morning: 8, weekStart: 1, monthFirst: false }
const german = { ...english, language: 'de' }

describe('a typed time', () => {
  it('is read in the language given', () => {
    expect(parse('tomorrow', english, now)).toEqual(at(10, 22, 8))
    expect(parse('morgen', german, now)).toEqual(at(10, 22, 8))
    expect(parse('morgen', english, now)).toBeNull()
    expect(parseEvent('Lernen 2h morgen', german, now)).toMatchObject({ summary: 'Lernen', length: 2 * 60 * 60_000, start: at(10, 22, 0) })
    expect(parseTask('Miete jeden Monat', german, now)).toMatchObject({ title: 'Miete', repeat: 'FREQ=MONTHLY' })
    expect(repeatOf('alle 2 Wochen', german)).toBe('FREQ=WEEKLY;INTERVAL=2')
  })

  it('starts mornings at the hour given', () => {
    const early = { ...english, morning: 6 }
    for (const [typed, day] of [['tomorrow', at(10, 22, 6)], ['weekend', at(10, 24, 6)], ['next week', at(10, 26, 6)], ['next month', at(11, 21, 6)], ['24.12.', at(12, 24, 6)]] as const)
      expect(parse(typed, early, now)).toEqual(day)
  })

  it('starts next week on the weekday given', () => {
    expect(parse('next week', { ...english, weekStart: 0 }, now)).toEqual(at(10, 25, 8))
    expect(parse('next week', english, now)).toEqual(at(10, 26, 8))
  })

  it('reads the month first where it comes first', () => {
    expect(parse('5/6', { ...english, monthFirst: true }, now)).toEqual(at(5, 6, 8, 0, 2027))
    expect(parse('5/6', english, now)).toEqual(at(6, 5, 8, 0, 2027))
    expect(parse('5/6', { ...german, monthFirst: true }, now)).toEqual(at(6, 5, 8, 0, 2027))
  })
})
