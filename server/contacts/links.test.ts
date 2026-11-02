import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/platform.ts'
import { noDetails } from './details.ts'
import type { ContactRecord } from './duplicates.ts'
import { link, linked, linksNow, syncLinks } from './links.ts'
import { doer, onWrite, reset, settled, waitingOf } from './writing.ts'

// What is written to the providers is save-contact.ts's: here each action is kept, and done once `release` lets it.
const providers = vi.hoisted(() => ({
  mayChange: vi.fn(async () => {}),
  contactPicture: vi.fn(async () => ({ type: 'image/jpeg', data: 'AAEC' })),
  lineOf: (place: { account?: string; book?: string }) => `contacts ${place.account ?? place.book}`,
  nameOf: (place: { account?: string; book?: string }) => place.account ?? place.book,
}))
vi.mock('./save-contact.ts', () => providers)
vi.mock('./pictures.ts', () => ({ savedRecords: vi.fn(async () => []) }))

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
  organization: 'Studio Weber',
  title: null,
  photo: false,
  details: { ...noDetails(), phones: [{ kind: 'mobile', value: '+49 170 2345678' }] },
  ...fields,
})
const phones = (...values: string[]) => ({ ...noDetails(), phones: values.map((value) => ({ kind: 'mobile' as const, value })) })
/** Lets what was written be done, and waits for it. */
const write = async () => (release(), await vi.waitFor(() => expect(waitingOf('edit')).toEqual([])), await settled())

let notices: string[]
beforeEach(() => {
  done = []
  held = new Promise((resolve) => (release = resolve))
  notices = []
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
    await syncLinks([anna(gmail), anna(outlook), anna(icloud)])
    await syncLinks([anna(gmail), anna(outlook), anna(icloud)])
    expect(waitingOf('edit')).toEqual([])
  })

  it('writes what changed in one to the others, a number taken out too, and doesn’t write back what a provider writes its own way', async () => {
    await syncLinks([anna(gmail), anna(outlook), anna(icloud)])
    // On the phone, in Outlook: another address, and the number replaced.
    const changed = anna(outlook, { addresses: ['anna@acme.example', 'anna@home.example'], details: phones('+49 151 9998887') })
    await syncLinks([anna(gmail), changed, anna(icloud)])
    expect(waitingOf('edit').map((a) => [a.place, a.addresses, a.details.phones.map((p: { value: string }) => p.value)])).toEqual([
      [gmail, ['anna@acme.example', 'anna@home.example'], ['+49 151 9998887']],
      [icloud, ['anna@acme.example', 'anna@home.example'], ['+49 151 9998887']],
    ])
    // Not compared again while it is written.
    await syncLinks([anna(gmail), changed, anna(icloud)])
    expect(waitingOf('edit')).toHaveLength(2)
    await write()
    // Read back as Google keeps it, the number written its own way: no change, and nothing written back.
    const same = { addresses: changed.addresses, details: phones('+491519998887') }
    await syncLinks([anna(gmail, same), changed, anna(icloud, same)])
    await syncLinks([anna(gmail, same), changed, anna(icloud, same)])
    expect(waitingOf('edit')).toEqual([])
    expect(done).toHaveLength(2)
  })

  it('merges copies that changed between two reads, so neither change is lost', async () => {
    await syncLinks([anna(gmail), anna(outlook), anna(icloud)])
    await syncLinks([anna(gmail, { title: 'Designer' }), anna(outlook, { details: phones('+49 170 2345678', '+49 30 1234567') }), anna(icloud)])
    expect(waitingOf('edit').map((a) => [a.place, a.title, a.details.phones.length])).toEqual([
      [gmail, 'Designer', 2],
      [outlook, 'Designer', 2],
      [icloud, 'Designer', 2],
    ])
  })

  it('gives the others a picture added to one', async () => {
    await syncLinks([anna(gmail), anna(outlook), anna(icloud)])
    await syncLinks([anna(gmail, { photo: true }), anna(outlook), anna(icloud)])
    expect(providers.contactPicture).toHaveBeenCalledWith(gmail)
    expect(waitingOf('edit').map((a) => [a.place, a.picture])).toEqual([
      [outlook, { type: 'image/jpeg', data: 'AAEC' }],
      [icloud, { type: 'image/jpeg', data: 'AAEC' }],
    ])
  })

  it('lets a copy deleted leave its link, deleting nothing else, and drops a link of one', async () => {
    await syncLinks([anna(gmail), anna(outlook), anna(icloud)])
    for (let i = 0; i < 3; i++) await syncLinks([anna(gmail), anna(icloud)])
    expect(linksNow()[0].members.map((m) => m.place)).toEqual([gmail, icloud])
    expect(linked([anna(gmail), anna(icloud)])).toBe(true)
    for (let i = 0; i < 3; i++) await syncLinks([anna(gmail)])
    expect(linksNow()).toEqual([])
    expect(waitingOf('edit')).toEqual([])
  })

  it('says where a change can’t be kept, and keeps the others in sync', async () => {
    await syncLinks([anna(gmail), anna(outlook), anna(icloud)])
    providers.mayChange.mockImplementation(async (place: { account?: string }) => {
      if (place.account === 'outlook') throw new Error('Outlook keeps three addresses for a contact.')
    })
    await syncLinks([anna(gmail, { addresses: ['a@x.example', 'b@x.example', 'c@x.example', 'd@x.example'] }), anna(outlook), anna(icloud)])
    expect(waitingOf('edit').map((a) => a.place)).toEqual([icloud])
    expect(notices).toEqual(['Could not keep Anna Weber in sync in outlook: Outlook keeps three addresses for a contact.'])
  })
})
