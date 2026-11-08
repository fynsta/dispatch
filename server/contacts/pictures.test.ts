import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/platform.ts'
import { standIn } from '../../test/stand-in.ts'
import { saveAccount } from '../accounts/accounts.ts'
import { CONTACTS_SCOPE, PHOTO_SCOPE, PROFILE_SCOPE } from '../accounts/graph.ts'
import * as oauth from '../accounts/oauth.ts'
import { accountContacts, downloadPictures, forget, googleGroups, labelDeleted, photoOf, pictureOf, profileOf, readContactsAgain, savedContacts, unaddressed } from './pictures.ts'
import * as db from './db.ts'
import { noDetails } from './details.ts'
import { OUTLOOK_DETAILS } from './contactfields.ts'

// Google's token is the one for mail; Microsoft's for pictures and profiles are refused to the addresses in `refused`
// (by scope, in `refused` too), as before an admin allows them. Outlook contacts are allowed only to the addresses in
// `contactsAllowed`, as before people allow Contacts.Read.
let refused
let contactsAllowed
const tokenFor = async (account, scope) => {
  if (!scope) return `token-${account.email}`
  expect([PHOTO_SCOPE, PROFILE_SCOPE, CONTACTS_SCOPE]).toContain(scope)
  if (scope === CONTACTS_SCOPE) {
    if (!contactsAllowed.has(account.email)) throw new Error('AADSTS65001: The user has not consented to use the application named ’Dispatch’.')
    return `contacts-token-${account.email}`
  }
  const refusal = refused.get(`${account.email} ${scope}`) ?? refused.get(account.email)
  if (refusal) throw refusal
  return `${scope === PHOTO_SCOPE ? 'photo' : 'profile'}-token-${account.email}`
}
vi.mock('../accounts/oauth.ts', { spy: true })

// What Google's People API knows, by the address of the account asking: { me, connections, contactGroups, otherContacts }, or a refusal for a path.
let people
let requests
// What Microsoft Graph has, by the address of the account asking and the path of the person: a picture { type, text },
// a user { json }, or a status. A search by address has the path `users where <filter>`.
let graph
let graphRequests
// Google's pictures, served at https://photos/<who> unless `offline`, each the version `versions` gives (1 if none) as its ETag.
let offline
let versions = {}
const fetch = vi.fn(async (url, init) => {
  const { host, pathname, searchParams } = new URL(url)
  if (host === 'photos') {
    if (offline) throw new TypeError('fetch failed')
    const moved = { '/moved': 'https://photos/ivy', '/away': 'http://photos/gus' }[pathname]
    if (moved) return new Response(null, { status: 302, headers: { location: moved } })
    if (pathname === '/huge') return new Response(Buffer.alloc(6_000_000), { headers: { 'content-type': 'image/jpeg' } })
    const etag = `"${versions[pathname] ?? 1}"`
    if (new Headers(init?.headers).get('if-none-match') === etag) return new Response(null, { status: 304, headers: { etag } })
    return new Response(Buffer.from(`picture ${pathname} ${etag}`), { headers: { 'content-type': pathname === '/drawing' ? 'image/svg+xml' : 'image/jpeg', etag } })
  }
  if (host === 'graph.microsoft.com') {
    const asker = init.headers.authorization.replace(/^Bearer (?:photo|profile|contacts)-token-/, '')
    const filter = searchParams.get('$filter')
    const path = pathname.replace('/v1.0/', '').replace('/photo/$value', '') + (filter ? ` where ${filter}` : '') + (searchParams.get('$skip') ? ` skip ${searchParams.get('$skip')}` : '')
    graphRequests.push({ asker, path, select: searchParams.get('$select') })
    // A folder's delta it doesn't have is answered as a Graph without delta would, for the folder to be listed whole.
    const known = graph[asker]?.[path] ?? ((filter || path.startsWith('me/contactFolders')) && !path.endsWith('/delta') ? { json: { value: [] } } : 404)
    if (typeof known === 'number') return new Response(JSON.stringify({ error: { code: 'Failed', message: `Graph answers ${known}.` } }), { status: known })
    if (known.json) return new Response(JSON.stringify(known.json), { headers: { 'content-type': 'application/json' } })
    return new Response(Buffer.from(known.text), { headers: { 'content-type': known.type } })
  }
  const asker = init.headers.authorization.replace(/^Bearer token-/, '')
  const path = pathname.replace('/v1/', '')
  requests.push({ asker, path, params: searchParams })
  const known = people[asker] ?? {}
  const refusal = known.refuse?.[path]
  if (refusal) return { ok: false, status: refusal.status, json: async () => ({ error: refusal.error }) }
  const body = { 'people/me': known.me ?? {}, 'people/me/connections': known.connections ?? {}, contactGroups: known.contactGroups ?? {}, otherContacts: known.otherContacts ?? {} }[path]
  const page = body[searchParams.get('pageToken') ?? 'first'] ?? body
  return { ok: true, status: 200, json: async () => page }
})

