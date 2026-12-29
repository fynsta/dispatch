import { afterEach, describe, expect, it, vi } from 'vitest'
import { setLanguage } from './i18n'
import { clock, describe as describeTime, fixedDay, remindChoices, sendChoices, shortDate, snoozeChoices, spanText, spanWithinDay } from './times'
import { parse, parseEvent, parseTask } from './typedTimes'
import { setWeekStart } from './weekStart'
import { setMorning } from './morning'

const now = new Date(2026, 9, 21, 10, 15)
const at = (month: number, day: number, hour: number, minute = 0, year = 2026) => new Date(year, month - 1, day, hour, minute)
const read = (text: string) => parse(text, now)?.getTime() ?? null

afterEach(() => {
  vi.restoreAllMocks()
  setLanguage('en')
})

describe('parse', () => {
  it('reads times from now', () => {
    expect(read('in 2 hours')).toBe(at(10, 21, 12, 15).getTime())
    expect(read('3h')).toBe(at(10, 21, 13, 15).getTime())
    expect(read('an hour')).toBe(at(10, 21, 11, 15).getTime())
    expect(read('in 1.5 hours')).toBe(at(10, 21, 11, 45).getTime())
    expect(read('in 30 min')).toBe(at(10, 21, 10, 45).getTime())
    expect(read('2 days')).toBe(at(10, 23, 10, 15).getTime())
    expect(read('1 week')).toBe(at(10, 28, 10, 15).getTime())
  })

  it('keeps the time of day for whole days across the end of summer time', () => {
    expect(read('5 days')).toBe(at(10, 26, 10, 15).getTime())
    expect(read('in 1 week')).toBe(at(10, 28, 10, 15).getTime())
  })

  it('reads named days, in the morning unless a time is given', () => {
    expect(read('today 3pm')).toBe(at(10, 21, 15).getTime())
    expect(read('tomorrow')).toBe(at(10, 22, 8).getTime())
    expect(read('tmrw 9')).toBe(at(10, 22, 9).getTime())
    expect(read('tomorrow at 9')).toBe(at(10, 22, 9).getTime())
    expect(read('next week')).toBe(at(10, 26, 8).getTime())
    expect(read('weekend')).toBe(at(10, 24, 8).getTime())
    expect(read('this weekend')).toBe(at(10, 24, 8).getTime())
    expect(read('next month')).toBe(at(11, 21, 8).getTime())
  })

  it('reads the weekend on a weekend as the day it is', () => {
    expect(parse('weekend 10:00', at(10, 23, 9))?.getTime()).toBe(at(10, 24, 10).getTime())
    expect(parse('weekend 10:00', at(10, 24, 9))?.getTime()).toBe(at(10, 24, 10).getTime())
    expect(parse('this weekend 10:00', at(10, 25, 9))?.getTime()).toBe(at(10, 25, 10).getTime())
  })

  it('reads weekdays as the next one to come, today’s as next week’s', () => {
    expect(read('fri')).toBe(at(10, 23, 8).getTime())
    expect(read('friday 3pm')).toBe(at(10, 23, 15).getTime())
    expect(read('on fri at 3pm')).toBe(at(10, 23, 15).getTime())
    expect(read('on mon')).toBe(at(10, 26, 8).getTime())
    expect(read('next mon')).toBe(at(10, 26, 8).getTime())
    expect(read('wed')).toBe(at(10, 28, 8).getTime())
  })

  it('reads a time alone as the next time it comes round', () => {
    expect(read('15:30')).toBe(at(10, 21, 15, 30).getTime())
    expect(read('9:00')).toBe(at(10, 22, 9).getTime())
    expect(read('9am')).toBe(at(10, 22, 9).getTime())
    expect(read('at 11')).toBe(at(10, 21, 11).getTime())
  })

  it('reads 12 am as midnight and 12 pm as noon', () => {
    expect(read('12am')).toBe(at(10, 22, 0).getTime())
    expect(read('12pm')).toBe(at(10, 21, 12).getTime())
    expect(read('13pm')).toBeNull()
  })

  it('reads German dates, with or without a year and a time', () => {
    expect(read('3.11.')).toBe(at(11, 3, 8).getTime())
    expect(read('3.11. 9:00')).toBe(at(11, 3, 9).getTime())
    expect(read('3.11.27')).toBe(at(11, 3, 8, 0, 2027).getTime())
    expect(read('3.11.2027')).toBe(at(11, 3, 8, 0, 2027).getTime())
    expect(read('21.10. 15:00')).toBe(at(10, 21, 15).getTime())
  })

  it('takes a date without a year that has passed as next year’s', () => {
    expect(read('1.3.')).toBe(at(3, 1, 8, 0, 2027).getTime())
    expect(read('mar 1')).toBe(at(3, 1, 8, 0, 2027).getTime())
  })

  it('reads slashed dates month first only in American English', () => {
    expect(navigator.language).toBe('en-US')
    expect(read('11/3')).toBe(at(11, 3, 8).getTime())
    expect(read('15/12')).toBe(at(12, 15, 8).getTime())
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('de-DE')
    expect(read('11/3')).toBe(at(3, 11, 8, 0, 2027).getTime())
    expect(read('3/11/2026')).toBe(at(11, 3, 8).getTime())
    expect(read('2/13/2027')).toBe(at(2, 13, 8, 0, 2027).getTime())
  })

  it('reads dates with month names and ISO dates', () => {
    expect(read('nov 3')).toBe(at(11, 3, 8).getTime())
    expect(read('3rd nov')).toBe(at(11, 3, 8).getTime())
    expect(read('3 November')).toBe(at(11, 3, 8).getTime())
    expect(read('november 3 9am')).toBe(at(11, 3, 9).getTime())
    expect(read('nov 3 2027')).toBe(at(11, 3, 8, 0, 2027).getTime())
    expect(read('2026-11-03')).toBe(at(11, 3, 8).getTime())
  })

  it('reads times typed in German', () => {
    setLanguage('de')
    expect(read('in 2 stunden')).toBe(at(10, 21, 12, 15).getTime())
    expect(read('in 30 Minuten')).toBe(at(10, 21, 10, 45).getTime())
    expect(read('in einer Stunde')).toBe(at(10, 21, 11, 15).getTime())
    expect(read('in 3 Tagen')).toBe(at(10, 24, 10, 15).getTime())
    expect(read('2 Wochen')).toBe(at(11, 4, 10, 15).getTime())
    expect(read('heute 15 Uhr')).toBe(at(10, 21, 15).getTime())
    expect(read('heute Abend')).toBe(at(10, 21, 18).getTime())
    expect(read('morgen')).toBe(at(10, 22, 8).getTime())
    expect(read('morgen um 9')).toBe(at(10, 22, 9).getTime())
    expect(read('Morgen früh')).toBe(at(10, 22, 8).getTime())
    expect(read('morgen nachmittag')).toBe(at(10, 22, 13).getTime())
    expect(read('übermorgen')).toBe(at(10, 23, 8).getTime())
    expect(read('nächste Woche')).toBe(at(10, 26, 8).getTime())
    expect(read('am Wochenende')).toBe(at(10, 24, 8).getTime())
    expect(read('nächsten Monat')).toBe(at(11, 21, 8).getTime())
    expect(read('Freitag')).toBe(at(10, 23, 8).getTime())
    expect(read('Fr 15 Uhr')).toBe(at(10, 23, 15).getTime())
    expect(read('am Montag um 9:30')).toBe(at(10, 26, 9, 30).getTime())
    expect(read('nächsten Mittwoch')).toBe(at(10, 28, 8).getTime())
    expect(read('3. November')).toBe(at(11, 3, 8).getTime())
    expect(read('1. März')).toBe(at(3, 1, 8, 0, 2027).getTime())
    expect(read('am 3.11. um 9 Uhr')).toBe(at(11, 3, 9).getTime())
    expect(read('morgen Banane')).toBeNull()
  })

  it('reads parts of the day', () => {
    expect(read('tonight')).toBe(at(10, 21, 20).getTime())
    expect(read('this evening')).toBe(at(10, 21, 18).getTime())
    expect(read('tomorrow evening')).toBe(at(10, 22, 18).getTime())
    expect(read('fri morning')).toBe(at(10, 23, 8).getTime())
    expect(read('tomorrow afternoon')).toBe(at(10, 22, 13).getTime())
    expect(read('noon')).toBe(at(10, 21, 12).getTime())
    expect(read('in the morning')).toBe(at(10, 22, 8).getTime())
  })

  it('lets a time given win over the part of the day', () => {
    expect(read('tomorrow evening 7pm')).toBe(at(10, 22, 19).getTime())
  })

  it('ignores case, commas and extra spaces', () => {
    expect(read('  Fri,   3PM ')).toBe(at(10, 23, 15).getTime())
  })

  it('gives nothing for times past', () => {
    expect(read('today 9am')).toBeNull()
    expect(read('2026-10-01')).toBeNull()
    expect(read('21.10.')).toBeNull()
  })

  it('gives nothing for what is not a time', () => {
    expect(read('')).toBeNull()
    expect(read('banana')).toBeNull()
    expect(read('tomorrow banana')).toBeNull()
    expect(read('yesterday')).toBeNull()
    expect(read('10:75')).toBeNull()
    expect(read('25:00')).toBeNull()
    expect(read('32.10.')).toBeNull()
    expect(read('3.13.')).toBeNull()
  })

  it('gives nothing for days the month does not have', () => {
    expect(read('31.2.')).toBeNull()
    expect(read('31.4. 3pm')).toBeNull()
    expect(read('feb 30')).toBeNull()
    expect(read('2027-02-29')).toBeNull()
    expect(read('29.2.2028')).toBe(at(2, 29, 8, 0, 2028).getTime())
  })
})

