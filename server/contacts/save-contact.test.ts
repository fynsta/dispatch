import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/platform.ts'
import { standIn } from '../../test/stand-in.ts'
import { saveAccount } from '../accounts/accounts.ts'
import { GOOGLE_CONTACTS_WRITE_SCOPE } from '../accounts/google.ts'
import { CONTACTS_WRITE_SCOPE } from '../accounts/graph.ts'
import * as oauth from '../accounts/oauth.ts'
import * as saved from './saved.ts'
import { changeGoogleGroup, changeGoogleLabel, newGoogleGroup } from './google.ts'
import { editContact, importContacts, saveContact } from './save-contact.ts'
import { onWrite, reset, resume, settled, waitingOf } from './writing.ts'
import { callOffAnywhere, waitingEverywhere } from '../queue.ts'

let told
let notices

const save = async (account, person) => (await saveContact(account, person), await settled())

vi.mock('../accounts/oauth.ts', { spy: true })
vi.mock('./saved.ts', { spy: true })

let googleAllowed
let microsoftAllowed
let requests
let answers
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
  standIn(oauth, {
    hasScope: async (account, scope) => scope === GOOGLE_CONTACTS_WRITE_SCOPE && googleAllowed.has(account.id),
    accessToken: async (account, scope) => {
      if (!scope) return `mail-${account.email}`
      expect(scope).toBe(CONTACTS_WRITE_SCOPE)
      if (!microsoftAllowed.has(account.id)) throw new Error('AADSTS65001: The user or administrator has not consented to use the application.')
      return `contacts-${account.email}`
    },
  })
  standIn(saved, { savedContacts: async () => new Map(), forget: () => {}, labelDeleted: () => {} })
  vi.stubGlobal('fetch', fetch)
  told = 0
  notices = []
  onWrite({ changed: () => told++, notice: (text) => notices.push(text) })
})

afterEach(async () => {
  await settled()
  reset()
  resetData()
  vi.unstubAllGlobals()
  fetch.mockClear()
  saved.forget.mockClear()
})

describe('importing contacts', () => {
  const vcard = (...lines) => ['BEGIN:VCARD', 'VERSION:3.0', ...lines, 'END:VCARD', ''].join('\r\n')

  it('saves everyone new once, and counts the rest', async () => {
    googleAllowed.add(google.id)
    standIn(saved, { savedContacts: async () => new Map([['ben@example.com', { saved: true }]]) })
    const anna = vcard('FN:Anna Schmidt', 'ORG:Acme GmbH', 'EMAIL:Anna@acme.example', 'TEL;TYPE=CELL:+49 170 0000000')
    expect(await importContacts(google, [anna + vcard('FN:Ben', 'EMAIL:ben@example.com'), anna + vcard('FN:Plumber', 'TEL:+49 30 000000')])).toEqual({ added: 1, known: 2, withoutAddress: 1, failed: 0 })
    await settled()
    expect(requests).toHaveLength(1)
    expect(requests[0].body).toMatchObject({ names: [{ unstructuredName: 'Anna Schmidt' }], emailAddresses: [{ value: 'anna@acme.example' }], phoneNumbers: [{ value: '+49 170 0000000' }] })
  })

  it('asks for the permission before saving anyone', async () => {
    await expect(importContacts(google, [vcard('FN:Anna', 'EMAIL:anna@acme.example')])).rejects.toMatchObject({ access: 'google', permission: 'save-contacts' })
    expect(waitingOf('save')).toEqual([])
  })
})