const urlOf = async (address) => (await photoOf(address))?.url
const google = (email) => saveAccount({ kind: 'google', name: '', email, username: email, imap: { host: 'imap.gmail.com', port: 993 }, smtp: { host: 'smtp.gmail.com', port: 465 } })
const person = (url, ...addresses) => ({ emailAddresses: addresses.map((value) => ({ value })), photos: [{ url }] })
const NO_CONTACTS = { status: 403, error: { message: 'Request had insufficient authentication scopes.', details: [{ reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' }] } }

beforeEach(() => {
  people = {}
  requests = []
  graph = {}
  graphRequests = []
  refused = new Map()
  contactsAllowed = new Set()
  offline = false
  versions = {}
  standIn(oauth, { accessToken: tokenFor })
  vi.stubGlobal('fetch', fetch)
})

afterEach(() => {
  db.close()
  resetData()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  fetch.mockClear()
  vi.mocked(oauth.accessToken).mockReset()
})

describe('pictures from Google', () => {
  it('finds the account’s own picture, its contacts’ and its other contacts’', async () => {
    const me = google('me@gmail.com')
    people['me@gmail.com'] = {
      me: person('https://photos/me', 'me@gmail.com', 'Me@Work.example'),
      connections: { connections: [person('https://photos/anna', 'ANNA@example.com'), { emailAddresses: [{ value: 'nopic@example.com' }] }] },
      otherContacts: { otherContacts: [person('https://photos/ben', 'ben@example.com')] },
    }
    expect(await urlOf('me@gmail.com')).toBe('https://photos/me')
    expect(await urlOf('me@work.example')).toBe('https://photos/me')
    expect(await urlOf('anna@example.com')).toBe('https://photos/anna')
    expect(await urlOf('Ben@Example.com')).toBe('https://photos/ben')
    expect(await urlOf('nopic@example.com')).toBeUndefined()
    expect(await urlOf('stranger@example.com')).toBeUndefined()
    expect(oauth.accessToken).toHaveBeenCalledWith(me)
  })

  it('asks for the addresses and photos of contacts, and for other contacts with their Google profiles', async () => {
    google('me@gmail.com')
    await pictureOf('anna@example.com')
    const asked = Object.fromEntries(requests.map((r) => [r.path, r.params]))
    expect(Object.keys(asked)).toEqual(['people/me', 'people/me/connections', 'contactGroups', 'otherContacts'])
    expect(asked['people/me'].get('personFields')).toBe('names,emailAddresses,photos,organizations,birthdays')
    expect(asked['people/me/connections'].get('personFields')).toBe('names,emailAddresses,photos,organizations,memberships,metadata,phoneNumbers,addresses,birthdays,urls,biographies')
    expect(asked.contactGroups.get('groupFields')).toBe('name,groupType')
    expect(asked['people/me/connections'].get('pageSize')).toBe('1000')
    expect(asked.otherContacts.get('readMask')).toBe('names,emailAddresses,photos,metadata')
    // Each with a sync token to come, to ask only what changed next.
    expect(asked['people/me/connections'].get('requestSyncToken')).toBe('true')
    expect(asked.otherContacts.getAll('sources')).toEqual(['READ_SOURCE_TYPE_CONTACT', 'READ_SOURCE_TYPE_PROFILE'])
  })

  it('reads every page of contacts', async () => {
    google('me@gmail.com')
    people['me@gmail.com'] = {
      connections: {
        first: { connections: [person('https://photos/anna', 'anna@example.com')], nextPageToken: 'p2' },
        p2: { connections: [person('https://photos/ben', 'ben@example.com')] },
      },
    }
    expect(await urlOf('ben@example.com')).toBe('https://photos/ben')
    expect(requests.filter((r) => r.path === 'people/me/connections').map((r) => r.params.get('pageToken'))).toEqual([null, 'p2'])
  })

  it('leaves out Google’s default pictures, which are only a letter', async () => {
    google('me@gmail.com')
    people['me@gmail.com'] = {
      me: { emailAddresses: [{ value: 'me@gmail.com' }], photos: [{ url: 'https://photos/letter-m', default: true }] },
      otherContacts: { otherContacts: [{ emailAddresses: [{ value: 'anna@example.com' }], photos: [{ url: 'https://photos/letter-a', default: true }, { url: 'https://photos/anna' }] }] },
    }
    expect(await urlOf('me@gmail.com')).toBeUndefined()
    expect(await urlOf('anna@example.com')).toBe('https://photos/anna')
  })

  it('prefers the account’s own picture, then a contact’s, to another contact’s', async () => {
    google('me@gmail.com')
    people['me@gmail.com'] = {
      me: person('https://photos/me', 'me@gmail.com'),
      connections: { connections: [person('https://photos/anna-saved', 'anna@example.com'), person('https://photos/me-saved', 'me@gmail.com')] },
      otherContacts: { otherContacts: [person('https://photos/anna-profile', 'anna@example.com')] },
    }
    expect(await urlOf('me@gmail.com')).toBe('https://photos/me')
    expect(await urlOf('anna@example.com')).toBe('https://photos/anna-saved')
  })

  it('finds a picture one Google account knows for the mail of every account, and asks no other kind', async () => {
    saveAccount({ kind: 'password', name: '', email: 'me@example.com', username: 'me@example.com', imap: {}, smtp: {} })
    google('one@gmail.com')
    google('two@gmail.com')
    people['two@gmail.com'] = { connections: { connections: [person('https://photos/anna', 'anna@example.com')] } }
    expect(await urlOf('anna@example.com')).toBe('https://photos/anna')
    expect(new Set(requests.map((r) => r.asker))).toEqual(new Set(['one@gmail.com', 'two@gmail.com']))
  })

  it('has the account’s own picture when its sign-in may not read contacts', async () => {
    google('me@gmail.com')
    people['me@gmail.com'] = { me: person('https://photos/me', 'me@gmail.com'), refuse: { 'people/me/connections': NO_CONTACTS } }
    expect(await urlOf('me@gmail.com')).toBe('https://photos/me')
    expect(await urlOf('anna@example.com')).toBeUndefined()
  })

  it('reads the contacts again once five minutes have passed, not each time a picture is asked for before', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    google('me@gmail.com')
    people['me@gmail.com'] = { connections: { connections: [person('https://photos/anna', 'anna@example.com')] } }
    const reads = () => requests.filter((r) => r.path === 'people/me/connections').length
    await urlOf('anna@example.com')
    vi.advanceTimersByTime(5 * 60_000 - 1000)
    await urlOf('anna@example.com')
    await urlOf('ben@example.com')
    expect(reads()).toBe(1)
    vi.advanceTimersByTime(2000)
    await urlOf('anna@example.com')
    await vi.waitFor(() => expect(reads()).toBe(2))
  })

  it('looks the contacts up once, and again a quarter of an hour later, the last ones standing in meanwhile', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    google('me@gmail.com')
    people['me@gmail.com'] = { connections: { connections: [person('https://photos/anna', 'anna@example.com')] } }
    await Promise.all([pictureOf('anna@example.com'), pictureOf('ben@example.com')])
    await pictureOf('anna@example.com')
    expect(requests.filter((r) => r.path === 'people/me/connections')).toHaveLength(1)

    people['me@gmail.com'].connections.connections.push(person('https://photos/ben', 'ben@example.com'))
    vi.advanceTimersByTime(15 * 60_000 - 1000)
    expect(await urlOf('ben@example.com')).toBeUndefined()
    vi.advanceTimersByTime(2000)
    const reading = urlOf('ben@example.com')
    expect(await urlOf('anna@example.com')).toBe('https://photos/anna')
    expect(await reading).toBeUndefined()
    await vi.waitFor(async () => expect(await urlOf('ben@example.com')).toBe('https://photos/ben'))
    expect(requests.filter((r) => r.path === 'people/me/connections')).toHaveLength(2)
  })

  it('keeps the last contacts when reading them again fails', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    google('me@gmail.com')
    people['me@gmail.com'] = { connections: { connections: [person('https://photos/anna', 'anna@example.com')] } }
    expect(await urlOf('anna@example.com')).toBe('https://photos/anna')
    people['me@gmail.com'].refuse = { 'people/me/connections': { status: 500, error: { message: 'Backend Error' } } }
    vi.advanceTimersByTime(16 * 60_000)
    expect(await urlOf('anna@example.com')).toBe('https://photos/anna')
    await vi.waitFor(() => expect(requests.filter((r) => r.path === 'people/me/connections')).toHaveLength(2))
    expect(await urlOf('anna@example.com')).toBe('https://photos/anna')
  })

  it('has no pictures when Google refuses, and tries again ten minutes later', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    google('me@gmail.com')
    people['me@gmail.com'] = {
      me: person('https://photos/me', 'me@gmail.com'),
      refuse: { 'people/me': { status: 403, error: { message: 'People API has not been used in project 1 before or it is disabled.' } } },
    }
    expect(await urlOf('me@gmail.com')).toBeUndefined()
    vi.advanceTimersByTime(9 * 60_000)
    expect(await urlOf('me@gmail.com')).toBeUndefined()
    expect(requests).toHaveLength(1)

    delete people['me@gmail.com'].refuse
    vi.advanceTimersByTime(2 * 60_000)
    expect(await urlOf('me@gmail.com')).toBe('https://photos/me')
  })

  it('has no pictures when the account cannot get a token', async () => {
    google('me@gmail.com')
    vi.mocked(oauth.accessToken).mockRejectedValueOnce(new Error('Token has been expired or revoked.'))
    expect(await urlOf('me@gmail.com')).toBeUndefined()
    expect(requests).toEqual([])
  })

  it('looks them up again once forgotten, as after signing in again', async () => {
    const me = google('me@gmail.com')
    people['me@gmail.com'] = { me: person('https://photos/me', 'me@gmail.com'), refuse: { 'people/me/connections': NO_CONTACTS } }
    expect(await urlOf('anna@example.com')).toBeUndefined()
    people['me@gmail.com'] = { connections: { connections: [person('https://photos/anna', 'anna@example.com')] } }
    expect(await urlOf('anna@example.com')).toBeUndefined()
    forget(me.id)
    expect(await urlOf('anna@example.com')).toBe('https://photos/anna')
  })

  it('downloads a picture once and has it offline after that', async () => {
    google('me@gmail.com')
    people['me@gmail.com'] = { connections: { connections: [person('https://photos/cleo', 'cleo@example.com')] } }
    expect(await pictureOf('cleo@example.com')).toEqual({ type: 'image/jpeg', data: Buffer.from('picture /cleo "1"') })
    offline = true
    expect(await pictureOf('cleo@example.com')).toEqual({ type: 'image/jpeg', data: Buffer.from('picture /cleo "1"') })
    expect(fetch.mock.calls.filter(([url]) => url === 'https://photos/cleo')).toHaveLength(1)
  })

  it('asks again a week on only whether a picture changed, and downloads it once it did', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    google('me@gmail.com')
    people['me@gmail.com'] = { connections: { connections: [person('https://photos/clara', 'clara@example.com')] } }
    const downloads = () => fetch.mock.calls.filter(([url]) => url === 'https://photos/clara')
    await pictureOf('clara@example.com')
    vi.advanceTimersByTime(8 * 24 * 3600_000)
    await pictureOf('clara@example.com')
    await vi.waitFor(() => expect(downloads()).toHaveLength(2))
    expect(new Headers(downloads()[1][1].headers).get('if-none-match')).toBe('"1"')
    expect(await pictureOf('clara@example.com')).toEqual({ type: 'image/jpeg', data: Buffer.from('picture /clara "1"') })
    versions['/clara'] = 2
    vi.advanceTimersByTime(8 * 24 * 3600_000)
    await pictureOf('clara@example.com')
    await vi.waitFor(async () => expect(await pictureOf('clara@example.com')).toEqual({ type: 'image/jpeg', data: Buffer.from('picture /clara "2"') }))
  })

  it('downloads every picture ahead, to have them offline, and forgets those no longer linked to', async () => {
    const me = google('me@gmail.com')
    people['me@gmail.com'] = { connections: { connections: [person('https://photos/eva', 'eva@example.com'), person('https://photos/finn', 'finn@example.com')] } }
    await downloadPictures()
    expect(db.keptKeys('downloaded pictures').sort()).toEqual(['https://photos/eva', 'https://photos/finn'])
    offline = true
    expect(await pictureOf('finn@example.com')).toEqual({ type: 'image/jpeg', data: Buffer.from('picture /finn "1"') })
    offline = false
    people['me@gmail.com'].connections.connections.pop()
    forget(me.id)
    await downloadPictures()
    expect(db.keptKeys('downloaded pictures')).toEqual(['https://photos/eva'])
    expect(fetch.mock.calls.filter(([url]) => String(url).startsWith('https://photos/'))).toHaveLength(2)
  })

  it('downloads only pictures over https, and only as images the window can’t run', async () => {
    google('me@gmail.com')
    people['me@gmail.com'] = { connections: { connections: [person('http://photos/gus', 'gus@example.com'), person('https://photos/drawing', 'hana@example.com')] } }
    await downloadPictures()
    expect(await pictureOf('gus@example.com')).toBeUndefined()
    expect(await pictureOf('hana@example.com')).toBeUndefined()
    expect(fetch.mock.calls.map(([url]) => String(url))).not.toContain('http://photos/gus')
  })

  it('follows a picture’s redirects only to https, and stops reading one too large', async () => {
    google('me@gmail.com')
    people['me@gmail.com'] = { connections: { connections: [person('https://photos/moved', 'ivy@example.com'), person('https://photos/away', 'jan@example.com'), person('https://photos/huge', 'kai@example.com')] } }
    expect(await pictureOf('ivy@example.com')).toEqual({ type: 'image/jpeg', data: Buffer.from('picture /ivy "1"') })
    expect(await pictureOf('jan@example.com')).toBeUndefined()
    expect(await pictureOf('kai@example.com')).toBeUndefined()
    const asked = fetch.mock.calls.filter(([url]) => String(url).includes('//photos/'))
    expect(asked.map(([url]) => String(url))).not.toContain('http://photos/gus')
    // Redirects are the downloader's to follow, or fetch would follow them anywhere.
    expect(asked.every(([, init]) => init?.redirect === 'manual')).toBe(true)
  })

  it('tries a picture that could not be downloaded again later', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    google('me@gmail.com')
    people['me@gmail.com'] = { connections: { connections: [person('https://photos/dora', 'dora@example.com')] } }
    offline = true
    expect(await pictureOf('dora@example.com')).toBeUndefined()
    offline = false
    vi.advanceTimersByTime(11 * 60_000)
    expect(await pictureOf('dora@example.com')).toEqual({ type: 'image/jpeg', data: Buffer.from('picture /dora "1"') })
  })
})

