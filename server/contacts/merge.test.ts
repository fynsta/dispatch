import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/platform.ts'
import { saveAccount } from '../accounts/accounts.ts'
import { noDetails } from './details.ts'
import { duplicates, mergeContacts, undoMerge } from './merge.ts'
import { onWrite, reset, settled, waitingOf } from './writing.ts'

const oauth = vi.hoisted(() => ({ GOOGLE_CONTACTS_WRITE_SCOPE: 'https://www.googleapis.com/auth/contacts', accessToken: vi.fn(async () => 'token'), hasScope: vi.fn() }))
vi.mock('../accounts/oauth.ts', () => oauth)
const pictures = vi.hoisted(() => ({ savedRecords: vi.fn(), savedContacts: vi.fn(async () => new Map()), forget: vi.fn(), labelDeleted: vi.fn() }))
vi.mock('./pictures.ts', () => pictures)

// What Google's People API was sent; it answers `refuse` with a 400 where the path ends so.
let requests: { method: string; path: string; body?: any }[]
let refuse: string | null
const fetch = vi.fn(async (url: string, init: RequestInit = {}) => {
  const { pathname } = new URL(url)
  requests.push({ method: init.method ?? 'GET', path: pathname, body: init.body && JSON.parse(String(init.body)) })
  if (refuse && pathname.endsWith(refuse)) return Response.json({ error: { message: 'Contact changed meanwhile.' } }, { status: 400 })
  return Response.json({ etag: 'e1', names: [{ displayName: 'Anna' }] })
})

let told: number
let notices: string[]
let google: { id: string }
const record = (contact: string, fields: object) => ({ id: `${google.id} ${contact}`, place: { account: google.id, contact }, name: '', addresses: [], organization: null, title: null, photo: false, details: noDetails(), ...fields })

beforeEach(() => {
  requests = []
  refuse = null
  google = saveAccount({ kind: 'google', name: '', email: 'me@gmail.com', username: 'me@gmail.com', imap: { host: 'imap.example', port: 993 }, smtp: { host: 'smtp.example', port: 465 } })
  oauth.hasScope.mockResolvedValue(true)
  pictures.savedRecords.mockResolvedValue([
    record('people/c1', { name: 'Anna Weber', addresses: ['anna@acme.example'], details: { ...noDetails(), phones: [{ kind: 'mobile', value: '+49 170 2345678' }] } }),
    record('people/c2', { name: 'Anna', addresses: ['anna@acme.example', 'anna@home.example'], details: { ...noDetails(), notes: 'Tea' } }),
    record('people/c3', { name: 'Ben Fischer', addresses: ['ben@acme.example'] }),
  ])
  vi.stubGlobal('fetch', fetch)
  told = 0
  notices = []
  onWrite({ changed: () => told++, notice: (text: string) => notices.push(text) })
})

afterEach(async () => {
  await settled()
  reset()
  resetData()
  vi.unstubAllGlobals()
})

describe('duplicate contacts', () => {
  it('lists those that are one person, the fullest first, with where each is kept', async () => {
    const [group, ...more] = await duplicates()
    expect(more).toEqual([])
    expect(group.records.map((r) => [r.place.contact, r.where])).toEqual([
      ['people/c2', 'me@gmail.com'],
      ['people/c1', 'me@gmail.com'],
    ])
  })

  it('waits for Undo, shows the merge meanwhile, then writes everything to the one kept and deletes the other', async () => {
    const { id } = await mergeContacts(`${google.id} people/c1`, [`${google.id} people/c2`], 50)
    expect(told).toBe(1)
    expect(requests).toEqual([])
    expect(await duplicates()).toEqual([])
    expect(waitingOf('edit')).toMatchObject([{ id, name: 'Anna Weber', addresses: ['anna@acme.example', 'anna@home.example'], remove: [{ account: google.id, contact: 'people/c2' }] }])
    await vi.waitFor(() => expect(waitingOf('edit')).toEqual([]))
    await settled()
    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual(['GET /v1/people/c1', 'PATCH /v1/people/c1:updateContact', 'DELETE /v1/people/c2:deleteContact'])
    expect(requests[1].body).toMatchObject({ emailAddresses: [{ value: 'anna@acme.example' }, { value: 'anna@home.example' }], biographies: [{ value: 'Tea' }] })
  })

  it('is called off by Undo before it begins, and not after', async () => {
    const { id } = await mergeContacts(`${google.id} people/c1`, [`${google.id} people/c2`])
    undoMerge(id)
    expect(told).toBe(2)
    expect(waitingOf('edit')).toEqual([])
    expect((await duplicates())[0].records).toHaveLength(2)
    expect(() => undoMerge(id)).toThrow('That merge is done already.')
    expect(requests).toEqual([])
  })

  it('deletes nothing where the one kept could not be written', async () => {
    refuse = ':updateContact'
    await mergeContacts(`${google.id} people/c1`, [`${google.id} people/c2`], 0)
    await vi.waitFor(() => expect(waitingOf('edit')).toEqual([]))
    await settled()
    expect(requests.some((r) => r.method === 'DELETE')).toBe(false)
    expect(notices).toEqual(['Could not merge Anna Weber in me@gmail.com: Contact changed meanwhile.'])
  })

  it('refuses contacts that aren’t duplicates of each other, and asks for the permission to write them', async () => {
    await expect(mergeContacts(`${google.id} people/c1`, [`${google.id} people/c3`])).rejects.toThrow('These contacts have changed since')
    oauth.hasScope.mockResolvedValue(false)
    await expect(mergeContacts(`${google.id} people/c1`, [`${google.id} people/c2`])).rejects.toMatchObject({ access: 'google', permission: 'save-contacts' })
    expect(waitingOf('edit')).toEqual([])
  })
})
