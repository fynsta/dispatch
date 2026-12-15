import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/platform.ts'
import { standIn } from '../../test/stand-in.ts'
import { noAnswer } from './no-answer.ts'
import { saveAccount } from '../accounts/accounts.ts'
import * as identities from '../mail/identities.ts'
import * as calendar from '../calendar/reading.ts'
import * as cache from '../mail/cache.ts'
import * as cached from '../mail/cacheReading.ts'
import { mark } from './no-answer.ts'
import { keepInvite } from '../mail/cacheBookings.ts'
import * as groups from './groupAddresses.ts'
import { contactsOf, mailedWith, mostMailedWith, personOf, suggestionsOf } from './person.ts'
import * as saved from './saved.ts'
import { Occurrence } from '../api/calendar.ts'

vi.mock('./saved.ts', { spy: true })
vi.mock('./groupAddresses.ts', { spy: true })
vi.mock('../calendar/reading.ts', { spy: true })
vi.mock('../mail/identities.ts', { spy: true })

let made = 0
let work
let home

function record({ uid = ++made, from = { name: 'Anna Weber', address: 'anna@acme.de' }, to = [{ name: 'Me', address: 'me@work.example' }], ...rest } = {}) {
  return { uid, messageId: `<p${uid}@example.com>`, parents: [], threadId: null, from, to, cc: [], bcc: [], subject: 'Hello', date: '2026-10-01T10:00:00.000Z', seen: true, starred: false, draft: false, bulk: false, attachment: false, snippet: '', ...rest }
}
const meeting = (fields) => new Occurrence({ calendar: 'work', uid: fields.id, allDay: false, summary: fields.id, location: '', status: 'confirmed', busy: true, answer: null, repeats: false, mine: true, reschedulable: true, color: null, ...fields })
const account = (email) => saveAccount({ kind: 'password', name: 'Me', email, username: email, imap: { host: 'localhost', port: 143 }, smtp: { host: 'localhost', port: 25 } })

beforeEach(() => {
  cache.open(mkdtempSync(join(tmpdir(), 'dispatch-person-')))
  work = account('me@work.example')
  home = account('me@home.example')
  for (const a of [work, home]) {
    cache.saveFolderList(a.id, [{ path: 'INBOX', role: 'inbox' }, { path: 'Sent', role: 'sent' }, { path: 'Drafts', role: 'drafts' }, { path: 'Trash', role: 'trash' }])
    cache.saveFolder(a.id, 'INBOX', { complete: true })
  }
  standIn(saved, { profileOf: async () => undefined, savedContacts: async () => new Map() })
  standIn(groups, { groupAddresses: async () => [], groupMembers: async () => null, membersAllowed: async () => null })
  standIn(calendar, { search: () => [] })
  standIn(identities, { everyOwnAddress: async () => new Set(['me@work.example', 'alias@work.example', 'me@home.example', 'alias@home.example']) })
})

afterEach(() => {
  cache.close()
  resetData()
})