describe('Google’s labels', () => {
  const member = (name, address, ...labels) => ({
    names: [{ displayName: name }],
    emailAddresses: [{ value: address }],
    memberships: labels.map((contactGroupResourceName) => ({ contactGroupMembership: { contactGroupResourceName } })),
  })

  it('has each label the account made, with its contacts’ first addresses, and none of Google’s own', async () => {
    google('me@gmail.com')
    people['me@gmail.com'] = {
      connections: {
        connections: [
          member('Anna Berg', 'Anna@example.com', 'contactGroups/board', 'contactGroups/myContacts'),
          member('Ben Kurz', 'ben@example.com', 'contactGroups/board', 'contactGroups/starred'),
          { names: [{ displayName: 'No Address' }], memberships: [{ contactGroupMembership: { contactGroupResourceName: 'contactGroups/board' } }] },
        ],
      },
      contactGroups: {
        contactGroups: [
          { resourceName: 'contactGroups/board', name: 'Board', formattedName: 'Board', groupType: 'USER_CONTACT_GROUP' },
          { resourceName: 'contactGroups/myContacts', name: 'myContacts', formattedName: 'My Contacts', groupType: 'SYSTEM_CONTACT_GROUP' },
          { resourceName: 'contactGroups/starred', name: 'starred', formattedName: 'Starred', groupType: 'SYSTEM_CONTACT_GROUP' },
        ],
      },
    }
    const [account] = (await import('../accounts/accounts.ts')).listAccounts()
    expect(await googleGroups()).toEqual([
      {
        id: 'contactGroups/board',
        name: 'Board',
        account: account.id,
        members: [
          { name: 'Anna Berg', address: 'anna@example.com' },
          { name: 'Ben Kurz', address: 'ben@example.com' },
        ],
      },
    ])
  })

  it('has none when the sign-in may not read contacts', async () => {
    google('me@gmail.com')
    people['me@gmail.com'] = { refuse: { 'people/me/connections': NO_CONTACTS } }
    expect(await googleGroups()).toEqual([])
  })

  it('leaves out one just deleted, which Google lists for a while after', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    google('me@gmail.com')
    const label = (id, name) => ({ resourceName: `contactGroups/${id}`, name, formattedName: name, groupType: 'USER_CONTACT_GROUP' })
    people['me@gmail.com'] = { contactGroups: { contactGroups: [label('board', 'Board'), label('club', 'Club')] } }
    const [account] = (await import('../accounts/accounts.ts')).listAccounts()
    labelDeleted(account.id, 'contactGroups/club')
    forget(account.id)
    expect((await googleGroups()).map((g) => g.name)).toEqual(['Board'])
    vi.advanceTimersByTime(10 * 60_000 + 1000)
    forget(account.id)
    expect((await googleGroups()).map((g) => g.name)).toEqual(['Board', 'Club'])
  })
})

