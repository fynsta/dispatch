import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/platform.ts'
import { standIn } from '../../test/stand-in.ts'
import { saveAccount } from '../accounts/accounts.ts'
import * as oauth from '../accounts/oauth.ts'
import * as books from './addressbooks.ts'
import { noDetails } from './details.ts'
import { differentPeople, duplicates, mergeContacts, stopSyncing, undoMerge } from './merge.ts'
import * as pictures from './pictures.ts'
import { onWrite, reset, settled, waitingOf } from './writing.ts'
import { contactLinks } from './links.ts'

vi.mock('../accounts/oauth.ts', { spy: true })
// A contact read again before a change is made to it is as `recordAt` says: as the records have it, unless a test changes it.
vi.mock('./pictures.ts', { spy: true })
// An iCloud address book, whose cards are changed through addressbooks.ts.
vi.mock('./addressbooks.ts', { spy: true })

// What Google's People API and Graph were sent; a path ending in `refuse` is answered with a 400.
let requests: { method: string; host: string; path: string; body?: any }[]
let refuse: string | null
const fetch = vi.fn(async (url: string, init: RequestInit = {}) => {
  const { host, pathname } = new URL(url)
  const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body && 'bytes'
  requests.push({ method: init.method ?? 'GET', host, path: decodeURIComponent(pathname), body })
  if (refuse && pathname.endsWith(refuse)) return Response.json({ error: { message: 'Contact changed meanwhile.' } }, { status: 400 })
  if (pathname === '/v1/people/c2') return Response.json({ memberships: [{ contactGroupMembership: { contactGroupResourceName: 'contactGroups/myContacts' } }, { contactGroupMembership: { contactGroupResourceName: 'contactGroups/family' } }] })
  return Response.json({ etag: 'e1', displayName: 'Anna' })
})
const sent = (host: string) => requests.filter((r) => r.host === host).map((r) => `${r.method} ${r.path}`)

let told: number
let notices: string[]
let google: { id: string }
let outlook: { id: string }
const add = (kind: string, email: string) => saveAccount({ kind, name: '', email, username: email, imap: { host: 'imap.example', port: 993 }, smtp: { host: 'smtp.example', port: 465 } })
const record = (place: { account?: string; book?: string; contact: string }, fields: object) => ({ id: `${place.account ?? place.book} ${place.contact}`, place, name: '', addresses: [], labels: {}, organization: null, title: null, photo: false, details: noDetails(), ...fields })
const anna = { name: 'Anna Weber', addresses: ['anna@acme.example'] }

beforeEach(() => {
  requests = []
  refuse = null
  google = add('google', 'me@gmail.com')
  outlook = add('microsoft', 'me@northwind.test')
  standIn(oauth, { accessToken: async () => 'token', hasScope: async () => true })
  standIn(pictures, { savedContacts: async () => new Map(), forget: () => {}, labelDeleted: () => {} })
  standIn(books, {
    list: () => [{ id: 'icloud', name: 'iCloud' }],
    editContact: async () => {},
    deleteContact: async () => {},
    cardPicture: async () => ({ type: 'image/jpeg', data: 'AAEC' }),
    setCardPicture: async () => {},
  })
  vi.mocked(pictures.savedRecords).mockResolvedValue([
    record({ account: google.id, contact: 'people/c1' }, { ...anna, details: { ...noDetails(), phones: [{ kind: 'mobile', value: '+49 170 2345678' }] } }),
    record({ account: google.id, contact: 'people/c2' }, { name: 'Anna', addresses: ['anna@acme.example', 'anna@home.example'], details: { ...noDetails(), notes: 'Tea' } }),
    record({ account: outlook.id, contact: 'AAMk1' }, anna),
    record({ book: 'icloud', contact: 'https://dav.example/anna.vcf' }, { ...anna, photo: true }),
    record({ account: google.id, contact: 'people/c3' }, { name: 'Ben Fischer', addresses: ['ben@acme.example'] }),
  ])
  vi.mocked(pictures.recordAt).mockImplementation(async (place: { account?: string; book?: string; contact: string }) => (await pictures.savedRecords()).find((r: { id: string }) => r.id === `${place.account ?? place.book} ${place.contact}`))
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
  vi.clearAllMocks()
})

