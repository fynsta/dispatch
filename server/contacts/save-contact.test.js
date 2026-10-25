import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/electron.js'
import { saveAccount } from '../accounts/accounts.js'
import { CONTACTS_WRITE_SCOPE } from '../accounts/graph.js'
import { changeGoogleGroup, newGoogleGroup, saveContact } from './save-contact.js'

// Google grants the accounts in `googleAllowed` the contacts scope; Microsoft gives a token for Contacts.ReadWrite to
// those in `microsoftAllowed`, and refuses the rest as before they allow it.
const oauth = vi.hoisted(() => ({ GOOGLE_CONTACTS_WRITE_SCOPE: 'https://www.googleapis.com/auth/contacts', accessToken: vi.fn(), hasScope: vi.fn() }))
vi.mock('../accounts/oauth.js', () => oauth)
const pictures = vi.hoisted(() => ({ savedContacts: vi.fn(), forget: vi.fn() }))
vi.mock('./pictures.js', () => pictures)

let googleAllowed
let microsoftAllowed
// What Google's People API and Graph were sent, and what they answer: a status and body by host, else a contact made.
let requests
let answers
// The Google account's contacts, as its connections list them, a page at a time.
let connections
const fetch = vi.fn(async (url, init) => {
  const { host, pathname, searchParams } = new URL(url)
  requests.push({ host, path: pathname, params: searchParams, token: init.headers.authorization, method: init.method, body: init.body && JSON.parse(init.body) })
  if (pathname === '/v1/people/me/connections') {
    const page = Number(searchParams.get('pageToken') ?? 0)
    return Response.json({ connections: connections[page] ?? [], ...(connections[page + 1] && { nextPageToken: String(page + 1) }) })
  }
  const [status, body] = answers[host] ?? [200, { resourceName: pathname === '/v1/contactGroups' ? 'contactGroups/new1' : 'people/c1' }]
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
})

const add = (kind, email) => saveAccount({ kind, name: '', email, username: email, imap: { host: 'imap.example', port: 993 }, smtp: { host: 'smtp.example', port: 465 } })
let google
let microsoft

beforeEach(() => {
  connections = []
  googleAllowed = new Set()
  microsoftAllowed = new Set()
  requests = []
  answers = {}
  google = add('google', 'me@gmail.com')
  microsoft = add('microsoft', 'me@northwind.test')
  oauth.hasScope.mockImplementation(async (account, scope) => scope === oauth.GOOGLE_CONTACTS_WRITE_SCOPE && googleAllowed.has(account.id))
  oauth.accessToken.mockImplementation(async (account, scope) => {
    if (!scope) return `mail-${account.email}`
    expect(scope).toBe(CONTACTS_WRITE_SCOPE)
    if (!microsoftAllowed.has(account.id)) throw new Error('AADSTS65001: The user or administrator has not consented to use the application.')
    return `contacts-${account.email}`
  })
  pictures.savedContacts.mockResolvedValue(new Map())
  vi.stubGlobal('fetch', fetch)
})

afterEach(() => {
  resetData()
  vi.unstubAllGlobals()
  fetch.mockClear()
  pictures.forget.mockClear()
})

