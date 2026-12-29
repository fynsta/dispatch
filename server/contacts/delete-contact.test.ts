import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/platform.ts'
import { standIn } from '../../test/stand-in.ts'
import { getAccount, saveAccount } from '../accounts/accounts.ts'
import * as oauth from '../accounts/oauth.ts'
import * as books from './addressbooks.ts'
import { deleteContact, undoDelete } from './delete-contact.ts'
import { noDetails } from './details.ts'
import { google as googleSource } from './google.ts'
import { contactGroups } from './groups.ts'
import { link } from './links.ts'
import { outlook as outlookSource } from './outlook.ts'
import { addSaved, noPeople } from './people.ts'
import { removeAt, saveContact } from './save-contact.ts'
import { savedContacts } from './saved.ts'
import { onWrite, reset, resume, rewrite, settled, waitingOf } from './writing.ts'

vi.mock('../accounts/oauth.ts', { spy: true })
vi.mock('./addressbooks.ts', { spy: true })

let requests: string[]
let answer: () => Response | Promise<Response>
let told: number
let notices: string[]
let google: { id: string }
let outlook: { id: string }
const add = (kind: string, email: string) => saveAccount({ kind, name: '', email, username: email, imap: { host: 'imap.example', port: 993 }, smtp: { host: 'smtp.example', port: 465 } })

const holding = (place: { account?: string; book?: string; contact: string }, address = 'anna@acme.example') => {
  const people = noPeople()
  addSaved(people, { place: place as never, name: 'Anna Weber', addresses: [address], labels: {}, organization: null, title: null, details: noDetails(), photo: null })
  return people
}
const inGoogle = () => ({ account: google.id, contact: 'people/c1' })
const inOutlook = () => ({ account: outlook.id, contact: 'AAMk1' })
const inCard = { book: 'icloud', contact: 'https://dav.example/anna.vcf' }
const only = (place: { account?: string; book?: string; contact: string }) => {
  const people = place.book ? vi.mocked(books.people) : vi.spyOn(place.account === google.id ? googleSource : outlookSource, 'people')
  people.mockImplementation(async () => holding(place))
}
const done = async () => (await vi.waitFor(() => expect(waitingOf('delete')).toEqual([])), await settled())

beforeEach(() => {
  requests = []
  answer = () => Response.json({})
  google = add('google', 'me@gmail.com')
  outlook = add('microsoft', 'me@northwind.test')
  standIn(oauth, { accessToken: async () => 'token', hasScope: async () => true })
  standIn(books, { list: () => [{ id: 'icloud', name: 'iCloud' }], groups: async () => [], people: async () => noPeople(), deleteContact: async () => {} })
  vi.spyOn(outlookSource, 'allows').mockResolvedValue(true)
  for (const source of [googleSource, outlookSource]) vi.spyOn(source, 'people').mockImplementation(async () => noPeople())
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    requests.push(`${init.method ?? 'GET'} ${decodeURIComponent(new URL(url).pathname)}`)
    return answer()
  })
  told = 0
  notices = []
  onWrite({ changed: () => told++, notice: (text: string) => notices.push(text) })
})

