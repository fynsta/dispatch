import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/platform.ts'
import { setSecret } from '../secrets.ts'
import * as carddav from './carddav.ts'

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
  it('stays with the site of the server', async () => {
    answers.mockResolvedValueOnce(home('http://other.example.net/books/'))
    await expect(carddav.find(book, 'https://dav.example.com/')).rejects.toThrow('names a contacts server on another site')
    expect(answers).toHaveBeenCalledTimes(1)
  })

  it('does not go to a card the server names on another site', async () => {
    const card = { name: 'Anna', href: 'https://elsewhere.example.net/anna.vcf', etag: '"1"', card: '' }
    const there = { ...book, url: 'https://dav.example.com/home/' }
    await expect(carddav.rewrite(there, card, 'BEGIN:VCARD\r\nEND:VCARD\r\n')).rejects.toThrow('is not on the same site')
    await expect(carddav.remove(there, card)).rejects.toThrow('is not on the same site')
    expect(answers).not.toHaveBeenCalled()
  })
})

describe('remove', () => {
  it('counts a card already gone as removed', async () => {
    const there = { ...book, url: 'https://dav.example.com/home/' }
    for (const status of [404, 410]) {
      answers.mockResolvedValueOnce(new Response('', { status }))
      await expect(carddav.remove(there, { name: 'Anna', href: 'https://dav.example.com/home/anna.vcf', etag: '"1"', card: '' })).resolves.toBeUndefined()
    }
  })
})