describe('saving someone to Google contacts', () => {
  it('creates a contact with their name, address and organisation', async () => {
    googleAllowed.add(google.id)
    await save(google, { addresses: [' Anna@Acme.example '], name: 'Anna Schmidt', organization: 'Acme GmbH' })
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({ host: 'people.googleapis.com', path: '/v1/people:createContact', method: 'POST', token: 'Bearer mail-me@gmail.com' })
    expect(requests[0].body).toEqual({ names: [{ unstructuredName: 'Anna Schmidt' }], emailAddresses: [{ value: 'anna@acme.example' }], organizations: [{ name: 'Acme GmbH' }] })
    expect(saved.forget).toHaveBeenCalledWith(google.id)
  })

  it('writes no name or organisation it doesn’t know', async () => {
    googleAllowed.add(google.id)
    await save(google, { addresses: ['ben@gmail.com'] })
    expect(requests[0].body).toEqual({ emailAddresses: [{ value: 'ben@gmail.com' }] })
  })

  it('answers at once and tells every window, while Google takes its time', async () => {
    googleAllowed.add(google.id)
    let letGo
    fetch.mockImplementationOnce(async () => (await new Promise((resolve) => (letGo = resolve)), Response.json({ resourceName: 'people/c1' })))
    await saveContact(google, { addresses: ['anna@acme.example'], name: 'Anna' })
    expect(told).toBe(1)
    expect(waitingOf('save')).toMatchObject([{ address: 'anna@acme.example', name: 'Anna', place: { account: google.id } }])
    await vi.waitFor(() => expect(letGo).toBeTypeOf('function'))
    letGo()
    await settled()
    expect(waitingOf('save')).toEqual([])
    expect(told).toBe(2)
  })

  it('asks for the permission while the account hasn’t allowed it', async () => {
    await expect(saveContact(google, { addresses: ['anna@acme.example'], name: 'Anna' })).rejects.toMatchObject({ access: 'google', permission: 'save-contacts' })
    expect(requests).toEqual([])
    expect(saved.forget).not.toHaveBeenCalled()
  })

  it('says so where Google says the token’s scopes aren’t enough', async () => {
    googleAllowed.add(google.id)
    answers['people.googleapis.com'] = [403, { error: { message: 'Request had insufficient authentication scopes.', details: [{ reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' }] } }]
    await save(google, { addresses: ['anna@acme.example'] })
    expect(notices).toEqual(['Couldn’t save anna@acme.example to me@gmail.com: Google hasn’t allowed Dispatch to add to this account’s contacts.'])
  })

  it('says what else Google refused and does not try again', async () => {
    googleAllowed.add(google.id)
    answers['people.googleapis.com'] = [400, { error: { message: 'Invalid email address.' } }]
    await save(google, { addresses: ['anna@acme.example'], name: 'Anna' })
    expect(notices).toEqual(['Couldn’t save Anna to me@gmail.com: Invalid email address.'])
    expect(waitingOf('save')).toEqual([])
    expect(told).toBe(2)
    expect(saved.forget).not.toHaveBeenCalled()
  })

  it('is called off from the outbox without a word', async () => {
    googleAllowed.add(google.id)
    fetch.mockRejectedValueOnce(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }))
    await save(google, { addresses: ['anna@acme.example'], name: 'Anna' })
    notices.length = 0
    const [waiting] = waitingEverywhere().filter((w) => w.id.startsWith('people:'))
    expect(waiting).toMatchObject({ place: 'me@gmail.com' })
    expect(await callOffAnywhere(waiting.id)).toBe(true)
    expect(waitingOf('save')).toEqual([])
    expect(notices).toEqual([])
  })

  it('waits while Google can’t be reached', async () => {
    googleAllowed.add(google.id)
    fetch.mockRejectedValueOnce(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }))
    await save(google, { addresses: ['anna@acme.example'] })
    expect(notices).toEqual(['me@gmail.com is offline. Your changes wait until it’s back.'])
    expect(waitingOf('save')).toHaveLength(1)
    resume()
    await settled()
    expect(waitingOf('save')).toEqual([])
    expect(requests.at(-1).body).toEqual({ emailAddresses: [{ value: 'anna@acme.example' }] })
  })
})

describe('saving someone to Outlook contacts', () => {
  it('creates an Outlook contact with their name split as Outlook shows it', async () => {
    microsoftAllowed.add(microsoft.id)
    await save(microsoft, { addresses: ['paul@acme.example'], name: 'Paul van der Berg', organization: 'Acme GmbH' })
    expect(requests[0]).toMatchObject({ host: 'graph.microsoft.com', path: '/v1.0/me/contacts', method: 'POST', token: 'Bearer contacts-me@northwind.test' })
    expect(requests[0].body).toEqual({
      displayName: 'Paul van der Berg',
      givenName: 'Paul',
      surname: 'van der Berg',
      emailAddresses: [{ address: 'paul@acme.example', name: 'Paul van der Berg' }],
      companyName: 'Acme GmbH',
    })
    expect(saved.forget).toHaveBeenCalledWith(microsoft.id)
  })

  it('asks for Contacts.ReadWrite until it is allowed', async () => {
    await expect(saveContact(microsoft, { addresses: ['paul@acme.example'] })).rejects.toMatchObject({ access: 'microsoft', permission: 'save-contacts' })
    expect(requests).toEqual([])
    microsoftAllowed.add(microsoft.id)
    answers['graph.microsoft.com'] = [403, { error: { code: 'ErrorAccessDenied', message: 'Access is denied.' } }]
    await save(microsoft, { addresses: ['paul@acme.example'] })
    expect(notices).toEqual(['Couldn’t save paul@acme.example to me@northwind.test: Access is denied.'])
  })
})

describe('what it never does', () => {
  it('adds no one who is saved already, in any account', async () => {
    googleAllowed.add(google.id)
    vi.mocked(saved.savedContacts).mockResolvedValue(new Map([['anna@acme.example', { name: 'Anna Schmidt', saved: true }]]))
    await expect(saveContact(google, { addresses: ['new@acme.example', 'ANNA@acme.example'], name: 'Anna Second' })).rejects.toThrow('Anna Schmidt is among your contacts already.')
    expect(requests).toEqual([])
  })

  it('has no contacts to write to in an account with a password', async () => {
    await expect(saveContact(add('password', 'me@posteo.de'), { addresses: ['anna@acme.example'] })).rejects.toThrow('Only Google and Microsoft accounts')
    googleAllowed.add(google.id)
    await expect(saveContact(google, { addresses: ['not an address'] })).rejects.toThrow('not an address isn’t an address.')
    await expect(saveContact(google, { name: 'Anna' })).rejects.toThrow('A contact needs an address.')
    expect(requests).toEqual([])
  })
})

describe('saving a contact with more than a name, an address and an organisation', () => {
  const nora = { name: 'Nora Neu', organization: 'Neu AG', title: 'Lead', addresses: ['nora@neu.example', 'Nora@Home.example'], labels: { 'nora@home.example': 'Privat' } }

  it('makes a Google contact with all of it at once', async () => {
    googleAllowed.add(google.id)
    await save(google, { ...nora, details: { phones: [{ kind: 'mobile', value: '+49 170 1' }], notes: 'Met in Bonn' } })
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({
      path: '/v1/people:createContact',
      body: {
        names: [{ unstructuredName: 'Nora Neu' }],
        emailAddresses: [{ value: 'nora@neu.example' }, { value: 'nora@home.example', type: 'Privat' }],
        organizations: [{ name: 'Neu AG', title: 'Lead' }],
        phoneNumbers: [{ value: '+49 170 1', type: 'mobile' }],
        biographies: [{ value: 'Met in Bonn' }],
      },
    })
  })

  it('makes an Outlook contact with all of it at once', async () => {
    microsoftAllowed.add(microsoft.id)
    answers['graph.microsoft.com'] = [200, { id: 'o1', displayName: 'Nora Neu' }]
    await save(microsoft, { ...nora, details: { phones: [{ kind: 'mobile', value: '+49 170 1' }] } })
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({
      path: '/v1.0/me/contacts',
      method: 'POST',
      body: {
        displayName: 'Nora Neu',
        companyName: 'Neu AG',
        jobTitle: 'Lead',
        emailAddresses: [{ address: 'nora@neu.example', name: 'Nora Neu' }, { address: 'nora@home.example', name: 'Nora Neu - Privat' }],
        mobilePhone: '+49 170 1',
      },
    })
  })
})

describe('editing a contact', () => {
  const edit = async (address, fields) => (await editContact(address, fields), await settled())
  const anna = { name: 'Anna Weber', organization: 'Northwind', title: 'Lead', addresses: ['anna@weber.de', 'anna@acme.example'] }

  it('changes a Google contact where it is kept', async () => {
    googleAllowed.add(google.id)
    vi.mocked(saved.savedContacts).mockResolvedValue(new Map([['anna@acme.example', { name: 'A. Weber', addresses: [], saved: true, place: { account: google.id, contact: 'people/anna' } }]]))
    answers['people.googleapis.com'] = [200, { etag: 'e1', emailAddresses: [{ value: 'Anna@acme.example', type: 'work', metadata: { primary: true } }], organizations: [{ name: 'Acme', department: 'Design' }] }]
    await edit('anna@acme.example', anna)
    const update = requests.find((r) => r.path === '/v1/people/anna:updateContact')
    expect(update.params.get('updatePersonFields')).toBe('names,emailAddresses,organizations')
    expect(update.body).toEqual({
      etag: 'e1',
      names: [{ unstructuredName: 'Anna Weber' }],
      emailAddresses: [{ value: 'anna@weber.de' }, { value: 'Anna@acme.example', type: 'work' }],
      organizations: [{ name: 'Northwind', department: 'Design', title: 'Lead' }],
    })
    expect(saved.forget).toHaveBeenCalledWith(google.id)
  })

  it('labels a Google contact’s addresses as their type', async () => {
    googleAllowed.add(google.id)
    vi.mocked(saved.savedContacts).mockResolvedValue(new Map([['anna@acme.example', { name: 'Anna Weber', saved: true, place: { account: google.id, contact: 'people/anna' } }]]))
    answers['people.googleapis.com'] = [200, { etag: 'e1', names: [{ displayName: 'Anna Weber' }], emailAddresses: [{ value: 'anna@acme.example', type: 'Studio', formattedType: 'Studio' }] }]
    await edit('anna@acme.example', { ...anna, labels: { 'Anna@Weber.de': ' Privat ', 'gone@x.de': 'Gone' } })
    expect(requests.find((r) => r.path === '/v1/people/anna:updateContact').body.emailAddresses).toEqual([{ value: 'anna@weber.de', type: 'Privat' }, { value: 'anna@acme.example' }])
  })

  it('writes a Google contact’s details', async () => {
    googleAllowed.add(google.id)
    vi.mocked(saved.savedContacts).mockResolvedValue(new Map([['anna@acme.example', { name: 'Anna Weber', saved: true, place: { account: google.id, contact: 'people/anna' } }]]))
    answers['people.googleapis.com'] = [200, { etag: 'e1', names: [{ displayName: 'Anna Weber' }], phoneNumbers: [{ value: '+49 30 2', type: 'workFax', formattedType: 'Work Fax', metadata: { primary: true } }] }]
    const details = {
      phones: [
        { kind: 'other', value: '+49 30 2' },
        { kind: 'mobile', value: ' +49 170 1 ' },
      ],
      places: [{ kind: 'home', street: 'Torstraße 1\nHof 2', city: 'Berlin', region: '', postalCode: '10119', country: 'Germany' }],
      birthday: '--05-17',
      websites: ['anna.example'],
      notes: 'Tea',
    }
    await edit('anna@acme.example', { ...anna, name: 'Anna Weber', details })
    const update = requests.find((r) => r.path === '/v1/people/anna:updateContact')
    expect(update.params.get('updatePersonFields')).toBe('names,emailAddresses,organizations,phoneNumbers,addresses,birthdays,urls,biographies')
    expect(update.body).toMatchObject({
      phoneNumbers: [
        { value: '+49 30 2', type: 'workFax', formattedType: 'Work Fax' },
        { value: '+49 170 1', type: 'mobile' },
      ],
      addresses: [{ type: 'home', streetAddress: 'Torstraße 1', extendedAddress: 'Hof 2', city: 'Berlin', region: '', postalCode: '10119', country: 'Germany' }],
      birthdays: [{ date: { month: 5, day: 17 } }],
      urls: [{ value: 'anna.example' }],
      biographies: [{ value: 'Tea', contentType: 'TEXT_PLAIN' }],
    })
    expect(waitingOf('edit')).toEqual([])
  })

  it('writes an Outlook contact’s details in the fields Outlook has', async () => {
    microsoftAllowed.add(microsoft.id)
    vi.mocked(saved.savedContacts).mockResolvedValue(new Map([['anna@acme.example', { name: 'Anna Weber', saved: true, place: { account: microsoft.id, contact: 'AAMk1' } }]]))
    answers['graph.microsoft.com'] = [200, { displayName: 'Anna Weber' }]
    const details = {
      phones: [
        { kind: 'mobile', value: '+49 170 1' },
        { kind: 'work', value: '+49 30 1' },
      ],
      places: [{ kind: 'work', street: 'Torstraße 1', city: 'Berlin', region: '', postalCode: '10119', country: 'Germany' }],
      birthday: '1990-05-17',
      websites: [],
      notes: '',
    }
    await edit('anna@acme.example', { ...anna, name: 'Anna Weber', details })
    expect(requests.find((r) => r.method === 'PATCH').body).toMatchObject({
      mobilePhone: '+49 170 1',
      homePhones: [],
      businessPhones: ['+49 30 1'],
      businessAddress: { street: 'Torstraße 1', city: 'Berlin', state: '', postalCode: '10119', countryOrRegion: 'Germany' },
      homeAddress: { street: '', city: '' },
      birthday: '1990-05-17T11:59:00Z',
      businessHomePage: null,
    })
    const refused = (change) => editContact('anna@acme.example', { ...anna, details: { ...details, ...change } })
    await expect(refused({ phones: [{ kind: 'other', value: '1' }] })).rejects.toThrow('Outlook keeps one mobile number, two home and two work numbers for a contact.')
    await expect(refused({ places: [details.places[0], details.places[0]] })).rejects.toThrow('Outlook keeps one home, one work and one other address for a contact.')
    await expect(refused({ websites: ['a.example', 'b.example'] })).rejects.toThrow('Outlook keeps one website for a contact.')
    await expect(refused({ phones: [{ kind: 'home', value: 'call me' }] })).rejects.toThrow('call me isn’t a phone number.')
    expect(waitingOf('edit')).toEqual([])
    await expect(refused({ birthday: '--02-30' })).rejects.toThrow('That birthday isn’t a day of the year.')
  })

  it('tells every window at once and shows the change while it waits', async () => {
    googleAllowed.add(google.id)
    vi.mocked(saved.savedContacts).mockResolvedValue(new Map([['anna@acme.example', { name: 'A. Weber', saved: true, place: { account: google.id } }]]))
    connections = [[{ resourceName: 'people/new', emailAddresses: [{ value: 'anna@acme.example' }] }]]
    answers['people.googleapis.com'] = [200, { etag: 'e1' }]
    await editContact('anna@acme.example', anna)
    expect(told).toBe(1)
    expect(waitingOf('edit')).toMatchObject([{ address: 'anna@acme.example', name: 'Anna Weber', addresses: anna.addresses }])
    await settled()
    expect(requests.some((r) => r.path === '/v1/people/new:updateContact')).toBe(true)
  })

  it('changes an Outlook contact', async () => {
    microsoftAllowed.add(microsoft.id)
    vi.mocked(saved.savedContacts).mockResolvedValue(new Map([['anna@acme.example', { name: 'A. Weber', saved: true, place: { account: microsoft.id, contact: 'AAMk1' } }]]))
    await edit('anna@acme.example', { ...anna, labels: { 'anna@acme.example': 'Studio' } })
    const patch = requests.find((r) => r.method === 'PATCH')
    expect(patch.path).toBe('/v1.0/me/contacts/AAMk1')
    expect(patch.body).toEqual({
      displayName: 'Anna Weber',
      givenName: 'Anna',
      surname: 'Weber',
      companyName: 'Northwind',
      jobTitle: 'Lead',
      emailAddresses: [
        { address: 'anna@weber.de', name: 'Anna Weber' },
        { address: 'anna@acme.example', name: 'Anna Weber - Studio' },
      ],
    })
    await expect(editContact('anna@acme.example', { ...anna, addresses: ['a@x.de', 'b@x.de', 'c@x.de', 'd@x.de'] })).rejects.toThrow('Outlook keeps three addresses for a contact.')
  })

  it('leaves the name’s parts as they were where only the rest changed', async () => {
    microsoftAllowed.add(microsoft.id)
    googleAllowed.add(google.id)
    vi.mocked(saved.savedContacts).mockResolvedValue(
      new Map([
        ['wang@acme.example', { name: 'Wang Xiaoming', saved: true, place: { account: microsoft.id, contact: 'AAMk2' } }],
        ['mary@acme.example', { name: 'Mary Jane Watson', saved: true, place: { account: google.id, contact: 'people/mary' } }],
      ]),
    )
    answers['graph.microsoft.com'] = [200, { displayName: 'Wang Xiaoming', givenName: 'Xiaoming', surname: 'Wang' }]
    await edit('wang@acme.example', { name: 'Wang Xiaoming', title: 'Lead', addresses: ['wang@acme.example'] })
    const patch = requests.find((r) => r.method === 'PATCH')
    expect(patch.body).not.toHaveProperty('givenName')
    expect(patch.body).not.toHaveProperty('surname')
    expect(patch.body.jobTitle).toBe('Lead')
    const names = [{ displayName: 'Mary Jane Watson', givenName: 'Mary Jane', familyName: 'Watson', honorificPrefix: 'Dr.' }]
    answers['people.googleapis.com'] = [200, { etag: 'e1', names: names.map((n) => ({ ...n, metadata: { primary: true } })) }]
    await edit('mary@acme.example', { name: 'Mary Jane Watson', title: 'Surgeon', addresses: ['mary@acme.example'] })
    expect(requests.find((r) => r.path === '/v1/people/mary:updateContact').body.names).toEqual(names)
  })

  it('changes nobody who isn’t saved', async () => {
    googleAllowed.add(google.id)
    vi.mocked(saved.savedContacts).mockResolvedValue(
      new Map([
        ['anna@acme.example', { name: 'Anna', saved: true, place: { account: google.id, contact: 'people/anna' } }],
        ['ben@acme.example', { name: 'Ben', saved: true, place: { account: google.id, contact: 'people/ben' } }],
      ]),
    )
    await expect(editContact('nobody@acme.example', anna)).rejects.toThrow('nobody@acme.example isn’t among your saved contacts.')
    await expect(editContact('anna@acme.example', { ...anna, addresses: ['anna@acme.example', 'ben@acme.example'] })).rejects.toThrow('ben@acme.example is another contact’s already.')
    await expect(editContact('anna@acme.example', { ...anna, addresses: [] })).rejects.toThrow('A contact needs an address.')
    await expect(editContact('anna@acme.example', { ...anna, addresses: ['not one'] })).rejects.toThrow('not one isn’t an address.')
    expect(requests).toEqual([])
  })
})

describe('Google labels', () => {
  const sent = (path) => requests.filter((r) => r.path === path).map((r) => r.body)
  const savedNowhereElse = async () => undefined

  it('renames one with its etag, and deletes one keeping the contacts in it', async () => {
    googleAllowed.add(google.id)
    answers['people.googleapis.com'] = [200, { etag: 'g1' }]
    await changeGoogleLabel(google, 'contactGroups/club', { rename: 'Readers' })
    expect(requests.map((r) => r.method ?? 'GET')).toEqual(['GET', 'PUT'])
    expect(requests[1].body).toEqual({ contactGroup: { name: 'Readers', etag: 'g1' } })
    await changeGoogleLabel(google, 'contactGroups/club', { rename: null })
    expect(requests[2]).toMatchObject({ path: '/v1/contactGroups/club', method: 'DELETE' })
    expect(requests[2].params.get('deleteContacts')).toBe('false')
  })

  it('has deleted one Google no longer has', async () => {
    googleAllowed.add(google.id)
    answers['people.googleapis.com'] = [404, { error: { code: 404, message: 'Requested entity was not found.', status: 'NOT_FOUND' } }]
    await changeGoogleLabel(google, 'contactGroups/club', { rename: null })
    await expect(changeGoogleLabel(google, 'contactGroups/club', { rename: 'Readers' })).rejects.toThrow('Requested entity was not found.')
  })

  it('makes one, once the account may change its contacts', async () => {
    await expect(newGoogleGroup(google, 'Book club')).rejects.toMatchObject({ access: 'google', permission: 'save-contacts' })
    googleAllowed.add(google.id)
    expect(await newGoogleGroup(google, 'Book club')).toBe('contactGroups/new1')
    expect(sent('/v1/contactGroups')).toEqual([{ contactGroup: { name: 'Book club' } }])
  })

  it('puts a contact in, found by address', async () => {
    googleAllowed.add(google.id)
    connections = [[{ resourceName: 'people/anna', emailAddresses: [{ value: 'other@x.de' }] }], [{ resourceName: 'people/ben', emailAddresses: [{ value: 'Ben@x.de' }] }]]
    await changeGoogleGroup(google, 'contactGroups/club', { add: { address: 'ben@x.de', name: 'Ben' } }, savedNowhereElse)
    expect(sent('/v1/contactGroups/club/members:modify')).toEqual([{ resourceNamesToAdd: ['people/ben'] }])
    await changeGoogleGroup(google, 'contactGroups/club', { add: { address: 'mara@x.de', name: 'Mara Klein' } }, savedNowhereElse)
    expect(sent('/v1/people:createContact')).toEqual([{ names: [{ unstructuredName: 'Mara Klein' }], emailAddresses: [{ value: 'mara@x.de' }] }])
    expect(sent('/v1/contactGroups/club/members:modify').at(-1)).toEqual({ resourceNamesToAdd: ['people/c1'] })
  })

  it('takes out every contact with an address', async () => {
    googleAllowed.add(google.id)
    connections = [[{ resourceName: 'people/ben', emailAddresses: [{ value: 'ben@x.de' }] }, { resourceName: 'people/ben2', emailAddresses: [{ value: 'BEN@x.de' }] }]]
    await changeGoogleGroup(google, 'contactGroups/club', { remove: 'ben@x.de' }, savedNowhereElse)
    expect(sent('/v1/contactGroups/club/members:modify')).toEqual([{ resourceNamesToRemove: ['people/ben', 'people/ben2'] }])
    await changeGoogleGroup(google, 'contactGroups/club', { remove: 'nobody@x.de' }, savedNowhereElse)
    expect(sent('/v1/contactGroups/club/members:modify')).toHaveLength(1)
  })
})