describe('a month on, and the 29th of February', () => {
  it('next month is the last day of it where it has no such day', () => {
    const next = (from: Date) => snoozeChoices(from).find((c) => c.label === 'Next month')!.at.getTime()
    expect(next(new Date(2026, 0, 31, 10))).toBe(at(2, 28, 8).getTime())
    expect(next(new Date(2026, 7, 31, 10))).toBe(at(9, 30, 8).getTime())
    expect(next(new Date(2028, 0, 30, 10))).toBe(at(2, 29, 8, 0, 2028).getTime())
    expect(next(new Date(2026, 11, 31, 10))).toBe(at(1, 31, 8, 0, 2027).getTime())
    expect(parse('next month', new Date(2026, 0, 31, 10))?.getTime()).toBe(at(2, 28, 8).getTime())
    expect(parse('next month', now)?.getTime()).toBe(at(11, 21, 8).getTime())
  })

  it('a 29th of February without a year is the next one there is', () => {
    expect(parse('feb 29', new Date(2028, 2, 5, 10))?.getTime()).toBe(at(2, 29, 8, 0, 2032).getTime())
    expect(parse('29.2.', new Date(2026, 9, 21, 10))?.getTime()).toBe(at(2, 29, 8, 0, 2028).getTime())
    expect(parse('29 feb', new Date(2027, 11, 5, 10))?.getTime()).toBe(at(2, 29, 8, 0, 2028).getTime())
    expect(parse('feb 29 2028', now)?.getTime()).toBe(at(2, 29, 8, 0, 2028).getTime())
    expect(parse('29.2.2027', now)).toBeNull()
    expect(parse('31.2.', now)).toBeNull()
  })
})

describe('describe', () => {
  const time = clock

  it('says today and tomorrow by name', () => {
    expect(describeTime(at(10, 21, 15), now)).toBe(`Today, ${time(at(10, 21, 15))}`)
    expect(describeTime(at(10, 22, 8), now)).toBe(`Tomorrow, ${time(at(10, 22, 8))}`)
  })

  it('says the weekday within the week', () => {
    const friday = at(10, 23, 8)
    expect(describeTime(friday, now)).toBe(`${friday.toLocaleDateString(undefined, { weekday: 'long' })}, ${time(friday)}`)
    const monday = at(10, 26, 8)
    expect(describeTime(monday, now)).toBe(`${monday.toLocaleDateString(undefined, { weekday: 'long' })}, ${time(monday)}`)
  })

  it('gives the date from a week on', () => {
    const later = at(10, 28, 8)
    expect(describeTime(later, now)).toBe(`${later.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}, ${time(later)}`)
    expect(describeTime(later, now)).not.toContain('2026')
    const nextYear = at(1, 5, 8, 0, 2027)
    expect(describeTime(nextYear, now)).toContain('2027')
  })
})