describe('pictures from Microsoft', () => {
  const microsoft = (email) => saveAccount({ kind: 'microsoft', name: '', email, username: email, imap: { host: 'outlook.office365.com', port: 993 }, smtp: { host: 'smtp.office365.com', port: 587 } })
  const jpeg = (text) => ({ type: 'image/jpeg', text })
  const NOT_ALLOWED = new Error('AADSTS65001: The user or administrator has not consented to use the application with ID ’ff07…’ named ’Dispatch’.')
  const asked = () => graphRequests.map((r) => `${r.asker} ${r.path}`)

  it('shows a work account’s own picture and its colleagues’, with a token for pictures alone', async () => {
    const me = microsoft('mila@northwind.test')
    graph['mila@northwind.test'] = { me: jpeg('fynn'), 'users/paul@northwind.test': { type: 'image/png', text: 'paul' } }
    expect(await pictureOf('mila@northwind.test')).toEqual({ type: 'image/jpeg', data: Buffer.from('fynn') })
    expect(await pictureOf('paul@northwind.test')).toEqual({ type: 'image/png', data: Buffer.from('paul') })
    expect(asked()).toEqual(['mila@northwind.test me', 'mila@northwind.test users/paul@northwind.test'])
    expect(oauth.accessToken).toHaveBeenCalledWith(me, PHOTO_SCOPE)
    expect(oauth.accessToken).not.toHaveBeenCalledWith(me)
  })

  it('asks once about someone without a picture, or whom the organisation doesn’t know', async () => {
    microsoft('mila@northwind.test')
    graph['mila@northwind.test'] = { 'users/bad%20address@northwind.test': 400 }
    expect(await pictureOf('anna@example.com')).toBeUndefined()
    expect(await pictureOf('anna@example.com')).toBeUndefined()
    expect(await pictureOf('bad address@northwind.test')).toBeUndefined()
    expect(asked()).toEqual(['mila@northwind.test users/anna@example.com', 'mila@northwind.test users/bad%20address@northwind.test'])
  })

  it('asks Graph nothing until an admin allows pictures, and asks for the token again six hours later, the last answer standing in meanwhile', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    microsoft('mila@northwind.test')
    graph['mila@northwind.test'] = { 'users/paul@northwind.test': jpeg('paul') }
    refused.set('mila@northwind.test', NOT_ALLOWED)
    expect(await pictureOf('paul@northwind.test')).toBeUndefined()
    expect(await pictureOf('anna@northwind.test')).toBeUndefined()
    expect(oauth.accessToken).toHaveBeenCalledTimes(1)
    expect(graphRequests).toEqual([])

    refused.clear()
    vi.advanceTimersByTime(6 * 3600_000 - 1000)
    expect(await pictureOf('paul@northwind.test')).toBeUndefined()
    vi.advanceTimersByTime(2000)
    expect(await pictureOf('paul@northwind.test')).toBeUndefined()
    await vi.waitFor(async () => expect(await pictureOf('paul@northwind.test')).toEqual({ type: 'image/jpeg', data: Buffer.from('paul') }))
  })

  it('asks for the token again ten minutes later when Microsoft can’t be reached', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    microsoft('mila@northwind.test')
    graph['mila@northwind.test'] = { 'users/paul@northwind.test': jpeg('paul') }
    refused.set('mila@northwind.test', new TypeError('fetch failed'))
    expect(await pictureOf('paul@northwind.test')).toBeUndefined()
    refused.clear()
    vi.advanceTimersByTime(9 * 60_000)
    expect(await pictureOf('paul@northwind.test')).toBeUndefined()
    vi.advanceTimersByTime(2 * 60_000)
    expect(await pictureOf('paul@northwind.test')).toEqual({ type: 'image/jpeg', data: Buffer.from('paul') })
  })

  it('asks Graph again ten minutes later when it fails', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    microsoft('mila@northwind.test')
    graph['mila@northwind.test'] = { 'users/paul@northwind.test': 503 }
    expect(await pictureOf('paul@northwind.test')).toBeUndefined()
    graph['mila@northwind.test']['users/paul@northwind.test'] = jpeg('paul')
    vi.advanceTimersByTime(9 * 60_000)
    expect(await pictureOf('paul@northwind.test')).toBeUndefined()
    vi.advanceTimersByTime(2 * 60_000)
    expect(await pictureOf('paul@northwind.test')).toEqual({ type: 'image/jpeg', data: Buffer.from('paul') })
    expect(graphRequests).toHaveLength(2)
  })

  it('finds a colleague’s picture for the mail of every account, through whichever account knows them', async () => {
    microsoft('mila@northwind.test')
    microsoft('fynn@uni.test')
    graph['fynn@uni.test'] = { 'users/prof@uni.test': jpeg('prof') }
    expect(await pictureOf('prof@uni.test')).toEqual({ type: 'image/jpeg', data: Buffer.from('prof') })
    expect(new Set(asked())).toEqual(new Set(['mila@northwind.test users/prof@uni.test', 'fynn@uni.test users/prof@uni.test']))
  })

  it('prefers the picture Google has, without asking Microsoft', async () => {
    google('me@gmail.com')
    microsoft('mila@northwind.test')
    people['me@gmail.com'] = { connections: { connections: [person('https://photos/paul', 'paul@northwind.test')] } }
    expect(await photoOf('paul@northwind.test')).toEqual({ url: 'https://photos/paul' })
    expect(graphRequests).toEqual([])
  })

  it('asks again once the account is forgotten', async () => {
    const me = microsoft('mila@northwind.test')
    expect(await pictureOf('paul@northwind.test')).toBeUndefined()
    graph['mila@northwind.test'] = { 'users/paul@northwind.test': jpeg('paul') }
    forget(me.id)
    expect(await pictureOf('paul@northwind.test')).toEqual({ type: 'image/jpeg', data: Buffer.from('paul') })
  })

  it('asks nobody about what is no address', async () => {
    google('me@gmail.com')
    microsoft('mila@northwind.test')
    expect(await pictureOf('')).toBeUndefined()
    expect(await pictureOf('undisclosed-recipients')).toBeUndefined()
    expect(oauth.accessToken).not.toHaveBeenCalled()
  })
})

