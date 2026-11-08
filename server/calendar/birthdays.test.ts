import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/platform.ts'
import { noDetails } from '../contacts/details.ts'
import * as contacts from '../contacts/pictures.ts'
import { birthdays, calendars, changes } from './birthdays.ts'
import { BIRTHDAY_OF } from './events.ts'
import { calendarOf, text } from './ical.ts'
import { occurrencesIn, shape } from './copy.ts'

vi.mock('../contacts/pictures.ts', { spy: true })

const born = (birthday: string) => ({ ...noDetails(), birthday })

beforeEach(() => {
  // Anna is two contacts, saved in Google and in a CardDAV book; Ben has no birthday; Grandma no address.
  vi.mocked(contacts.savedContacts).mockResolvedValue(
    new Map([
      ['anna@acme.example', { name: 'Anna Weber', addresses: ['anna@home.example'], saved: true, details: born('1990-05-17') }],
      ['anna@home.example', { name: 'Anna Weber', addresses: ['anna@acme.example'], saved: true, details: born('1990-05-17') }],
      ['ben@example.com', { name: 'Ben', addresses: [], saved: true, details: noDetails() }],
      ['leap@example.com', { name: 'Leap', addresses: [], saved: true, details: born('--02-29') }],
    ]),
  )
  vi.mocked(contacts.unaddressed).mockResolvedValue([
    { name: 'Grandma', details: born('1940-03-02') },
    // The same Anna, in Outlook without her address.
    { name: 'Anna Weber', details: born('--05-17') },
  ])
})

afterEach(() => resetData())

describe('the Birthdays calendar', () => {
  it('has each person once, those without an address too', async () => {
    expect(await birthdays()).toEqual([
      { name: 'Anna Weber', birthday: '1990-05-17', address: 'anna@acme.example' },
      { name: 'Leap', birthday: '--02-29', address: 'leap@example.com' },
      { name: 'Grandma', birthday: '1940-03-02', address: null },
    ])
    expect(await calendars()).toEqual([{ remote: 'birthdays', name: 'Birthdays', color: null, writable: false }])
  })

  it('is none while nobody’s birthday is known', async () => {
    vi.mocked(contacts.savedContacts).mockResolvedValue(new Map())
    vi.mocked(contacts.unaddressed).mockResolvedValue([])
    expect(await calendars()).toEqual([])
  })

  it('makes a day each year of each birthday, the 29th of February on the 28th in other years, taking up no time', async () => {
    const { all, cursor } = await changes()
    const from = new Date(2027, 0, 1).getTime()
    const to = new Date(2028, 0, 1).getTime()
    const days = all.flatMap((r) => occurrencesIn(r.ics, from, to)).map((o) => [o.summary, o.start, o.busy, o.alarms])
    expect(days).toEqual([
      ['Anna Weber', '2027-05-17', false, []],
      ['Leap', '2027-02-28', false, []],
      ['Grandma', '2027-03-02', false, []],
    ])
    expect(text(calendarOf(all[0].ics).events[0], BIRTHDAY_OF)).toBe('anna@acme.example')
    expect(shape({ calendar: 'birthdays:abc', ...occurrencesIn(all[0].ics, from, to)[0] }).kind).toBe('birthday')
    expect(shape({ calendar: 'a1:abc', ...occurrencesIn(all[0].ics, from, to)[0] }).kind).toBeUndefined()
    // The same birthdays, the same cursor.
    expect((await changes()).cursor).toBe(cursor)
  })
})