describe('a person, as the panel shows them', () => {
  it('counts the mail with them in every account', async () => {
    cache.put(work.id, 'INBOX', [
      record({ date: '2026-10-20T10:00:00.000Z' }),
      record({ date: '2024-03-01T10:00:00.000Z', from: { name: 'A. Weber', address: 'anna@acme.de' } }),
      record({ date: '2026-10-19T10:00:00.000Z', from: { address: 'ben@acme.de' }, to: [{ address: 'me@work.example' }, { address: 'anna@acme.de' }] }),
    ])
    cache.put(work.id, 'Sent', [record({ date: '2026-10-15T10:00:00.000Z', from: { address: 'alias@work.example' }, to: [{ name: 'Anna', address: 'anna@acme.de' }] })])
    cache.put(home.id, 'INBOX', [record({ date: '2026-09-01T10:00:00.000Z' })])
    cache.put(work.id, 'Trash', [record({ date: '2026-10-21T10:00:00.000Z' })])
    cache.put(work.id, 'Drafts', [record({ date: '2026-10-21T10:00:00.000Z', from: { address: 'me@work.example' }, to: [{ address: 'anna@acme.de' }] })])
    const anna = await personOf('Anna@ACME.de')
    expect(anna).toMatchObject({
      address: 'anna@acme.de',
      name: 'Anna Weber',
      domain: 'acme.de',
      count: 5,
      since: '2024-03-01T10:00:00.000Z',
      fromThem: { count: 3, last: '2026-10-20T10:00:00.000Z' },
      fromYou: { count: 1, last: '2026-10-15T10:00:00.000Z' },
      bulk: false,
      syncing: false,
    })
  })

  it('groups the mail into conversations, newest first', async () => {
    cache.put(work.id, 'INBOX', [
      record({ uid: 1, messageId: '<a@x>', subject: 'Plans', date: '2026-10-01T10:00:00.000Z' }),
      record({ uid: 2, messageId: '<c@x>', parents: ['<a@x>', '<b@x>'], subject: 'Re: Plans', date: '2026-10-03T10:00:00.000Z' }),
      record({ uid: 3, messageId: '<d@x>', subject: 'Lunch', date: '2026-10-02T10:00:00.000Z' }),
      record({ uid: 5, messageId: '<e@x>', parents: ['<b@x>'], subject: 'Re: Plans', date: '2026-10-02T14:00:00.000Z' }),
    ])
    cache.put(work.id, 'Sent', [record({ uid: 4, messageId: '<b@x>', parents: ['<a@x>'], subject: 'Re: Plans', from: { address: 'me@work.example' }, to: [{ address: 'anna@acme.de' }], date: '2026-10-02T12:00:00.000Z' })])
    const { conversations } = await personOf('anna@acme.de')
    expect(conversations.map((c) => [c.latest.uid, c.count, c.ids.sort()])).toEqual([
      [2, 4, ['<a@x>', '<b@x>', '<c@x>', '<e@x>']],
      [3, 1, ['<d@x>']],
    ])
    expect(conversations[0].latest).not.toHaveProperty('files')
  })

  it('lists the files you sent each other, newest first', async () => {
    cache.put(work.id, 'INBOX', [record({ uid: 1, attachment: true, date: '2026-10-20T10:00:00.000Z' })])
    cache.put(work.id, 'Sent', [record({ uid: 2, attachment: true, from: { address: 'me@work.example' }, to: [{ address: 'anna@acme.de' }], date: '2026-10-15T10:00:00.000Z' })])
    cache.putFiles(work.id, 'INBOX', new Map([[1, [{ name: 'plan.pdf', size: 400, type: 'application/pdf' }, { name: 'usage.xlsx', size: 80, type: 'application/vnd.ms-excel' }]]]))
    cache.putFiles(work.id, 'Sent', new Map([[2, [{ name: 'spec.md', size: 6, type: 'text/markdown' }]]]))
    const { files } = await personOf('anna@acme.de')
    expect(files.map((f) => [f.name, f.fromYou, f.message.id])).toEqual([
      ['plan.pdf', false, `${work.id}:INBOX:1`],
      ['usage.xlsx', false, `${work.id}:INBOX:1`],
      ['spec.md', true, `${work.id}:Sent:2`],
    ])
  })

  it('says who they are as their contact does, with no domain for free mail', async () => {
    vi.mocked(saved.profileOf).mockResolvedValue({ name: 'Anna W.', addresses: ['anna@weber.de'], organization: 'Acme GmbH', title: 'Product Lead' })
    expect(await personOf('anna@acme.de')).toMatchObject({ name: 'Anna W.', addresses: ['anna@weber.de'], organization: 'Acme GmbH', title: 'Product Lead', department: null, count: 0 })
    expect((await personOf('anna@gmail.com')).domain).toBeNull()
  })

  it('says whether an account has them among its saved contacts', async () => {
    vi.mocked(saved.savedContacts).mockResolvedValue(new Map([['anna@acme.de', { name: 'Anna Weber', saved: true }]]))
    expect((await personOf('Anna@Acme.de')).saved).toBe(true)
    expect((await personOf('ben@acme.de')).saved).toBe(false)
    vi.mocked(saved.savedContacts).mockRejectedValue(new Error('offline'))
    expect((await personOf('anna@acme.de')).saved).toBe(false)
  })

  it('names them as their mail does before their contact', async () => {
    vi.mocked(saved.profileOf).mockResolvedValue({ name: 'Contact name' })
    cache.put(work.id, 'Sent', [record({ from: { address: 'me@work.example' }, to: [{ name: 'Lea B.', address: 'lea@example.org' }] })])
    expect((await personOf('lea@example.org')).name).toBe('Lea B.')
    expect((await personOf('nobody@example.org')).name).toBe('Contact name')
  })

  it('names a saved contact as it is saved', async () => {
    vi.mocked(saved.savedContacts).mockResolvedValue(new Map([['lea@example.org', { name: 'Lea Brandt', saved: true }]]))
    vi.mocked(saved.profileOf).mockResolvedValue({ name: 'Lea Brandt' })
    cache.put(work.id, 'INBOX', [record({ from: { name: 'L.B.', address: 'lea@example.org' } })])
    expect((await personOf('lea@example.org')).name).toBe('Lea Brandt')
  })

  it('counts the mail with their other addresses as theirs', async () => {
    vi.mocked(saved.profileOf).mockResolvedValue({ name: 'Anna Weber', addresses: ['anna@weber.de'] })
    cache.put(work.id, 'INBOX', [record({ date: '2026-10-20T10:00:00.000Z' }), record({ date: '2026-10-22T10:00:00.000Z', from: { name: 'Anna', address: 'anna@weber.de' } })])
    cache.put(work.id, 'Sent', [record({ date: '2026-10-01T10:00:00.000Z', from: { address: 'me@work.example' }, to: [{ address: 'anna@weber.de' }, { address: 'anna@acme.de' }] })])
    expect(await personOf('anna@acme.de')).toMatchObject({
      count: 3,
      fromThem: { count: 2, last: '2026-10-22T10:00:00.000Z' },
      used: [
        { address: 'anna@weber.de', last: '2026-10-22T10:00:00.000Z' },
        { address: 'anna@acme.de', last: '2026-10-20T10:00:00.000Z' },
      ],
    })
  })

  it('gives their newest message as unanswered', async () => {
    cache.put(work.id, 'Sent', [record({ date: '2026-10-10T10:00:00.000Z', from: { address: 'me@work.example' }, to: [{ address: 'anna@acme.de' }] })])
    cache.put(work.id, 'INBOX', [record({ uid: 50, subject: 'Lunch?', date: '2026-10-20T10:00:00.000Z' })])
    expect((await personOf('anna@acme.de')).unanswered).toMatchObject({ subject: 'Lunch?', folder: 'INBOX', uid: 50 })

    cache.put(work.id, 'Sent', [record({ date: '2026-10-21T10:00:00.000Z', from: { address: 'me@work.example' }, to: [{ address: 'anna@acme.de' }] })])
    expect((await personOf('anna@acme.de')).unanswered).toBeNull()
  })

  it('gives nothing as unanswered that is done', async () => {
    const lunch = (rest) => record({ date: '2026-10-20T10:00:00.000Z', ...rest })
    const waits = async (folder, rest) => {
      cache.close()
      cache.open(mkdtempSync(join(tmpdir(), 'dispatch-person-')))
      cache.saveFolderList(work.id, [{ path: 'INBOX', role: 'inbox' }, { path: 'Archive', role: 'archive' }])
      cache.put(work.id, folder, [lunch(rest)])
      return (await personOf('anna@acme.de')).unanswered !== null
    }
    expect(await waits('INBOX', {})).toBe(true)
    expect(await waits('Archive', {})).toBe(false)
    expect(await waits('INBOX', { bulk: true })).toBe(false)
    expect(await waits('INBOX', { answered: true })).toBe(false)
    expect(await waits('INBOX', { to: [{ address: 'team@acme.de' }], cc: [{ address: 'me@work.example' }] })).toBe(false)
  })

  it('gives nothing as unanswered that is marked as needing no answer', async () => {
    cache.put(work.id, 'Sent', [record({ date: '2026-10-10T10:00:00.000Z', from: { address: 'me@work.example' }, to: [{ address: 'anna@acme.de' }] })])
    cache.put(work.id, 'INBOX', [record({ uid: 50, subject: 'Lunch?', date: '2026-10-20T10:00:00.000Z' })])
    const waiting = async () => [(await personOf('anna@acme.de')).unanswered?.subject ?? null, (await contactsOf()).find((c) => c.address === 'anna@acme.de').unanswered]
    expect(await waiting()).toEqual(['Lunch?', true])
    mark(work.id, '<p50@example.com>', true)
    expect(await waiting()).toEqual([null, false])
    expect(cached.inInbox(work.id, '<p50@example.com>')).toBeTruthy()
    mark(work.id, '<p50@example.com>', false)
    expect(await waiting()).toEqual(['Lunch?', true])
  })

  it('gives no invitation to a meeting that is over as unanswered', async () => {
    cache.put(work.id, 'Sent', [record({ date: '2026-10-10T10:00:00.000Z', from: { address: 'me@work.example' }, to: [{ address: 'anna@acme.de' }] })])
    cache.put(work.id, 'INBOX', [record({ uid: 50, subject: 'Invitation: Review', date: '2026-10-20T10:00:00.000Z' })])
    const said = { meeting: 'review@acme.de ', sequence: 0, start: '2026-10-21T10:00:00.000Z', end: '2026-10-21T11:00:00.000Z', location: '', cancelled: false, repeat: null }
    const waiting = async () => [(await personOf('anna@acme.de')).unanswered?.subject ?? null, (await contactsOf()).find((c) => c.address === 'anna@acme.de').unanswered]
    keepInvite(work.id, '<p50@example.com>', '2026-10-20T10:00:00.000Z', { ...said, lastEnds: '2099-10-21T11:00:00.000Z' })
    expect(await waiting()).toEqual(['Invitation: Review', true])
    keepInvite(work.id, '<p50@example.com>', '2026-10-20T10:00:00.000Z', { ...said, lastEnds: '2026-10-21T11:00:00.000Z' })
    expect(await waiting()).toEqual([null, false])
  })

  it('forgets the mark of a message once it has left the inbox', () => {
    cache.put(work.id, 'INBOX', [record({ uid: 50 }), record({ uid: 51 })])
    mark(work.id, '<p50@example.com>', true)
    cache.remove(work.id, 'INBOX', [50])
    mark(work.id, '<p51@example.com>', true)
    expect(noAnswer()).toEqual({ [work.id]: ['<p51@example.com>'] })
  })

  it('gives the next few meetings with them and the last few, without those called off', async () => {
    vi.mocked(saved.profileOf).mockResolvedValue({ addresses: ['anna@weber.de'] })
    const event = (id, start, rest = {}) => meeting({ id, start, end: start, ...rest })
    const later = (days) => new Date(Date.now() + days * 86_400_000).toISOString()
    vi.mocked(calendar.search).mockImplementation((query) =>
      query === 'with:anna@acme.de'
        ? [event('offsite', later(9)), event('lunch', later(2)), event('review', later(-3)), event('off', later(4), { status: 'cancelled' }), event('kickoff', later(-40))]
        : [event('dinner', later(5)), event('lunch', later(2)), event('call', later(20)), event('standup', later(-1)), event('retro', later(-10)), event('gone', later(-2), { status: 'cancelled' })],
    )
    const { meetings } = await personOf('anna@acme.de')
    expect(meetings.coming.map((e) => e.id)).toEqual(['lunch', 'dinner', 'offsite'])
    expect(meetings.past.map((e) => e.id)).toEqual(['standup', 'review', 'retro'])
  })

  it('counts an all-day meeting as past once its last day is over here', async () => {
    vi.useFakeTimers({ now: new Date(2026, 9, 23, 0, 30), toFake: ['Date'] })
    vi.mocked(saved.profileOf).mockResolvedValue({ addresses: [] })
    vi.mocked(calendar.search).mockReturnValue([meeting({ id: 'offsite', start: '2026-10-22', end: '2026-10-23', allDay: true, summary: 'Offsite' })])
    const { meetings } = await personOf('anna@acme.de')
    vi.useRealTimers()
    expect(meetings.past.map((e) => e.id)).toEqual(['offsite'])
  })

  it('leaves mail about a meeting out of the conversations', async () => {
    cache.put(work.id, 'INBOX', [
      record({ uid: 1, messageId: '<a@x>', subject: 'Invitation: Offsite', date: '2026-10-01T10:00:00.000Z', meeting: true }),
      record({ uid: 2, messageId: '<b@x>', parents: ['<a@x>'], subject: 'Re: Invitation: Offsite', date: '2026-10-02T10:00:00.000Z' }),
      record({ uid: 3, messageId: '<c@x>', subject: 'Accepted: Lunch', date: '2026-10-03T10:00:00.000Z', meeting: true }),
    ])
    const { conversations, count } = await personOf('anna@acme.de')
    expect(conversations.map((c) => [c.latest.uid, c.count])).toEqual([[2, 1]])
    expect(count).toBe(3)
  })

  it('gives an address many people send through no name', async () => {
    vi.mocked(saved.profileOf).mockResolvedValue({ name: 'Some One', addresses: ['rubocop@noreply.github.com', 'subscribed@noreply.github.com'] })
    const from = (name) => ({ name, address: 'noreply@github.com' })
    cache.put(work.id, 'INBOX', [record({ from: from('Anna Weber') }), record({ from: from('Anna Weber') }), record({ from: from('Ben Ott') }), record({ from: from('Cleo Park') }), record({ from: from('Dan Ruiz') })])
    expect(await personOf('noreply@github.com')).toMatchObject({ name: '', addresses: [] })
  })

  it('names someone whose mail goes by a few names as most of it does, without no-reply addresses', async () => {
    vi.mocked(saved.profileOf).mockResolvedValue({ addresses: ['anna@weber.de', 'anna@noreply.example', 'no-reply@acme.de'] })
    cache.put(work.id, 'INBOX', [record(), record(), record({ from: { name: 'A. Weber', address: 'anna@acme.de' } }), record({ from: { name: 'Weber, Anna', address: 'anna@acme.de' } })])
    expect(await personOf('anna@acme.de')).toMatchObject({ name: 'Anna Weber', addresses: ['anna@weber.de'] })
  })

  it('gives where they seem to be by their mail’s offsets, not yours', async () => {
    cache.put(work.id, 'INBOX', [
      record({ date: '2026-10-20T10:00:00.000Z', zone: '' }),
      record({ date: '2026-10-10T10:00:00.000Z', zone: '-0400' }),
      record({ date: '2026-09-10T10:00:00.000Z', zone: '+0200' }),
    ])
    cache.put(work.id, 'Sent', [record({ date: '2026-10-21T10:00:00.000Z', from: { address: 'me@work.example' }, to: [{ address: 'anna@acme.de' }], zone: '+0100' })])
    expect(await personOf('anna@acme.de')).toMatchObject({ whereabouts: { zone: 'America/New_York', by: 'mail' } })
    expect((await personOf('ben@acme.de')).whereabouts).toBeNull()
  })

  it('knows a list or a machine by its mail', async () => {
    cache.put(work.id, 'INBOX', [record({ from: { address: 'news@shop.example' }, bulk: true })])
    cache.saveFolder(home.id, 'INBOX', { complete: false })
    expect(await personOf('news@shop.example')).toMatchObject({ bulk: true, syncing: true })
  })

  it('does without who they are when contacts can’t be asked', async () => {
    vi.mocked(saved.profileOf).mockRejectedValue(new Error('offline'))
    cache.put(work.id, 'INBOX', [record()])
    expect(await personOf('anna@acme.de')).toMatchObject({ name: 'Anna Weber', organization: null, count: 1 })
  })
})