afterEach(async () => {
  await settled()
  reset()
  resetData()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('deleting a contact', () => {
  it('deletes it from Google', async () => {
    only(inGoogle())
    await deleteContact('Anna@acme.example', 0)
    await done()
    expect(requests).toEqual(['DELETE /v1/people/c1:deleteContact'])
    expect(notices).toEqual([])
  })

  it('deletes it from Outlook', async () => {
    only(inOutlook())
    await deleteContact('anna@acme.example', 0)
    await done()
    expect(requests).toEqual(['DELETE /v1.0/me/contacts/AAMk1'])
  })

  it('deletes it from an address book', async () => {
    only(inCard)
    await deleteContact('anna@acme.example', 0)
    await done()
    expect(books.deleteContact).toHaveBeenCalledWith('icloud', 'anna@acme.example', inCard.contact, undefined)
    expect(requests).toEqual([])
  })

  it('counts one gone already as deleted', async () => {
    only(inGoogle())
    answer = () => Response.json({ error: { message: 'Not found.' } }, { status: 404 })
    await deleteContact('anna@acme.example', 0)
    await done()
    expect(notices).toEqual([])
  })

  it('says what was refused, and lists the contact again', async () => {
    only(inGoogle())
    answer = () => Response.json({ error: { message: 'Try another contact.' } }, { status: 400 })
    await deleteContact('anna@acme.example', 0)
    await done()
    expect(notices).toEqual(['Couldn’t delete Anna Weber from me@gmail.com: Try another contact.'])
    expect((await savedContacts()).has('anna@acme.example')).toBe(true)
  })

  it('refuses in a read-only address book', async () => {
    vi.mocked(books.people).mockImplementation(async () => ({ ...holding(inCard), records: [] }))
    await expect(deleteContact('anna@acme.example')).rejects.toThrow('iCloud is read-only.')
    expect(waitingOf('delete')).toEqual([])
  })

  it('refuses someone who isn’t saved', async () => {
    await expect(deleteContact('ben@acme.example')).rejects.toThrow('ben@acme.example isn’t among your saved contacts.')
  })

  it('asks for the permission where the account lacks it', async () => {
    only(inGoogle())
    vi.mocked(oauth.hasScope).mockResolvedValue(false)
    await expect(deleteContact('anna@acme.example')).rejects.toMatchObject({ access: 'google', permission: 'save-contacts', accountId: google.id })
    expect(waitingOf('delete')).toEqual([])
  })
})

describe('a contact saved in several places', () => {
  beforeEach(() => {
    vi.spyOn(googleSource, 'people').mockImplementation(async () => holding(inGoogle()))
    vi.spyOn(outlookSource, 'people').mockImplementation(async () => holding(inOutlook()))
  })

  it('goes with the copies kept in sync with it', async () => {
    link([inGoogle(), inOutlook()])
    await deleteContact('anna@acme.example', 0)
    await done()
    expect(requests.toSorted()).toEqual(['DELETE /v1.0/me/contacts/AAMk1', 'DELETE /v1/people/c1:deleteContact'])
  })

  it('can’t be put back once one copy is deleted, and the others still go', async () => {
    link([inGoogle(), inOutlook()])
    const { id } = await deleteContact('anna@acme.example')
    rewrite((action) => (action.place.account === google.id ? { ...action, after: Date.now() } : action))
    resume()
    await vi.waitFor(() => expect(waitingOf('delete')).toHaveLength(1))
    expect(() => undoDelete(id)).toThrow('That contact is deleted already.')
    expect(waitingOf('delete').map((a) => a.place)).toEqual([inOutlook()])
  })

  it('stays where it isn’t kept in sync', async () => {
    await deleteContact('anna@acme.example')
    expect(waitingOf('delete').map((a) => a.place)).toEqual([inGoogle()])
    expect((await savedContacts()).get('anna@acme.example')?.place).toEqual(inOutlook())
  })
})

describe('undoing it', () => {
  it('leaves the contact and its groups as they were', async () => {
    vi.spyOn(googleSource, 'people').mockImplementation(async () => ({ ...holding(inGoogle()), groups: [{ id: 'contactGroups/club', name: 'Club', members: [{ name: 'Anna Weber', address: 'anna@acme.example' }] }] }))
    const { id } = await deleteContact('anna@acme.example')
    expect(told).toBe(1)
    expect((await savedContacts()).has('anna@acme.example')).toBe(false)
    expect((await contactGroups())[0].members).toEqual([])
    undoDelete(id)
    expect(told).toBe(2)
    expect((await savedContacts()).has('anna@acme.example')).toBe(true)
    expect((await contactGroups())[0].members).toHaveLength(1)
    expect(requests).toEqual([])
  })

  it('says so once the contact is deleted', async () => {
    only(inGoogle())
    const { id } = await deleteContact('anna@acme.example', 0)
    await done()
    expect(() => undoDelete(id)).toThrow('That contact is deleted already.')
  })
})

describe('deleting a contact whose save finishes meanwhile', () => {
  it('deletes it by the ID it got', async () => {
    let answerSave: (response: Response) => void = () => {}
    answer = () => new Promise((resolve) => (answerSave = resolve))
    await saveContact(getAccount(google.id), { addresses: ['lea@vogel.example'], name: 'Lea Vogel' })
    await vi.waitFor(() => expect(requests).toHaveLength(1))
    vi.mocked(oauth.hasScope).mockImplementationOnce(async () => {
      vi.spyOn(googleSource, 'people').mockImplementation(async () => holding({ account: google.id, contact: 'people/new1' }, 'lea@vogel.example'))
      answerSave(Response.json({ resourceName: 'people/new1' }))
      await settled()
      return true
    })
    await deleteContact('lea@vogel.example')
    expect(waitingOf('delete').map((a) => a.place)).toEqual([{ account: google.id, contact: 'people/new1' }])
  })

  it('looks its ID up rather than sending a delete without one', async () => {
    const find = vi.spyOn(googleSource, 'find').mockResolvedValue('people/new1')
    await removeAt({ account: google.id }, 'lea@vogel.example')
    expect(requests).toEqual(['DELETE /v1/people/new1:deleteContact'])
    find.mockResolvedValue(undefined)
    await expect(removeAt({ account: google.id }, 'lea@vogel.example')).rejects.toThrow('lea@vogel.example is no longer among the contacts there.')
    expect(requests).toHaveLength(1)
  })
})

describe('deleting a contact still being saved', () => {
  let answerSave: (response: Response) => void
  beforeEach(async () => {
    answer = () => new Promise((resolve) => (answerSave = resolve))
    await saveContact(getAccount(google.id), { addresses: ['lea@vogel.example'], name: 'Lea Vogel' })
    await vi.waitFor(() => expect(requests).toEqual(['POST /v1/people:createContact']))
    await deleteContact('lea@vogel.example')
    expect((await savedContacts()).has('lea@vogel.example')).toBe(false)
  })

  it('deletes it once it is saved', async () => {
    answerSave(Response.json({ resourceName: 'people/new1' }))
    await settled()
    answer = () => Response.json({})
    rewrite((action) => ({ ...action, after: Date.now() }))
    resume()
    await done()
    expect(requests).toEqual(['POST /v1/people:createContact', 'DELETE /v1/people/new1:deleteContact'])
  })

  it('has nothing to delete when it is refused', async () => {
    answerSave(Response.json({ error: { message: 'Invalid email address.' } }, { status: 400 }))
    await done()
    expect(notices).toEqual(['Couldn’t save Lea Vogel to me@gmail.com: Invalid email address.'])
  })
})
