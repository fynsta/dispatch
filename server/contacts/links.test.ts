import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/platform.ts'
import { standIn } from '../../test/stand-in.ts'
import * as books from './addressbooks.ts'
import { noDetails } from './details.ts'
import type { ContactRecord } from './duplicates.ts'
import { link, linked, linkedWith, contactLinks, syncLinks, unlink } from './links.ts'
import * as pictures from './pictures.ts'
import * as providers from './save-contact.ts'
import { doer, onWrite, reset, settled, waitingOf } from './writing.ts'

// What is written to the providers is save-contact.ts's: here each action is kept, and done once `release` lets it.
vi.mock('./save-contact.ts', { spy: true })
vi.mock('./pictures.ts', { spy: true })
vi.mock('./addressbooks.ts', { spy: true })
// What the accounts hold now, read again where a copy changed; `records` until a test says otherwise.
const read = { records: null as unknown[] | null }

let done: any[]
let release: () => void
let held: Promise<void>
doer('edit', { run: async (action: any) => (await held, done.push(action)), refused: () => {}, where: () => '' })

const gmail = { account: 'gmail', contact: 'people/c1' }
const outlook = { account: 'outlook', contact: 'AAMk1' }
const icloud = { book: 'icloud', contact: 'https://dav.example/anna.vcf' }
const anna = (place: ContactRecord['place'], fields: Partial<ContactRecord> = {}): ContactRecord => ({
  id: `${place.account ?? place.book} ${place.contact}`,
  place,
  name: 'Anna Weber',
  addresses: ['anna@acme.example'],
  labels: {},
  organization: 'Studio Weber',
  title: null,
  photo: false,
  details: { ...noDetails(), phones: [{ kind: 'mobile', value: '+49 170 2345678' }] },
  ...fields,
})
const phones = (...values: string[]) => ({ ...noDetails(), phones: values.map((value) => ({ kind: 'mobile' as const, value })) })
/** Compares the copies as read, `fresh` being what reading the accounts again finds where one changed. */
const sync = (records: ContactRecord[], fresh = records) => ((read.records = fresh), syncLinks(records))
/** Lets what was written be done, and waits for it. */
const write = async () => (release(), await vi.waitFor(() => expect(waitingOf('edit')).toEqual([])), await settled())

let notices: string[]
beforeEach(() => {
  done = []
  held = new Promise((resolve) => (release = resolve))
  notices = []
  standIn(providers, {
    mayChange: async () => {},
    contactPicture: async () => ({ type: 'image/jpeg', data: 'AAEC' }),
    lineOf: (place) => `contacts ${place.account ?? place.book}`,
    nameOf: (place) => place.account ?? place.book,
  })
  standIn(pictures, { savedRecords: async () => read.records, readSoon: () => {} })
  standIn(books, { refresh: async () => {} })
  onWrite({ changed: () => {}, notice: (text: string) => notices.push(text) })
  link([gmail, outlook, icloud])
})

afterEach(async () => {
  release()
  await settled()
  reset()
  resetData()
  vi.clearAllMocks()
})

