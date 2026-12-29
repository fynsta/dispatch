import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/platform.ts'
import { standIn } from '../../test/stand-in.ts'
import { saveAccount } from '../accounts/accounts.ts'
import * as oauth from '../accounts/oauth.ts'
import { noDetails } from './details.ts'
import { copyPlaces, keepApart, keepCopy } from './copies.ts'
import { changeGroup } from './groups.ts'
import { contactLinks } from './links.ts'
import * as photos from './photos.ts'
import * as saved from './saved.ts'
import { onWrite, reset, settled, waitingOf } from './writing.ts'

vi.mock('../accounts/oauth.ts', { spy: true })
vi.mock('./photos.ts', { spy: true })
vi.mock('./saved.ts', { spy: true })

let pictured: boolean
let requests: { method: string; host: string; path: string; body?: any }[]
const fetch = vi.fn(async (url: string, init: RequestInit = {}) => {
  const { host, pathname } = new URL(url)
  requests.push({ method: init.method ?? 'GET', host, path: decodeURIComponent(pathname), body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined })
  if (host === 'graph.microsoft.com' && init.method === 'POST') return Response.json({ id: 'AAMk2' }, { status: 201 })
  if (pathname === '/v1/people:createContact') return Response.json({ resourceName: 'people/c2' })
  if (pathname === '/v1/people/c1' && pictured) return Response.json({ photos: [{ url: 'https://photos.example/anna.png' }] })
  if (pathname === '/v1/people/c2:updateContactPhoto') return Response.json({ error: { code: 400, message: 'Invalid photo.', status: 'INVALID_ARGUMENT' } }, { status: 400 })
  return Response.json({ etag: 'e1' })
})
const sent = (host: string) => requests.filter((r) => r.host === host).map((r) => `${r.method} ${r.path}`)

let google: { id: string }
let outlook: { id: string }
let imap: { id: string }
const add = (kind: string, email: string) => saveAccount({ kind, name: '', email, username: email, imap: { host: 'imap.example', port: 993 }, smtp: { host: 'smtp.example', port: 465 } })
const details = { ...noDetails(), phones: [{ kind: 'mobile' as const, value: '+49 170 2345678' }] }
const addresses = ['anna@acme.example', 'anna@posteo.example']

beforeEach(() => {
  pictured = false
  requests = []
  standIn(photos, { photoAt: async () => ({ type: 'image/png', data: Buffer.from('png') }) })
  google = add('google', 'me@gmail.com')
  outlook = add('microsoft', 'me@northwind.test')
  imap = add('password', 'me@posteo.example')
  standIn(oauth, { accessToken: async () => 'token', hasScope: async () => true })
  standIn(saved, { forget: () => {}, labelDeleted: () => {} })
  const place = { account: google.id, contact: 'people/c1' }
  const anna = { id: `${google.id} people/c1`, place, name: 'Anna Weber', addresses, labels: { 'anna@posteo.example': 'Privat' }, organization: 'Acme', title: 'Lead', photo: false, details }
  standIn(saved, {
    savedRecords: async () => [anna],
    savedContacts: async () => new Map(addresses.map((a) => [a, { saved: true, place, name: 'Anna Weber' }])),
    recordAt: async () => anna,
  })
  vi.stubGlobal('fetch', fetch)
  onWrite({ changed: () => {}, notice: () => {} })
})

afterEach(async () => {
  await settled()
  reset()
  resetData()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('a copy of a contact in another account their mail comes to', () => {
  it('is offered to accounts with contacts that have none for them', async () => {
    expect(await copyPlaces('anna@acme.example', addresses, [outlook.id, google.id, imap.id])).toEqual([outlook.id])
  })

  it('is written and linked to the contact to be kept in sync', async () => {
    await keepCopy('Anna@acme.example', outlook.id)
    expect(waitingOf('copy')).toHaveLength(1)
    expect(await copyPlaces('anna@acme.example', addresses, [outlook.id])).toEqual([])
    await vi.waitFor(() => expect(waitingOf('copy')).toEqual([]))
    await settled()
    expect(sent('graph.microsoft.com')).toEqual(['POST /v1.0/me/contacts'])
    expect(requests.find((r) => r.method === 'POST')?.body).toMatchObject({ emailAddresses: [{ address: 'anna@acme.example', name: 'Anna Weber' }, { address: 'anna@posteo.example', name: 'Anna Weber - Privat' }], companyName: 'Acme', jobTitle: 'Lead', mobilePhone: '+49 170 2345678' })
    expect(contactLinks().map((l) => l.members.map((m) => m.id))).toEqual([[`${google.id} people/c1`, `${outlook.id} AAMk2`]])
  })

  it('is made with all of it for a group of that account', async () => {
    const work = add('google', 'me@work.example')
    changeGroup({ account: work.id }, 'contactGroups/club', { add: { address: 'anna@acme.example', name: 'Anna' } })
    await settled()
    expect(requests.find((r) => r.path === '/v1/people:createContact')?.body).toMatchObject({ names: [{ unstructuredName: 'Anna Weber' }], phoneNumbers: [{ value: '+49 170 2345678', type: 'mobile' }] })
    expect(requests.find((r) => r.path === '/v1/contactGroups/club/members:modify')?.body).toEqual({ resourceNamesToAdd: ['people/c2'] })
    expect(contactLinks().map((l) => l.members.map((m) => m.id))).toEqual([[`${google.id} people/c1`, `${work.id} people/c2`]])
  })

  it('joins the group though Google refuses its picture', async () => {
    const notice = vi.fn()
    onWrite({ changed: () => {}, notice })
    pictured = true
    const work = add('google', 'me@work.example')
    changeGroup({ account: work.id }, 'contactGroups/club', { add: { address: 'anna@acme.example', name: 'Anna' } })
    await settled()
    expect(sent('people.googleapis.com')).toContain('PATCH /v1/people/c2:updateContactPhoto')
    expect(requests.find((r) => r.path === '/v1/contactGroups/club/members:modify')?.body).toEqual({ resourceNamesToAdd: ['people/c2'] })
    expect(notice).not.toHaveBeenCalled()
  })

  it('isn’t offered again once kept apart', async () => {
    keepApart('anna@acme.example', [outlook.id])
    expect(await copyPlaces('anna@acme.example', addresses, [outlook.id])).toEqual([])
    await expect(keepCopy('anna@acme.example', outlook.id)).rejects.toThrow('me@northwind.test has Anna Weber already.')
  })

  it('asks the account for the permission where it lacks it', async () => {
    const work = add('google', 'me@work.example')
    vi.mocked(oauth.hasScope).mockResolvedValue(false)
    await expect(keepCopy('anna@acme.example', work.id)).rejects.toMatchObject({ access: 'google', accountId: work.id })
    expect(waitingOf('copy')).toEqual([])
  })
})
