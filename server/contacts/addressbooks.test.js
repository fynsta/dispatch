import { afterEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/platform.js'
import { addressBooks } from '../accounts/accounts.js'

// The servers answer from a stand-in: a CardDAV server's home is under /dav/ on its host, a directory has the base it is given.
vi.mock('./carddav.js', () => ({
  find: async (_book, given) => `${given.replace(/\/$/, '')}/dav/`,
  contacts: async () => ({ books: [], contacts: [], groups: [] }),
}))
vi.mock('./ldap.js', () => ({ check: async (book) => ({ base: book.base ?? 'dc=example' }) }))
const books = await import('./addressbooks.js')
afterEach(() => resetData())

describe('adding address books', () => {
  it('keeps a CardDAV book for each server a username signs in at, and one for the same sign-in again', async () => {
    await books.add({ kind: 'carddav', url: 'https://cloud.one.example', username: 'fynn', password: 'a' })
    await books.add({ kind: 'carddav', url: 'https://cloud.two.example', username: 'fynn', password: 'b' })
    expect(addressBooks().map((b) => b.url).sort()).toEqual(['https://cloud.one.example/dav/', 'https://cloud.two.example/dav/'])
    await books.add({ kind: 'carddav', url: 'https://cloud.one.example', username: 'fynn', password: 'c' })
    expect(addressBooks()).toHaveLength(2)
  })

  it('keeps a directory for each base it is searched under, and one for the same base again', async () => {
    await books.add({ kind: 'ldap', url: 'ldaps://ldap.example', base: 'ou=staff,dc=example' })
    await books.add({ kind: 'ldap', url: 'ldaps://ldap.example', base: 'ou=students,dc=example' })
    await books.add({ kind: 'ldap', url: 'ldaps://ldap.example', base: 'ou=staff,dc=example' })
    expect(addressBooks().map((b) => b.base).sort()).toEqual(['ou=staff,dc=example', 'ou=students,dc=example'])
  })
})