describe('snoozeChoices', () => {
  const labels = (date: Date) => snoozeChoices(date).map((c) => c.label)

  it('offers everything on a weekday morning, at the right times', () => {
    expect(snoozeChoices(now).map((c) => [c.label, c.at.getTime()])).toEqual([
      ['Later today', at(10, 21, 13).getTime()],
      ['This evening', at(10, 21, 18).getTime()],
      ['Tomorrow', at(10, 22, 8).getTime()],
      ['This weekend', at(10, 24, 8).getTime()],
      ['Next week', at(10, 26, 8).getTime()],
      ['Next month', at(11, 21, 8).getTime()],
    ])
  })

  it('leaves out this evening from four o’clock', () => {
    expect(labels(at(10, 21, 15, 59))).toContain('This evening')
    expect(labels(at(10, 21, 16))).toEqual(['Later today', 'Tomorrow', 'This weekend', 'Next week', 'Next month'])
    expect(snoozeChoices(at(10, 21, 17))[0].at.getTime()).toBe(at(10, 21, 20).getTime())
  })

  it('leaves out later today once three hours on is after nine', () => {
    expect(labels(at(10, 21, 18, 59))).toContain('Later today')
    expect(labels(at(10, 21, 19, 30))).not.toContain('Later today')
    expect(labels(at(10, 21, 22, 30))).not.toContain('Later today')
  })

  it('offers the weekend from Monday to Thursday only', () => {
    expect(labels(at(10, 26, 9))).toContain('This weekend')
    expect(snoozeChoices(at(10, 26, 9)).find((c) => c.label === 'This weekend')?.at.getTime()).toBe(at(10, 31, 8).getTime())
    expect(labels(at(10, 22, 9))).toContain('This weekend')
    expect(labels(at(10, 23, 9))).not.toContain('This weekend')
    expect(labels(at(10, 24, 9))).not.toContain('This weekend')
    expect(labels(at(10, 25, 9))).not.toContain('This weekend')
  })

  it('takes next week to begin on the day weeks start on', () => {
    const nextWeek = (date: Date) => snoozeChoices(date).find((c) => c.label === 'Next week')?.at.getTime()
    expect(nextWeek(at(10, 25, 9))).toBe(at(10, 26, 8).getTime())
    expect(nextWeek(at(10, 26, 9))).toBe(at(11, 2, 8).getTime())
    setWeekStart(0)
    expect(nextWeek(at(10, 21, 9))).toBe(at(10, 25, 8).getTime())
    expect(remindChoices(at(10, 21, 9)).find((c) => c.label === 'Next week')?.at.getTime()).toBe(at(10, 25, 8).getTime())
    expect(parse('next week', at(10, 21, 9))?.getTime()).toBe(at(10, 25, 8).getTime())
    setWeekStart(1)
  })

  it('starts mornings at the hour Settings has', () => {
    setMorning(7)
    const times = (choices: { label: string; at: Date }[], label: string) => choices.find((c) => c.label === label)?.at.getTime()
    expect(times(snoozeChoices(now), 'Tomorrow')).toBe(at(10, 22, 7).getTime())
    expect(times(sendChoices(now), 'Monday morning')).toBe(at(10, 26, 7).getTime())
    expect(times(remindChoices(now), 'In 3 days')).toBe(at(10, 24, 7).getTime())
    expect(read('tomorrow')).toBe(at(10, 22, 7).getTime())
    setMorning(8)
  })
})

describe('sendChoices', () => {
  it('offers an hour on, tomorrow and Monday', () => {
    expect(sendChoices(now).map((c) => [c.label, c.at.getTime()])).toEqual([
      ['In an hour', at(10, 21, 11, 15).getTime()],
      ['Tomorrow morning', at(10, 22, 8).getTime()],
      ['Tomorrow afternoon', at(10, 22, 13).getTime()],
      ['Monday morning', at(10, 26, 8).getTime()],
    ])
  })

  it('leaves out Monday morning on a Sunday', () => {
    expect(sendChoices(at(10, 25, 10)).map((c) => c.label)).toEqual(['In an hour', 'Tomorrow morning', 'Tomorrow afternoon'])
  })
})

