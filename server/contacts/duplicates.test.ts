import { describe, expect, it } from 'vitest'
import { noDetails } from './details.ts'
import { duplicateGroups, gains, mergedOf, phoneKey } from './duplicates.ts'
import type { ContactRecord } from './duplicates.ts'

const contact = (id: string, fields: Partial<ContactRecord> & { phones?: string[] } = {}): ContactRecord => {
  const { phones = [], details, ...rest } = fields
  return {
    id,
    place: { account: 'a', contact: id },
    name: '',
    addresses: [],
    organization: null,
    title: null,
    photo: false,
    details: { ...noDetails(), phones: phones.map((value) => ({ kind: 'mobile', value })), ...details },
    ...rest,
  }
}
const ids = (groups: ContactRecord[][]) => groups.map((g) => g.map((r) => r.id).sort())

describe('finding duplicates', () => {
  it('holds contacts that share an address to be one person, as together.ts does', () => {
    const groups = duplicateGroups([contact('1', { name: 'Anna Weber', addresses: ['anna@acme.example'] }), contact('2', { name: 'A. W.', addresses: ['ANNA@acme.example'.toLowerCase(), 'a@home.example'] }), contact('3', { name: 'Ben', addresses: ['ben@acme.example'] })])
    expect(ids(groups)).toEqual([['1', '2']])
  })

  it('leaves out addresses nobody reads, or the user’s own', () => {
    const groups = duplicateGroups([contact('1', { name: 'Shop', addresses: ['noreply@shop.example'] }), contact('2', { name: 'Bank', addresses: ['noreply@shop.example'] })], (a) => a.startsWith('noreply'))
    expect(groups).toEqual([])
  })

  it('holds the same full name to be one person, in any order or case, unless they work at different organisations', () => {
    const groups = duplicateGroups([
      contact('1', { name: 'Anna Weber', organization: 'Studio Weber' }),
      contact('2', { name: 'Weber, Anna', organization: 'Studio Weber GmbH' }),
      contact('3', { name: 'ANNA WÉBER' }),
      contact('4', { name: 'Jonas Becker', organization: 'Northwind' }),
      contact('5', { name: 'Jonas Becker', organization: 'Contoso' }),
      contact('6', { name: 'Anna' }),
      contact('7', { name: 'Anna' }),
    ])
    expect(ids(groups)).toEqual([['1', '2', '3']])
  })

  it('holds a shared number to be one person, but not one number of two people', () => {
    const groups = duplicateGroups([
      contact('1', { name: 'Anna Weber', phones: ['+49 170 2345678'] }),
      contact('2', { name: 'Anna Maria Weber', phones: ['0170 2345678'] }),
      contact('3', { name: 'Reception', phones: ['+49 30 9876543'] }),
      contact('4', { name: 'Jonas Becker', phones: ['030 9876543'] }),
      contact('5', { phones: ['+49 30 9876543'] }),
      contact('6', { name: 'Ben Fischer', phones: ['112'] }),
      contact('7', { name: 'Clara Fischer', phones: ['112'] }),
    ])
    expect(ids(groups)).toEqual([['1', '2'], ['3', '5']])
  })

  it('puts the fullest contact first', () => {
    const [group] = duplicateGroups([contact('thin', { name: 'Anna Weber' }), contact('full', { name: 'Anna Weber', addresses: ['anna@acme.example'], phones: ['+49 170 2345678'] })])
    expect(group.map((r) => r.id)).toEqual(['full', 'thin'])
  })

  it('compares numbers by their last nine digits, and not short ones', () => {
    expect(phoneKey('+49 (170) 234-5678')).toBe(phoneKey('0170 2345678'))
    expect(phoneKey('112')).toBeNull()
  })
})

describe('merging', () => {
  const kept = contact('1', {
    name: 'Anna',
    addresses: ['anna@acme.example'],
    organization: 'Studio Weber',
    phones: ['+49 170 2345678'],
    details: { birthday: '--11-04', websites: ['https://studio-weber.example/'], notes: 'Prefers calls' },
  })
  const other = contact('2', {
    name: 'Anna Weber',
    addresses: ['anna@acme.example', 'anna@home.example'],
    organization: 'Contoso',
    title: 'Designer',
    photo: true,
    phones: ['0170 2345678', '+49 30 1234567'],
    details: {
      birthday: '1990-11-04',
      websites: ['studio-weber.example'],
      notes: 'Prefers calls in the morning',
      places: [{ kind: 'work', street: 'Torstraße 109', city: 'Berlin', region: '', postalCode: '10119', country: 'Germany' }],
    },
  })

  it('keeps every address, number, postal address and website once, the fuller name, the kept one’s organisation and a birthday with its year', () => {
    const merged = mergedOf([kept, other])
    expect(merged).toMatchObject({ name: 'Anna Weber', organization: 'Studio Weber', title: 'Designer', addresses: ['anna@acme.example', 'anna@home.example'], picture: 'lost' })
    expect(merged.details.phones.map((p) => p.value)).toEqual(['+49 170 2345678', '+49 30 1234567'])
    expect(merged.details.websites).toEqual(['https://studio-weber.example/'])
    expect(merged.details.places).toHaveLength(1)
    expect(merged.details.birthday).toBe('1990-11-04')
    expect(merged.details.notes).toBe('Prefers calls in the morning')
    expect(mergedOf([other, kept]).picture).toBe('kept')
  })

  it('puts notes that differ one after the other', () => {
    const merged = mergedOf([contact('1', { details: { notes: 'Tea' } }), contact('2', { details: { notes: 'Coffee' } })])
    expect(merged.details.notes).toBe('Tea\n\nCoffee')
  })

  it('says what the kept contact gains', () => {
    const gained = gains(kept, mergedOf([kept, other]))
    expect(gained.addresses).toEqual(['anna@home.example'])
    expect(gained.phones.map((p) => p.value)).toEqual(['+49 30 1234567'])
    expect(gained).toMatchObject({ websites: [], birthday: true, notes: true })
    expect(gained.places).toHaveLength(1)
  })
})