describe('who people are', () => {
  const microsoft = (email) => saveAccount({ kind: 'microsoft', name: '', email, username: email, imap: { host: 'outlook.office365.com', port: 993 }, smtp: { host: 'smtp.office365.com', port: 587 } })
  const NOT_ALLOWED = new Error('AADSTS65001: The user or administrator has not consented to use the application with ID ’ff07…’ named ’Dispatch’.')

  it('knows a Google contact’s name, other addresses, organisation and title, from the same lookup as pictures', async () => {
    google('me@gmail.com')
    people['me@gmail.com'] = {
      connections: {
        connections: [
          {
            names: [{ displayName: 'Anna Weber' }],
            // A type Google offers is no label; one typed in is.
            emailAddresses: [{ value: 'Anna.Weber@acme.de', type: 'work' }, { value: 'anna@weber-studio.de', type: 'Studio' }],
            organizations: [{ name: 'Old Job' }, { name: 'Acme GmbH', title: 'Product Lead', department: 'Product', metadata: { primary: true } }],
          },
        ],
      },
      otherContacts: { otherContacts: [{ names: [{ displayName: 'Ben' }], emailAddresses: [{ value: 'ben@example.com' }] }] },
    }
    expect(await profileOf('anna.weber@acme.de')).toEqual({
      name: 'Anna Weber',
      addresses: ['anna@weber-studio.de'],
      labels: { 'anna@weber-studio.de': 'Studio' },
      organization: 'Acme GmbH',
      title: 'Product Lead',
      department: 'Product',
    })
    expect(await profileOf('ben@example.com')).toEqual({ name: 'Ben' })
    expect(await profileOf('stranger@example.com')).toBeUndefined()
    await pictureOf('anna@weber-studio.de')
    expect(requests.filter((r) => r.path === 'people/me/connections')).toHaveLength(1)
  })

  it('asks Graph for a colleague’s title and department with a token for User.Read.All', async () => {
    const me = microsoft('mila@northwind.test')
    graph['mila@northwind.test'] = {
      'users/paul@northwind.test': {
        json: { displayName: 'Paul Meier', jobTitle: 'Head of Events', department: 'Events', companyName: null, mail: 'Paul@northwind.test', proxyAddresses: ['SMTP:Paul@northwind.test', 'smtp:pm@northwind.test', 'X500:/o=x'] },
      },
    }
    expect(await profileOf('paul@northwind.test')).toEqual({ name: 'Paul Meier', addresses: ['pm@northwind.test'], title: 'Head of Events', department: 'Events' })
    expect(oauth.accessToken).toHaveBeenCalledWith(me, PROFILE_SCOPE)
    expect(graphRequests[0].select).toBe('displayName,jobTitle,department,companyName,mail,proxyAddresses')
  })

  it('looks for a colleague by address where it isn’t the name they sign in with', async () => {
    microsoft('mila@northwind.test')
    graph['mila@northwind.test'] = { "users where mail eq 'lea@northwind.test'": { json: { value: [{ displayName: 'Lea Brandt', jobTitle: 'Finance' }] } } }
    expect(await profileOf('lea@northwind.test')).toEqual({ name: 'Lea Brandt', title: 'Finance' })
    expect(graphRequests.map((r) => r.path)).toEqual(['users/lea@northwind.test', "users where mail eq 'lea@northwind.test'"])
  })

  it('asks Graph nothing about people until an admin allows User.Read.All, whatever it allows for pictures', async () => {
    microsoft('mila@northwind.test')
    graph['mila@northwind.test'] = { 'users/paul@northwind.test': { json: { displayName: 'Paul Meier' } } }
    refused.set(`mila@northwind.test ${PROFILE_SCOPE}`, NOT_ALLOWED)
    expect(await profileOf('paul@northwind.test')).toBeUndefined()
    expect(await profileOf('anna@northwind.test')).toBeUndefined()
    expect(graphRequests).toEqual([])
  })

  it('reads what a Google contact holds besides, and the birthdays of contacts without an address and of the account itself', async () => {
    google('me@gmail.com')
    people['me@gmail.com'] = {
      me: { names: [{ displayName: 'Me' }], emailAddresses: [{ value: 'me@gmail.com' }], birthdays: [{ date: { month: 8, day: 3 } }] },
      connections: {
        connections: [
          {
            resourceName: 'people/c1',
            names: [{ displayName: 'Anna' }],
            emailAddresses: [{ value: 'anna@example.com' }],
            phoneNumbers: [{ value: '+49 170 1', type: 'mobile' }, { value: '+49 30 2', type: 'workFax' }],
            addresses: [{ type: 'home', streetAddress: 'Torstraße 1', postalCode: '10119', city: 'Berlin', country: 'Germany' }],
            birthdays: [{ text: 'May 17' }, { date: { year: 1990, month: 5, day: 17 } }],
            urls: [{ value: 'anna.example' }],
            biographies: [{ value: 'Tea' }],
          },
          { resourceName: 'people/c2', names: [{ displayName: 'Grandma' }], birthdays: [{ date: { year: 1940, month: 3, day: 2 } }] },
          { resourceName: 'people/c3', names: [{ displayName: 'Plumber' }], phoneNumbers: [{ value: '+49 170 9' }] },
        ],
      },
    }
    expect((await savedContacts()).get('anna@example.com').details).toEqual({
      phones: [
        { kind: 'mobile', value: '+49 170 1' },
        { kind: 'other', value: '+49 30 2' },
      ],
      places: [{ kind: 'home', street: 'Torstraße 1', city: 'Berlin', region: '', postalCode: '10119', country: 'Germany' }],
      birthday: '1990-05-17',
      websites: ['anna.example'],
      notes: 'Tea',
    })
    expect(await unaddressed()).toEqual([
      { name: 'Me', details: { ...noDetails(), birthday: '--08-03' } },
      { name: 'Grandma', details: { ...noDetails(), birthday: '1940-03-02' }, place: { account: expect.any(String), contact: 'people/c2' } },
    ])
  })

  it('takes what Google knows first, and what it doesn’t from Microsoft', async () => {
    google('me@gmail.com')
    microsoft('mila@northwind.test')
    people['me@gmail.com'] = { connections: { connections: [{ names: [{ displayName: 'Paul' }], emailAddresses: [{ value: 'paul@northwind.test' }] }] } }
    graph['mila@northwind.test'] = { 'users/paul@northwind.test': { json: { displayName: 'Paul Meier', jobTitle: 'Head of Events' } } }
    expect(await profileOf('paul@northwind.test')).toEqual({ name: 'Paul', title: 'Head of Events' })
  })
})

