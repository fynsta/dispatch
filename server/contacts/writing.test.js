// Contact groups change at once, and their account behind (docs/COPY-FIRST.md); blocking and saving are tested with their
// own modules (block.test.js, save-contact.test.js).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/platform.js'
import { saveAccount } from '../accounts/accounts.js'
import { settings, updateSettings } from '../settings.js'
import { changeGroup, changeLabel, contactGroups, newGroup } from './groups.js'
import { onWrite, reset, resume, settled, standsIn } from './writing.js'

// The account's labels at Google, which `held` holds the answers of until let go, and refuses with `refuse`.
const google = vi.hoisted(() => ({ labels: [], held: null, refuse: null, made: 0 }))
vi.mock('./pictures.js', async (importOriginal) => ({
  ...(await importOriginal()),
  googleGroups: async () => google.labels.map((l) => ({ ...l, members: [...l.members], account: l.account })),
}))
vi.mock('./save-contact.js', async (importOriginal) => ({
  ...(await importOriginal()),
  newGoogleGroup: async (account, name) => {
    await google.held
    if (google.refuse) throw new Error(google.refuse)
    const id = `contactGroups/${++google.made}`
    google.labels.push({ id, name, members: [], account: account.id })
    return id
  },
  changeGoogleLabel: async (account, id, { rename }) => {
    await google.held
    if (google.refuse) throw new Error(google.refuse)
    const at = google.labels.findIndex((l) => l.id === id)
    if (rename) google.labels[at].name = rename
    else google.labels.splice(at, 1)
  },
  changeGoogleGroup: async (account, id, { add, remove }) => {
    await google.held
    const label = google.labels.find((l) => l.id === id)
    if (!label) throw new Error('Not found.')
    if (add) label.members.push({ name: add.name, address: add.address })
    if (remove) label.members = label.members.filter((m) => m.address !== remove)
  },
}))

let me
let told
let notices
let letGo
const hold = () => (google.held = new Promise((resolve) => (letGo = resolve)))

beforeEach(() => {
  google.labels = []
  google.held = null
  google.refuse = null
  google.made = 0
  me = saveAccount({ kind: 'google', name: '', email: 'me@gmail.com', username: 'me@gmail.com', imap: {}, smtp: {} })
  told = 0
  notices = []
  onWrite({ changed: () => told++, notice: (text) => notices.push(text) })
})
afterEach(async () => {
  google.held = null
  letGo?.()
  await settled()
  reset()
  resetData()
})

const shown = async () => (await contactGroups()).map((g) => ({ name: g.name, members: g.members.map((m) => m.address) }))

describe('contact groups', () => {
  it('show a new group, and who is put in it, at once, and are made at Google behind', async () => {
    hold()
    const id = newGroup({ account: me.id }, 'Book club')
    expect(standsIn(id)).toBe(true)
    changeGroup({ account: me.id }, id, { add: { address: 'Ben@x.de', name: 'Ben' } })
    expect(told).toBe(2)
    expect(await shown()).toEqual([{ name: 'Book club', members: ['ben@x.de'] }])
    expect(google.labels).toEqual([])
    letGo()
    await settled()
    expect(google.labels).toMatchObject([{ id: 'contactGroups/1', name: 'Book club', members: [{ address: 'ben@x.de' }] }])
    expect(await shown()).toEqual([{ name: 'Book club', members: ['ben@x.de'] }])
    expect(settings().peopleWaiting).toEqual([])
    // Asked by the stand-in still, as a window that had it would, the group made is changed.
    changeGroup({ account: me.id }, id, { remove: 'ben@x.de' })
    await settled()
    expect(google.labels[0].members).toEqual([])
  })

  it('are renamed and deleted at once, a new one too, and at Google behind', async () => {
    google.labels = [{ id: 'contactGroups/club', name: 'Club', members: [{ name: 'Ben', address: 'ben@x.de' }], account: me.id }]
    hold()
    changeLabel({ account: me.id }, 'contactGroups/club', 'Readers')
    const id = newGroup({ account: me.id }, 'Family')
    changeLabel({ account: me.id }, id, null)
    expect(await shown()).toEqual([{ name: 'Readers', members: ['ben@x.de'] }])
    letGo()
    await settled()
    expect(google.labels.map((l) => l.name)).toEqual(['Readers'])
    hold()
    changeLabel({ account: me.id }, 'contactGroups/club', null)
    expect(await shown()).toEqual([])
    letGo()
    await settled()
    expect(google.labels).toEqual([])
    expect(() => changeLabel({ account: me.id }, 'contactGroups/x', '  ')).toThrow('A group needs a name.')
  })

  it('take someone out at once', async () => {
    google.labels = [{ id: 'contactGroups/club', name: 'Club', members: [{ name: 'Ben', address: 'ben@x.de' }], account: me.id }]
    hold()
    changeGroup({ account: me.id }, 'contactGroups/club', { remove: 'ben@x.de' })
    expect(await shown()).toEqual([{ name: 'Club', members: [] }])
    letGo()
    await settled()
    expect(google.labels[0].members).toEqual([])
  })

  it('go, with what waited to change them, where Google refuses to make one', async () => {
    hold()
    google.refuse = 'Label name exists.'
    const id = newGroup({ account: me.id }, 'Club')
    changeGroup({ account: me.id }, id, { add: { address: 'ben@x.de', name: 'Ben' } })
    letGo()
    await settled()
    expect(await shown()).toEqual([])
    expect(notices).toEqual(['Could not make the group Club in me@gmail.com: Label name exists.'])
    expect(settings().peopleWaiting).toEqual([])
  })

  it('are made once Dispatch starts again, where it quit while they waited', async () => {
    // As settings were left by a Dispatch that quit with them waiting.
    const made = 'waiting:1'
    const line = `contacts account ${me.id}`
    updateSettings({
      peopleWaiting: [
        { id: 'a', kind: 'group', line, place: { account: me.id }, name: 'Club', made },
        { id: 'b', kind: 'members', line, place: { account: me.id }, group: made, add: { address: 'ben@x.de', name: 'Ben' } },
      ],
    })
    expect(await shown()).toEqual([{ name: 'Club', members: ['ben@x.de'] }])
    resume()
    await settled()
    expect(google.labels).toMatchObject([{ name: 'Club', members: [{ address: 'ben@x.de' }] }])
  })

  it('are checked at once: a name, an address, and a place that keeps groups', () => {
    expect(() => newGroup({ account: me.id }, '  ')).toThrow('A group needs a name.')
    expect(() => changeGroup({ account: me.id }, 'contactGroups/1', { add: { address: 'nobody' } })).toThrow('That isn’t an address.')
    const outlook = saveAccount({ kind: 'microsoft', name: '', email: 'me@work.org', username: 'me@work.org', imap: {}, smtp: {} })
    expect(() => newGroup({ account: outlook.id }, 'Team')).toThrow('Only Google accounts and CardDAV address books')
    expect(settings().peopleWaiting ?? []).toEqual([])
  })
})
