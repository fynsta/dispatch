import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/platform.ts'
import { standIn } from '../../test/stand-in.ts'
import * as books from './addressbooks.ts'
import { addressBooks } from './addressbooks.ts'
import * as carddav from './carddav.ts'
import * as ldap from './ldap.ts'

vi.mock('./carddav.ts', { spy: true })
vi.mock('./ldap.ts', { spy: true })

const server = { cards: [], groups: [] }
const written = (card) => {
  if ([...server.cards, ...server.groups].find((c) => c.href === card.href)?.etag !== card.etag) throw Object.assign(new Error('It was changed elsewhere meanwhile.'), { status: 412 })
}
beforeEach(() => {
  standIn(carddav, {
    find: async (_book, given) => `${given.replace(/\/$/, '')}/dav/`,
    contacts: async () => ({ books: [], contacts: server.cards.map((c) => ({ ...c })), groups: server.groups.map((g) => ({ ...g })) }),
    rewrite: async (_book, card) => written(card),
    remove: async (_book, card) => written(card),
  })
  standIn(ldap, { check: async (book) => ({ base: book.base ?? 'dc=example' }) })
})
afterEach(() => {
  server.cards = []
  server.groups = []
  resetData()
})

describe('adding address books', () => {
  it('keeps a CardDAV book for each server a username signs in at', async () => {
    await books.add({ kind: 'carddav', url: 'https://cloud.one.example', username: 'fynn', password: 'a' })
    await books.add({ kind: 'carddav', url: 'https://cloud.two.example', username: 'fynn', password: 'b' })
    expect(addressBooks().map((b) => b.url).sort()).toEqual(['https://cloud.one.example/dav/', 'https://cloud.two.example/dav/'])
    await books.add({ kind: 'carddav', url: 'https://cloud.one.example', username: 'fynn', password: 'c' })
    expect(addressBooks()).toHaveLength(2)
  })

  it('keeps a directory for each base it is searched under', async () => {
    await books.add({ kind: 'ldap', url: 'ldaps://ldap.example', base: 'ou=staff,dc=example' })
    await books.add({ kind: 'ldap', url: 'ldaps://ldap.example', base: 'ou=students,dc=example' })
    await books.add({ kind: 'ldap', url: 'ldaps://ldap.example', base: 'ou=staff,dc=example' })
    expect(addressBooks().map((b) => b.base).sort()).toEqual(['ou=staff,dc=example', 'ou=students,dc=example'])
  })
})

describe('writing to a CardDAV book', () => {
  it('refuses to change a card changed elsewhere until it is read again', async () => {
    const card = { href: 'https://cloud.example/dav/a/anna.vcf', etag: '"1"', name: 'Anna', addresses: ['anna@acme.example'], card: 'BEGIN:VCARD\r\nFN:Anna\r\nEND:VCARD\r\n' }
    server.cards = [card]
    const { id } = await books.add({ kind: 'carddav', url: 'https://cloud.example', username: 'fynn', password: 'a' })
    server.cards = [{ ...card, etag: '"2"' }]
    const anna = { name: 'Anna', addresses: ['anna@acme.example'] }
    await expect(books.editContact(id, 'anna@acme.example', anna)).rejects.toThrow('changed elsewhere')
    await books.editContact(id, 'anna@acme.example', anna)
    const group = { href: 'https://cloud.example/dav/a/club.vcf', etag: '"1"', uid: 'g1', name: 'Club', members: [], card: '' }
    server.groups = [group]
    await books.refresh(id)
    server.groups = [{ ...group, etag: '"2"' }]
    await expect(books.changeGroupCard(id, `${id} g1`, {})).rejects.toThrow('changed elsewhere')
    await books.changeGroupCard(id, `${id} g1`, {})
  })

  it('takes a deleted contact out of its groups', async () => {
    const card = { href: 'https://cloud.example/dav/a/anna.vcf', book: 'a', uid: 'anna', etag: '"1"', name: 'Anna', addresses: ['anna@acme.example'], card: '' }
    const club = { href: 'https://cloud.example/dav/a/club.vcf', book: 'a', uid: 'g1', etag: '"1"', name: 'Club', members: [{ uid: 'anna' }], card: 'BEGIN:VCARD\r\nX-ADDRESSBOOKSERVER-MEMBER:urn:uuid:anna\r\nX-ADDRESSBOOKSERVER-MEMBER:urn:uuid:ben\r\nEND:VCARD\r\n' }
    server.cards = [card, { ...card, href: 'https://cloud.example/dav/a/ben.vcf', uid: 'ben', addresses: ['ben@acme.example'] }]
    server.groups = [club]
    standIn(carddav, { changeGroup: async () => {} })
    const { id } = await books.add({ kind: 'carddav', url: 'https://cloud.example', username: 'fynn', password: 'a' })
    await books.deleteContact(id, 'anna@acme.example')
    expect(carddav.changeGroup).toHaveBeenCalledExactlyOnceWith(expect.anything(), club, { remove: ['urn:uuid:anna'] })
    expect(carddav.remove).toHaveBeenLastCalledWith(expect.anything(), card)
  })
})