describe('a group address, as the panel shows it', () => {
  it('says what a group is, how many are in it and who', async () => {
    vi.mocked(groups.groupAddresses).mockResolvedValueOnce([{ address: 'team@acme.de', name: 'Team', kind: 'directory', size: 3 }])
    vi.mocked(groups.groupMembers).mockResolvedValueOnce([
      { name: 'Anna Weber', address: 'anna@acme.de' },
      { name: '', address: 'alias@work.example' },
    ])
    cache.put(work.id, 'INBOX', [record({ to: [{ name: 'Team', address: 'team@acme.de' }] })])
    expect(await personOf('Team@acme.de')).toMatchObject({
      name: 'Team',
      count: 1,
      group: { kind: 'directory', size: 2, members: [{ name: 'Anna Weber', address: 'anna@acme.de' }, { name: '', address: 'alias@work.example' }], you: true },
    })
    expect(vi.mocked(groups.groupMembers)).toHaveBeenCalledWith('team@acme.de')
  })

  it('says only what it is where nobody says who is in it', async () => {
    vi.mocked(groups.groupAddresses).mockResolvedValueOnce([{ address: 'all@acme.de', name: 'All staff', kind: 'distribution', size: null }])
    expect((await personOf('all@acme.de')).group).toEqual({ kind: 'distribution', size: null, members: null, you: null })
  })

  it('names the account whose admin may let Dispatch see a group, until it may', async () => {
    vi.mocked(groups.groupAddresses).mockResolvedValue([{ address: 'team@acme.de', name: 'Team', kind: 'microsoft365', size: null, account: work.id }])
    vi.mocked(groups.membersAllowed).mockResolvedValueOnce({ account: work.id, allowed: false })
    expect((await personOf('team@acme.de')).group).toMatchObject({ members: null, allow: work.id })
    vi.mocked(groups.membersAllowed).mockResolvedValueOnce({ account: work.id, allowed: true })
    expect((await personOf('team@acme.de')).group).not.toHaveProperty('allow')
    vi.mocked(groups.groupAddresses).mockResolvedValue([])
  })

  it('is no group for anyone else', async () => {
    expect((await personOf('anna@acme.de')).group).toBeNull()
    expect(vi.mocked(groups.groupMembers)).not.toHaveBeenCalled()
  })
})

