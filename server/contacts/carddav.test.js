import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/platform.js'
import { setSecret } from '../accounts/accounts.js'
import * as carddav from './carddav.js'

// carddav.servers.test.js has a real server; this is only where the password may go.
const book = { id: 'book-test', username: 'me@example.com', url: null }
const home = (href) =>
  new Response(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:carddav"><d:response><d:href>/</d:href><d:propstat><d:prop><c:addressbook-home-set><d:href>${href}</d:href></c:addressbook-home-set></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>`, { status: 207 })

let answers
beforeEach(() => {
  setSecret(book.id, 'secret')
  answers = vi.fn()
  vi.stubGlobal('fetch', answers)
})
afterEach(() => {
  vi.unstubAllGlobals()
  resetData()
})

describe('where the password goes', () => {
  it('stays with the site of the server, though that server names another', async () => {
    answers.mockResolvedValueOnce(home('http://other.example.net/books/'))
    await expect(carddav.find(book, 'https://dav.example.com/')).rejects.toThrow('names a contacts server on another site')
    expect(answers).toHaveBeenCalledTimes(1)
  })

  it('does not go to the website of an address’s domain whose mail is kept elsewhere', () => {
    expect(carddav.candidates('me@mydomain.org', undefined, 'imap.mailhost.net')).toEqual(['https://imap.mailhost.net/.well-known/carddav'])
    expect(carddav.candidates('me@mydomain.org', undefined, 'mail.mydomain.org')).toEqual(['https://mydomain.org/.well-known/carddav', 'https://mail.mydomain.org/.well-known/carddav'])
  })
})
