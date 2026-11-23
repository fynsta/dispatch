import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/platform.ts'
import { standIn } from '../../test/stand-in.ts'
import { removeAccount, saveAccount } from '../accounts/accounts.ts'
import { settings, updateSettings } from '../settings.ts'
import { addressedAs, addressesOf, everyOwnAddress, forget, identities, pushSignatures, sender } from './identities.ts'
import * as cached from './cacheReading.ts'
import * as oauth from '../accounts/oauth.ts'

vi.mock('../accounts/oauth.ts', { spy: true })
vi.mock('./cacheReading.ts', { spy: true })
// The folders the copy of mail has listed for each account, which show the mailboxes sharing theirs.
const folders = new Map<string, unknown[]>()

// What Gmail's settings API answers: a list of send-as addresses, or a status it refuses with; and the signatures given it.
let sendAs
let patched
const fetch = vi.fn(async (url, init) => {
  expect(init.headers.authorization).toBe('Bearer token-me@gmail.com')
  if (init.method === 'PATCH') {
    const email = decodeURIComponent(url.split('/').at(-1))
    patched.push({ email, ...JSON.parse(init.body) })
    // Gmail gives back the signature as it keeps it, its HTML its own.
    return new Response(JSON.stringify({ sendAsEmail: email, signature: JSON.parse(init.body).signature.replace(/<\/?p>/g, '') }))
  }
  expect(url).toBe('https://gmail.googleapis.com/gmail/v1/users/me/settings/sendAs')
  if (typeof sendAs === 'number') return new Response(JSON.stringify({ error: { message: 'Gmail API has not been used in project 1 before or it is disabled.' } }), { status: sendAs })
  return new Response(JSON.stringify({ sendAs }))
})

const account = (fields = {}) =>
  saveAccount({ kind: 'password', name: 'Me', email: 'me@example.com', username: 'me', imap: { host: 'imap.example.com', port: 993 }, smtp: { host: 'smtp.example.com', port: 465 }, ...fields })
const google = () => account({ kind: 'google', email: 'me@gmail.com', imap: { host: 'imap.gmail.com', port: 993 }, smtp: { host: 'smtp.gmail.com', port: 465 } })

beforeEach(() => {
  sendAs = []
  patched = []
  folders.clear()
  standIn(oauth, { accessToken: async (account) => `token-${account.email}`, hasScope: async () => true })
  standIn(cached, { folderList: (id: string) => folders.get(id) ?? null })
  vi.stubGlobal('fetch', fetch)
})

afterEach(() => {
  vi.unstubAllGlobals()
  fetch.mockClear()
  resetData()
})