describe('parseEvent', () => {
  const event = (text: string) => {
    const e = parseEvent(text, now)
    return { ...e, start: e.start?.getTime() ?? null, end: e.end?.getTime() ?? null }
  }

  it('reads what, when, how long and where from one line', () => {
    expect(event('Lunch with Anna tomorrow 12:30 for 1h at Café Rosa')).toEqual({
      summary: 'Lunch with Anna',
      location: 'Café Rosa',
      start: at(10, 22, 12, 30).getTime(),
      end: at(10, 22, 13, 30).getTime(),
      allDay: false,
      repeat: null,
    })
  })

  it('lasts an hour without a length', () => {
    expect(event('Call Ben at 3pm')).toMatchObject({ summary: 'Call Ben', location: '', start: at(10, 21, 15).getTime(), end: at(10, 21, 16).getTime() })
    expect(event('Standup fri 9:30 for 15 min')).toMatchObject({ summary: 'Standup', start: at(10, 23, 9, 30).getTime(), end: at(10, 23, 9, 45).getTime() })
  })

  it('reads a two-digit hour with h as the time', () => {
    expect(event('Essen fri 19h')).toMatchObject({ summary: 'Essen', start: at(10, 23, 19).getTime() })
    expect(event('Workshop fri 2h')).toMatchObject({ summary: 'Workshop 2h', allDay: true })
  })

  it('reads a range as the start and the end', () => {
    expect(event('Workshop 3.11. 10:00–12:30 @Room 4')).toMatchObject({ summary: 'Workshop', location: 'Room 4', start: at(11, 3, 10).getTime(), end: at(11, 3, 12, 30).getTime() })
    expect(event('Party sat 10pm-1am')).toMatchObject({ start: at(10, 24, 22).getTime(), end: at(10, 25, 1).getTime() })
  })

  it('ends the next day where a range ends before it starts', () => {
    expect(event('Shift tomorrow 3pm-2pm')).toMatchObject({ summary: 'Shift', start: at(10, 22, 15).getTime(), end: at(10, 23, 14).getTime() })
  })

  it('is all day for a day alone, or as long as the days it lasts', () => {
    expect(event('Mum’s birthday nov 3')).toMatchObject({ summary: 'Mum’s birthday', allDay: true, start: at(11, 3, 0).getTime(), end: at(11, 4, 0).getTime() })
    expect(event('Conference in Lisbon next week for 3 days')).toMatchObject({ summary: 'Conference in Lisbon', allDay: true, start: at(10, 26, 0).getTime(), end: at(10, 29, 0).getTime() })
    expect(event('Team lunch 11:30 for half an hour')).toMatchObject({ summary: 'Team lunch', end: at(10, 21, 12, 0).getTime() })
    expect(event('Vacation 2027-01-04 for 2 weeks')).toMatchObject({ summary: 'Vacation', allDay: true, start: at(1, 4, 0, 0, 2027).getTime(), end: at(1, 18, 0, 0, 2027).getTime() })
    expect(event('Vacation 2027-01-04 for 2w')).toMatchObject({ summary: 'Vacation', end: at(1, 18, 0, 0, 2027).getTime() })
    expect(event('Offsite tomorrow all day')).toMatchObject({ summary: 'Offsite', allDay: true, start: at(10, 22, 0).getTime() })
  })

  it('lasts from the first to the last day of a range', () => {
    const days = (from: Date, to: Date) => ({ allDay: true, start: from.getTime(), end: to.getTime() })
    expect(event('Trip dec 30 - jan 2')).toMatchObject({ summary: 'Trip', ...days(at(12, 30, 0), at(1, 3, 0, 0, 2027)) })
    expect(event('Trip dec 30-jan 2')).toMatchObject({ summary: 'Trip', ...days(at(12, 30, 0), at(1, 3, 0, 0, 2027)) })
    expect(event('Offsite mon-wed')).toMatchObject({ summary: 'Offsite', ...days(at(10, 26, 0), at(10, 29, 0)) })
    expect(event('Fair fri to mon at Messe')).toMatchObject({ summary: 'Fair', location: 'Messe', ...days(at(10, 23, 0), at(10, 27, 0)) })
    expect(event('Urlaub 30.12.–2.1.')).toMatchObject({ summary: 'Urlaub', ...days(at(12, 30, 0), at(1, 3, 0, 0, 2027)) })
    expect(event('Check-in tomorrow')).toMatchObject({ summary: 'Check-in', ...days(at(10, 22, 0), at(10, 23, 0)) })
    expect(event('Release 2026-11-03')).toMatchObject({ summary: 'Release', ...days(at(11, 3, 0), at(11, 4, 0)) })
    setLanguage('de')
    expect(event('Messe Mo bis Mi')).toMatchObject({ summary: 'Messe', ...days(at(10, 26, 0), at(10, 29, 0)) })
  })

  it('reads an earlier time today as today, for an event already begun', () => {
    expect(event('Review today 9:00')).toMatchObject({ start: at(10, 21, 9).getTime() })
  })

  it('reads German lines when the app is in German', () => {
    expect(event('Abendessen morgen')).toMatchObject({ summary: 'Abendessen morgen', start: null })
    setLanguage('de')
    expect(event('Mittagessen mit Anna morgen 12:30 für 1 Std bei Café Rosa')).toEqual({
      summary: 'Mittagessen mit Anna',
      location: 'Café Rosa',
      start: at(10, 22, 12, 30).getTime(),
      end: at(10, 22, 13, 30).getTime(),
      allDay: false,
      repeat: null,
    })
    expect(event('Ben anrufen um 15 Uhr')).toMatchObject({ summary: 'Ben anrufen', start: at(10, 21, 15).getTime(), end: at(10, 21, 16).getTime() })
    expect(event('Standup am Freitag 9:30 für 15 Minuten')).toMatchObject({ summary: 'Standup', start: at(10, 23, 9, 30).getTime(), end: at(10, 23, 9, 45).getTime() })
    expect(event('Kaffee morgen 10 Uhr für eine halbe Stunde')).toMatchObject({ summary: 'Kaffee', end: at(10, 22, 10, 30).getTime() })
    expect(event('Workshop 3.11. von 10 bis 12:30 Uhr @Raum 4')).toMatchObject({ summary: 'Workshop', location: 'Raum 4', start: at(11, 3, 10).getTime(), end: at(11, 3, 12, 30).getTime() })
    expect(event('Planung Donnerstag von 9 bis 11')).toMatchObject({ summary: 'Planung', start: at(10, 22, 9).getTime(), end: at(10, 22, 11).getTime() })
    expect(event('Konferenz in Lissabon nächste Woche für 3 Tage')).toMatchObject({ summary: 'Konferenz in Lissabon', allDay: true, start: at(10, 26, 0).getTime(), end: at(10, 29, 0).getTime() })
    expect(event('Klausur morgen ganztägig')).toMatchObject({ summary: 'Klausur', allDay: true, start: at(10, 22, 0).getTime() })
    expect(event('Abendessen bei Rosa')).toEqual({ summary: 'Abendessen', location: 'Rosa', start: null, end: null, allDay: false, repeat: null })
  })

  it('reads "9 am" as a time, not as German "am"', () => {
    expect(event('Call Ben 9 am')).toMatchObject({ summary: 'Call Ben', start: at(10, 22, 9).getTime() })
  })

  it('has no start until the line gives a time', () => {
    expect(event('Dinner at Rosa')).toEqual({ summary: 'Dinner', location: 'Rosa', start: null, end: null, allDay: false, repeat: null })
  })

  it('repeats as “every” says', () => {
    expect(event('Yoga every monday 7am')).toMatchObject({ summary: 'Yoga', repeat: 'FREQ=WEEKLY', start: parseEvent('Yoga monday 7am', now).start!.getTime() })
    expect(event('Team lunch every 2 weeks fri 12:00')).toMatchObject({ summary: 'Team lunch', repeat: 'FREQ=WEEKLY;INTERVAL=2' })
    expect(event('Standup daily 9:30')).toMatchObject({ summary: 'Standup', repeat: 'FREQ=DAILY' })
    expect(event('Daily standup 9:30')).toMatchObject({ summary: 'Daily standup', repeat: null })
    setLanguage('de')
    expect(event('Laufen jeden Tag 7 Uhr')).toMatchObject({ summary: 'Laufen', repeat: 'FREQ=DAILY' })
  })

  it('repeats on each weekday named', () => {
    expect(event('Gym every tuesday and thursday 18:00')).toMatchObject({ summary: 'Gym', repeat: 'FREQ=WEEKLY;BYDAY=TU,TH', start: at(10, 22, 18).getTime() })
    expect(event('Gym every friday, monday and tuesday 9')).toMatchObject({ summary: 'Gym', repeat: 'FREQ=WEEKLY;BYDAY=MO,TU,FR', start: at(10, 23, 9).getTime() })
    expect(event('Standup every weekday 9:00')).toMatchObject({ summary: 'Standup', repeat: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', start: at(10, 22, 9).getTime() })
    expect(event('Standup every weekday 3.11. 9:00')).toMatchObject({ summary: 'Standup', repeat: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', start: at(11, 3, 9).getTime() })
    setLanguage('de')
    expect(event('Sport jeden Dienstag und Donnerstag 18 Uhr')).toMatchObject({ summary: 'Sport', repeat: 'FREQ=WEEKLY;BYDAY=TU,TH' })
    expect(event('Standup jeden Werktag 9:00')).toMatchObject({ summary: 'Standup', repeat: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR' })
  })

  it('keeps a leading “weekly” as the title and still reads “every”', () => {
    expect(event('Weekly thing every tuesday 12:00 for 30 min')).toMatchObject({ summary: 'Weekly thing', repeat: 'FREQ=WEEKLY', start: at(10, 27, 12).getTime(), end: at(10, 27, 12, 30).getTime() })
  })

  it('stops repeating on the day after “until”', () => {
    expect(event('Standup daily 9:30 until friday')).toMatchObject({ summary: 'Standup', repeat: 'FREQ=DAILY;UNTIL=20261023', start: at(10, 22, 9, 30).getTime() })
    expect(event('Yoga every monday until 18.12. at Studio')).toMatchObject({ summary: 'Yoga', location: 'Studio', repeat: 'FREQ=WEEKLY;UNTIL=20261218' })
    expect(event('Trip mon until friday every year')).toMatchObject({ summary: 'Trip', repeat: 'FREQ=YEARLY', start: at(10, 26, 0).getTime(), end: at(10, 31, 0).getTime() })
  })

  it('lasts an hour with a length of 0', () => {
    expect(event('Sync tomorrow 3pm for 0 min')).toMatchObject({ summary: 'Sync', start: at(10, 22, 15).getTime(), end: at(10, 22, 16).getTime() })
  })

  it('ends repeating on the day “until” means now, not from its start', () => {
    const monday = at(12, 28, 10)
    expect(parseEvent('Gym daily until tomorrow 9am', monday)).toMatchObject({ summary: 'Gym', start: at(12, 29, 9), repeat: 'FREQ=DAILY;UNTIL=20261229' })
    expect(parseTask('Gym every day until today', monday)).toMatchObject({ title: 'Gym', due: at(12, 28, 0), repeat: 'FREQ=DAILY;UNTIL=20261228' })
  })

  it('does not repeat where “until” comes before the first day', () => {
    const monday = at(12, 28, 10)
    expect(parseEvent('Report every friday until 30.12.', monday)).toMatchObject({ summary: 'Report', start: at(1, 1, 0, 0, 2027), repeat: null })
    expect(parseTask('Report every friday until 30.12.', monday)).toMatchObject({ title: 'Report', due: at(1, 1, 0, 0, 2027), repeat: null })
  })

  it('keeps a bare range of numbers in the title', () => {
    expect(event('Read chapters 3-5 tomorrow')).toMatchObject({ summary: 'Read chapters 3-5', allDay: true, start: at(10, 22, 0).getTime() })
  })

  it('does not take a number after a date for its year', () => {
    expect(event('Team 1.1. 2000 people')).toMatchObject({ summary: 'Team 2000 people', start: at(1, 1, 0, 0, 2027).getTime() })
  })

  it('reads a year typed after a space', () => {
    expect(event('Party 31.12. 2026 22:00-3:00')).toMatchObject({ summary: 'Party', start: at(12, 31, 22).getTime(), end: at(1, 1, 3, 0, 2027).getTime() })
  })
})

describe('two days in one line', () => {
  it('keeps a number like a date where the line has a day', () => {
    expect(parseEvent('Review at Room 4.12 tomorrow 2pm', now)).toMatchObject({ summary: 'Review', location: 'Room 4.12', start: at(10, 22, 14) })
    expect(parseEvent('Review at Room 4.12 at 2pm tomorrow', now)).toMatchObject({ location: 'Room 4.12', start: at(10, 22, 14) })
    expect(parseTask('Update to 3.11 tomorrow', now)).toMatchObject({ title: 'Update to 3.11', due: at(10, 22, 0) })
    expect(parseTask('Pay rent 3.11', now)).toMatchObject({ title: 'Pay rent', due: at(11, 3, 0) })
  })

  it('reads a weekday beside its own date or next week', () => {
    expect(read('fri 6.11. 10:00')).toBe(at(11, 6, 10).getTime())
    expect(read('friday next week')).toBe(at(10, 30, 8).getTime())
    expect(read('tomorrow 6.11.')).toBeNull()
    expect(read('mon 6.11.')).toBeNull()
  })
})

describe('a line with a day the month does not have', () => {
  const reads = (line: string) => {
    expect(parseEvent(line, now)).toEqual({ summary: line, location: '', start: null, end: null, allDay: false, repeat: null })
    expect(parseTask(line, now)).toEqual({ title: line, due: null, timed: false, important: false, repeat: null })
  }

  it('stays as typed', () => {
    for (const day of ['31 February', '31 February 2027', 'Feb 30', '31 April', '29 February 2027', '31.2.', '31.2', '31.2.2027', '29.2.2027', '32.1.', '31/2', '2027-02-30']) {
      reads(`Dinner ${day}`)
      reads(`Dinner ${day} 10:00 at Rosa`)
    }
    reads('Trip 1 February to 31 February')
    reads('Trip 1.2.-31.2.')
    reads('Yoga every monday until 31 February')
    reads('Dinner tomorrow or 31 February')
    setLanguage('de')
    reads('Essen 31. Februar um 10 Uhr')
  })

  it('is read where the number is no date', () => {
    const day = at(10, 22, 0)
    for (const title of ['Run 31.2 km', 'Split 50/50', 'Ship 2.0.10', 'Ship 1.0', 'Run 42.2 km', 'Party for 40 may be late', 'Sales March 90', 'Read 5.13.', 'Read 9/31 pages', 'Update to iOS 30.2.', 'Pay 30/2 split']) expect(parseTask(`${title} tomorrow`, now)).toMatchObject({ title, due: day })
    expect(parseTask('Release 31.4.10 friday', now)).toMatchObject({ title: 'Release 31.4.10', due: at(10, 23, 0) })
    expect(parseTask('Read 9/31 pages in 3 days', now)).toMatchObject({ title: 'Read 9/31 pages', due: at(10, 24, 0) })
    expect(parseTask('Chapter 2/30 tomorrow 5pm', now)).toMatchObject({ title: 'Chapter 2/30', due: at(10, 22, 17), timed: true })
    expect(parseEvent('Chapter 2/30 tomorrow 5pm', now)).toMatchObject({ summary: 'Chapter 2/30', start: at(10, 22, 17) })
    expect(parseEvent('Party 3 November 31 people', now)).toMatchObject({ summary: 'Party 31 people', start: at(11, 3, 0) })
    expect(parseEvent('Party 29 February', now)).toMatchObject({ summary: 'Party', start: at(2, 29, 0, 0, 2028) })
  })
})

describe('a long line', () => {
  it('is read as fast as it is typed', () => {
    const reading = vi.spyOn(String.prototype, 'match')
    parseTask(Array(200).fill('word').join(' '), now)
    expect(reading.mock.calls.length).toBeLessThan(60_000)
  })
})

describe('parseTask', () => {
  const task = (text: string) => {
    const t = parseTask(text, now)
    return { ...t, due: t.due?.getTime() ?? null }
  }

  it('reads what, when and importance from one line', () => {
    expect(task('Send Anna the signed contract friday 10:00 !')).toEqual({ title: 'Send Anna the signed contract', due: at(10, 23, 10).getTime(), timed: true, important: true, repeat: null })
  })

  it('takes a day alone as the day', () => {
    expect(task('!Book the table tomorrow')).toEqual({ title: 'Book the table', due: at(10, 22, 0).getTime(), timed: false, important: true, repeat: null })
  })

  it('has no day until the line gives one, and keeps a ! inside a word', () => {
    expect(task('Read Lea’s notes, finally!')).toEqual({ title: 'Read Lea’s notes, finally!', due: null, timed: false, important: false, repeat: null })
  })

  it('reads a day already gone, for a task overdue', () => {
    expect(task('Check the estimate yesterday')).toMatchObject({ title: 'Check the estimate', due: at(10, 20, 0).getTime() })
    expect(task('Check the estimate 19.10.')).toMatchObject({ title: 'Check the estimate', due: at(10, 19, 0).getTime() })
  })
})

describe('quick entry, ahead of now', () => {
  const saturday = new Date(2026, 9, 24, 10)
  const start = (text: string) => parseEvent(text, saturday).start?.getTime() ?? null
  const due = (text: string) => parseTask(text, saturday).due?.getTime() ?? null

  it('reads a time already past today as tomorrow’s', () => {
    expect(start('Call at 9')).toBe(at(10, 25, 9).getTime())
    expect(due('Call at 9')).toBe(at(10, 25, 9).getTime())
  })

  it('reads a date without a year that has passed as next year’s', () => {
    expect(start('Meeting May 5 at 10am')).toBe(at(5, 5, 10, 0, 2027).getTime())
    expect(start('Dentist Jan 10')).toBe(at(1, 10, 0, 0, 2027).getTime())
    expect(due('Taxes 31.3.')).toBe(at(3, 31, 0, 0, 2027).getTime())
  })

  it('keeps a day given, a year given or a date of the week gone by', () => {
    expect(start('Review today 9:00')).toBe(at(10, 24, 9).getTime())
    expect(start('Retro 2026-05-05 10:00')).toBe(at(5, 5, 10).getTime())
    expect(due('Check the estimate 19.10.')).toBe(at(10, 19, 0).getTime())
  })

  it('reads an hour from 1 to 7 alone as the afternoon’s', () => {
    expect(start('Call tomorrow at 5')).toBe(at(10, 25, 17).getTime())
    expect(due('Call Ben at 3')).toBe(at(10, 24, 15).getTime())
    expect(start('Run tomorrow 5am')).toBe(at(10, 25, 5).getTime())
    expect(start('Flight tomorrow 05:30')).toBe(at(10, 25, 5, 30).getTime())
    setLanguage('de')
    expect(start('Anruf morgen um 5')).toBe(at(10, 25, 17).getTime())
    expect(start('Flug morgen 5 Uhr')).toBe(at(10, 25, 5).getTime())
  })

  it('reads a time typed with minutes as the clock’s', () => {
    expect(start('Standup tomorrow 7:30')).toBe(at(10, 25, 7, 30).getTime())
    expect(start('Run tomorrow 6:00')).toBe(at(10, 25, 6).getTime())
    expect(due('Frühstück morgen 7:30')).toBe(at(10, 25, 7, 30).getTime())
  })

  it('ends a range on the first time after its start', () => {
    expect(parseEvent('Workshop tomorrow 9:00–5', saturday).end?.getTime()).toBe(at(10, 25, 17).getTime())
    setLanguage('de')
    expect(parseEvent('Planung morgen von 3 bis 5', saturday)).toMatchObject({ start: at(10, 25, 15), end: at(10, 25, 17) })
    expect(parseEvent('Party Sa von 22 bis 2', saturday).end?.getTime()).toBe(at(11, 1, 2).getTime())
  })

  it('leaves snooze and send later as they were', () => {
    expect(parse('tomorrow 5', saturday)?.getTime()).toBe(at(10, 25, 5).getTime())
    expect(parse('today 9:00', saturday)).toBeNull()
  })
})

describe('parseTask, repeating', () => {
  const task = (text: string) => {
    const t = parseTask(text, now)
    return { title: t.title, due: t.due?.getTime() ?? null, repeat: t.repeat }
  }

  it('reads how a task repeats, starting today without a day', () => {
    expect(task('Water the plants every week')).toEqual({ title: 'Water the plants', due: at(10, 21, 0).getTime(), repeat: 'FREQ=WEEKLY' })
    expect(task('Pay rent monthly 1.11.')).toEqual({ title: 'Pay rent', due: at(11, 1, 0).getTime(), repeat: 'FREQ=MONTHLY' })
    expect(task('Backups every 2 days')).toMatchObject({ title: 'Backups', repeat: 'FREQ=DAILY;INTERVAL=2' })
    expect(task('Review every other week')).toMatchObject({ title: 'Review', repeat: 'FREQ=WEEKLY;INTERVAL=2' })
  })

  it('reads “every monday” as weekly, first due on Monday', () => {
    expect(task('Team notes every monday')).toEqual({ title: 'Team notes', due: at(10, 26, 0).getTime(), repeat: 'FREQ=WEEKLY' })
  })

  it('repeats on each weekday named, until the day given', () => {
    expect(task('every monday and friday gym')).toEqual({ title: 'gym', due: at(10, 23, 0).getTime(), repeat: 'FREQ=WEEKLY;BYDAY=MO,FR' })
    expect(task('Standup every weekday 9:00')).toMatchObject({ title: 'Standup', repeat: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR' })
    expect(task('gym daily until friday')).toEqual({ title: 'gym', due: at(10, 21, 0).getTime(), repeat: 'FREQ=DAILY;UNTIL=20261023' })
    expect(task('every monday and buy milk')).toMatchObject({ title: 'and buy milk', repeat: 'FREQ=WEEKLY' })
  })

  it('leaves “every” that says no repeat in the title', () => {
    expect(task('Read every page')).toEqual({ title: 'Read every page', due: null, repeat: null })
  })
})

describe('parseTask, repeating, in German', () => {
  const task = (text: string) => {
    const t = parseTask(text, now)
    return { title: t.title, due: t.due?.getTime() ?? null, repeat: t.repeat }
  }

  it('reads how a task repeats in German too', () => {
    setLanguage('de')
    expect(task('Blumen gießen jede Woche')).toMatchObject({ title: 'Blumen gießen', repeat: 'FREQ=WEEKLY' })
    expect(task('Backup täglich')).toMatchObject({ title: 'Backup', repeat: 'FREQ=DAILY' })
    expect(task('Review alle 2 Wochen')).toMatchObject({ title: 'Review', repeat: 'FREQ=WEEKLY;INTERVAL=2' })
    expect(task('Teamnotizen jeden Montag')).toEqual({ title: 'Teamnotizen', due: at(10, 26, 0).getTime(), repeat: 'FREQ=WEEKLY' })
  })
})

describe('quick entry, words that only look like times', () => {
  it('takes a weekday only by a name it has', () => {
    expect(parseEvent('Wedding 3pm', now)).toMatchObject({ summary: 'Wedding', start: at(10, 21, 15) })
    expect(parseEvent('Sunrise hike 6am', now)).toMatchObject({ summary: 'Sunrise hike', start: at(10, 22, 6) })
    expect(parseEvent('Friends dinner 7pm', now)).toMatchObject({ summary: 'Friends dinner', start: at(10, 21, 19) })
    expect(parseTask('Call Friedrich tomorrow', now)).toMatchObject({ title: 'Call Friedrich', due: at(10, 22, 0) })
    expect(parseTask('Run tues', now).due).toEqual(at(10, 27, 0))
    expect(parseTask('Run thurs', now).due).toEqual(at(10, 22, 0))
    expect(parseTask('Run weds', now).due).toEqual(at(10, 28, 0))
    expect(parseTask('Run saturday', now).due).toEqual(at(10, 24, 0))
  })

  it('does not take “and” for “an d”', () => {
    expect(parseTask('Buy milk and eggs', now)).toMatchObject({ title: 'Buy milk and eggs', due: null })
  })

  it('takes a month only by a name it has', () => {
    expect(parseTask('Call Mark 5', now)).toMatchObject({ title: 'Call Mark 5', due: null })
    expect(parseTask('Email the Mayor 3', now)).toMatchObject({ title: 'Email the Mayor 3', due: null })
    expect(parseTask('Pay Junior 12', now)).toMatchObject({ title: 'Pay Junior 12', due: null })
    expect(parseTask('Maik 4 anrufen', now)).toMatchObject({ title: 'Maik 4 anrufen', due: null })
    expect(parseTask('Decide 3 options', now)).toMatchObject({ title: 'Decide 3 options', due: null })
    expect(parseTask('Pay rent 1 Sept.', now).due).toEqual(at(9, 1, 0, 0, 2027))
    expect(parseTask('Pay rent 1 September', now).due).toEqual(at(9, 1, 0, 0, 2027))
    expect(parseTask('Rent jan. 4', now).due).toEqual(at(1, 4, 0, 0, 2027))
    setLanguage('de')
    expect(parseTask('Miete 1. Mrz', now).due).toEqual(at(3, 1, 0, 0, 2027))
    expect(parseTask('Miete 1. März', now).due).toEqual(at(3, 1, 0, 0, 2027))
    expect(parseTask('Miete 1. Dez.', now).due).toEqual(at(12, 1, 0))
    expect(parseTask('Miete 1. Oktober 2027', now).due).toEqual(at(10, 1, 0, 0, 2027))
  })

  it('reads German weekday abbreviations in German', () => {
    expect(parseTask('Do laundry friday', now)).toMatchObject({ title: 'Do laundry', due: at(10, 23, 0) })
    expect(parseTask('So long friday', now)).toMatchObject({ title: 'So long', due: at(10, 23, 0) })
    setLanguage('de')
    expect(parseTask('Fr 15 Uhr', now).due).toEqual(at(10, 23, 15))
    expect(parseTask('Wäsche Do', now)).toMatchObject({ title: 'Wäsche', due: at(10, 22, 0) })
    expect(parseTask('Wäsche So', now)).toMatchObject({ title: 'Wäsche', due: at(10, 25, 0) })
  })

  it('takes a number in the title as an hour only where “at” says so', () => {
    expect(parseTask('Order 3 pizzas tomorrow', now)).toMatchObject({ title: 'Order 3 pizzas', due: at(10, 22, 0), timed: false })
    expect(parseTask('Read chapter 5', now)).toMatchObject({ title: 'Read chapter 5', due: null })
    expect(parseTask('Call Ben at 5', now)).toMatchObject({ title: 'Call Ben', due: at(10, 21, 17) })
    expect(parseEvent('Meeting 10-11:30', now)).toMatchObject({ summary: 'Meeting', start: at(10, 22, 10), end: at(10, 22, 11, 30) })
  })
})

describe('a part of the day with an hour', () => {
  afterEach(() => setLanguage('en'))

  it('puts an hour of the evening in the evening', () => {
    expect(parseTask('Call Anna tomorrow evening at 8', now)).toMatchObject({ title: 'Call Anna', due: at(10, 22, 20) })
    expect(parseTask('Call Anna tonight at 8', now).due).toEqual(at(10, 21, 20))
    expect(parseTask('Call Anna tonight at 8:30', now).due).toEqual(at(10, 21, 20, 30))
    expect(parseEvent('Dinner tomorrow evening at 8', now)).toMatchObject({ summary: 'Dinner', start: at(10, 22, 20) })
    expect(parseTask('Call Anna tonight at 8pm', now).due).toEqual(at(10, 21, 20))
    expect(parseTask('Call Anna this evening at 20:00', now).due).toEqual(at(10, 21, 20))
    expect(parseTask('Call Anna tomorrow morning at 9', now).due).toEqual(at(10, 22, 9))
    setLanguage('de')
    expect(parseTask('Anna anrufen heute abend um 8', now)).toMatchObject({ title: 'Anna anrufen', due: at(10, 21, 20) })
  })
})

describe('a day count with a time', () => {
  it('keeps the time said after "in 2 days"', () => {
    expect(parseTask('Do taxes in 2 days at 5pm', now)).toMatchObject({ title: 'Do taxes', due: at(10, 23, 17), timed: true })
    expect(parseTask('Do taxes in 2 days', now)).toMatchObject({ title: 'Do taxes', due: at(10, 23, 0), timed: false })
  })
})

describe('the words that lead to a time', () => {
  afterEach(() => setLanguage('en'))

  it('leaves "by", "due" and "until" out of the title', () => {
    expect(parseTask('Send report by friday', now)).toMatchObject({ title: 'Send report', due: at(10, 23, 0) })
    expect(parseTask('Send report by 5pm', now)).toMatchObject({ title: 'Send report', due: at(10, 21, 17) })
    expect(parseTask('Report due friday', now)).toMatchObject({ title: 'Report' })
    setLanguage('de')
    expect(parseTask('Bericht bis Freitag', now)).toMatchObject({ title: 'Bericht', due: at(10, 23, 0) })
  })
})

describe('shortDate', () => {
  afterEach(() => vi.useRealTimers())

  it('gives the clock today and the day otherwise', () => {
    vi.useFakeTimers({ now: new Date(2026, 9, 21, 15), toFake: ['Date'] })
    const today = new Date(2026, 9, 21, 9, 30)
    expect(shortDate(today.toISOString())).toBe(clock(today))
    expect(shortDate(new Date(2026, 9, 20, 9).toISOString())).toBe('Yesterday')
    const march = new Date(2026, 2, 5, 9)
    expect(shortDate(march.toISOString())).toBe(fixedDay(march))
    expect(shortDate(new Date(2025, 11, 31, 9).toISOString())).toContain('2025')
  })
})

describe('spanText', () => {
  afterEach(() => vi.useRealTimers())
  const nine = new Date(2026, 9, 22, 9, 30)
  const eleven = new Date(2026, 9, 22, 11)
  const timed = { start: nine.toISOString(), end: eleven.toISOString() }

  it('puts the hours of one day after the day', () => {
    vi.useFakeTimers({ now: new Date(2026, 9, 21, 15), toFake: ['Date'] })
    expect(spanText(timed)).toBe('Tomorrow, 9:30 – 11:00 AM')
    expect(spanWithinDay(timed)).toBe('9:30 – 11:00 AM')
    expect(spanWithinDay({ start: nine.toISOString(), end: new Date(2026, 9, 22, 13).toISOString() })).toBe('9:30 AM – 1:00 PM')
    expect(spanWithinDay({ start: nine.toISOString(), end: new Date(2026, 9, 23).toISOString() })).toBe(`${clock(nine)} – ${clock(new Date(2026, 9, 23))}`)
  })

  it('names only the last day of a span over several', () => {
    vi.useFakeTimers({ now: new Date(2026, 9, 21, 15), toFake: ['Date'] })
    const later = new Date(2026, 9, 23, 10)
    expect(spanWithinDay({ start: nine.toISOString(), end: later.toISOString() })).toBe(`${clock(nine)} – Friday, ${clock(later)}`)
  })

  it('counts an all-day event to the day before its end', () => {
    vi.useFakeTimers({ now: new Date(2026, 9, 21, 15), toFake: ['Date'] })
    expect(spanText({ start: '2026-10-22', end: '2026-10-23', allDay: true })).toBe('Tomorrow, all day')
    expect(spanWithinDay({ start: '2026-10-22', end: '2026-10-23', allDay: true })).toBe('All day')
    expect(spanText({ start: '2026-10-22', end: '2026-10-25', allDay: true })).toBe('Tomorrow – Saturday, all day')
    expect(spanWithinDay({ start: '2026-10-22', end: '2026-10-25', allDay: true })).toBe('All day, until Saturday')
  })

  it('names the year only for another year', () => {
    vi.useFakeTimers({ now: new Date(2026, 9, 21, 15), toFake: ['Date'] })
    expect(fixedDay(new Date(2026, 10, 24))).not.toContain('2026')
    expect(fixedDay(new Date(2027, 0, 4))).toContain('2027')
  })
})
