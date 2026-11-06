import { describe, expect, it } from 'vitest'
import { noDetails } from './details.ts'
import { applied, duplicateGroups, editsOf, gains, inSync, mergedOf, phoneKey, planOf, unchanged } from './duplicates.ts'
import type { ContactRecord } from './duplicates.ts'

const contact = (id: string, fields: Partial<ContactRecord> & { phones?: string[] } = {}): ContactRecord => {
  const { phones = [], details, ...rest } = fields
  return {
    id,
    place: { account: 'a', contact: id },
    name: '',
    addresses: [],
    labels: {},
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

describe('edits between two readings of a copy', () => {
  const was = contact('1', { name: 'Anna Weber', addresses: ['anna@acme.example'], organization: 'Studio Weber', phones: ['+49 170 2345678'] })

  it('says field by field what changed, a number written another way being no change', () => {
    const now = { ...was, title: 'Designer', addresses: ['anna@acme.example', 'anna@home.example'], details: { ...was.details, phones: [{ kind: 'mobile' as const, value: '+491702345678' }, { kind: 'work' as const, value: '+49 30 1234567' }] } }
    const edits = editsOf(was, now, '2026-11-02T10:00:00Z')
    expect(edits).toMatchObject({ title: 'Designer', addresses: { add: ['anna@home.example'], remove: [] }, phones: { add: [{ value: '+49 30 1234567' }], remove: [] }, at: '2026-11-02T10:00:00Z' })
    expect('name' in edits || 'organization' in edits).toBe(false)
    expect(unchanged(editsOf(was, { ...was, details: { ...was.details, phones: [{ kind: 'other', value: '0170 2345678' }] } }))).toBe(true)
  })

  it('makes each copy’s edits to another, keeping what that one has its own way, and the later of two given one field', () => {
    const outlook = { ...was, details: { ...was.details, phones: [{ kind: 'mobile' as const, value: '0170 2345678' }] } }
    const a = editsOf(was, { ...was, title: 'Designer', details: { ...was.details, phones: [] } }, '2026-11-02T09:00:00Z')
    const b = editsOf(was, { ...was, title: 'Lead Designer', addresses: [...was.addresses, 'anna@home.example'] }, '2026-11-02T10:00:00Z')
    const result = applied(outlook, [b, a])
    expect(result.title).toBe('Lead Designer')
    expect(result.addresses).toEqual(['anna@acme.example', 'anna@home.example'])
    // The number one took out goes, though this copy writes it its own way.
    expect(result.details.phones).toEqual([])
    expect(result.organization).toBe('Studio Weber')
  })

  it('carries an address’s new label to another copy, and the later of two', () => {
    const labelled = editsOf(was, { ...was, labels: { 'anna@acme.example': 'Studio' } }, '2026-11-02T09:00:00Z')
    expect(labelled.labels).toEqual({ 'anna@acme.example': 'Studio' })
    expect(unchanged(labelled)).toBe(false)
    const later = editsOf(was, { ...was, labels: { 'anna@acme.example': 'Atelier' } }, '2026-11-02T10:00:00Z')
    expect(applied(was, [later, labelled]).labels).toEqual({ 'anna@acme.example': 'Atelier' })
    // A label taken away goes, and so does the label of an address taken out.
    const copy = { ...was, labels: { 'anna@acme.example': 'Studio' } }
    expect(applied(copy, [editsOf(copy, { ...copy, labels: {} })]).labels).toEqual({})
    expect(applied(copy, [editsOf(copy, { ...copy, addresses: ['anna@home.example'] })]).labels).toEqual({})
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
    expect(merged).toMatchObject({ name: 'Anna Weber', organization: 'Studio Weber', title: 'Designer', addresses: ['anna@acme.example', 'anna@home.example'] })
    expect(merged.details.phones.map((p) => p.value)).toEqual(['+49 170 2345678', '+49 30 1234567'])
    expect(merged.details.websites).toEqual(['https://studio-weber.example/'])
    expect(merged.details.places).toHaveLength(1)
    expect(merged.details.birthday).toBe('1990-11-04')
    expect(merged.details.notes).toBe('Prefers calls in the morning')
  })

  it('takes the name with more words where the other’s are among them, and keeps the kept one’s where they differ', () => {
    expect(mergedOf([contact('1', { name: 'Anna Schmidt' }), contact('2', { name: 'Anna M. Schmidt' })]).name).toBe('Anna M. Schmidt')
    expect(mergedOf([contact('1', { name: 'A. Schmidt' }), contact('2', { name: 'Anna Schmidt' })]).name).toBe('Anna Schmidt')
    expect(mergedOf([contact('1', { name: 'Anna W.' }), contact('2', { name: 'Anna Weber' })]).name).toBe('Anna Weber')
    expect(mergedOf([contact('1', { name: 'Anna Schmidt' }), contact('2', { name: 'Anna Weber-Schmidt' })]).name).toBe('Anna Weber-Schmidt')
    expect(mergedOf([contact('1', { name: 'Anna Schmidt' }), contact('2', { name: 'Annie Becker' })]).name).toBe('Anna Schmidt')
  })

  it('merges copies in one account into one, and leaves one in every other account', () => {
    const at = (id: string, account: string) => contact(id, { place: { account, contact: id } })
    const plan = planOf([at('g1', 'google'), at('o1', 'outlook'), at('g2', 'google'), { ...at('b1', ''), place: { book: 'icloud', contact: 'b1.vcf' } }])
    expect(plan.map((p) => [p.stays.id, p.gone.map((r) => r.id)])).toEqual([
      ['g1', ['g2']],
      ['o1', []],
      ['b1', []],
    ])
  })

  it('holds copies in different accounts that hold the same to be in sync, and no longer duplicates', () => {
    const anna = { name: 'Anna Weber', addresses: ['anna@acme.example'], phones: ['+49 170 2345678'] }
    const google = contact('g', { ...anna, place: { account: 'google', contact: 'g' } })
    const outlook = contact('o', { ...anna, place: { account: 'outlook', contact: 'o' } })
    expect(inSync([google, outlook])).toBe(true)
    expect(inSync([google, { ...outlook, title: 'Designer' }])).toBe(false)
    expect(inSync([google, { ...outlook, photo: true }])).toBe(false)
    expect(inSync([google, { ...outlook, place: { account: 'google', contact: 'o' } }])).toBe(false)
  })

  it('labels each address as the kept contact does, else as another does', () => {
    const merged = mergedOf([{ ...kept, labels: { 'anna@acme.example': 'Studio' } }, { ...other, labels: { 'anna@acme.example': 'Büro', 'anna@home.example': 'Privat' } }])
    expect(merged.labels).toEqual({ 'anna@acme.example': 'Studio', 'anna@home.example': 'Privat' })
  })

  it('holds copies whose addresses are labelled differently to be out of sync', () => {
    const anna = { name: 'Anna Weber', addresses: ['anna@acme.example'] }
    const google = contact('g', { ...anna, labels: { 'anna@acme.example': 'Studio' }, place: { account: 'google', contact: 'g' } })
    const outlook = contact('o', { ...anna, place: { account: 'outlook', contact: 'o' } })
    expect(inSync([google, outlook])).toBe(false)
    expect(inSync([google, { ...outlook, labels: { 'anna@acme.example': 'Studio' } }])).toBe(true)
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