describe('saving someone to Google contacts', () => {
  it('creates a contact with their name, address and organisation, and forgets the contacts read before', async () => {
    googleAllowed.add(google.id)
    await saveContact(google, { address: ' Anna@Acme.example ', name: 'Anna Schmidt', organization: 'Acme GmbH' })
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({ host: 'people.googleapis.com', path: '/v1/people:createContact', method: 'POST', token: 'Bearer mail-me@gmail.com' })
    expect(requests[0].body).toEqual({ names: [{ unstructuredName: 'Anna Schmidt' }], emailAddresses: [{ value: 'anna@acme.example' }], organizations: [{ name: 'Acme GmbH' }] })
    expect(pictures.forget).toHaveBeenCalledWith(google.id)
  })

  it('writes no name or organisation it doesn’t know', async () => {
    googleAllowed.add(google.id)
    await saveContact(google, { address: 'ben@gmail.com' })
    expect(requests[0].body).toEqual({ emailAddresses: [{ value: 'ben@gmail.com' }] })
  })

  it('asks for the permission while the account hasn’t allowed it, and sends nothing', async () => {
    await expect(saveContact(google, { address: 'anna@acme.example', name: 'Anna' })).rejects.toMatchObject({ access: 'google', permission: 'save-contacts' })
    expect(requests).toEqual([])
    expect(pictures.forget).not.toHaveBeenCalled()
  })

  it('asks for it too where Google says the token’s scopes aren’t enough', async () => {
    googleAllowed.add(google.id)
    answers['people.googleapis.com'] = [403, { error: { message: 'Request had insufficient authentication scopes.', details: [{ reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' }] } }]
    await expect(saveContact(google, { address: 'anna@acme.example' })).rejects.toMatchObject({ access: 'google', permission: 'save-contacts' })
  })

  it('says what else Google refused', async () => {
    googleAllowed.add(google.id)
    answers['people.googleapis.com'] = [429, { error: { message: 'Quota exceeded.' } }]
    await expect(saveContact(google, { address: 'anna@acme.example' })).rejects.toThrow('Quota exceeded.')
    expect(pictures.forget).not.toHaveBeenCalled()
  })
})

describe('saving someone to Outlook contacts', () => {
  it('creates a contact with their name split as Outlook shows it, their address and their company', async () => {
    microsoftAllowed.add(microsoft.id)
    await saveContact(microsoft, { address: 'paul@acme.example', name: 'Paul van der Berg', organization: 'Acme GmbH' })
    expect(requests[0]).toMatchObject({ host: 'graph.microsoft.com', path: '/v1.0/me/contacts', method: 'POST', token: 'Bearer contacts-me@northwind.test' })
    expect(requests[0].body).toEqual({
      displayName: 'Paul van der Berg',
      givenName: 'Paul',
      surname: 'van der Berg',
      emailAddresses: [{ address: 'paul@acme.example', name: 'Paul van der Berg' }],
      companyName: 'Acme GmbH',
    })
    expect(pictures.forget).toHaveBeenCalledWith(microsoft.id)
  })

  it('asks for Contacts.ReadWrite until it is allowed, and where Graph refuses it', async () => {
    await expect(saveContact(microsoft, { address: 'paul@acme.example' })).rejects.toMatchObject({ access: 'microsoft', permission: 'save-contacts' })
    expect(requests).toEqual([])
    microsoftAllowed.add(microsoft.id)
    answers['graph.microsoft.com'] = [403, { error: { code: 'ErrorAccessDenied', message: 'Access is denied.' } }]
    await expect(saveContact(microsoft, { address: 'paul@acme.example' })).rejects.toMatchObject({ access: 'microsoft', message: 'Access is denied.' })
  })
})

describe('what it never does', () => {
  it('adds no one who is saved already, in any account', async () => {
    googleAllowed.add(google.id)
    pictures.savedContacts.mockResolvedValue(new Map([['anna@acme.example', { name: 'Anna Schmidt', saved: true }]]))
    await expect(saveContact(google, { address: 'ANNA@acme.example', name: 'Anna Schmidt' })).rejects.toThrow('Anna Schmidt is among your contacts already.')
    expect(requests).toEqual([])
  })

  it('has no contacts to write to in an account with a password, and takes only an address', async () => {
    await expect(saveContact(add('password', 'me@posteo.de'), { address: 'anna@acme.example' })).rejects.toThrow('Only Google and Microsoft accounts')
    googleAllowed.add(google.id)
    await expect(saveContact(google, { address: 'not an address' })).rejects.toThrow('That isn’t an address to save.')
    expect(requests).toEqual([])
  })
})

describe('Google labels', () => {
  const sent = (path) => requests.filter((r) => r.path === path).map((r) => r.body)

  it('makes one, once the account may change its contacts', async () => {
    await expect(newGoogleGroup(google, 'Book club')).rejects.toMatchObject({ access: 'google', permission: 'save-contacts' })
    googleAllowed.add(google.id)
    expect(await newGoogleGroup(google, 'Book club')).toBe('contactGroups/new1')
    expect(sent('/v1/contactGroups')).toEqual([{ contactGroup: { name: 'Book club' } }])
    expect(pictures.forget).toHaveBeenCalledWith(google.id)
  })

  it('puts a contact in, found among every page of contacts by address, and saves someone who isn’t one first', async () => {
    googleAllowed.add(google.id)
    connections = [[{ resourceName: 'people/anna', emailAddresses: [{ value: 'other@x.de' }] }], [{ resourceName: 'people/ben', emailAddresses: [{ value: 'Ben@x.de' }] }]]
    await changeGoogleGroup(google, 'contactGroups/club', { add: { address: 'ben@x.de', name: 'Ben' } })
    expect(sent('/v1/contactGroups/club/members:modify')).toEqual([{ resourceNamesToAdd: ['people/ben'] }])
    await changeGoogleGroup(google, 'contactGroups/club', { add: { address: 'mara@x.de', name: 'Mara Klein' } })
    expect(sent('/v1/people:createContact')).toEqual([{ names: [{ unstructuredName: 'Mara Klein' }], emailAddresses: [{ value: 'mara@x.de' }] }])
    expect(sent('/v1/contactGroups/club/members:modify').at(-1)).toEqual({ resourceNamesToAdd: ['people/c1'] })
  })

  it('takes out every contact with an address, and asks nothing of Google for one who isn’t a contact', async () => {
    googleAllowed.add(google.id)
    connections = [[{ resourceName: 'people/ben', emailAddresses: [{ value: 'ben@x.de' }] }, { resourceName: 'people/ben2', emailAddresses: [{ value: 'BEN@x.de' }] }]]
    await changeGoogleGroup(google, 'contactGroups/club', { remove: 'ben@x.de' })
    expect(sent('/v1/contactGroups/club/members:modify')).toEqual([{ resourceNamesToRemove: ['people/ben', 'people/ben2'] }])
    await changeGoogleGroup(google, 'contactGroups/club', { remove: 'nobody@x.de' })
    expect(sent('/v1/contactGroups/club/members:modify')).toHaveLength(1)
  })
})