describe('identities', () => {
  it('adds the mailboxes that share their inbox, not a colleague’s one folder', async () => {
    const a = account()
    folders.set(a.id, [
      { path: 'INBOX', name: 'INBOX', role: 'inbox' },
      { path: 'Shared/Team@Example.com', name: 'Team', shared: { owner: 'Team@Example.com', inbox: true } },
      { path: 'Shared/Team@Example.com/Sales', name: 'Sales', shared: { owner: 'Team@Example.com', inbox: false } },
      { path: 'Shared/jonas', name: 'jonas', shared: { owner: 'jonas', inbox: true } },
      { path: 'Shared/lena@example.com/Projects', name: 'Projects', shared: { owner: 'lena@example.com', inbox: false } },
      { path: 'Public', name: 'Public', shared: { owner: null, inbox: false } },
    ])
    expect(await identities(a)).toEqual([
      { name: 'Me', email: 'me@example.com', source: 'account' },
      { name: '', email: 'team@example.com', source: 'shared' },
    ])
    expect((await sender(a, 'team@example.com')).address).toBe('team@example.com')
  })

  it('has the account’s own address first, then those typed in, each once', async () => {
    const a = account()
    updateSettings({ identities: { [a.id]: [{ name: 'Support', email: ' Help@Example.com ' }, { name: 'Again', email: 'me@example.com' }] } })
    expect(await identities(a)).toEqual([
      { name: 'Me', email: 'me@example.com', source: 'account' },
      { name: 'Support', email: 'help@example.com', source: 'manual' },
    ])
    expect(fetch).not.toHaveBeenCalled()
  })

  it('takes the addresses typed in for a removed account', () => {
    const a = account()
    const b = account({ email: 'two@example.com' })
    updateSettings({ identities: { [a.id]: [{ name: 'Support', email: 'help@example.com' }], [b.id]: [{ name: 'Sales', email: 'sales@example.com' }] } })
    removeAccount(a.id)
    expect(settings().identities).toEqual({ [b.id]: [{ name: 'Sales', email: 'sales@example.com' }] })
  })

  it('adds only Gmail’s verified send-as addresses, fetched once', async () => {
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

describe('addressedAs', () => {
  it('is the identity the people name, else the account itself', async () => {
    const a = account()
    updateSettings({ identities: { [a.id]: [{ name: 'Support', email: 'help@example.com' }] } })
    expect(await addressedAs(a, [{ address: 'anna@else.example' }, { address: 'Help@example.com' }])).toEqual({ name: 'Support', address: 'help@example.com' })
    expect(await addressedAs(a, [{ address: 'anna@else.example' }])).toEqual({ name: 'Me', address: 'me@example.com' })
  })

  it('goes by the order of the people, as a reply does', async () => {
    const a = account()
    updateSettings({ identities: { [a.id]: [{ name: 'Support', email: 'help@example.com' }] } })
    expect(await addressedAs(a, [{ address: 'help@example.com' }, { address: 'me@example.com' }])).toEqual({ name: 'Support', address: 'help@example.com' })
  })
})

describe('addressesOf', () => {
  it('holds the same addresses as the identities, shared inboxes too', async () => {
    const a = account()
    folders.set(a.id, [{ path: 'Shared/team@example.com', name: 'Team', shared: { owner: 'team@example.com', inbox: true } }])
    updateSettings({ identities: { [a.id]: [{ name: 'Support', email: 'Help@example.com' }] } })
    expect(addressesOf(a)).toEqual(['me@example.com', 'help@example.com', 'team@example.com'])
  })
})

describe('everyOwnAddress', () => {
  it('holds every account’s identities, lowercased', async () => {
    const a = account({ email: 'Me@Example.com' })
    updateSettings({ identities: { [a.id]: [{ name: 'Support', email: 'Help@example.com' }] } })
    expect(await everyOwnAddress()).toEqual(new Set(['me@example.com', 'help@example.com']))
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

  it('finds a send-as address once Gmail answers again', async () => {
    const a = google()
    sendAs = [{ sendAsEmail: 'me@gmail.com', isPrimary: true }, { sendAsEmail: 'work@alias.com', displayName: 'Work', verificationStatus: 'accepted' }]
    fetch.mockImplementationOnce(async () => {
      throw new TypeError('fetch failed')
    })
    expect((await identities(a)).map((i) => i.email)).toEqual(['me@gmail.com'])
    expect(await sender(a, 'work@alias.com')).toEqual({ name: 'Work', address: 'work@alias.com' })
  })

  it('keeps the send-as addresses it had when reading fails', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const a = google()
      sendAs = [{ sendAsEmail: 'me@gmail.com', isPrimary: true }, { sendAsEmail: 'work@alias.com', displayName: 'Work', verificationStatus: 'accepted' }]
      await identities(a)
      vi.setSystemTime(Date.now() + 11 * 60_000)
      fetch.mockImplementationOnce(async () => {
        throw new TypeError('fetch failed')
      })
      expect((await identities(a)).map((i) => i.email)).toEqual(['me@gmail.com', 'work@alias.com'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('refuses an address the account does not have', async () => {
    await expect(sender(account(), 'boss@example.com')).rejects.toThrow('boss@example.com is not an address me@example.com can send from.')
  })
})

describe('signatures', () => {
  it('takes Gmail’s signature where Dispatch has none', async () => {
    const a = google()
    updateSettings({ signatures: { [`${a.id} me@work.com`]: 'Mine' } })
    sendAs = [
      { sendAsEmail: 'me@gmail.com', isPrimary: true, signature: '<div>Me</div><div><b>Example</b></div>' },
      { sendAsEmail: 'me@work.com', verificationStatus: 'accepted', signature: 'Theirs' },
    ]
    await identities(a)
    expect(settings().signatures).toEqual({ [a.id]: 'Me\n**Example**', [`${a.id} me@work.com`]: 'Mine' })
  })

  it('takes what Gmail changed later, over Dispatch’s', async () => {
    const a = google()
    sendAs = [{ sendAsEmail: 'me@gmail.com', isPrimary: true, signature: 'Old' }]
    await identities(a)
    updateSettings({ signatures: { [a.id]: 'Changed here' } })
    forget(a.id)
    await identities(a)
    expect(settings().signatures[a.id]).toBe('Changed here')
    sendAs = [{ sendAsEmail: 'me@gmail.com', isPrimary: true, signature: 'Changed in Gmail' }]
    forget(a.id)
    await identities(a)
    expect(settings().signatures[a.id]).toBe('Changed in Gmail')
  })

  it('gives Gmail the signatures that changed, and takes no change back for it', async () => {
    const a = google()
    sendAs = [{ sendAsEmail: 'me@gmail.com', isPrimary: true, signature: '' }, { sendAsEmail: 'me@work.com', verificationStatus: 'accepted', signature: '' }]
    const before = { [a.id]: 'Same', [`${a.id} me@work.com`]: 'Old' }
    expect(await pushSignatures(a, before, { ...before, [`${a.id} me@work.com`]: '**New**' })).toBeNull()
    expect(patched).toEqual([{ email: 'me@work.com', signature: '<p><strong>New</strong></p>' }])
    updateSettings({ signatures: { [`${a.id} me@work.com`]: '**New**' } })
    sendAs = [{ sendAsEmail: 'me@gmail.com', isPrimary: true, signature: '' }, { sendAsEmail: 'me@work.com', verificationStatus: 'accepted', signature: '<strong>New</strong>' }]
    forget(a.id)
    await identities(a)
    expect(settings().signatures[`${a.id} me@work.com`]).toBe('**New**')
  })

  it('says when Gmail’s settings may not be changed yet', async () => {
    const a = google()
    vi.mocked(oauth.hasScope).mockResolvedValueOnce(false)
    expect(await pushSignatures(a, {}, { [a.id]: 'New' })).toMatchObject({ access: 'google' })
  })
})