describe('keeping linked copies in sync', () => {
  it('only reads them the first time after they are linked', async () => {
    await sync([anna(gmail), anna(outlook), anna(icloud)])
    await sync([anna(gmail), anna(outlook), anna(icloud)])
    expect(waitingOf('edit')).toEqual([])
  })

  it('writes what changed in one to the others, a number taken out too, and doesn’t write back what a provider writes its own way', async () => {
    await sync([anna(gmail), anna(outlook), anna(icloud)])
    // On the phone, in Outlook: another address, and the number replaced.
    const changed = anna(outlook, { addresses: ['anna@acme.example', 'anna@home.example'], details: phones('+49 151 9998887') })
    await sync([anna(gmail), changed, anna(icloud)])
    expect(waitingOf('edit').map((a) => [a.place, a.addresses, a.details.phones.map((p: { value: string }) => p.value)])).toEqual([
      [gmail, ['anna@acme.example', 'anna@home.example'], ['+49 151 9998887']],
      [icloud, ['anna@acme.example', 'anna@home.example'], ['+49 151 9998887']],
    ])
    // Not compared again while it is written.
    await sync([anna(gmail), changed, anna(icloud)])
    expect(waitingOf('edit')).toHaveLength(2)
    await write()
    // Read back as Google keeps it, the number written its own way: no change, and nothing written back.
    const same = { addresses: changed.addresses, details: phones('+491519998887') }
    await sync([anna(gmail, same), changed, anna(icloud, same)])
    await sync([anna(gmail, same), changed, anna(icloud, same)])
    expect(waitingOf('edit')).toEqual([])
    expect(done).toHaveLength(2)
  })

  it('gives the others a label an address is given in one', async () => {
    await sync([anna(gmail), anna(outlook), anna(icloud)])
    await sync([anna(gmail), anna(outlook, { labels: { 'anna@acme.example': 'Studio' } }), anna(icloud)])
    expect(waitingOf('edit').map((a) => [a.place, a.labels])).toEqual([
      [gmail, { 'anna@acme.example': 'Studio' }],
      [icloud, { 'anna@acme.example': 'Studio' }],
    ])
  })

  it('merges copies that changed between two reads, so neither change is lost', async () => {
    await sync([anna(gmail), anna(outlook), anna(icloud)])
    await sync([anna(gmail, { title: 'Designer' }), anna(outlook, { details: phones('+49 170 2345678', '+49 30 1234567') }), anna(icloud)])
    expect(waitingOf('edit').map((a) => [a.place, a.title, a.details.phones.length])).toEqual([
      [gmail, 'Designer', 2],
      [outlook, 'Designer', 2],
      [icloud, 'Designer', 2],
    ])
  })

  it('reads the accounts again before making a change to them, so one made there meanwhile isn’t written over', async () => {
    await sync([anna(gmail), anna(outlook), anna(icloud)])
    // Gmail's new title is seen while what was read of Outlook is minutes old; Outlook has a new number by now.
    const fresh = [anna(gmail, { title: 'Designer' }), anna(outlook, { details: phones('+49 151 9998887') }), anna(icloud)]
    await sync([anna(gmail, { title: 'Designer' }), anna(outlook), anna(icloud)], fresh)
    expect(pictures.readSoon).toHaveBeenCalledWith('gmail')
    expect(pictures.readSoon).toHaveBeenCalledWith('outlook')
    expect(waitingOf('edit').map((a) => [a.place, a.title, a.details.phones.map((p: { value: string }) => p.value)])).toEqual([
      [gmail, 'Designer', ['+49 151 9998887']],
      [outlook, 'Designer', ['+49 151 9998887']],
      [icloud, 'Designer', ['+49 151 9998887']],
    ])
  })

  it('gives all of them the later of two titles given at once, as their providers say when each changed', async () => {
    await sync([anna(gmail), anna(outlook), anna(icloud)])
    await sync([anna(gmail, { title: 'Designer', updated: '2026-11-02T10:00:00Z' }), anna(outlook, { title: 'Lead Designer', updated: '2026-11-02T11:00:00Z' }), anna(icloud)])
    expect(waitingOf('edit').map((a) => [a.place, a.title])).toEqual([
      [gmail, 'Lead Designer'],
      [icloud, 'Lead Designer'],
    ])
  })

  it('stops keeping them in sync once unlinked', async () => {
    await sync([anna(gmail), anna(outlook), anna(icloud)])
    expect(unlink(anna(outlook).id)?.sort()).toEqual([anna(gmail).id, anna(outlook).id, anna(icloud).id].sort())
    await sync([anna(gmail, { title: 'Designer' }), anna(outlook), anna(icloud)])
    expect(waitingOf('edit')).toEqual([])
    expect(linkedWith(anna(gmail).id)).toEqual([])
  })

  it('gives the others a picture added to one', async () => {
    await sync([anna(gmail), anna(outlook), anna(icloud)])
    await sync([anna(gmail, { photo: true }), anna(outlook), anna(icloud)])
    expect(providers.contactPicture).toHaveBeenCalledWith(gmail)
    expect(waitingOf('edit').map((a) => [a.place, a.picture])).toEqual([
      [outlook, { type: 'image/jpeg', data: 'AAEC' }],
      [icloud, { type: 'image/jpeg', data: 'AAEC' }],
    ])
  })

  it('lets a copy deleted leave its link, deleting nothing else, and drops a link of one', async () => {
    await sync([anna(gmail), anna(outlook), anna(icloud)])
    for (let i = 0; i < 3; i++) await sync([anna(gmail), anna(icloud)])
    expect(contactLinks()[0].members.map((m) => m.place)).toEqual([gmail, icloud])
    expect(linked([anna(gmail), anna(icloud)])).toBe(true)
    for (let i = 0; i < 3; i++) await sync([anna(gmail)])
    expect(contactLinks()).toEqual([])
    expect(waitingOf('edit')).toEqual([])
  })

  it('says where a change can’t be kept, and keeps the others in sync', async () => {
    await sync([anna(gmail), anna(outlook), anna(icloud)])
    vi.mocked(providers.mayChange).mockImplementation(async (place: { account?: string }) => {
      if (place.account === 'outlook') throw new Error('Outlook keeps three addresses for a contact.')
    })
    await sync([anna(gmail, { addresses: ['a@x.example', 'b@x.example', 'c@x.example', 'd@x.example'] }), anna(outlook), anna(icloud)])
    expect(waitingOf('edit').map((a) => a.place)).toEqual([icloud])
    expect(notices).toEqual(['Could not keep Anna Weber in sync in outlook: Outlook keeps three addresses for a contact.'])
  })
})
