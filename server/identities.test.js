import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../test/electron.js'
import { saveAccount, updateSettings } from './accounts.js'
import { forget, identities, sender } from './identities.js'

const oauth = vi.hoisted(() => ({ accessToken: vi.fn(async (account) => `token-${account.email}`) }))
vi.mock('./oauth.js', () => oauth)

// What Gmail's settings API answers: a list of send-as addresses, or a status it refuses with.
let sendAs
const fetch = vi.fn(async (url, init) => {
  expect(url).toBe('https://gmail.googleapis.com/gmail/v1/users/me/settings/sendAs')
  expect(init.headers.authorization).toBe('Bearer token-me@gmail.com')
  if (typeof sendAs === 'number') return new Response(JSON.stringify({ error: { message: 'Gmail API has not been used in project 1 before or it is disabled.' } }), { status: sendAs })
  return new Response(JSON.stringify({ sendAs }))
})

const account = (fields = {}) =>
  saveAccount({ kind: 'password', name: 'Me', email: 'me@example.com', username: 'me', imap: { host: 'imap.example.com', port: 993 }, smtp: { host: 'smtp.example.com', port: 465 }, ...fields })
const google = () => account({ kind: 'google', email: 'me@gmail.com', imap: { host: 'imap.gmail.com', port: 993 }, smtp: { host: 'smtp.gmail.com', port: 465 } })

beforeEach(() => {
  sendAs = []
  vi.stubGlobal('fetch', fetch)
})

afterEach(() => {
  vi.unstubAllGlobals()
  fetch.mockClear()
  resetData()
})

describe('identities', () => {
  it('has the account’s own address first, then those typed in, each once', async () => {
    const a = account()
    updateSettings({ identities: { [a.id]: [{ name: 'Support', email: ' Help@Example.com ' }, { name: 'Again', email: 'me@example.com' }] } })
    expect(await identities(a)).toEqual([
      { name: 'Me', email: 'me@example.com', source: 'account' },
      { name: 'Support', email: 'help@example.com', source: 'manual' },
    ])
    expect(fetch).not.toHaveBeenCalled()
  })

  it('adds Gmail’s verified send-as addresses, read once in a while', async () => {
    const a = google()
    sendAs = [
      { sendAsEmail: 'me@gmail.com', displayName: '', isPrimary: true },
      { sendAsEmail: 'Me@Work.com', displayName: 'Me at work', verificationStatus: 'accepted' },
      { sendAsEmail: 'new@else.com', displayName: 'Not yet', verificationStatus: 'pending' },
    ]
    expect(await identities(a)).toEqual([
      { name: 'Me', email: 'me@gmail.com', source: 'account' },
      { name: 'Me at work', email: 'me@work.com', source: 'google' },
    ])
    await identities(a)
    expect(fetch).toHaveBeenCalledTimes(1)
    forget(a.id)
    await identities(a)
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('does without Gmail’s addresses when the settings API refuses', async () => {
    const a = google()
    sendAs = 403
    updateSettings({ identities: { [a.id]: [{ name: 'Typed', email: 'typed@example.com' }] } })
    expect((await identities(a)).map((i) => i.email)).toEqual(['me@gmail.com', 'typed@example.com'])
  })
})

describe('sender', () => {
  it('is the account itself when the draft names no identity', async () => {
    const a = account()
    expect(await sender(a)).toEqual({ name: 'Me', address: 'me@example.com' })
    expect(await sender(a, 'ME@example.com')).toEqual({ name: 'Me', address: 'me@example.com' })
  })

  it('is the identity with the address, in any case', async () => {
    const a = account()
    updateSettings({ identities: { [a.id]: [{ name: 'Support', email: 'help@example.com' }] } })
    expect(await sender(a, 'Help@example.com')).toEqual({ name: 'Support', address: 'help@example.com' })
  })

  it('refuses an address the account does not have', async () => {
    await expect(sender(account(), 'boss@example.com')).rejects.toThrow('boss@example.com is not an address me@example.com can send from.')
  })
})
