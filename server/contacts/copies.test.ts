import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/platform.ts'
import { saveAccount } from '../accounts/accounts.ts'
import { noDetails } from './details.ts'
import { copyPlaces, keepApart, keepCopy } from './copies.ts'
import { contactLinks } from './links.ts'
import { onWrite, reset, settled, waitingOf } from './writing.ts'

const oauth = vi.hoisted(() => ({ GOOGLE_CONTACTS_WRITE_SCOPE: 'https://www.googleapis.com/auth/contacts', accessToken: vi.fn(async () => 'token'), hasScope: vi.fn() }))
vi.mock('../accounts/oauth.ts', () => oauth)
const pictures = vi.hoisted(() => ({ savedRecords: vi.fn(), savedContacts: vi.fn(), forget: vi.fn(), labelDeleted: vi.fn(), recordAt: vi.fn() }))
vi.mock('./pictures.ts', () => pictures)

// What Google's People API and Graph were sent; Graph answers a new contact with its id.
let requests: { method: string; host: string; path: string; body?: any }[]
const fetch = vi.fn(async (url: string, init: RequestInit = {}) => {
  const { host, pathname } = new URL(url)
  requests.push({ method: init.method ?? 'GET', host, path: decodeURIComponent(pathname), body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined })
  if (host === 'graph.microsoft.com' && init.method === 'POST') return Response.json({ id: 'AAMk2' }, { status: 201 })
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
  requests = []
  google = add('google', 'me@gmail.com')
  outlook = add('microsoft', 'me@northwind.test')
  imap = add('password', 'me@posteo.example')
  oauth.hasScope.mockResolvedValue(true)
  const place = { account: google.id, contact: 'people/c1' }
  const anna = { id: `${google.id} people/c1`, place, name: 'Anna Weber', addresses, labels: { 'anna@posteo.example': 'Privat' }, organization: 'Acme', title: 'Lead', photo: false, details }
  pictures.savedRecords.mockResolvedValue([anna])
  pictures.savedContacts.mockResolvedValue(new Map(addresses.map((a) => [a, { saved: true, place, name: 'Anna Weber' }])))
  pictures.recordAt.mockResolvedValue(anna)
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
  it('is offered to accounts with contacts of their own that have none for them', async () => {
    expect(await copyPlaces('anna@acme.example', addresses, [outlook.id, google.id, imap.id])).toEqual([outlook.id])
  })

  it('is written, given everything the contact holds, and linked to it to be kept in sync', async () => {
    await keepCopy('Anna@acme.example', outlook.id)
    // Offered no more while it waits.
    expect(waitingOf('copy')).toHaveLength(1)
    expect(await copyPlaces('anna@acme.example', addresses, [outlook.id])).toEqual([])
    await vi.waitFor(() => expect(waitingOf('copy')).toEqual([]))
    await settled()
    expect(sent('graph.microsoft.com')).toEqual(['POST /v1.0/me/contacts', 'GET /v1.0/me/contacts/AAMk2', 'PATCH /v1.0/me/contacts/AAMk2'])
    expect(requests.find((r) => r.method === 'PATCH')?.body).toMatchObject({ emailAddresses: [{ address: 'anna@acme.example', name: 'Anna Weber' }, { address: 'anna@posteo.example', name: 'Anna Weber - Privat' }], companyName: 'Acme', jobTitle: 'Lead', mobilePhone: '+49 170 2345678' })
    expect(contactLinks().map((l) => l.members.map((m) => m.id))).toEqual([[`${google.id} people/c1`, `${outlook.id} AAMk2`]])
  })

  it('isn’t offered again once kept apart', async () => {
    keepApart('anna@acme.example', [outlook.id])
    expect(await copyPlaces('anna@acme.example', addresses, [outlook.id])).toEqual([])
    await expect(keepCopy('anna@acme.example', outlook.id)).rejects.toThrow('me@northwind.test has Anna Weber already.')
  })

  it('asks the account for the permission where it lacks it', async () => {
    const work = add('google', 'me@work.example')
    oauth.hasScope.mockResolvedValue(false)
    await expect(keepCopy('anna@acme.example', work.id)).rejects.toMatchObject({ access: 'google', accountId: work.id })
    expect(waitingOf('copy')).toEqual([])
  })
})