describe('contacts', () => {
  it('lists whoever you have written to, in every account', async () => {
    cache.put(work.id, 'INBOX', [
      record({ date: '2026-10-20T10:00:00.000Z' }),
      record({ date: '2026-10-21T10:00:00.000Z', from: { name: 'Newsletter', address: 'news@shop.example' }, bulk: true }),
      record({ date: '2026-10-18T10:00:00.000Z', from: { name: 'Stranger', address: 'who@else.example' } }),
    ])
    cache.put(work.id, 'Sent', [
      record({ date: '2026-10-15T10:00:00.000Z', from: { address: 'me@work.example' }, to: [{ name: 'Anna', address: 'Anna@acme.de' }], cc: [{ name: 'Ben', address: 'ben@gmail.com' }] }),
    ])
    cache.put(home.id, 'Sent', [record({ date: '2026-10-19T10:00:00.000Z', from: { address: 'alias@home.example' }, to: [{ address: 'ben@gmail.com' }, { address: 'me@work.example' }] })])
    cache.put(work.id, 'Drafts', [record({ date: '2026-10-21T10:00:00.000Z', from: { address: 'me@work.example' }, to: [{ address: 'draft@acme.de' }], draft: true })])
    cache.put(work.id, 'Trash', [record({ date: '2026-10-21T10:00:00.000Z', from: { address: 'me@work.example' }, to: [{ address: 'gone@acme.de' }] })])
    const list = await contactsOf()
    expect(list.map((c) => c.address)).toEqual(['anna@acme.de', 'ben@gmail.com'])
    expect(list[0]).toMatchObject({ name: 'Anna Weber', domain: 'acme.de', count: 2, fromYou: 1, fromThem: 1, last: '2026-10-20T10:00:00.000Z', saved: false })
    expect(list[1]).toMatchObject({ name: 'Ben', domain: null, count: 2, fromYou: 2, fromThem: 0, last: '2026-10-19T10:00:00.000Z' })
  })

  it('adds those who only wrote to you when asked', async () => {
    cache.put(work.id, 'INBOX', [
      record({ date: '2026-10-20T10:00:00.000Z' }),
      record({ date: '2026-10-21T10:00:00.000Z', from: { name: 'Newsletter', address: 'news@shop.example' }, bulk: true }),
      record({ date: '2026-10-18T10:00:00.000Z', from: { name: 'Stranger', address: 'who@else.example' } }),
    ])
    cache.put(work.id, 'Sent', [record({ date: '2026-10-15T10:00:00.000Z', from: { address: 'me@work.example' }, to: [{ name: 'Anna', address: 'anna@acme.de' }] })])
    expect((await contactsOf()).map((c) => c.address)).toEqual(['anna@acme.de'])
    expect((await contactsOf({ senders: true })).map((c) => c.address)).toEqual(['news@shop.example', 'anna@acme.de', 'who@else.example'])
  })

  it('lists the people in some accounts’ mail from that mail alone', async () => {
    cache.put(work.id, 'INBOX', [record({ date: '2026-10-20T10:00:00.000Z', from: { name: 'Anna', address: 'anna@acme.de' } })])
    cache.put(home.id, 'INBOX', [record({ date: '2026-10-21T10:00:00.000Z', from: { name: 'Anna', address: 'anna@acme.de' } }), record({ from: { name: 'Ben', address: 'ben@gmail.com' } })])
    vi.mocked(saved.savedContacts).mockResolvedValue(new Map([['anna@acme.de', { name: 'Anna Weber', organization: 'Acme GmbH', saved: true }]]))
    expect(await mailedWith([work])).toEqual([expect.objectContaining({ address: 'anna@acme.de', name: 'Anna', organization: null, saved: false, count: 1, last: '2026-10-20T10:00:00.000Z' })])
  })

  it('adds the contacts saved in Google after those you have mail with', async () => {
    cache.put(work.id, 'Sent', [record({ from: { address: 'me@work.example' }, to: [{ address: 'anna@acme.de' }] })])
    vi.mocked(saved.savedContacts).mockResolvedValue(
      new Map([
        ['anna@acme.de', { name: 'Anna Weber', organization: 'Acme GmbH', title: 'Product Lead', saved: true }],
        ['zoe@quiet.example', { name: 'Zoë Quiet', saved: true }],
        ['me@home.example', { name: 'Me', saved: true }],
      ]),
    )
    const list = await contactsOf()
    expect(list.map((c) => [c.address, c.name, c.organization, c.saved, c.count])).toEqual([
      ['anna@acme.de', 'Anna Weber', 'Acme GmbH', true, 1],
      ['zoe@quiet.example', 'Zoë Quiet', null, true, 0],
    ])
  })

  it('says who wrote last', async () => {
    cache.put(work.id, 'Sent', [
      record({ date: '2026-10-10T10:00:00.000Z', from: { address: 'me@work.example' }, to: [{ address: 'anna@acme.de' }, { address: 'ben@acme.de' }, { address: 'cleo@acme.de' }] }),
    ])
    cache.put(work.id, 'INBOX', [
      record({ date: '2026-10-20T10:00:00.000Z' }),
      record({ date: '2026-10-20T10:00:00.000Z', from: { address: 'ben@acme.de' }, to: [{ address: 'all@acme.de' }], cc: [{ address: 'me@work.example' }] }),
    ])
    const list = await contactsOf()
    const of = (address) => list.find((c) => c.address === address)
    expect(of('anna@acme.de')).toMatchObject({ lastFrom: 'them', unanswered: true })
    expect(of('ben@acme.de')).toMatchObject({ lastFrom: 'them', unanswered: false })
    expect(of('cleo@acme.de')).toMatchObject({ lastFrom: 'you', unanswered: false })
  })

  it('lists a saved contact’s addresses as one person', async () => {
    cache.put(work.id, 'Sent', [record({ date: '2026-10-01T10:00:00.000Z', from: { address: 'me@work.example' }, to: [{ address: 'anna@acme.de' }] })])
    cache.put(work.id, 'INBOX', [record({ date: '2026-10-22T10:00:00.000Z', from: { name: 'Anna', address: 'anna@weber.de' } })])
    vi.mocked(saved.savedContacts).mockResolvedValue(
      new Map([
        ['anna@acme.de', { name: 'Anna Weber', addresses: ['anna@weber.de'], saved: true }],
        ['anna@weber.de', { name: 'Anna Weber', addresses: ['anna@acme.de'], saved: true }],
      ]),
    )
    expect(await contactsOf()).toEqual([
      expect.objectContaining({ address: 'anna@weber.de', addresses: ['anna@acme.de'], name: 'Anna Weber', count: 2, fromYou: 1, fromThem: 1, last: '2026-10-22T10:00:00.000Z' }),
    ])
  })
})

