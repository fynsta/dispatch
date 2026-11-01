import { describe, expect, it } from 'vitest'
import { birthdayFrom, birthdayOf, cleanDetails, detailsRefusal, nextBirthday, placeLines, turns } from './details.ts'

describe('birthdays', () => {
  it('reads them as vCard, Google and Outlook write them, a day no year has as none', () => {
    expect(birthdayOf('1990-05-17')).toBe('1990-05-17')
    expect(birthdayOf('19900517')).toBe('1990-05-17')
    expect(birthdayOf('--0517')).toBe('--05-17')
    expect(birthdayOf('--05-17')).toBe('--05-17')
    // The year Apple and Outlook write for one they don't know.
    expect(birthdayOf('1604-02-29')).toBe('--02-29')
    expect(birthdayOf('1990-05-17T11:59:00Z')).toBe('1990-05-17')
    expect(birthdayOf('1991-02-29')).toBeNull()
    expect(birthdayOf('--02-30')).toBeNull()
    expect(birthdayOf('circa 1800')).toBeNull()
    expect(birthdayFrom({ month: 2, day: 29 })).toBe('--02-29')
    expect(birthdayFrom({ year: 1990, month: 13, day: 1 })).toBeNull()
  })

  it('says how old someone turns, where the year is known', () => {
    expect(turns('1990-05-17', 2026)).toBe(36)
    expect(turns('--05-17', 2026)).toBeNull()
  })

  it('finds the next birthday, today’s too, the 29th of February on the 28th in other years', () => {
    const may = new Date(2026, 4, 17, 15, 30)
    expect(nextBirthday('1990-05-17', may)).toEqual({ date: new Date(2026, 4, 17), days: 0, turns: 36 })
    expect(nextBirthday('--05-16', may)).toEqual({ date: new Date(2027, 4, 16), days: 364, turns: null })
    expect(nextBirthday('2000-02-29', may)).toEqual({ date: new Date(2027, 1, 28), days: 287, turns: 27 })
  })
})

describe('details as typed', () => {
  it('drops what is blank, and gives a kind no provider has as other', () => {
    expect(cleanDetails({ phones: [{ kind: 'pager', value: ' 123 ' }, { kind: 'home', value: '' }], places: [{ kind: 'home', street: ' ' }], websites: ['a.example', 'a.example', ''], notes: ' \n' })).toEqual({
      phones: [{ kind: 'other', value: '123' }],
      places: [],
      birthday: null,
      websites: ['a.example'],
      notes: '',
    })
  })

  it('refuses a number without digits, a day that isn’t one and a website with spaces', () => {
    expect(detailsRefusal({ phones: [{ kind: 'home', value: 'call reception' }] })).toEqual({ text: '{number} isn’t a phone number.', values: { number: 'call reception' } })
    expect(detailsRefusal({ phones: [{ kind: 'home', value: '+49 (30) 123-4 ext. 5' }] })).toBeNull()
    expect(detailsRefusal({ birthday: '--02-30' })).toEqual({ text: 'That birthday isn’t a day of the year.' })
    expect(detailsRefusal({ websites: ['my site'] })).toEqual({ text: '{site} isn’t a web address.', values: { site: 'my site' } })
  })

  it('writes a postal address on an envelope’s lines', () => {
    expect(placeLines({ kind: 'home', street: 'Torstraße 1\nHof 2', city: 'Berlin', region: '', postalCode: '10119', country: 'Germany' })).toEqual(['Torstraße 1', 'Hof 2', '10119 Berlin', 'Germany'])
  })
})
