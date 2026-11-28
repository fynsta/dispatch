import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/platform.ts'
import { standIn } from '../../test/stand-in.ts'
import { noDetails } from '../contacts/details.ts'
import * as books from '../contacts/addressbooks.ts'
import * as contacts from '../contacts/saved.ts'
import { birthdaysByOwner, resourcesOf } from './birthdays.ts'
import { rowId } from '../syncing.ts'
import { BIRTHDAY_OF } from './events.ts'
import { calendarOf, text } from './ical.ts'
import { isBirthdays, occurrencesIn, shape } from './copy.ts'

vi.mock('../contacts/saved.ts', { spy: true })
vi.mock('../contacts/addressbooks.ts', { spy: true })

const born = (birthday: string | null) => ({ ...noDetails(), birthday })
const record = (place: { account: string } | { book: string }, name: string, addresses: string[], birthday: string | null) => ({ id: `${name} ${JSON.stringify(place)}`, place, name, addresses, labels: {}, organization: null, title: null, details: born(birthday), photo: false })

let records: ReturnType<typeof record>[]

beforeEach(() => {
  records = [
    record({ account: 'gmail' }, 'Anna Weber', ['anna@acme.example'], '1990-05-17'),
    record({ account: 'icloud' }, 'Anna Weber', ['anna@home.example', 'anna@acme.example'], '1990-05-17'),
    record({ account: 'gmail' }, 'Ben', ['ben@example.com'], null),
    record({ book: 'work-book' }, 'Leap', ['leap@example.com'], '--02-29'),
    record({ book: 'loose-book' }, 'Grandma', [], '1940-03-02'),
    record({ account: 'icloud' }, 'Anna Weber', [], '--05-17'),
  ]
  standIn(contacts, { savedRecords: async () => records })
  standIn(books, {
    addressBooks: () => [
      { id: 'work-book', kind: 'carddav', name: '', url: '', username: null, account: 'gmail', base: null, added: '' },
      { id: 'loose-book', kind: 'carddav', name: '', url: '', username: 'me', account: null, base: null, added: '' },
    ],
  })
})

afterEach(() => resetData())

const resourcesOfOwner = async (owner: string) => resourcesOf((await birthdaysByOwner()).get(owner) ?? [])

describe('the Birthdays calendars', () => {
  it('has birthdays for each account, and for address books outside accounts', async () => {
    const byOwner = await birthdaysByOwner()
    expect([...byOwner].map(([owner, theirs]) => [owner, theirs.map((b) => [b.name, b.birthday])])).toEqual([
      ['gmail', [['Anna Weber', '1990-05-17'], ['Leap', '--02-29']]],
      ['icloud', [['Anna Weber', '1990-05-17']]],
      ['birthdays', [['Grandma', '1940-03-02']]],
    ])
    expect(isBirthdays(rowId('gmail', 'birthdays'))).toBe(true)
    expect(isBirthdays(rowId('gmail', 'primary'))).toBe(false)
  })

  it('gives each person the same event in every account', async () => {
    const [gmail, icloud] = await Promise.all([resourcesOfOwner('gmail'), resourcesOfOwner('icloud')])
    expect(icloud.all.map((r) => r.href)).toEqual([gmail.all[0].href])
    expect(text(calendarOf(icloud.all[0].ics).events[0], BIRTHDAY_OF)).toBe('anna@acme.example')
  })

  it('is none while nobody’s birthday is known', async () => {
    records = []
    expect((await birthdaysByOwner()).size).toBe(0)
  })

  it('makes a day each year of each birthday', async () => {
    const { all, cursor } = await resourcesOfOwner('gmail')
    const from = new Date(2027, 0, 1).getTime()
    const to = new Date(2028, 0, 1).getTime()
    const days = all.flatMap((r) => occurrencesIn(r.ics, from, to)).map((o) => [o.summary, o.start, o.busy, o.alarms])
    expect(days).toEqual([
      ['Anna Weber', '2027-05-17', false, []],
      ['Leap', '2027-02-28', false, []],
    ])
    expect(shape({ calendar: rowId('gmail', 'birthdays'), ...occurrencesIn(all[0].ics, from, to)[0] }).kind).toBe('birthday')
    expect(shape({ calendar: rowId('gmail', 'primary'), ...occurrencesIn(all[0].ics, from, to)[0] }).kind).toBeUndefined()
    expect((await resourcesOfOwner('gmail')).cursor).toBe(cursor)
  })
})