const ids = { c1: () => `${google.id} people/c1`, c2: () => `${google.id} people/c2`, outlook: () => `${outlook.id} AAMk1`, card: () => 'icloud https://dav.example/anna.vcf' }
const mergeAll = (hold?: number) => mergeContacts(ids.c1(), [ids.c2(), ids.outlook(), ids.card()], hold)
const done = async () => (await vi.waitFor(() => expect(waitingOf('edit')).toEqual([])), await settled())

describe('duplicate contacts in Google, Outlook and an iCloud address book', () => {
  it('lists them as one person, with where each is kept', async () => {
    const [group, ...more] = await duplicates()
    expect(more).toEqual([])
    expect(group.records.map((r) => r.where).sort()).toEqual(['iCloud', 'me@gmail.com', 'me@gmail.com', 'me@northwind.test'])
  })

  it('merges Google’s two into one, handing it the label and the picture, and keeps Outlook’s and iCloud’s, in sync', async () => {
    await mergeAll(0)
    await done()
    // Google: the one kept is written everything and given iCloud's picture; the other hands it its label, then goes.
    expect(sent('people.googleapis.com')).toEqual([
      'GET /v1/people/c1',
      'PATCH /v1/people/c1:updateContact',
      'PATCH /v1/people/c1:updateContactPhoto',
      'GET /v1/people/c2',
      'POST /v1/contactGroups/family/members:modify',
      'DELETE /v1/people/c2:deleteContact',
    ])
    const google = requests.filter((r) => r.host === 'people.googleapis.com')
    expect(google[1].body).toMatchObject({ emailAddresses: [{ value: 'anna@acme.example' }, { value: 'anna@home.example' }], phoneNumbers: [{ value: '+49 170 2345678' }], biographies: [{ value: 'Tea' }] })
    expect(google[2].body).toEqual({ photoBytes: 'AAEC' })
    expect(google[4].body).toEqual({ resourceNamesToAdd: ['people/c1'] })
    // Outlook's is changed and given the picture, never deleted.
    expect(sent('graph.microsoft.com')).toEqual(['GET /v1.0/me/contacts/AAMk1', 'PATCH /v1.0/me/contacts/AAMk1', 'PUT /v1.0/me/contacts/AAMk1/photo/$value'])
    expect(requests.find((r) => r.method === 'PATCH' && r.host === 'graph.microsoft.com')?.body).toMatchObject({ emailAddresses: [{ address: 'anna@acme.example' }, { address: 'anna@home.example' }], mobilePhone: '+49 170 2345678' })
    // iCloud's card is changed where it is, keeping its own picture.
    expect(books.editContact).toHaveBeenCalledWith('icloud', 'anna@acme.example', expect.objectContaining({ addresses: ['anna@acme.example', 'anna@home.example'] }), 'https://dav.example/anna.vcf')
    expect(books.setCardPicture).not.toHaveBeenCalled()
    expect(books.deleteContact).not.toHaveBeenCalled()
    expect(notices).toEqual([])
    // The three left are linked, to be kept in sync, and no longer listed as duplicates.
    expect(contactLinks().map((l) => l.members.map((m) => m.id).sort())).toEqual([[ids.c1(), ids.outlook(), ids.card()].sort()])
    const records = await pictures.savedRecords()
    vi.mocked(pictures.savedRecords).mockResolvedValue(records.filter((r: { id: string }) => r.id !== ids.c2()))
    expect(await duplicates()).toEqual([])
    // Unlinked from the person panel, each stays as it is, and they aren't offered again.
    await stopSyncing('Anna@acme.example')
    expect(contactLinks()).toEqual([])
    expect(await duplicates()).toEqual([])
  })

  it('waits for Undo, showing the merge meanwhile, and Undo calls it off in every account', async () => {
    const { id } = await mergeAll()
    expect(told).toBe(1)
    expect(waitingOf('edit')).toHaveLength(3)
    expect(await duplicates()).toEqual([])
    expect(contactLinks()).toHaveLength(1)
    undoMerge(id)
    expect(told).toBe(2)
    expect(waitingOf('edit')).toEqual([])
    expect(contactLinks()).toEqual([])
    expect((await duplicates())[0].records).toHaveLength(4)
    expect(() => undoMerge(id)).toThrow('That merge is done already.')
    expect(requests).toEqual([])
  })

  it('keeps a change made on the phone while the merge waits for Undo, and makes the merge to the contact as it is then', async () => {
    await mergeAll(30)
    // Outlook's Anna gets a work number and a title on the phone, after Merge was pressed.
    const later = new Date(Date.now() + 1000).toISOString()
    const changed = record({ account: outlook.id, contact: 'AAMk1' }, { ...anna, title: 'Art Director', details: { ...noDetails(), phones: [{ kind: 'work', value: '+49 151 9998887' }] }, updated: later })
    vi.mocked(pictures.recordAt).mockImplementation(async (place: { account?: string; contact: string }) => (place.contact === 'AAMk1' ? changed : (await pictures.savedRecords()).find((r: { id: string }) => r.id.endsWith(` ${place.contact}`))))
    await done()
    const outlookPatch = requests.find((r) => r.method === 'PATCH' && r.host === 'graph.microsoft.com')?.body
    // The merge's addresses and number, and the phone's: the merge's number with Google's, the phone's beside them.
    expect(outlookPatch).toMatchObject({ emailAddresses: [{ address: 'anna@acme.example' }, { address: 'anna@home.example' }], jobTitle: 'Art Director' })
    expect([outlookPatch.mobilePhone, ...outlookPatch.homePhones, ...outlookPatch.businessPhones].filter(Boolean).sort()).toEqual(['+49 151 9998887', '+49 170 2345678'].sort())
  })

  it('deletes nothing in an account where the one kept could not be written', async () => {
    refuse = 'c1:updateContact'
    await mergeAll(0)
    await done()
    expect(requests.some((r) => r.method === 'DELETE')).toBe(false)
    expect(notices).toEqual(['Could not merge Anna Weber in me@gmail.com: Contact changed meanwhile.'])
  })

  it('merges without the picture when it can’t be fetched', async () => {
    vi.mocked(books.cardPicture).mockRejectedValueOnce(new Error('dav.example answered 500.'))
    await mergeAll(0)
    await done()
    expect(sent('people.googleapis.com')).not.toContain('PATCH /v1/people/c1:updateContactPhoto')
    expect(sent('people.googleapis.com')).toContain('DELETE /v1/people/c2:deleteContact')
  })

  it('doesn’t list copies in different accounts that hold the same, nor people said to be different', async () => {
    const same = record({ account: outlook.id, contact: 'AAMk2' }, { name: 'Ben Fischer', addresses: ['ben@acme.example'] })
    vi.mocked(pictures.savedRecords).mockResolvedValue([...(await pictures.savedRecords()), same])
    expect((await duplicates()).map((g) => g.records.length)).toEqual([4])
    differentPeople((await duplicates())[0].id)
    expect(await duplicates()).toEqual([])
  })

  it('refuses contacts that aren’t duplicates, and says which account must allow changing its contacts', async () => {
    await expect(mergeContacts(ids.c1(), [`${google.id} people/c3`])).rejects.toThrow('These contacts have changed since')
    vi.mocked(oauth.hasScope).mockResolvedValue(false)
    await expect(mergeAll()).rejects.toMatchObject({ access: 'google', permission: 'save-contacts', accountId: google.id })
    expect(waitingOf('edit')).toEqual([])
  })
})
