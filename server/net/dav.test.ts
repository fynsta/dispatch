import { describe, expect, it, vi } from 'vitest'
import { candidates, sameSite, syncedOrByEtags } from './dav.ts'

describe('sameSite', () => {
  it('keeps the password from other tenants of a shared host', () => {
    expect(sameSite('https://caldav.icloud.com/', 'https://p12-caldav.icloud.com/')).toBe(true)
    expect(sameSite('https://alice.blogspot.com/', 'https://mallory.blogspot.com/')).toBe(false)
  })
})

describe('candidates', () => {
  it('does not go to the website of a domain whose mail is kept elsewhere', () => {
    expect(candidates('caldav', 'me@mydomain.org', null, 'imap.mailhost.net')).toEqual(['https://imap.mailhost.net/.well-known/caldav'])
    expect(candidates('carddav', 'me@mydomain.org', null, 'mail.mydomain.org')).toEqual(['https://mydomain.org/.well-known/carddav', 'https://mail.mydomain.org/.well-known/carddav'])
  })

  it('knows the same providers for calendars as for contacts', () => {
    for (const email of ['anna@me.com', 'anna@mac.com', 'anna@fastmail.fm', 'anna@posteo.net']) {
      expect(candidates('caldav', email)[0]).not.toContain('.well-known')
      expect(candidates('carddav', email)[0]).not.toContain('.well-known')
    }
  })
})

const refused = (status: number) => Object.assign(new Error(`Answered ${status}.`), { status })

describe('syncedOrByEtags', () => {
  it('goes by ETags for a collection read so before', async () => {
    const bySync = vi.fn()
    expect(await syncedOrByEtags('etags', bySync, async () => 'etags')).toBe('etags')
    expect(bySync).not.toHaveBeenCalled()
  })

  it('reads the collection whole when its sync token is refused, else by ETags', async () => {
    const bySync = vi.fn(async (token: string | null) => (token ? Promise.reject(refused(409)) : 'whole'))
    expect(await syncedOrByEtags('t1', bySync, async () => 'etags')).toBe('whole')
    expect(bySync.mock.calls).toEqual([['t1'], [null]])
    expect(await syncedOrByEtags('t1', async () => Promise.reject(refused(403)), async () => 'etags')).toBe('etags')
  })

  it('goes by ETags without sync-collection, but not past a refused password', async () => {
    expect(await syncedOrByEtags(null, async () => Promise.reject(refused(501)), async () => 'etags')).toBe('etags')
    await expect(syncedOrByEtags(null, async () => Promise.reject(refused(401)), async () => 'etags')).rejects.toThrow('Answered 401.')
    await expect(syncedOrByEtags(null, async () => Promise.reject(new Error('Could not reach it.')), async () => 'etags')).rejects.toThrow('Could not reach it.')
  })
})