describe('Outlook contacts', () => {
  const microsoft = (email) => saveAccount({ kind: 'microsoft', name: '', email, username: email, imap: { host: 'outlook.office365.com', port: 993 }, smtp: { host: 'smtp.office365.com', port: 587 } })

  it('reads them whole, every page, once the account allows Contacts.Read, for People and who they are', async () => {
    const me = microsoft('mila@northwind.test')
    contactsAllowed.add('mila@northwind.test')
    graph['mila@northwind.test'] = {
      'me/contacts': {
        json: {
          // Outlook names an address by the contact's name, or by the address itself; Dispatch writes its label after the name.
          value: [{ id: 'AAMk1', displayName: 'Mara Köhler', companyName: 'Northwind', jobTitle: 'Designer', emailAddresses: [{ address: 'Mara@northwind.test', name: 'Mara Köhler - Studio' }, { address: 'mara@home.test', name: 'Mara Köhler (mara@home.test)' }] }],
          '@odata.nextLink': 'https://graph.microsoft.com/v1.0/me/contacts?$skip=500',
        },
      },
      'me/contacts skip 500': { json: { value: [{ displayName: 'Tom Becker', emailAddresses: [{ address: 'tom@becker.test' }, { name: 'no address' }] }] } },
    }
    const saved = await savedContacts()
    expect([...saved.keys()]).toEqual(['mara@northwind.test', 'mara@home.test', 'tom@becker.test'])
    expect(saved.get('mara@northwind.test')).toEqual({
      name: 'Mara Köhler',
      addresses: ['mara@home.test'],
      labels: { 'mara@northwind.test': 'Studio' },
      organization: 'Northwind',
      title: 'Designer',
      department: undefined,
      saved: true,
      place: { account: me.id, contact: 'AAMk1' },
      details: noDetails(),
    })
    expect(await profileOf('tom@becker.test')).toEqual({ name: 'Tom Becker' })
    expect(oauth.accessToken).toHaveBeenCalledWith(me, CONTACTS_SCOPE)
    // First what folder its contacts are in, for Graph's delta, then them.
    expect(graphRequests.map((r) => r.select).slice(0, 2)).toEqual(['parentFolderId', `id,displayName,emailAddresses,companyName,jobTitle,department,lastModifiedDateTime,${OUTLOOK_DETAILS}`])
  })

  it('reads what a contact holds besides, a birthday on the day Outlook meant, and keeps those without an address who have a birthday', async () => {
    microsoft('mila@northwind.test')
    contactsAllowed.add('mila@northwind.test')
    graph['mila@northwind.test'] = {
      'me/contacts': {
        json: {
          value: [
            {
              id: 'AAMk1',
              displayName: 'Mara Köhler',
              emailAddresses: [{ address: 'mara@northwind.test' }],
              mobilePhone: '+49 170 1',
              homePhones: ['+49 30 2'],
              businessPhones: [],
              homeAddress: {},
              businessAddress: { street: 'Torstraße 1', city: 'Berlin', postalCode: '10119', countryOrRegion: 'Germany' },
              // Midnight in Berlin, as an older Outlook wrote it.
              birthday: '1990-05-16T22:00:00Z',
              businessHomePage: 'northwind.test',
              personalNotes: 'Tea',
            },
            { id: 'AAMk2', displayName: 'Grandpa', emailAddresses: [], birthday: '1604-02-29T11:59:00Z' },
            { id: 'AAMk3', displayName: 'Plumber', emailAddresses: [], mobilePhone: '+49 170 9' },
          ],
        },
      },
    }
    expect((await savedContacts()).get('mara@northwind.test').details).toEqual({
      phones: [
        { kind: 'mobile', value: '+49 170 1' },
        { kind: 'home', value: '+49 30 2' },
      ],
      places: [{ kind: 'work', street: 'Torstraße 1', city: 'Berlin', region: '', postalCode: '10119', country: 'Germany' }],
      birthday: '1990-05-17',
      websites: ['northwind.test'],
      notes: 'Tea',
    })
    expect(await unaddressed()).toEqual([{ name: 'Grandpa', details: { ...noDetails(), birthday: '--02-29' }, place: { account: expect.any(String), contact: 'AAMk2' } }])
  })

  it('reads every contact folder too, and the folders in those, as Outlook lists them all', async () => {
    microsoft('mila@northwind.test')
    contactsAllowed.add('mila@northwind.test')
    graph['mila@northwind.test'] = {
      'me/contacts': { json: { value: [] } },
      'me/contactFolders': { json: { value: [{ id: 'work/1' }] } },
      'me/contactFolders/work%2F1/contacts': { json: { value: [{ displayName: 'Mara', emailAddresses: [{ address: 'mara@northwind.test' }] }] } },
      'me/contactFolders/work%2F1/childFolders': { json: { value: [{ id: 'team' }] } },
      'me/contactFolders/team/contacts': { json: { value: [{ displayName: 'Tom', emailAddresses: [{ address: 'tom@becker.test' }] }] } },
    }
    expect([...(await savedContacts()).keys()]).toEqual(['mara@northwind.test', 'tom@becker.test'])
  })

  it('asks Graph for none until the account allows it, and has none to give', async () => {
    microsoft('mila@northwind.test')
    graph['mila@northwind.test'] = { 'me/contacts': { json: { value: [{ displayName: 'Mara', emailAddresses: [{ address: 'mara@northwind.test' }] }] } } }
    expect((await savedContacts()).size).toBe(0)
    expect(graphRequests.filter((r) => r.path === 'me/contacts')).toEqual([])
  })
})