describe('suggestions', () => {
  it('names a saved contact as saved', async () => {
    cache.put(work.id, 'INBOX', [record({ from: { name: 'Prestige GmbH', address: 'buchhaltung@prestige.de' } }), record({ from: { name: 'Prestige GmbH', address: 'info@prestige.de' } })])
    const prestige = { name: 'Prestige', saved: true, labels: { 'buchhaltung@prestige.de': 'Buchhaltung' } }
    vi.mocked(saved.savedContacts).mockResolvedValue(new Map([['buchhaltung@prestige.de', prestige], ['info@prestige.de', prestige]]))
    expect((await suggestionsOf([work])).map((p) => p.name)).toEqual(['Prestige - Buchhaltung', 'Prestige'])
  })

  it('weighs everyone in all the mail, leaving out no-reply addresses', async () => {
    cache.put(work.id, 'INBOX', [
      record(),
      record({ from: { name: 'Ben', address: 'ben@gmail.com' } }),
      record({ from: { name: 'Shop', address: 'noreply@shop.example' } }),
      record({ from: { name: 'Spammer', address: 'spam@else.example' } }),
    ])
    cache.put(work.id, 'Sent', [record({ from: { address: 'me@work.example' }, to: [{ name: 'Anna', address: 'anna@acme.de' }, { address: 'me@home.example' }] })])
    cache.put(home.id, 'Sent', [record({ from: { address: 'alias@home.example' }, to: [{ name: 'Carla', address: 'carla@example.com' }] })])
    cache.put(work.id, 'Trash', [record({ from: { address: 'me@work.example' }, to: [{ address: 'gone@acme.de' }] })])
    vi.mocked(saved.savedContacts).mockResolvedValue(new Map([['zoe@quiet.example', { name: 'Zoë Quiet', saved: true }]]))
    expect(await suggestionsOf([work, home])).toEqual([
      { name: 'Anna Weber', address: 'anna@acme.de', weight: 4, yours: ['me@work.example'] },
      { name: 'Carla', address: 'carla@example.com', weight: 3, yours: ['alias@home.example'] },
      { name: 'Ben', address: 'ben@gmail.com', weight: 1, yours: ['me@work.example'] },
      { name: 'Spammer', address: 'spam@else.example', weight: 1, yours: ['me@work.example'] },
      { name: 'Zoë Quiet', address: 'zoe@quiet.example', weight: 0, yours: [] },
    ])
    expect((await suggestionsOf([home])).map((p) => p.address)).toEqual(['carla@example.com', 'zoe@quiet.example'])
  })

  it('names people fetched from a server as those from the copy', async () => {
    vi.mocked(saved.savedContacts).mockResolvedValue(new Map([['carla@example.com', { name: 'Carla Rossi', saved: true }], ['zoe@quiet.example', { name: 'Zoë Quiet', saved: true }]]))
    const fetched = [
      { name: 'carla', address: 'carla@example.com', weight: 3, yours: ['me@home.example'] },
      { name: 'Weber, Jonas', address: 'jonas.weber@acme.de', weight: 1, yours: ['me@work.example'] },
      { name: 'Me', address: 'alias@home.example', weight: 3, yours: ['me@home.example'] },
      { name: 'Shop', address: 'billing-noreply@shop.example', weight: 1, yours: ['me@home.example'] },
    ]
    expect(await suggestionsOf([], fetched)).toEqual([
      { name: 'Carla Rossi', address: 'carla@example.com', weight: 3, yours: ['me@home.example'] },
      { name: 'Jonas Weber', address: 'jonas.weber@acme.de', weight: 1, yours: ['me@work.example'] },
      { name: 'Zoë Quiet', address: 'zoe@quiet.example', weight: 0, yours: [] },
    ])
  })

  it('names your addresses that mail with each person went through, most used first', async () => {
    cache.put(work.id, 'INBOX', [record(), record()])
    cache.put(home.id, 'Sent', [record({ from: { address: 'Me@Home.example' }, to: [{ name: 'Anna', address: 'anna@acme.de' }] })])
    const [anna] = await suggestionsOf([work, home])
    expect(anna.yours).toEqual(['me@work.example', 'me@home.example'])
  })
})

describe('whom the user has the most mail with', () => {
  it('leaves out the addresses the user sends from', async () => {
    cache.put(work.id, 'INBOX', [record(), record(), record({ from: { name: 'Me again', address: 'alias@work.example' } })])
    cache.put(work.id, 'Sent', [record({ from: { address: 'alias@work.example' }, to: [{ name: 'Ben', address: 'ben@acme.de' }] })])
    expect(await mostMailedWith([work])).toEqual([
      { name: 'Anna Weber', address: 'anna@acme.de', count: 2 },
      { name: 'Ben', address: 'ben@acme.de', count: 1 },
    ])
  })
})