describe('accounts’ contacts in the Address books sheet', () => {
  const microsoft = (email) => saveAccount({ kind: 'microsoft', name: '', email, username: email, imap: { host: 'outlook.office365.com', port: 993 }, smtp: { host: 'smtp.office365.com', port: 587 } })
  const imap = (email) => saveAccount({ kind: 'password', name: '', email, username: email, imap: { host: 'imap.example', port: 993 }, smtp: { host: 'smtp.example', port: 465 } })

  it('says how many addresses each Google and Outlook account has saved, not counting other contacts, and leaves out IMAP accounts', async () => {
    const g = google('me@gmail.com')
    const m = microsoft('mila@northwind.test')
    imap('me@example.com')
    contactsAllowed.add('mila@northwind.test')
    people['me@gmail.com'] = {
      me: person('https://photos/me', 'me@gmail.com'),
      connections: { connections: [person('https://photos/anna', 'anna@example.com', 'anna@home.test'), person('https://photos/ben', 'ben@example.com')] },
      otherContacts: { otherContacts: [person('https://photos/x', 'stranger@example.com')] },
    }
    graph['mila@northwind.test'] = { 'me/contacts': { json: { value: [{ displayName: 'Mara', emailAddresses: [{ address: 'mara@northwind.test' }] }] } } }
    expect(await accountContacts()).toEqual([
      { account: g.id, count: 3, error: null, allowed: true, checked: expect.any(String) },
      { account: m.id, count: 1, error: null, allowed: true, checked: expect.any(String) },
    ])
  })

  it('says when an account hasn’t allowed its contacts, Google’s unticked or Outlook’s not asked for', async () => {
    google('me@gmail.com')
    microsoft('mila@northwind.test')
    people['me@gmail.com'] = { me: person('https://photos/me', 'me@gmail.com'), refuse: { 'people/me/connections': NO_CONTACTS } }
    expect((await accountContacts()).map((c) => [c.allowed, c.count])).toEqual([
      [false, 0],
      [false, null],
    ])
  })

  it('says what went wrong, and reads them again when asked, as once allowed', async () => {
    const g = google('me@gmail.com')
    const m = microsoft('mila@northwind.test')
    people['me@gmail.com'] = { refuse: { 'people/me': { status: 403, error: { message: 'People API has not been used in project 1 before or it is disabled.' } } } }
    const [first] = await accountContacts()
    expect(first).toMatchObject({ error: 'People API has not been used in project 1 before or it is disabled.', count: null })

    delete people['me@gmail.com'].refuse
    people['me@gmail.com'].connections = { connections: [person('https://photos/anna', 'anna@example.com')] }
    expect(await readContactsAgain(g)).toMatchObject({ error: null, count: 1, allowed: true })

    contactsAllowed.add('mila@northwind.test')
    graph['mila@northwind.test'] = { 'me/contacts': { json: { value: [{ displayName: 'Mara', emailAddresses: [{ address: 'mara@northwind.test' }] }] } } }
    expect(await readContactsAgain(m)).toMatchObject({ allowed: true, count: 1 })
    expect((await savedContacts()).has('mara@northwind.test')).toBe(true)
  })
})
