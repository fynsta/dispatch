import { randomUUID } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/platform.ts'
import { FakeHost, FakeImapFlow, GMAIL_FOLDERS, IMAP_FOLDERS, rawMessage } from '../../test/fake-imap.ts'
import { standIn } from '../../test/stand-in.ts'
import { standInImapFlow } from '../../test/fake-imapflow.ts'
import { setSecret } from '../secrets.ts'
import { addWoken } from './woken.ts'
import { textOfBytes } from '../text/mime.ts'
import { peopleKeys } from '../trust/keys.ts'
import { savePgp } from '../trust/own-keys.ts'
import * as cache from './cache.ts'
import * as cached from './cacheReading.ts'
import * as oauth from '../accounts/oauth.ts'
import * as pgp from '../trust/pgp.ts'
import * as cachePages from './cachePages.ts'
import * as mailConnections from './connections.ts'
import * as mailFolders from './folders.ts'
import * as folderEdits from './folderedits.ts'
import * as mailImap from './imap.ts'
import * as changes from './changes.ts'
import * as finding from './finding.ts'
import * as drafts from './drafts.ts'
import * as correspondents from './correspondents.ts'
import * as mailWatch from './watch.ts'
import * as reach from '../net/reach.ts'
import * as mailMessages from './messages.ts'

vi.mock('imapflow', { spy: true })
vi.mock('../accounts/oauth.ts', { spy: true })

const made = []

function imapAccount(fields = {}) {
  const account = {
    id: randomUUID(),
    kind: 'password',
    name: 'Me',
    email: 'me@example.com',
    username: '',
    imap: { host: 'imap.example.com', port: 993 },
    smtp: { host: 'smtp.example.com', port: 465 },
    ...fields,
  }
  setSecret(account.id, 'secret')
  made.push(account)
  return account
}

function gmailAccount() {
  const account = { id: randomUUID(), kind: 'google', name: 'Me', email: 'me@gmail.com', username: 'me@gmail.com', imap: { host: 'imap.gmail.com', port: 993 } }
  made.push(account)
  return account
}

const day = (n, hour = 10) => new Date(Date.UTC(2026, 9, n, hour))
const settle = () => new Promise((resolve) => setImmediate(resolve))

let host
let gmail

beforeEach(() => {
  standInImapFlow()
  standIn(oauth, { accessToken: async () => 'access-token' })
  host = new FakeHost('imap.example.com')
  gmail = new FakeHost('imap.gmail.com', { folders: GMAIL_FOLDERS })
})

afterEach(async () => {
  vi.useRealTimers()
  await Promise.all(made.splice(0).map((a) => mailConnections.forget(a.id)))
  resetData()
})

describe('connecting', () => {
  it('uses TLS on port 993', async () => {
    const account = imapAccount()
    await mailFolders.listFolders(account)
    expect(host.connections[0].options).toMatchObject({ host: 'imap.example.com', port: 993, secure: true, doSTARTTLS: undefined, logger: false })
  })

  it('logs in with the password', async () => {
    await mailFolders.listFolders(imapAccount())
    expect(host.connections[0].options.auth).toEqual({ user: 'me@example.com', pass: 'secret' })
    await mailFolders.listFolders(imapAccount({ username: 'me' }))
    expect(host.connections[1].options.auth).toEqual({ user: 'me', pass: 'secret' })
  })

  it('logs in to Google with an access token', async () => {
    const account = gmailAccount()
    await mailFolders.listFolders(account)
    expect(oauth.accessToken).toHaveBeenCalledWith(account)
    expect(gmail.connections[0].options.auth).toEqual({ user: 'me@gmail.com', accessToken: 'access-token' })
  })

  it('verifies a password and logs out again', async () => {
    const account = imapAccount()
    await mailImap.verify(account, 'typed')
    const [client] = host.connections
    expect(client.options.auth).toEqual({ user: 'me@example.com', pass: 'typed' })
    expect(client.loggedOut).toBe(true)
  })

  it('fails verification when the host refuses', async () => {
    host.failConnect = 1
    await expect(mailImap.verify(imapAccount(), 'wrong')).rejects.toThrow('ECONNREFUSED')
  })

  it('makes one connection per account for requests at the same time', async () => {
    const account = imapAccount()
    await Promise.all([mailFolders.listFolders(account), finding.unread(account), finding.page(account, 'INBOX')])
    await finding.unread(account)
    expect(host.connections).toHaveLength(1)
  })

  it('connects again once the connection has dropped', async () => {
    const account = imapAccount()
    await finding.unread(account)
    host.connections[0].drop()
    await finding.unread(account)
    expect(host.connections).toHaveLength(2)
  })

  it('tries again after a failed connection', async () => {
    const account = imapAccount()
    host.failConnect = 1
    await expect(finding.unread(account)).rejects.toThrow('ECONNREFUSED')
    await expect(finding.unread(account)).resolves.toBe(0)
    expect(host.connections).toHaveLength(2)
  })

  it('forgets an account', async () => {
    const account = imapAccount()
    await mailFolders.listFolders(account)
    await mailConnections.forget(account.id)
    expect(host.connections[0].loggedOut).toBe(true)
    await mailFolders.folderFor(account, 'sent')
    expect(host.connections).toHaveLength(2)
    expect(host.called('list')).toHaveLength(2)
  })
})

describe('connection security', () => {
  it.each([
    ['mail.example.org', 143, { secure: false, doSTARTTLS: true }],
    ['mail.example.org', 587, { secure: false, doSTARTTLS: true }],
    ['localhost', 31143, { secure: false, doSTARTTLS: false }],
    ['127.0.0.1', 143, { secure: false, doSTARTTLS: false }],
    ['localhost', 993, { secure: true, doSTARTTLS: undefined }],
  ])('%s:%i connects with %o', async (name, port, expected) => {
    const server = new FakeHost(name)
    await mailFolders.listFolders(imapAccount({ imap: { host: name, port } }))
    expect(server.connections[0].options).toMatchObject(expected)
  })
})

describe('page', () => {
  it('is empty for an empty folder', async () => {
    expect(await finding.page(imapAccount(), 'INBOX')).toEqual({ messages: [], next: null, left: 0 })
  })

  it('fetches the newest 50 and says where the next page ends', async () => {
    host.add('INBOX', Array.from({ length: 120 }, (_, i) => ({ subject: `Message ${i + 1}` })))
    const account = imapAccount()
    const first = await finding.page(account, 'INBOX')
    expect(first.messages.map((m) => m.uid)).toEqual(Array.from({ length: 50 }, (_, i) => 71 + i))
    expect(first.next).toBe(70)
    const second = await finding.page(account, 'INBOX', first.next)
    expect(second.messages[0].uid).toBe(21)
    expect(second.next).toBe(20)
    const last = await finding.page(account, 'INBOX', second.next)
    expect(last.messages.map((m) => m.uid)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1))
    expect(last.next).toBeNull()
  })

  it('brings the count up to date for the newest page only', async () => {
    const account = imapAccount()
    host.add('INBOX', [{}, {}])
    await finding.page(account, 'INBOX')
    host.add('INBOX', {})
    await finding.page(account, 'INBOX', 2)
    expect(host.called('noop')).toHaveLength(1)
    const newest = await finding.page(account, 'INBOX')
    expect(host.called('noop')).toHaveLength(2)
    expect(newest.messages.map((m) => m.uid)).toEqual([1, 2, 3])
  })

  it('stops at the end of a mailbox that shrank', async () => {
    const account = imapAccount()
    host.add('INBOX', [{}, {}])
    expect((await finding.page(account, 'INBOX', 40)).messages).toHaveLength(2)
  })
})

describe('search', () => {
  it('searches every folder but Spam and Trash, as the copy does', async () => {
    host.add('INBOX', [{ subject: 'Lunch on Friday', date: day(1) }, { subject: 'Invoice', date: day(2) }, { body: 'about lunch', date: day(3) }])
    host.add('Archive', { subject: 'Lunch last year', date: day(2) })
    host.addFolder({ path: 'Projects' })
    host.add('Projects', { subject: 'Lunch for the team', date: day(4) })
    host.add('Junk', { subject: 'Lunch deals' })
    const account = imapAccount()
    const found = await finding.search(account, 'INBOX', 'lunch')
    expect(found.map((m) => [m.folder, m.uid])).toEqual([
      ['Projects', 1],
      ['INBOX', 3],
      ['Archive', 1],
      ['INBOX', 1],
    ])
    expect(host.called('search').map((c) => c.path)).not.toContain('Junk')
  })

  it('searches Gmail’s inbox and All Mail with Gmail’s syntax, a message in both once', async () => {
    gmail.add('INBOX', [{ subject: 'Lunch today', messageId: '<today@x>' }, { subject: 'In the inbox' }])
    gmail.add('[Gmail]/All Mail', [{ subject: 'Lunch today', messageId: '<today@x>' }, { subject: 'Lunch' }, { subject: 'Other' }])
    const found = await finding.search(gmailAccount(), 'INBOX', 'lunch')
    expect(found.map((m) => [m.folder, m.subject]).sort()).toEqual([
      ['INBOX', 'Lunch today'],
      ['[Gmail]/All Mail', 'Lunch'],
    ])
    expect(gmail.called('search').map((c) => [c.path, ...c.args])).toEqual([
      ['INBOX', { gmraw: 'lunch' }, { uid: true }],
      ['[Gmail]/All Mail', { gmraw: 'lunch' }, { uid: true }],
    ])
  })

  it('leaves conversations still in the inbox out of Gmail’s Done, on every page', async () => {
    gmail.add('INBOX', { messageId: '<asked@x>', threadId: 't1' })
    gmail.add('[Gmail]/All Mail', [
      { subject: 'Done with', messageId: '<done@x>', threadId: 't2', date: day(1) },
      { messageId: '<asked@x>', threadId: 't1', date: day(2) },
      { subject: 'Re: Asked', messageId: '<answer@x>', threadId: 't1', date: day(3) },
      { subject: 'Re: Re: Asked', messageId: '<draft@x>', threadId: 't1', date: day(4) },
    ])
    const account = gmailAccount()
    const first = await finding.searchPage(account, 'INBOX', 'in:done', null, [], 2)
    expect(first.messages).toEqual([])
    const second = await finding.searchPage(account, 'INBOX', 'in:done', first.next, [], 2)
    expect(second).toMatchObject({ messages: [{ subject: 'Done with' }], next: null })
  })

  it('leaves your own sent mail and drafts out of Gmail’s Done, on every page', async () => {
    const sent = { subject: 'Any news?', messageId: '<sent@x>', threadId: 't1', date: day(5) }
    const draft = { subject: 'Not yet', messageId: '<draft@x>', threadId: 't2', date: day(4) }
    const reply = { subject: 'Re: Lunch', messageId: '<reply@x>', threadId: 't3', date: day(3) }
    gmail.add('[Gmail]/Sent Mail', [reply, sent])
    gmail.add('[Gmail]/Drafts', draft)
    gmail.add('[Gmail]/All Mail', [{ subject: 'Invoice', threadId: 't4', date: day(1) }, { subject: 'Lunch', threadId: 't3', date: day(2) }, reply, draft, sent])
    const account = gmailAccount()
    const first = await finding.searchPage(account, 'INBOX', 'in:done', null, [], 1)
    expect(first).toMatchObject({ messages: [{ subject: 'Lunch' }], left: 1 })
    const second = await finding.searchPage(account, 'INBOX', 'in:done', first.next, [], 1)
    expect(second).toMatchObject({ messages: [{ subject: 'Invoice' }], next: null })
    expect((await finding.search(account, 'INBOX', 'in:sent')).map((m) => m.subject)).toEqual(['Any news?', 'Re: Lunch'])
  })

  it('returns the newest 50 matches of a folder', async () => {
    host.add('INBOX', Array.from({ length: 60 }, () => ({ subject: 'Match' })))
    const found = await finding.search(imapAccount(), 'INBOX', 'match')
    expect(found).toHaveLength(50)
    expect([found[0].uid, found.at(-1).uid]).toEqual([60, 11])
  })

  it('finds nothing without fetching', async () => {
    expect(await finding.search(imapAccount(), 'INBOX', 'nothing')).toEqual([])
    expect(host.called('fetchAll')).toHaveLength(0)
  })
})

describe('conversation', () => {
  it('finds the replies, earlier messages and drafts of a conversation', async () => {
    host.add('Archive', { messageId: '<1@x>', subject: 'Lunch?', date: day(1) })
    host.add('Sent', { messageId: '<2@x>', inReplyTo: '<1@x>', references: '<1@x>', date: day(2) })
    host.add('INBOX', { messageId: '<3@x>', inReplyTo: '<2@x>', references: '<1@x> <2@x>', date: day(3) })
    host.add('Drafts', { messageId: '<4@x>', inReplyTo: '<3@x>', references: '<1@x> <2@x> <3@x>', date: day(5) })
    host.add('INBOX', { messageId: '<other@x>', date: day(4) })
    host.add('Junk', { messageId: '<spam@x>', references: '<1@x>', date: day(4) })
    const found = await finding.conversation(imapAccount(), 'INBOX', { ids: ['<3@x>', '<1@x>', '<2@x>'] })
    expect(found.map((m) => [m.folder, m.messageId])).toEqual([
      ['Archive', '<1@x>'],
      ['Sent', '<2@x>'],
      ['INBOX', '<3@x>'],
      ['Drafts', '<4@x>'],
    ])
  })

  it('finds the replies in the inbox of a conversation opened from Sent', async () => {
    host.add('Sent', { messageId: '<1@x>', subject: 'Lunch?', date: day(1) })
    host.add('INBOX', { messageId: '<2@x>', inReplyTo: '<1@x>', references: '<1@x>', date: day(2) })
    const found = await finding.conversation(imapAccount(), 'Sent', { ids: ['<1@x>'] })
    expect(found.map((m) => [m.folder, m.messageId])).toEqual([
      ['Sent', '<1@x>'],
      ['INBOX', '<2@x>'],
    ])
  })

  it('shows a message found in two folders once', async () => {
    host.add('INBOX', { messageId: '<1@x>', date: day(1) })
    host.add('Archive', { messageId: '<1@x>', date: day(1) })
    const found = await finding.conversation(imapAccount(), 'INBOX', { ids: ['<1@x>'] })
    expect(found.map((m) => m.folder)).toEqual(['INBOX'])
  })

  it('keeps messages without a Message-ID', async () => {
    host.add('INBOX', [
      { messageId: null, inReplyTo: '<1@x>', date: day(2) },
      { messageId: null, inReplyTo: '<1@x>', date: day(3) },
    ])
    expect(await finding.conversation(imapAccount(), 'INBOX', { ids: ['<1@x>'] })).toHaveLength(2)
  })

  it('finds a Gmail conversation by its thread ID', async () => {
    gmail.add('INBOX', { messageId: '<b@x>', threadId: 'T', date: day(2) })
    gmail.add('[Gmail]/All Mail', [
      { messageId: '<a@x>', threadId: 'T', date: day(1) },
      { messageId: '<b@x>', threadId: 'T', date: day(2) },
      { messageId: '<c@x>', threadId: 'U', date: day(3) },
    ])
    const found = await finding.conversation(gmailAccount(), 'INBOX', { threadId: 'T', ids: ['<b@x>'] })
    expect(found.map((m) => [m.folder, m.messageId])).toEqual([
      ['[Gmail]/All Mail', '<a@x>'],
      ['INBOX', '<b@x>'],
    ])
    expect(gmail.called('search').every((c) => c.args[0].or.some((one) => one.threadId === 'T'))).toBe(true)
  })

  it('joins the mail a Gmail reply answers', async () => {
    gmail.add('INBOX', { messageId: '<b@x>', threadId: 'U', inReplyTo: '<a@x>', references: '<a@x>', date: day(2) })
    gmail.add('[Gmail]/All Mail', [
      { messageId: '<a@x>', threadId: 'T', date: day(1) },
      { messageId: '<b@x>', threadId: 'U', inReplyTo: '<a@x>', references: '<a@x>', date: day(2) },
    ])
    const found = await finding.conversation(gmailAccount(), 'INBOX', { threadId: 'U', ids: ['<b@x>', '<a@x>'] })
    expect(found.map((m) => [m.folder, m.messageId])).toEqual([
      ['[Gmail]/All Mail', '<a@x>'],
      ['INBOX', '<b@x>'],
    ])
  })

  it('knows a Gmail draft in All Mail by its label', async () => {
    gmail.add('INBOX', { messageId: '<a@x>', threadId: 'T', date: day(1) })
    gmail.add('[Gmail]/All Mail', [
      { messageId: '<a@x>', threadId: 'T', date: day(1), labels: ['\\Inbox'] },
      { messageId: '<b@x>', threadId: 'T', date: day(2), labels: ['\\Draft'] },
    ])
    const found = await finding.conversation(gmailAccount(), 'INBOX', { threadId: 'T', ids: ['<a@x>'] })
    expect(found.map((m) => [m.messageId, m.draft])).toEqual([
      ['<a@x>', false],
      ['<b@x>', true],
    ])
  })

  it('looks only at the first 40 IDs', async () => {
    const ids = Array.from({ length: 50 }, (_, i) => `<${i}@x>`)
    await finding.conversation(imapAccount(), 'INBOX', { ids })
    expect(host.called('search')[0].args[0].or).toHaveLength(120)
  })

  it('is empty without IDs or a thread', async () => {
    expect(await finding.conversation(imapAccount(), 'INBOX', { ids: [] })).toEqual([])
    expect(host.called('search')).toHaveLength(0)
  })
})

describe('flags', () => {
  it('sets and clears a flag on several messages', async () => {
    host.add('INBOX', [{}, {}, {}])
    const account = imapAccount()
    await changes.setFlag(account, 'INBOX', [1, 3], '\\Flagged', true)
    expect(host.messages('INBOX').map((m) => m.flags.has('\\Flagged'))).toEqual([true, false, true])
    await changes.setFlag(account, 'INBOX', [1], '\\Flagged', false)
    expect(host.messages('INBOX').map((m) => m.flags.has('\\Flagged'))).toEqual([false, false, true])
  })

  it('counts the unread messages in the inbox', async () => {
    host.add('INBOX', [{}, { flags: ['\\Seen'] }, {}])
    host.add('Archive', {})
    expect(await finding.unread(imapAccount())).toBe(2)
  })

  it('hears of new mail before counting', async () => {
    const account = imapAccount()
    host.add('INBOX', {})
    host.add('Archive', {})
    await finding.page(account, 'Archive', 1)
    await finding.unread(account)
    expect(host.called('noop')).toHaveLength(0)
    await finding.page(account, 'INBOX', 1)
    await finding.unread(account)
    expect(host.called('noop')).toHaveLength(1)
  })
})

describe('mail the connection has not been told of', () => {
  const items = (messages) => messages.map((m) => ({ uid: m.uid, messageId: m.envelope.messageId }))
  const arrive = async (account, path) => {
    gmail.add(path, {})
    await finding.page(account, path, 1)
    return gmail.add(path, { messageId: '<new@x>' })
  }

  it('flags mail that has just arrived', async () => {
    const account = gmailAccount()
    const fresh = await arrive(account, 'INBOX')
    await changes.setFlag(account, 'INBOX', [fresh.uid], '\\Flagged', true)
    expect(fresh.flags.has('\\Flagged')).toBe(true)
  })

  it('deletes mail that has just arrived in Trash', async () => {
    const account = gmailAccount()
    const fresh = await arrive(account, '[Gmail]/Trash')
    gmail.lateExists = 1
    expect(await changes.move(account, '[Gmail]/Trash', items([fresh]), { role: 'trash' })).toBeNull()
    expect(gmail.messages('[Gmail]/Trash').map((m) => m.uid)).toEqual([1])
  })

  it('labels a conversation that has just arrived', async () => {
    const account = gmailAccount()
    gmail.add('[Gmail]/All Mail', {})
    await finding.page(account, '[Gmail]/All Mail', 1)
    const fresh = gmail.add('[Gmail]/All Mail', { messageId: '<new@x>', threadId: 'tn' })
    gmail.lateExists = 1
    await changes.label(account, [{ threadId: 'tn', ids: ['<new@x>'] }], { add: ['Work'] })
    expect(fresh.labels.has('Work')).toBe(true)
  })

  it('moves mail that has just arrived', async () => {
    const account = gmailAccount()
    const fresh = await arrive(account, 'INBOX')
    await changes.move(account, 'INBOX', items([fresh]), { role: 'trash' })
    expect(gmail.messages('INBOX').map((m) => m.uid)).toEqual([1])
    expect(gmail.messages('[Gmail]/Trash')).toHaveLength(1)
  })
})

describe('move', () => {
  const items = (messages) => messages.map((m) => ({ uid: m.uid, messageId: m.envelope.messageId }))

  it('moves to the folder with a role and says how to move back', async () => {
    host.add('Archive', {})
    const messages = host.add('INBOX', [{ messageId: '<1@x>' }, { messageId: '<2@x>' }, {}])
    const account = imapAccount()
    const undo = await changes.move(account, 'INBOX', items(messages.slice(0, 2)), { role: 'archive' })
    expect(undo).toEqual({
      accountId: account.id,
      from: 'Archive',
      to: 'INBOX',
      messages: [
        { was: 1, uid: 2, messageId: '<1@x>' },
        { was: 2, uid: 3, messageId: '<2@x>' },
      ],
    })
    expect(host.messages('INBOX').map((m) => m.uid)).toEqual([3])
    expect(host.messages('Archive').map((m) => m.envelope.messageId)).toEqual([expect.any(String), '<1@x>', '<2@x>'])
  })

  it('moves to a folder by its path', async () => {
    host.addFolder({ path: 'Projects' })
    const messages = host.add('INBOX', [{}])
    const undo = await changes.move(imapAccount(), 'INBOX', items(messages), { path: 'Projects' })
    expect(undo.from).toBe('Projects')
    expect(host.messages('Projects')).toHaveLength(1)
  })

  it('archives on Gmail by moving to All Mail', async () => {
    const messages = gmail.add('INBOX', [{}])
    const undo = await changes.move(gmailAccount(), 'INBOX', items(messages), { role: 'archive' })
    expect(undo.from).toBe('[Gmail]/All Mail')
    expect(gmail.messages('INBOX')).toHaveLength(0)
  })

  it('deletes for good what is deleted in Trash', async () => {
    const messages = host.add('Trash', [{}, {}])
    expect(await changes.move(imapAccount(), 'Trash', items(messages.slice(0, 1)), { role: 'trash' })).toBeNull()
    expect(host.messages('Trash').map((m) => m.uid)).toEqual([2])
  })

  it('deletes in Spam for good, not to Trash', async () => {
    const messages = host.add('Junk', [{}, {}])
    expect(await changes.move(imapAccount(), 'Junk', items(messages.slice(0, 1)), { role: 'trash' })).toBeNull()
    expect(host.messages('Junk').map((m) => m.uid)).toEqual([2])
    expect(host.messages('Trash')).toHaveLength(0)
  })

  it('does nothing for a move to the folder the messages are in', async () => {
    const messages = host.add('Archive', [{}])
    expect(await changes.move(imapAccount(), 'Archive', items(messages), { role: 'archive' })).toBeNull()
    expect(host.messages('Archive')).toHaveLength(1)
    expect(host.called('messageMove')).toHaveLength(0)
    expect(host.called('messageDelete')).toHaveLength(0)
  })

  it('says when there is no folder for the role', async () => {
    host = new FakeHost('imap.example.com', { folders: IMAP_FOLDERS.filter((f) => f.path !== 'Junk') })
    const messages = host.add('INBOX', [{}])
    await expect(changes.move(imapAccount(), 'INBOX', items(messages), { role: 'spam' })).rejects.toThrow('me@example.com has no Spam folder.')
  })

  it('says when the host refuses the move', async () => {
    host.refuseMove = true
    const messages = host.add('INBOX', [{}])
    await expect(changes.move(imapAccount(), 'INBOX', items(messages), { role: 'archive' })).rejects.toThrow('The server refused to move the messages.')
  })

  it('leaves the new UIDs out where the host does not give them', async () => {
    host = new FakeHost('imap.example.com', { uidplus: false })
    const messages = host.add('INBOX', [{ messageId: '<1@x>' }])
    const undo = await changes.move(imapAccount(), 'INBOX', items(messages), { role: 'archive' })
    expect(undo.messages).toEqual([{ was: 1, uid: undefined, messageId: '<1@x>' }])
  })

  it('deletes in Trash only what it was asked to without UID EXPUNGE', async () => {
    host = new FakeHost('imap.example.com', { uidplus: false })
    const [marked, doomed] = host.add('Trash', [{ flags: ['\\Deleted'] }, {}])
    await changes.move(imapAccount(), 'Trash', items([doomed]), { role: 'trash' })
    expect(host.messages('Trash')).toEqual([marked])
    expect([...marked.flags]).toEqual(['\\Deleted'])
  })

  it('moves by copying and deleting without MOVE, leaving what another app marked deleted', async () => {
    host = new FakeHost('imap.example.com', { uidplus: false, move: false })
    const [marked, archived] = host.add('INBOX', [{ flags: ['\\Deleted'] }, { messageId: '<2@x>' }])
    const undo = await changes.move(imapAccount(), 'INBOX', items([archived]), { role: 'archive' })
    expect(undo.messages).toEqual([{ was: 2, uid: undefined, messageId: '<2@x>' }])
    expect(host.messages('INBOX')).toEqual([marked])
    expect([...marked.flags]).toEqual(['\\Deleted'])
    expect(host.messages('Archive').map((m) => m.envelope.messageId)).toEqual(['<2@x>'])
    expect(host.called('messageMove')).toHaveLength(0)
  })

  it('gives the new UIDs of a move without MOVE', async () => {
    host = new FakeHost('imap.example.com', { move: false })
    host.add('Archive', {})
    const messages = host.add('INBOX', [{ messageId: '<1@x>' }])
    const undo = await changes.move(imapAccount(), 'INBOX', items(messages), { role: 'archive' })
    expect(undo.messages).toEqual([{ was: 1, uid: 2, messageId: '<1@x>' }])
    expect(host.messages('INBOX')).toHaveLength(0)
  })

  it('says when the host refuses to delete in Trash', async () => {
    host.refuseExpunge = true
    const messages = host.add('Trash', [{}])
    await expect(changes.move(imapAccount(), 'Trash', items(messages), { role: 'trash' })).rejects.toThrow('The server refused to delete the messages.')
    expect(host.messages('Trash')).toHaveLength(1)
  })
})

describe('restore', () => {
  const items = (messages) => messages.map((m) => ({ uid: m.uid, messageId: m.envelope.messageId }))

  it('moves messages back by their UIDs', async () => {
    const account = imapAccount()
    const messages = host.add('INBOX', [{ messageId: '<1@x>' }, { messageId: '<2@x>' }])
    const undo = await changes.move(account, 'INBOX', items(messages), { role: 'trash' })
    expect(await changes.restore(account, undo)).toEqual([
      { was: 1, uid: 3 },
      { was: 2, uid: 4 },
    ])
    expect(host.messages('INBOX').map((m) => m.envelope.messageId)).toEqual(['<1@x>', '<2@x>'])
    expect(host.messages('Trash')).toHaveLength(0)
  })

  it('finds the messages by Message-ID without UIDs', async () => {
    host = new FakeHost('imap.example.com', { uidplus: false })
    host.add('Archive', [{}, {}])
    const account = imapAccount()
    const messages = host.add('INBOX', [{ messageId: '<1@x>' }])
    const undo = await changes.move(account, 'INBOX', items(messages), { role: 'archive' })
    expect(await changes.restore(account, undo)).toEqual([{ was: 1, uid: 2 }])
    expect(host.messages('INBOX').map((m) => m.envelope.messageId)).toEqual(['<1@x>'])
    expect(host.messages('Archive')).toHaveLength(2)
  })

  it('is done once the server moved them back', async () => {
    host = new FakeHost('imap.example.com', { uidplus: false })
    const account = imapAccount()
    const messages = host.add('INBOX', [{ messageId: '<1@x>' }])
    const undo = await changes.move(account, 'INBOX', items(messages), { role: 'archive' })
    const search = FakeImapFlow.prototype.search
    const spy = vi.spyOn(FakeImapFlow.prototype, 'search').mockImplementation(function (...args) {
      if (this.mailbox.path === 'INBOX') return Promise.reject(Object.assign(new Error('Connection not available'), { code: 'NoConnection' }))
      return search.apply(this, args)
    })
    try {
      expect(await changes.restore(account, undo)).toEqual([{ was: 1, uid: null }])
      expect(host.messages('INBOX').map((m) => m.envelope.messageId)).toEqual(['<1@x>'])
    } finally {
      spy.mockRestore()
    }
  })

  it('skips messages it cannot find', async () => {
    host = new FakeHost('imap.example.com', { uidplus: false })
    const account = imapAccount()
    const restored = await changes.restore(account, { accountId: account.id, from: 'Archive', to: 'INBOX', messages: [{ was: 1, messageId: '<gone@x>' }, { was: 2, messageId: null }] })
    expect(restored).toEqual([])
    expect(host.called('messageMove')).toHaveLength(0)
  })

  it('brings archived Gmail mail back by its Inbox label', async () => {
    const account = gmailAccount()
    const messages = gmail.add('INBOX', [{ messageId: '<1@x>' }])
    const undo = await changes.move(account, 'INBOX', items(messages), { role: 'archive' })
    const restored = await changes.restore(account, undo)
    expect(gmail.called('messageFlagsAdd')[0].args).toEqual(['1', ['\\Inbox'], { uid: true, useLabels: true }])
    expect(gmail.called('messageMove')).toHaveLength(1)
    expect(gmail.messages('[Gmail]/All Mail')).toHaveLength(1)
    expect(gmail.messages('INBOX').map((m) => m.envelope.messageId)).toEqual(['<1@x>'])
    expect(restored).toEqual([{ was: 1, uid: gmail.messages('INBOX')[0].uid }])
  })

  it('brings Gmail mail back to a label folder', async () => {
    gmail.addFolder({ path: 'Projects' })
    const account = gmailAccount()
    const messages = gmail.add('Projects', [{ messageId: '<1@x>' }])
    const undo = await changes.move(account, 'Projects', items(messages), { path: '[Gmail]/All Mail' })
    await changes.restore(account, undo)
    expect(gmail.called('messageFlagsAdd')[0].args[1]).toEqual(['Projects'])
    expect(gmail.messages('Projects')).toHaveLength(1)
  })

  function starredAtWork() {
    gmail.addFolder({ path: 'Work' })
    const [message] = gmail.add('[Gmail]/All Mail', [{ messageId: '<1@x>', labels: ['\\Inbox', 'Work'], flags: ['\\Flagged'] }])
    gmail.put('INBOX', message)
    return { work: gmail.put('Work', message), starred: gmail.put('[Gmail]/Starred', message) }
  }
  const where = () => ['INBOX', 'Work', '[Gmail]/Starred', '[Gmail]/All Mail'].filter((path) => gmail.messages(path).length)

  it('marks Gmail mail done by taking it out of the inbox, keeping its label and star, and Z puts it back', async () => {
    const account = gmailAccount()
    starredAtWork()
    const undo = await changes.move(account, 'INBOX', items(gmail.messages('INBOX')), { role: 'archive' })
    expect(where()).toEqual(['Work', '[Gmail]/Starred', '[Gmail]/All Mail'])
    expect([...gmail.messages('[Gmail]/All Mail')[0].labels]).toEqual(['Work'])
    expect(gmail.messages('[Gmail]/All Mail')[0].flags.has('\\Flagged')).toBe(true)
    await changes.restore(account, undo)
    expect(where()).toEqual(['INBOX', 'Work', '[Gmail]/Starred', '[Gmail]/All Mail'])
  })

  it('brings Gmail mail that has just come back to the inbox by its Gmail ID', async () => {
    const account = gmailAccount()
    cache.open(mkdtempSync(join(tmpdir(), 'dispatch-mail-')))
    try {
      gmail.slowIndex = true
      starredAtWork()
      const [message] = gmail.messages('INBOX')
      cache.put(account.id, 'INBOX', [{ uid: message.uid, messageId: message.envelope.messageId, emailId: message.emailId, from: {}, date: new Date().toISOString() }])
      const undo = await changes.move(account, 'INBOX', items([message]), { role: 'archive' })
      await changes.restore(account, { ...undo, messages: undo.messages.map((m) => ({ ...m, uid: undefined })) })
      expect(where()).toEqual(['INBOX', 'Work', '[Gmail]/Starred', '[Gmail]/All Mail'])
    } finally {
      cache.close()
    }
  })

  it('marks snoozed Gmail mail done by taking it out of Snoozed', async () => {
    gmail.addFolder({ path: 'Snoozed' })
    const account = gmailAccount()
    const [message] = gmail.add('[Gmail]/All Mail', [{ messageId: '<1@x>', labels: ['Snoozed'] }])
    const snoozed = gmail.put('Snoozed', message)
    const undo = await changes.move(account, 'Snoozed', items([snoozed]), { role: 'archive' })
    expect(undo.to).toBe('Snoozed')
    expect(gmail.messages('Snoozed')).toEqual([])
  })

  it('moves Gmail mail back from Trash without a label', async () => {
    const account = gmailAccount()
    const messages = gmail.add('INBOX', [{ messageId: '<1@x>' }])
    const undo = await changes.move(account, 'INBOX', items(messages), { role: 'trash' })
    await changes.restore(account, undo)
    expect(gmail.called('messageFlagsAdd')).toHaveLength(0)
    expect(gmail.messages('INBOX')).toHaveLength(1)
    expect(gmail.messages('[Gmail]/Trash')).toHaveLength(0)
  })
})

describe('labels', () => {
  function conversation() {
    gmail.addFolder({ path: 'Work' })
    gmail.addFolder({ path: 'Travel' })
    const [first, second] = gmail.add('[Gmail]/All Mail', [
      { messageId: '<1@x>', threadId: 't1', labels: ['\\Inbox', 'Work'] },
      { messageId: '<2@x>', threadId: 't1', labels: ['\\Inbox'] },
    ])
    gmail.put('INBOX', first)
    gmail.put('INBOX', second)
    gmail.put('Work', first)
    gmail.add('[Gmail]/All Mail', [{ messageId: '<3@x>', threadId: 't2' }])
  }

  it('lists a Gmail message with its own labels, not Gmail’s', async () => {
    conversation()
    const { messages } = await finding.page(gmailAccount(), 'INBOX')
    expect(messages.map((m) => m.labels)).toEqual([['Work'], []])
  })

  it('lists no labels where the host has none', async () => {
    host.add('INBOX', [{}])
    const { messages } = await finding.page(imapAccount(), 'INBOX')
    expect(messages[0]).not.toHaveProperty('labels')
  })

  it('puts labels on every message of a conversation without moving any', async () => {
    conversation()
    const account = gmailAccount()
    await changes.label(account, [{ threadId: 't1', ids: ['<2@x>'] }], { add: ['Travel'], remove: [] })
    expect(gmail.called('messageFlagsAdd').at(-1).args).toEqual(['1:2', ['Travel'], { uid: true, useLabels: true }])
    expect(gmail.called('messageFlagsAdd').at(-1).path).toBe('[Gmail]/All Mail')
    expect(gmail.messages('Travel').map((m) => m.envelope.messageId)).toEqual(['<1@x>', '<2@x>'])
    expect(gmail.messages('INBOX')).toHaveLength(2)
    expect(gmail.messages('Work')).toHaveLength(1)
    expect(gmail.called('messageMove')).toHaveLength(0)
  })

  it('takes a label off a conversation, out of that folder only', async () => {
    conversation()
    await changes.label(gmailAccount(), [{ threadId: 't1', ids: [] }], { add: [], remove: ['Work'] })
    expect(gmail.messages('Work')).toEqual([])
    expect(gmail.messages('INBOX')).toHaveLength(2)
    expect([...gmail.messages('INBOX')[0].labels]).toEqual(['\\Inbox'])
  })

  it('finds a conversation without a thread ID by its Message-IDs', async () => {
    gmail.addFolder({ path: 'Travel' })
    gmail.add('[Gmail]/All Mail', [{ messageId: '<1@x>' }, { messageId: '<2@x>' }])
    await changes.label(gmailAccount(), [{ threadId: null, ids: ['<2@x>'] }], { add: ['Travel'], remove: [] })
    expect(gmail.messages('Travel').map((m) => m.envelope.messageId)).toEqual(['<2@x>'])
  })

  it('labels a new Gmail conversation without a thread ID', async () => {
    const account = gmailAccount()
    cache.open(mkdtempSync(join(tmpdir(), 'dispatch-mail-')))
    try {
      gmail.addFolder({ path: 'Travel' })
      gmail.slowIndex = true
      const [message] = gmail.add('[Gmail]/All Mail', [{ messageId: '<1@x>' }])
      cache.put(account.id, '[Gmail]/All Mail', [{ uid: message.uid, messageId: '<1@x>', emailId: message.emailId, from: {}, date: new Date().toISOString() }])
      await changes.label(account, [{ threadId: null, ids: ['<1@x>'] }], { add: ['Travel'], remove: [] })
      expect(gmail.messages('Travel').map((m) => m.envelope.messageId)).toEqual(['<1@x>'])
    } finally {
      cache.close()
    }
  })

  it('has no labels for hosts with folders', async () => {
    await expect(changes.label(imapAccount(), [{ threadId: null, ids: ['<1@x>'] }], { add: ['Work'] })).rejects.toThrow('has folders, not labels')
  })
})

describe('sent mail and drafts', () => {
  const raw = Buffer.from(rawMessage({ subject: 'Written' }))

  it('files a copy of sent mail, read, in Sent', async () => {
    await drafts.saveToSent(imapAccount(), raw)
    const [copy] = host.messages('Sent')
    expect(copy.envelope.subject).toBe('Written')
    expect([...copy.flags]).toEqual(['\\Seen'])
  })

  it('says so when the server refuses the copy of sent mail', async () => {
    host.refuseAppend = true
    await expect(drafts.saveToSent(imapAccount(), raw)).rejects.toThrow('The server refused to save the message.')
  })

  it('files nothing without a Sent folder', async () => {
    host = new FakeHost('imap.example.com', { folders: [{ path: 'INBOX' }] })
    await drafts.saveToSent(imapAccount(), raw)
    expect(host.called('append')).toHaveLength(0)
  })

  it('saves a draft, read, in Drafts and says where', async () => {
    const account = imapAccount()
    expect(await drafts.saveDraft(account, raw, null)).toEqual({ folder: 'Drafts', uid: 1, uidvalidity: '1' })
    expect([...host.messages('Drafts')[0].flags]).toEqual(['\\Draft', '\\Seen'])
  })

  it('replaces the version saved before', async () => {
    const account = imapAccount()
    const first = await drafts.saveDraft(account, raw, null)
    const second = await drafts.saveDraft(account, raw, first)
    expect(second).toEqual({ folder: 'Drafts', uid: 2, uidvalidity: '1' })
    expect(host.messages('Drafts').map((m) => m.uid)).toEqual([2])
  })

  it('counts a saved draft at once', async () => {
    const account = imapAccount()
    cache.open(mkdtempSync(join(tmpdir(), 'dispatch-mail-')))
    try {
      cache.saveFolder(account.id, 'Drafts', { uidvalidity: '1', complete: true })
      const first = await drafts.saveDraft(account, raw, null)
      expect(await drafts.draftCount(account)).toBe(1)
      await drafts.saveDraft(account, raw, first)
      expect(await drafts.draftCount(account)).toBe(1)
      expect(cachePages.page(account.id, 'Drafts', 0, 10).map((m) => [m.uid, m.subject])).toEqual([[2, 'Written']])
    } finally {
      cache.close()
    }
  })

  it('takes out a copy an earlier save left', async () => {
    const account = imapAccount()
    const draft = (body) => Buffer.from(rawMessage({ messageId: '<draft.k1@example.com>', subject: 'Draft', body }))
    host.add('Drafts', { messageId: '<draft.k1@example.com>', subject: 'Draft', body: 'First' })
    const other = host.add('Drafts', { subject: 'Another draft' })
    expect(await drafts.saveDraft(account, draft('Second'), null)).toMatchObject({ uid: 3 })
    expect(host.messages('Drafts')).toEqual([other, expect.objectContaining({ uid: 3 })])
  })

  it('leaves another draft be that has the earlier version’s UID', async () => {
    const account = imapAccount()
    const first = await drafts.saveDraft(account, raw, null)
    Object.assign(host.box('Drafts'), { messages: [], nextUid: 1, uidValidity: 2n })
    host.clients.forEach((client) => client.drop())
    const other = host.add('Drafts', { subject: 'Another draft' })
    await drafts.saveDraft(account, raw, first)
    expect(host.messages('Drafts')).toContain(other)
  })

  it('finds the saved draft by its Message-ID without a UID', async () => {
    host = new FakeHost('imap.example.com', { uidplus: false })
    host.add('Drafts', {})
    expect(await drafts.saveDraft(imapAccount(), raw, null)).toEqual({ folder: 'Drafts', uid: 2, uidvalidity: '1' })
  })

  it('replaces the version saved before without UIDs', async () => {
    host = new FakeHost('imap.example.com', { uidplus: false })
    const account = imapAccount()
    const first = await drafts.saveDraft(account, Buffer.from(rawMessage({ subject: 'Draft', body: 'First' })), null)
    await drafts.saveDraft(account, Buffer.from(rawMessage({ subject: 'Draft', body: 'Second' })), first)
    expect(host.messages('Drafts').map((m) => m.source.toString())).toEqual([expect.stringContaining('Second')])
  })

  it('gives no UID where the host says none and the draft has no Message-ID', async () => {
    host = new FakeHost('imap.example.com', { uidplus: false })
    expect(await drafts.saveDraft(imapAccount(), Buffer.from(rawMessage({ messageId: null })), null)).toEqual({ folder: 'Drafts', uid: null })
  })

  it('says when there is no Drafts folder', async () => {
    host = new FakeHost('imap.example.com', { folders: [{ path: 'INBOX' }] })
    await expect(drafts.saveDraft(imapAccount(), raw, null)).rejects.toThrow('me@example.com has no Drafts folder.')
  })

  it('deletes a discarded draft', async () => {
    host.add('Drafts', [{}, {}])
    await drafts.discardDraft(imapAccount(), { folder: 'Drafts', uid: 1 })
    expect(host.messages('Drafts').map((m) => m.uid)).toEqual([2])
    expect(host.messages('Trash')).toHaveLength(0)
  })

  it('deletes a Gmail draft in Drafts', async () => {
    gmail.add('[Gmail]/Drafts', {})
    await drafts.discardDraft(gmailAccount(), { folder: '[Gmail]/Drafts', uid: 1 })
    expect(gmail.messages('[Gmail]/Drafts')).toHaveLength(0)
    expect(gmail.called('messageMove')).toHaveLength(0)
    expect(gmail.called('messageDelete').map((call) => call.path)).toEqual(['[Gmail]/Drafts'])
  })

  it('says when the host refuses to delete a discarded draft', async () => {
    host.refuseExpunge = true
    host.add('Drafts', [{}])
    await expect(drafts.discardDraft(imapAccount(), { folder: 'Drafts', uid: 1 })).rejects.toThrow('The server refused to delete the messages.')
  })

  it('discards only the draft without UID EXPUNGE', async () => {
    host = new FakeHost('imap.example.com', { uidplus: false })
    const [marked] = host.add('Drafts', [{ flags: ['\\Deleted'] }, {}])
    await drafts.discardDraft(imapAccount(), { folder: 'Drafts', uid: 2 })
    expect(host.messages('Drafts')).toEqual([marked])
  })

  it('discards nothing that was never saved', async () => {
    await drafts.discardDraft(imapAccount(), { folder: 'Drafts', uid: null })
    expect(host.calls).toHaveLength(0)
  })
})

describe('contacts', () => {
  it('weighs the people written to above the people who wrote', async () => {
    host.add('Sent', [
      { from: 'Me <me@example.com>', to: 'Carla <carla@example.com>', cc: 'David Lee <david@example.com>' },
      { from: 'Me <alias@example.com>', to: 'carla@example.com' },
    ])
    host.add('INBOX', [{ from: 'Carla Gomez <Carla@Example.com>' }, { from: 'Anna <anna@example.com>' }])
    const people = await correspondents.contacts(imapAccount())
    expect(people.toSorted((a, b) => b.weight - a.weight)).toEqual([
      { name: 'Carla', address: 'carla@example.com', weight: 7, yours: ['me@example.com', 'alias@example.com'] },
      { name: 'David Lee', address: 'david@example.com', weight: 3, yours: ['me@example.com'] },
      { name: 'Anna', address: 'anna@example.com', weight: 1, yours: ['me@example.com'] },
    ])
  })

  it('reads only the newest 500 messages of each folder', async () => {
    host.add('INBOX', [...Array.from({ length: 5 }, () => ({ from: 'old@example.com' })), ...Array.from({ length: 500 }, () => ({ from: 'new@example.com' }))])
    const people = await correspondents.contacts(imapAccount())
    expect(people).toEqual([{ name: '', address: 'new@example.com', weight: 500, yours: ['me@example.com'] }])
  })

  it('works without a Sent folder and with empty folders', async () => {
    host = new FakeHost('imap.example.com', { folders: [{ path: 'INBOX' }] })
    expect(await correspondents.contacts(imapAccount())).toEqual([])
  })

  it('remembers them for 15 minutes', async () => {
    vi.useFakeTimers({ now: day(1), toFake: ['Date'] })
    host.add('INBOX', { from: 'anna@example.com' })
    const account = imapAccount()
    await correspondents.contacts(account)
    host.add('INBOX', { from: 'ben@example.com' })
    vi.setSystemTime(day(1).getTime() + 14 * 60_000)
    expect((await correspondents.contacts(account)).map((p) => p.address)).toEqual(['anna@example.com'])
    vi.setSystemTime(day(1).getTime() + 16 * 60_000)
    expect((await correspondents.contacts(account)).map((p) => p.address)).toEqual(['anna@example.com', 'ben@example.com'])
  })
})

describe('why a message would not come', () => {
  const gmail = { kind: 'google', email: 'me@gmail.com', imap: { host: 'imap.gmail.com' } }
  const failed = (responseText, code) => Object.assign(new Error('Command failed'), { responseText, code })

  it('says in words what the server answered', () => {
    expect(mailImap.failedWhy(gmail, failed('[ALERT] Too many simultaneous connections. (Failure)')).message).toBe(
      'Gmail has too many connections open for me@gmail.com. Try again in a few minutes.',
    )
    expect(mailImap.failedWhy(gmail, failed('Temporary system problem.  Please try again later. e09e53db590de')).message).toMatch(/^Gmail has a temporary problem/)
    expect(mailImap.failedWhy(gmail, Object.assign(new Error('Connection not available'), { code: 'NoConnection' })).message).toBe('Gmail broke off the connection before it sent this message. Try again in a moment.')
    expect(mailImap.failedWhy({ kind: 'password', email: 'me@example.com', imap: { host: 'mail.example.com' } }, failed('Message is too large (Failure)')).message).toBe('mail.example.com refused to send this message: “Message is too large.”')
  })

  it('leaves an error the server said nothing more of as it was', () => {
    const error = new Error('Something else')
    expect(mailImap.failedWhy(gmail, error)).toBe(error)
  })
})

describe('watch', () => {
  const watcherOf = (server) => server.connections.filter((c) => c.options.maxIdleTime)

  it('idles in the inbox on a connection of its own', async () => {
    const account = imapAccount()
    mailWatch.watch(account, () => {})
    await settle()
    const [watcher] = watcherOf(host)
    expect(watcher.options.maxIdleTime).toBe(4 * 60_000)
    expect(watcher.options.autoIdleDelay).toBe(0)
    expect(watcher.watching).toBe('INBOX')
    expect(host.connections).toHaveLength(1)
  })

  it('passes on the messages that arrive, read ones too', async () => {
    const account = imapAccount()
    host.add('INBOX', { subject: 'Before' })
    const onNew = vi.fn()
    mailWatch.watch(account, onNew)
    await settle()
    host.add('INBOX', [{ subject: 'First' }, { subject: 'Read elsewhere', flags: ['\\Seen'] }])
    host.add('INBOX', { subject: 'Second' })
    await vi.waitFor(() => expect(onNew.mock.calls.flatMap(([, messages]) => messages.map((m) => m.subject))).toEqual(['First', 'Read elsewhere', 'Second']))
    expect(onNew.mock.calls.every(([a]) => a.id === account.id)).toBe(true)
    expect(onNew.mock.calls[0][1][0]).toMatchObject({ folder: 'INBOX', uid: 2, seen: false })
  })

  it('passes on mail that arrives though an earlier message left', async () => {
    const account = imapAccount()
    host.add('INBOX', [{ subject: 'Old one' }, { subject: 'Old two' }])
    const onNew = vi.fn()
    mailWatch.watch(account, onNew)
    await settle()
    host.add('INBOX', { subject: 'New mail' })
    host.messages('INBOX').shift()
    watcherOf(host)[0].mailbox.exists--
    await vi.waitFor(() => expect(onNew).toHaveBeenCalled())
    expect(onNew.mock.calls.flatMap(([, messages]) => messages.map((m) => m.subject))).toEqual(['New mail'])
  })

  it('passes on mail it is asked to look for before the server announces it', async () => {
    const account = imapAccount()
    const onNew = vi.fn()
    mailWatch.watch(account, onNew)
    await settle()
    host.store(host.box('INBOX'), { subject: 'Not announced yet' })
    mailWatch.lookForNew(account.id)
    await vi.waitFor(() => expect(onNew).toHaveBeenCalled())
    host.announce(host.box('INBOX'), 0)
    await settle()
    expect(onNew.mock.calls.flatMap(([, messages]) => messages.map((m) => m.subject))).toEqual(['Not announced yet'])
  })

  it('leaves out rows of flags changed while it fetches', async () => {
    const account = imapAccount()
    const onNew = vi.fn()
    mailWatch.watch(account, onNew)
    await settle()
    host.flagRows = true
    host.add('INBOX', { subject: 'Woken' })
    await vi.waitFor(() => expect(onNew).toHaveBeenCalled())
    const arrived = onNew.mock.calls.flatMap(([, messages]) => messages)
    expect(arrived.map((m) => m.subject)).toEqual(['Woken'])
  })

  it('hands on mail again that it could not handle', async () => {
    const account = imapAccount()
    const onNew = vi.fn().mockRejectedValueOnce(new Error('Could not move it'))
    mailWatch.watch(account, onNew)
    await settle()
    host.add('INBOX', { subject: 'Lost' })
    await vi.waitFor(() => expect(onNew).toHaveBeenCalledTimes(1))
    await settle()
    host.add('INBOX', { subject: 'Next' })
    await vi.waitFor(() => expect(onNew).toHaveBeenCalledTimes(2))
    expect(onNew.mock.calls[1][1].map((m) => m.subject)).toEqual(['Lost', 'Next'])
  })

  it('says nothing when mail leaves', async () => {
    const account = imapAccount()
    const onNew = vi.fn()
    mailWatch.watch(account, onNew)
    await settle()
    watcherOf(host)[0].emit('exists', { path: 'INBOX', count: 0, prevCount: 1 })
    await settle()
    await settle()
    expect(onNew).not.toHaveBeenCalled()
  })

  it('closes a connection that could not open the inbox', async () => {
    vi.useFakeTimers()
    host.failOpen = 1
    mailWatch.watch(imapAccount(), () => {})
    await vi.advanceTimersByTimeAsync(0)
    const [failed] = watcherOf(host)
    expect(failed.loggedOut).toBe(true)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(watcherOf(host)).toHaveLength(2)
    expect(watcherOf(host)[1].watching).toBe('INBOX')
    expect(host.clients.size).toBe(1)
  })

  it('waits longer for each failed attempt to open the inbox', async () => {
    vi.useFakeTimers()
    host.failOpen = 2
    mailWatch.watch(imapAccount(), () => {})
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(watcherOf(host)).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(watcherOf(host)).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(watcherOf(host)).toHaveLength(3)
  })

  it('tries again at once when its account is back', async () => {
    vi.useFakeTimers()
    host.failOpen = 1
    const account = imapAccount()
    mailWatch.watch(account, () => {})
    await vi.advanceTimersByTimeAsync(0)
    reach.wentDown(account.id)
    reach.cameBack(account.id)
    await vi.advanceTimersByTimeAsync(0)
    expect(watcherOf(host)).toHaveLength(2)
    expect(watcherOf(host)[1].watching).toBe('INBOX')
    await vi.advanceTimersByTimeAsync(30_000)
    expect(watcherOf(host)).toHaveLength(2)
  })

  it('passes on mail that came while its connection was down', async () => {
    vi.useFakeTimers()
    host.add('INBOX', { subject: 'Before' })
    const onNew = vi.fn()
    mailWatch.watch(imapAccount(), onNew)
    await vi.advanceTimersByTimeAsync(0)
    watcherOf(host)[0].drop()
    host.add('INBOX', [{ subject: 'While down' }, { subject: 'Read meanwhile', flags: ['\\Seen'] }])
    await vi.advanceTimersByTimeAsync(30_000)
    await vi.waitFor(() => expect(onNew).toHaveBeenCalledTimes(1))
    expect(onNew.mock.calls.map(([, messages, options]) => [messages.map((m) => m.subject), options.late])).toEqual([[['While down', 'Read meanwhile'], true]])
    host.add('INBOX', { subject: 'Next' })
    await vi.waitFor(() => expect(onNew).toHaveBeenCalledTimes(2))
    expect(onNew.mock.calls.map(([, messages, options]) => [messages.map((m) => m.subject), options.late])).toEqual([[['While down', 'Read meanwhile'], true], [['Next'], undefined]])
  })

  it('does not look for mail from down time if UIDs have changed', async () => {
    vi.useFakeTimers()
    host.add('INBOX', { subject: 'Before' })
    const onNew = vi.fn()
    mailWatch.watch(imapAccount(), onNew)
    await vi.advanceTimersByTimeAsync(0)
    watcherOf(host)[0].drop()
    host.box('INBOX').uidValidity = 99n
    host.add('INBOX', { subject: 'After the change' })
    await vi.advanceTimersByTimeAsync(30_000)
    await vi.waitFor(() => expect(watcherOf(host)[1]?.watching).toBe('INBOX'))
    await vi.advanceTimersByTimeAsync(1000)
    expect(onNew).not.toHaveBeenCalled()
  })

  it('logs out every connection when Dispatch quits', async () => {
    const account = imapAccount()
    mailWatch.watch(account, () => {})
    await mailFolders.listFolders(account)
    await settle()
    expect(host.clients.size).toBe(2)
    await mailConnections.closeAll()
    expect(host.connections.every((c) => c.loggedOut)).toBe(true)
    expect(host.clients.size).toBe(0)
  })

  it('keeps new mail in the copy with its text and HTML, but not what leaves the inbox', async () => {
    const account = imapAccount()
    cache.open(mkdtempSync(join(tmpdir(), 'dispatch-mail-')))
    try {
      cache.saveFolder(account.id, 'INBOX', { uidvalidity: '1' })
      mailWatch.watch(account, async (a, messages) => messages.filter((m) => m.subject !== 'Muted'))
      await settle()
      host.add('INBOX', [
        { subject: 'Hello', body: 'Hi there' },
        { subject: 'Newsletter', contentType: 'text/html; charset=utf-8', body: '<p>All the news</p>' },
        { subject: 'Muted', body: 'Shh' },
      ])
      await vi.waitFor(() => expect(cached.kept(account.id, 'INBOX', 2)?.html).toContain('All the news'))
      expect(cached.kept(account.id, 'INBOX', 1).body).toContain('Hi there')
      expect(cached.kept(account.id, 'INBOX', 3)).toBeFalsy()
      expect(host.connections).toHaveLength(1)
    } finally {
      cache.close()
    }
  })

  it('lists mail another app wakes from Snoozed at the top', async () => {
    const account = imapAccount()
    cache.open(mkdtempSync(join(tmpdir(), 'dispatch-mail-')))
    try {
      cache.saveFolder(account.id, 'INBOX', { uidvalidity: '1' })
      cache.saveFolderList(account.id, [{ path: 'INBOX', name: 'Inbox', role: 'inbox' }, { path: 'Scheduled', name: 'Scheduled', role: 'snoozed' }])
      const fields = { parents: [], threadId: null, from: { name: 'Notion', address: 'notify@notion.so' }, to: [], cc: [], bcc: [], seen: false, starred: false, draft: false, bulk: false, attachment: false, snippet: '' }
      cache.put(account.id, 'Scheduled', [{ ...fields, uid: 7, messageId: '<updates@notion.so>', subject: 'Updates', date: day(1).toISOString() }])
      host.add('INBOX', [{ subject: 'Newer', messageId: '<newer@x>', date: day(20) }])
      cache.put(account.id, 'INBOX', [{ ...fields, uid: 1, messageId: '<newer@x>', subject: 'Newer', date: day(20).toISOString(), seen: true }])
      mailWatch.watch(account, async (a, messages) => messages)
      await settle()
      host.add('INBOX', [{ subject: 'Updates', messageId: '<updates@notion.so>', date: day(1) }])
      await vi.waitFor(() => expect(cached.kept(account.id, 'INBOX', 2)).toBeTruthy())
      expect(cachePages.pageAfter(account.id, 'INBOX', null, 50).messages.map((m) => m.subject)).toEqual(['Updates', 'Newer'])
    } finally {
      cache.close()
    }
  })

  it('watches each account once', async () => {
    const account = imapAccount()
    mailWatch.watch(account, () => {})
    mailWatch.watch(account, () => {})
    await settle()
    expect(host.connections).toHaveLength(1)
  })

  it('tries again after 30 seconds, waiting longer each time', async () => {
    vi.useFakeTimers()
    host.down = true
    mailWatch.watch(imapAccount(), () => {})
    await vi.advanceTimersByTimeAsync(0)
    const attempts = [host.connections.length]
    for (const wait of [29_999, 1, 60_000, 120_000, 240_000, 480_000, 599_999, 1, 600_000]) {
      await vi.advanceTimersByTimeAsync(wait)
      attempts.push(host.connections.length)
    }
    expect(attempts).toEqual([1, 1, 2, 3, 4, 5, 6, 6, 7, 8])
    host.down = false
    await vi.advanceTimersByTimeAsync(600_000)
    expect(watcherOf(host).at(-1).usable).toBe(true)
    watcherOf(host).at(-1).drop()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(host.connections).toHaveLength(10)
    expect(host.connections.at(-1).watching).toBe('INBOX')
  })

  it('stops watching when the account is forgotten', async () => {
    vi.useFakeTimers()
    const account = imapAccount()
    const onNew = vi.fn()
    mailWatch.watch(account, onNew)
    await vi.advanceTimersByTimeAsync(0)
    const [watcher] = watcherOf(host)
    await mailConnections.forget(account.id)
    expect(watcher.loggedOut).toBe(true)
    host.add('INBOX', {})
    await vi.advanceTimersByTimeAsync(20 * 60_000)
    expect(host.connections).toHaveLength(1)
    expect(onNew).not.toHaveBeenCalled()
  })

  it('logs out a connection that comes up after the account was forgotten', async () => {
    const account = imapAccount()
    mailWatch.watch(account, () => {})
    await mailConnections.forget(account.id)
    await settle()
    expect(host.connections[0].loggedOut).toBe(true)
  })

  it('stops retrying once forgotten', async () => {
    vi.useFakeTimers()
    host.down = true
    const account = imapAccount()
    mailWatch.watch(account, () => {})
    await vi.advanceTimersByTimeAsync(0)
    await mailConnections.forget(account.id)
    await vi.advanceTimersByTimeAsync(60 * 60_000)
    expect(host.connections).toHaveLength(1)
  })
})

describe('folders', () => {
  it('names each folder by its role', async () => {
    host = new FakeHost('imap.example.com', {
      folders: [
        { path: 'INBOX' },
        ...IMAP_FOLDERS.slice(1),
        { path: 'Snoozed' },
        { path: 'Projects' },
        { path: 'Starred', specialUse: '\\Flagged' },
        { path: 'All', specialUse: '\\All' },
        { path: 'Parent', flags: ['\\Noselect'] },
        { path: 'Gone', flags: ['\\NonExistent'] },
      ],
    })
    expect(await mailFolders.listFolders(imapAccount())).toEqual([
      { path: 'INBOX', name: 'INBOX', role: 'inbox', parent: null },
      { path: 'Sent', name: 'Sent', role: 'sent', parent: null },
      { path: 'Drafts', name: 'Drafts', role: 'drafts', parent: null },
      { path: 'Archive', name: 'Archive', role: 'archive', parent: null },
      { path: 'Junk', name: 'Junk', role: 'spam', parent: null },
      { path: 'Trash', name: 'Trash', role: 'trash', parent: null },
      { path: 'Snoozed', name: 'Snoozed', role: 'snoozed', parent: null },
      { path: 'Projects', name: 'Projects', role: null, parent: null },
      { path: 'Starred', name: 'Starred', role: 'starred', parent: null },
      { path: 'All', name: 'All', role: 'all', parent: null },
    ])
  })

  it('counts the drafts an account has, 0 without a Drafts folder', async () => {
    host = new FakeHost('imap.example.com')
    host.add('Drafts', [{ flags: ['\\Draft', '\\Seen'] }, { flags: ['\\Draft', '\\Seen'] }])
    expect(await drafts.draftCount(imapAccount())).toBe(2)
    host = new FakeHost('imap.example.com', { folders: [{ path: 'INBOX' }] })
    expect(await drafts.draftCount(imapAccount())).toBe(0)
  })

  it('lists the conversations the copy of Drafts answers', async () => {
    host = new FakeHost('imap.example.com')
    const account = imapAccount()
    cache.open(mkdtempSync(join(tmpdir(), 'dispatch-mail-')))
    try {
      const draft = (uid, fields) => ({ uid, subject: 'Draft', date: new Date(Date.UTC(2026, 0, uid)).toISOString(), draft: true, seen: true, from: { address: 'me@example.com' }, to: [], ...fields })
      cache.put(account.id, 'Drafts', [draft(1, { parents: ['<a@x>', '<b@x>'] }), draft(2, { threadId: '77' })])
      expect(await drafts.draftReplies(account)).toEqual([{ threadId: null, ids: ['<a@x>', '<b@x>'] }])
    } finally {
      cache.close()
    }
  })

  it('keeps a Gmail draft in a conversation by its thread ID alone', async () => {
    const account = gmailAccount()
    cache.open(mkdtempSync(join(tmpdir(), 'dispatch-mail-')))
    try {
      const draft = { uid: 1, subject: 'Re: Ports', date: new Date(Date.UTC(2026, 0, 1)).toISOString(), draft: true, seen: true, from: { address: 'me@example.com' }, to: [], parents: [], threadId: '77' }
      cache.put(account.id, '[Gmail]/Drafts', [draft])
      expect(await drafts.draftReplies(account)).toEqual([{ threadId: '77', ids: [] }])
    } finally {
      cache.close()
    }
  })

  it('are known from the copy after a restart, without listing them again', async () => {
    host = new FakeHost('imap.example.com', { folders: IMAP_FOLDERS })
    const account = imapAccount()
    cache.open(mkdtempSync(join(tmpdir(), 'dispatch-mail-')))
    try {
      await mailFolders.listFolders(account)
      await mailConnections.forget(account.id)
      const listed = host.called('list').length
      expect(await mailFolders.folderFor(account, 'archive')).toBe('Archive')
      expect((await folderEdits.folderTree(account)).list.map((f) => f.path)).toContain('Archive')
      expect(host.called('list')).toHaveLength(listed)
    } finally {
      cache.close()
    }
  })

  it('says which folder a folder is in', async () => {
    host = new FakeHost('imap.example.com', {
      folders: [{ path: 'INBOX' }, { path: 'Projects' }, { path: 'Projects/Pitch Night' }, { path: 'Clients', flags: ['\\Noselect'] }, { path: 'Clients/Acme' }],
    })
    expect((await mailFolders.listFolders(imapAccount())).map((f) => [f.path, f.parent])).toEqual([
      ['INBOX', null],
      ['Projects', null],
      ['Projects/Pitch Night', 'Projects'],
      ['Clients/Acme', 'Clients'],
    ])
  })

  it('knows Gmail’s folders by their special use', async () => {
    const folders = await mailFolders.listFolders(gmailAccount())
    expect(folders.map((f) => [f.name, f.role])).toEqual([
      ['INBOX', 'inbox'],
      ['All Mail', 'all'],
      ['Drafts', 'drafts'],
      ['Sent Mail', 'sent'],
      ['Spam', 'spam'],
      ['Starred', 'starred'],
      ['Trash', 'trash'],
    ])
  })

  it('keeps Gmail’s Important from being changed', async () => {
    gmail = new FakeHost('imap.gmail.com', {
      folders: [...GMAIL_FOLDERS.filter((f) => f.path !== '[Gmail]'), { path: '[Gmail]', flags: ['\\HasChildren'] }, { path: '[Gmail]/Wichtig', flags: ['\\HasNoChildren', '\\Important'] }],
    })
    const account = gmailAccount()
    const folders = await mailFolders.listFolders(account)
    expect(folders.map((f) => f.path)).not.toContain('[Gmail]')
    expect(folders.find((f) => f.path === '[Gmail]/Wichtig').role).toBe('important')
    expect(() => folderEdits.foldersToDelete(account, { list: folders, delimiter: '/' }, '[Gmail]/Wichtig')).toThrow('stays as it is')
    expect(gmail.called('mailboxDelete')).toHaveLength(0)
  })

  it('lists the folders once to find the folder for a role', async () => {
    const account = imapAccount()
    expect(await mailFolders.folderFor(account, 'sent')).toBe('Sent')
    expect(await mailFolders.folderFor(account, 'trash')).toBe('Trash')
    expect(await mailFolders.folderFor(account, 'snoozed')).toBeUndefined()
    expect(host.called('list')).toHaveLength(1)
  })

  it('finds a folder named Snoozed or Dispatch Snoozed for snoozing', async () => {
    host.addFolder({ path: 'Dispatch Snoozed' })
    expect(await mailFolders.folderFor(imapAccount(), 'snoozed')).toBe('Dispatch Snoozed')
  })
})

describe('whose a folder is', () => {
  const client = { namespaces: { personal: [{ prefix: '', delimiter: '/' }], other: [{ prefix: 'Shared/', delimiter: '/' }], shared: [{ prefix: 'Public/', delimiter: '/' }] } }

  it('is another user’s in the namespace of other users’ folders', () => {
    expect(mailFolders.sharedOf(client, 'Shared/team@acme.de')).toEqual({ owner: 'team@acme.de', inbox: true })
    expect(mailFolders.sharedOf(client, 'Shared/team@acme.de/Support/2026')).toEqual({ owner: 'team@acme.de', inbox: false })
  })

  it('is no one’s in a namespace of public folders', () => {
    expect(mailFolders.sharedOf(client, 'Public/Announcements')).toEqual({ owner: null, inbox: false })
    expect(mailFolders.sharedOf(client, 'Shared notes')).toBeNull()
    expect(mailFolders.sharedOf(client, 'INBOX')).toBeNull()
    expect(mailFolders.sharedOf({}, 'Shared/team@acme.de')).toBeNull()
  })

  it('asks what the user may do in a shared folder by its name', async () => {
    host.namespaces = client.namespaces
    host.addFolder({ path: 'Shared/anna/Entwürfe' })
    host.rights = { 'Shared/anna/Entw&APw-rfe': 'lrs' }
    const folders = await mailFolders.listFolders(imapAccount())
    expect(folders.find((f) => f.path === 'Shared/anna/Entwürfe').rights).toBe('lrs')
  })
})

describe('Outlook’s folders', () => {
  const OUTLOOK = [
    ...IMAP_FOLDERS,
    { path: 'INBOX/Newsletters' },
    { path: 'Verlauf der Unterhaltung' },
    { path: 'Postausgang' },
    { path: 'Kalender' },
    { path: 'Kalender/Geburtstage' },
    { path: 'Kontakte' },
    { path: 'Notizen' },
  ]
  const MAIL = { 'me/mailFolders': [{ id: 'in', displayName: 'Posteingang', childFolderCount: 1 }, { id: 'v', displayName: 'Verlauf der Unterhaltung' }, { id: 'o', displayName: 'Postausgang' }], 'me/mailFolders/in/childFolders': [{ id: 'n', displayName: 'Newsletters' }] }
  let graphFolders
  let wellKnown
  let refuse
  const asked = vi.fn()

  function outlookAccount() {
    const account = { id: randomUUID(), kind: 'microsoft', name: 'Me', email: 'me@northwind.test', username: 'me@northwind.test', imap: { host: 'outlook.office365.com', port: 993 } }
    made.push(account)
    return account
  }

  beforeEach(() => {
    host = new FakeHost('outlook.office365.com', { folders: OUTLOOK })
    graphFolders = structuredClone(MAIL)
    wellKnown = { inbox: 'in', conversationhistory: 'v', outbox: 'o', scheduled: 's' }
    refuse = false
    asked.mockClear()
    vi.stubGlobal('fetch', async (url) => {
      const path = new URL(url).pathname.replace('/v1.0/', '')
      asked(path)
      if (refuse) return new Response(JSON.stringify({ error: { message: 'Access is denied.' } }), { status: 403 })
      const builtIn = wellKnown[path.replace('me/mailFolders/', '')]
      if (builtIn) return Response.json({ id: builtIn })
      if (/^me\/mailFolders\/[a-z]+$/.test(path)) return new Response(JSON.stringify({ error: { message: 'Not found.' } }), { status: 404 })
      return Response.json({ value: graphFolders[path] ?? [] })
    })
  })

  afterEach(() => vi.unstubAllGlobals())

  it('shows only the folders Graph lists as mail', async () => {
    expect((await mailFolders.listFolders(outlookAccount())).map((f) => f.path)).toEqual(['INBOX', 'Sent', 'Drafts', 'Archive', 'Junk', 'Trash', 'INBOX/Newsletters', 'Verlauf der Unterhaltung'])
  })

  it('gives Outlook’s own folders a role', async () => {
    const account = outlookAccount()
    const folders = await mailFolders.listFolders(account)
    expect(folders.find((f) => f.path === 'Verlauf der Unterhaltung').role).toBe('history')
    expect(folders.find((f) => f.path === 'INBOX/Newsletters').role).toBeNull()
    expect(() => folderEdits.foldersToDelete(account, { list: folders, delimiter: '/' }, 'Verlauf der Unterhaltung')).toThrow('stays as it is')
  })

  it('snoozes into Outlook’s Scheduled folder, not a Snoozed one', async () => {
    const account = outlookAccount()
    host.addFolder({ path: 'Erneut erinnern aktiviert' })
    host.addFolder({ path: 'Snoozed' })
    graphFolders['me/mailFolders'].push({ id: 's', displayName: 'Erneut erinnern aktiviert' }, { id: 'z', displayName: 'Snoozed' })
    const folders = await mailFolders.listFolders(account)
    expect(folders.filter((f) => f.role === 'snoozed').map((f) => f.path)).toEqual(['Erneut erinnern aktiviert'])
    expect(folders.find((f) => f.path === 'Snoozed').role).toBeNull()
    expect(await mailFolders.folderFor(account, 'snoozed')).toBe('Erneut erinnern aktiviert')
  })

  it('takes Graph’s word for which archive folder is Outlook’s', async () => {
    host = new FakeHost('outlook.office365.com', { folders: [{ path: 'INBOX', specialUse: '\\Inbox' }, { path: 'Archive' }, { path: 'Archiv' }] })
    graphFolders['me/mailFolders'].push({ id: 'a', displayName: 'Archive' }, { id: 'b', displayName: 'Archiv' })
    wellKnown.archive = 'b'
    const folders = await mailFolders.listFolders(outlookAccount())
    expect(folders.filter((f) => f.path.startsWith('Archiv')).map((f) => [f.path, f.builtIn, f.role])).toEqual([
      ['Archive', undefined, null],
      ['Archiv', 'archive', 'archive'],
    ])
  })

  it('snoozes into Outlook’s Scheduled folder while Graph refuses', async () => {
    refuse = true
    const account = outlookAccount()
    host.addFolder({ path: 'Snoozed' })
    host.addFolder({ path: 'Erneut erinnern aktiviert' })
    expect(await mailFolders.folderFor(account, 'snoozed')).toBe('Erneut erinnern aktiviert')
  })

  it('says why the server won’t delete a folder with hidden folders', async () => {
    const account = outlookAccount()
    host.refuseDelete = 'The mailbox has inferiors.'
    await expect(folderEdits.deleteFoldersOnServer(account, ['INBOX/Newsletters'])).rejects.toThrow('me@northwind.test’s server won’t delete INBOX/Newsletters: it holds folders the server doesn’t show.')
  })

  it('shows them all while Graph refuses, and does not ask again at once', async () => {
    refuse = true
    const account = outlookAccount()
    expect(await mailFolders.listFolders(account)).toHaveLength(OUTLOOK.length)
    const times = asked.mock.calls.length
    await mailFolders.listFolders(account)
    expect(asked.mock.calls.length).toBe(times)
  })

  it('asks Graph again for a folder it hasn’t seen', async () => {
    const account = outlookAccount()
    await mailFolders.listFolders(account)
    await mailFolders.listFolders(account)
    const times = asked.mock.calls.length
    host.addFolder({ path: 'Projects' })
    graphFolders['me/mailFolders'].push({ id: 'p', displayName: 'Projects' })
    expect((await mailFolders.listFolders(account)).map((f) => f.path)).toContain('Projects')
    expect(asked.mock.calls.length).toBeGreaterThan(times)
  })
})

describe('Exchange’s own folders', () => {
  const folder = (name, parent = null, role = null) => ({ path: parent ? `${parent}/${name}` : name, name, role, parent })

  it('are marked by Graph’s names for them', () => {
    const shown = mailFolders.exchangeOwnByName([
      folder('INBOX', null, 'inbox'),
      folder('Gesendete Elemente', null, 'sent'),
      folder('Gelöschte Elemente', null, 'trash'),
      folder('Archiv'),
      folder('Verlauf der Unterhaltung'),
      folder('Erneut erinnern aktiviert'),
      folder('Synchronisierungsprobleme'),
      folder('Konflikte', 'Synchronisierungsprobleme'),
      folder('Konflikte'),
      folder('Kalender', 'Projekte'),
    ])
    expect(shown.map((f) => [f.name, f.builtIn, f.role])).toEqual([
      ['INBOX', undefined, 'inbox'],
      ['Gesendete Elemente', 'sentitems', 'sent'],
      ['Gelöschte Elemente', 'deleteditems', 'trash'],
      ['Archiv', 'archive', null],
      ['Verlauf der Unterhaltung', 'conversationhistory', null],
      ['Erneut erinnern aktiviert', 'scheduled', null],
      ['Synchronisierungsprobleme', 'syncissues', null],
      ['Konflikte', 'conflicts', null],
      ['Konflikte', undefined, null],
      ['Kalender', undefined, null],
    ])
  })

  it('are named so where the server greets as Exchange', async () => {
    const folders = [{ path: 'INBOX', specialUse: '\\Inbox' }, { path: 'Gesendete Elemente', specialUse: '\\Sent' }, { path: 'Unterhaltungsverlauf' }, { path: 'Archiv' }]
    host = new FakeHost('imap.example.com', { folders, greeting: 'The Microsoft Exchange IMAP4 service is ready. [TQBOADIAUABSADAA]' })
    expect((await mailFolders.listFolders(imapAccount())).map((f) => [f.path, f.builtIn, f.role])).toEqual([
      ['INBOX', undefined, 'inbox'],
      ['Gesendete Elemente', 'sentitems', 'sent'],
      ['Unterhaltungsverlauf', 'conversationhistory', 'history'],
      ['Archiv', 'archive', 'archive'],
    ])
    host = new FakeHost('imap.example.com', { folders, greeting: 'Dovecot ready.' })
    expect((await mailFolders.listFolders(imapAccount())).map((f) => [f.path, f.builtIn, f.role])).toEqual([
      ['INBOX', undefined, 'inbox'],
      ['Gesendete Elemente', undefined, 'sent'],
      ['Unterhaltungsverlauf', undefined, null],
      ['Archiv', undefined, null],
    ])
  })

  it('take only a role no other folder has', async () => {
    const greeting = 'The Microsoft Exchange IMAP4 service is ready.'
    const roles = async (folders) => {
      host = new FakeHost('imap.example.com', { folders, greeting })
      return (await mailFolders.listFolders(imapAccount())).map((f) => [f.path, f.builtIn, f.role])
    }
    expect(await roles([{ path: 'INBOX', specialUse: '\\Inbox' }, { path: 'Archiv' }, { path: 'Archive', specialUse: '\\Archive' }])).toEqual([
      ['INBOX', undefined, 'inbox'],
      ['Archiv', undefined, null],
      ['Archive', 'archive', 'archive'],
    ])
    expect(await roles([{ path: 'INBOX', specialUse: '\\Inbox' }, { path: 'Archiv' }, { path: 'Archive' }])).toEqual([
      ['INBOX', undefined, 'inbox'],
      ['Archiv', 'archive', 'archive'],
      ['Archive', undefined, null],
    ])
  })

  it('is a Microsoft account’s mailbox whatever its server says', () => {
    expect(mailFolders.isExchange({ kind: 'microsoft' }, { greeting: '' })).toBe(true)
    expect(mailFolders.isExchange({ kind: 'password' }, { greeting: 'The Microsoft Exchange IMAP4 service is ready.' })).toBe(true)
    expect(mailFolders.isExchange({ kind: 'password' }, { greeting: 'Dovecot ready.' })).toBe(false)
  })
})

describe('folders of the user’s own', () => {
  const paths = async (account) => (await mailFolders.listFolders(account)).map((f) => f.path).filter((p) => !['INBOX', 'Sent', 'Drafts', 'Archive', 'Junk', 'Trash'].includes(p))

  const treeOf = (account) => folderEdits.folderTree(account)
  const newPath = async (account, name, parent = null) => folderEdits.newFolder(account, await treeOf(account), name, parent).path
  const renamed = async (account, path, change) => folderEdits.renamedFolder(account, await treeOf(account), path, change)
  const doomed = async (account, path) => folderEdits.foldersToDelete(account, await treeOf(account), path)

  it('makes one at the top, or in another', async () => {
    const account = imapAccount()
    host.addFolder({ path: 'Clients' })
    expect(await newPath(account, '  Projects ')).toBe('Projects')
    expect(await newPath(account, 'Acme', 'Clients')).toBe('Clients/Acme')
    expect(await newPath(account, 'Receipts', 'INBOX')).toBe('INBOX/Receipts')
    await folderEdits.makeFolderOnServer(account, 'Clients/Acme')
    expect((await mailFolders.listFolders(account)).find((f) => f.path === 'Clients/Acme')).toMatchObject({ name: 'Acme', parent: 'Clients', role: null })
  })

  it('marks an archive as one where the host can', async () => {
    const account = imapAccount()
    host.marksFolders = true
    await folderEdits.makeFolderOnServer(account, 'Erledigtes', 'archive')
    expect(host.mailboxes.get('Erledigtes').specialUse).toBe('\\Archive')
  })

  it('makes an archive by its name alone where the host can’t mark it', async () => {
    const account = imapAccount()
    await folderEdits.makeFolderOnServer(account, 'Old mail', 'archive')
    expect(host.mailboxes.has('Old mail')).toBe(true)
  })

  it('refuses a name that is empty, has the delimiter or is taken', async () => {
    const account = imapAccount()
    host.addFolder({ path: 'Clients' })
    await expect(newPath(account, ' ')).rejects.toThrow('A folder needs a name.')
    await expect(newPath(account, 'a/b')).rejects.toThrow('A folder’s name can’t have “/” in it.')
    await expect(newPath(account, 'clients')).rejects.toThrow('There is a folder “clients” already.')
    await expect(newPath(account, 'Old', 'Sent')).rejects.toThrow('Folders can’t go in Sent.')
    await expect(newPath(account, 'Old', 'Nowhere')).rejects.toThrow('me@example.com has no folder “Nowhere”.')
  })

  it('refuses the names Gmail would', () => {
    const gmail = { id: 'g', kind: 'google', email: 'me@gmail.com' }
    const tree = { list: [{ path: 'Work', name: 'Work', role: null, parent: null }], delimiter: '/' }
    expect(folderEdits.newFolder(gmail, tree, 'Two\twords').path).toBe('Two words')
    expect(() => folderEdits.newFolder(gmail, tree, 'Two  words')).toThrow('A Gmail label can’t have two spaces in a row.')
    expect(() => folderEdits.renamedFolder(gmail, tree, 'Work', { name: 'Job  2' })).toThrow('two spaces in a row')
    expect(folderEdits.newFolder(gmail, tree, 'x'.repeat(225)).path).toHaveLength(225)
    expect(() => folderEdits.newFolder(gmail, tree, 'x'.repeat(226))).toThrow('Gmail takes labels of up to 225 characters.')
    expect(() => folderEdits.newFolder(gmail, tree, 'x'.repeat(221), 'Work')).toThrow('up to 225 characters')
    expect(folderEdits.newFolder(gmail, tree, 'ä'.repeat(127)).path).toHaveLength(127)
    expect(() => folderEdits.newFolder(gmail, tree, 'ä'.repeat(128))).toThrow('up to 225 characters')
    expect(() => folderEdits.newFolder(gmail, tree, '😀'.repeat(64))).toThrow('up to 225 characters')
    expect(folderEdits.newFolder(imapAccount(), tree, 'Two  words').path).toBe('Two  words')
  })

  it('renames one with the folders in it', async () => {
    const account = imapAccount()
    host.addFolder({ path: 'Clients' })
    host.addFolder({ path: 'Clients/Acme' })
    host.add('Clients/Acme', { subject: 'Quote' })
    expect(await renamed(account, 'Clients', { name: 'Customers' })).toMatchObject({
      path: 'Customers',
      moved: [
        { from: 'Clients', to: 'Customers' },
        { from: 'Clients/Acme', to: 'Customers/Acme' },
      ],
    })
    await folderEdits.renameFolderOnServer(account, 'Clients', 'Customers')
    expect(await paths(account)).toEqual(['Customers', 'Customers/Acme'])
    expect(host.messages('Customers/Acme')).toHaveLength(1)
  })

  it('moves one into another, or to the top', async () => {
    const account = imapAccount()
    host.addFolder({ path: 'Clients' })
    host.addFolder({ path: 'Acme' })
    host.addFolder({ path: 'Clients/Beta' })
    expect((await renamed(account, 'Acme', { parent: 'Clients' })).path).toBe('Clients/Acme')
    expect((await renamed(account, 'Clients/Beta', { parent: null, name: 'Beta Inc' })).path).toBe('Beta Inc')
  })

  it('refuses to rename the folders mail goes to by itself', async () => {
    const account = imapAccount()
    host.addFolder({ path: 'Clients' })
    host.addFolder({ path: 'Clients/Acme' })
    host.addFolder({ path: 'Snoozed' })
    await expect(renamed(account, 'Sent', { name: 'Outbox' })).rejects.toThrow('Sent is one of the folders mail goes to by itself')
    await expect(renamed(account, 'INBOX', { name: 'In' })).rejects.toThrow('is one of the folders mail goes to by itself')
    await expect(renamed(account, 'Snoozed', { name: 'Later' })).rejects.toThrow('Snoozed is one of the folders')
    await expect(renamed(account, 'Clients', { parent: 'Clients/Acme' })).rejects.toThrow('A folder can’t go inside itself.')
  })

  it('counts what deleting a folder takes', async () => {
    const account = imapAccount()
    host.addFolder({ path: 'Clients' })
    host.addFolder({ path: 'Clients/Acme' })
    host.addFolder({ path: 'Clientele' })
    host.add('Clients', [{ subject: 'One' }, { subject: 'Two' }])
    host.add('Clients/Acme', { subject: 'Three' })
    host.add('Trash', { subject: 'Four' })
    expect(await folderEdits.folderSize(account, 'Clients')).toEqual({ folders: 2, messages: 3 })
    expect(await folderEdits.folderSize(account, 'Trash')).toEqual({ folders: 1, messages: 1 })
    await expect(folderEdits.folderSize(account, 'INBOX')).rejects.toThrow('is one of the folders')
    const taken = await doomed(account, 'Clients')
    expect(taken).toEqual(['Clients/Acme', 'Clients'])
    await folderEdits.deleteFoldersOnServer(account, taken)
    expect(await paths(account)).toEqual(['Clientele'])
    await expect(doomed(account, 'Trash')).rejects.toThrow('Trash is one of the folders')
  })

  it('renames and deletes Gmail labels', async () => {
    const account = gmailAccount()
    gmail.addFolder({ path: 'Work' })
    gmail.addFolder({ path: 'Work/Projects' })
    expect((await renamed(account, 'Work', { name: 'Job' })).path).toBe('Job')
    await folderEdits.renameFolderOnServer(account, 'Work', 'Job')
    expect(gmail.mailboxes.has('Job/Projects')).toBe(true)
    await expect(renamed(account, '[Gmail]/All Mail', { name: 'Everything' })).rejects.toThrow('is one of the folders')
    await expect(newPath(account, 'Receipts', 'INBOX')).rejects.toThrow('Folders can’t go in the inbox here.')
    await mailFolders.listFolders(account)
    expect(await doomed(account, 'Job')).toEqual(['Job/Projects', 'Job'])
  })
})

describe('deleteForGood', () => {
  it('leaves what came into the folder since', async () => {
    const [first, second, since] = host.add('Trash', [{}, {}, {}])
    host.add('INBOX', [{}])
    await changes.deleteForGood(imapAccount(), 'Trash', [first.uid, second.uid])
    expect(host.messages('Trash')).toEqual([since])
    expect(host.messages('INBOX')).toHaveLength(1)
  })

  it('says when the host refuses', async () => {
    host.refuseExpunge = true
    host.add('Trash', [{}])
    await expect(changes.deleteForGood(imapAccount(), 'Trash', [1])).rejects.toThrow('The server refused to delete the messages.')
  })
})

describe('summaries', () => {
  it('describe each message for the list', async () => {
    host.add('INBOX', {
      from: 'Anna Schmidt <anna@example.com>',
      to: 'Me <me@example.com>, Ben <ben@example.com>',
      subject: 'Re: Lunch',
      messageId: '<3@example.com>',
      inReplyTo: '<2@example.com>',
      references: '<1@example.com>\r\n <2@example.com>',
      date: day(1),
      internalDate: day(2),
      flags: ['\\Seen', '\\Flagged'],
      body: 'See you there.',
    })
    const account = imapAccount()
    const [summary] = (await finding.page(account, 'INBOX')).messages
    expect(summary).toEqual({
      id: `${account.id}:INBOX:1`,
      accountId: account.id,
      folder: 'INBOX',
      uid: 1,
      messageId: '<3@example.com>',
      parents: ['<1@example.com>', '<2@example.com>'],
      threadId: null,
      emailId: null,
      from: { name: 'Anna Schmidt', address: 'anna@example.com' },
      to: [
        { name: 'Me', address: 'me@example.com' },
        { name: 'Ben', address: 'ben@example.com' },
      ],
      subject: 'Re: Lunch',
      date: day(2).toISOString(),
      woke: null,
      seen: true,
      starred: true,
      draft: false,
      answered: false,
      forwarded: false,
      bulk: false,
      snippet: 'See you there.',
    })
  })

  it('dates a message by its Date header instead of failing the page', async () => {
    host.add('INBOX', [{ subject: 'Odd server', date: day(3), internalDate: '3rd of Oct, ten o’clock' }, { subject: 'Fine', date: day(4) }])
    const { messages } = await finding.page(imapAccount(), 'INBOX')
    expect(messages.map((m) => [m.subject, m.date])).toEqual([
      ['Odd server', day(3).toISOString()],
      ['Fine', day(4).toISOString()],
    ])
  })

  it('says whether the user has answered or forwarded a message', async () => {
    host.add('INBOX', { flags: ['\\Answered', '$Forwarded'] })
    const [summary] = (await finding.page(imapAccount(), 'INBOX')).messages
    expect(summary).toMatchObject({ answered: true, forwarded: true })
  })

  it('takes the thread ID the host gives and marks drafts', async () => {
    host.add('INBOX', { threadId: 'T1', flags: ['\\Draft'] })
    const [summary] = (await finding.page(imapAccount(), 'INBOX')).messages
    expect(summary).toMatchObject({ threadId: 'T1', draft: true, seen: false, starred: false, parents: [] })
  })

  it('lists the In-Reply-To parent when References leave it out', async () => {
    host.add('INBOX', { inReplyTo: '<parent@example.com>' })
    const [summary] = (await finding.page(imapAccount(), 'INBOX')).messages
    expect(summary.parents).toEqual(['<parent@example.com>'])
  })

  it('places a message back from snoozing only in its own folder and account', async () => {
    const account = imapAccount()
    host.add('INBOX', { messageId: '<woke@example.com>' })
    host.add('Archive', { messageId: '<woke@example.com>' })
    const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3600_000).toISOString()
    const woke = hoursAgo(2)
    addWoken({ accountId: account.id, folder: 'INBOX', messageId: '<woke@example.com>', at: woke })
    addWoken({ accountId: 'someone else', folder: 'Archive', messageId: '<woke@example.com>', at: hoursAgo(1) })
    expect((await finding.page(account, 'INBOX')).messages[0].woke).toBe(woke)
    expect((await finding.page(account, 'Archive')).messages[0].woke).toBeNull()
  })

  it('previews HTML mail as text without links and images in brackets', async () => {
    host.add('INBOX', {
      contentType: 'text/html; charset=utf-8',
      encoding: 'quoted-printable',
      body: '<p>Gr=C3=BC=C3=9Fe   aus <a href=3D"https://example.com/x">Berlin</a></p>\r\n<p><img src=3D"https://example.com/a.png" alt=3D"Bild"> und mehr</p>',
    })
    const [summary] = (await finding.page(imapAccount(), 'INBOX')).messages
    expect(summary.snippet).toBe('Grüße aus Berlin Bild und mehr')
  })

  it('previews mailto links without the address in brackets', async () => {
    host.add('INBOX', { contentType: 'text/html', body: '<p>Write to <a href="mailto:a@example.com">us</a> today</p>' })
    const [summary] = (await finding.page(imapAccount(), 'INBOX')).messages
    expect(summary.snippet).toBe('Write to us today')
  })

  it('previews the text part of a multipart message', async () => {
    host.add('INBOX', {
      contentType: 'multipart/alternative; boundary="b"',
      body: '--b\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nPlain words.\r\n--b\r\nContent-Type: text/html\r\n\r\n<p>HTML words.</p>\r\n--b--',
    })
    const [summary] = (await finding.page(imapAccount(), 'INBOX')).messages
    expect(summary.snippet).toBe('Plain words.')
  })

  it('previews plain text with a stray HTML tag without it', async () => {
    host.add('INBOX', { body: '<link rel=stylesheet href=https://example.com/font.css>\r\nThe Economist\r\n\r\nWrite to <jo@example.com> or 2 < 3' })
    const [summary] = (await finding.page(imapAccount(), 'INBOX')).messages
    expect(summary.snippet).toBe('The Economist Write to <jo@example.com> or 2 < 3')
  })

  it('previews a draft without its Markdown and pictures', async () => {
    const body = 'Hi **Ben**,\r\n\r\n- see [the slides](https://example.com/s)\r\n\r\n![shot.png](cid:shot@x)'
    host.add('INBOX', [{ flags: ['\\Draft'], body }, { flags: ['\\Draft'], body: '![shot.png](cid:shot@x)' }, { body: 'Kept **as sent**' }])
    const { messages } = await finding.page(imapAccount(), 'INBOX')
    expect(messages.map((m) => m.snippet)).toEqual(['Hi Ben, * see the slides', '', 'Kept **as sent**'])
  })

  it('keeps the preview to 240 characters on one line', async () => {
    host.add('INBOX', { body: `${'word '.repeat(100)}\r\n\r\n${'more '.repeat(100)}` })
    const [summary] = (await finding.page(imapAccount(), 'INBOX')).messages
    expect(summary.snippet).toHaveLength(240)
    expect(summary.snippet).not.toContain('\n')
  })

  it('previews mail without a blank line after the headers', async () => {
    host = new FakeHost('imap.example.com', { headersEnd: '' })
    host.add('INBOX', { encoding: 'base64', body: Buffer.from('Encoded words.').toString('base64') })
    const [summary] = (await finding.page(imapAccount(), 'INBOX')).messages
    expect(summary.snippet).toBe('Encoded words.')
  })

  it('has an empty preview for an empty body', async () => {
    host.add('INBOX', { body: '' })
    const [summary] = (await finding.page(imapAccount(), 'INBOX')).messages
    expect(summary.snippet).toBe('')
  })
})

describe('message', () => {
  it('parses the message and leaves it unread', async () => {
    host.add('INBOX', { subject: 'Hello', body: 'Hi there.' })
    const parsed = await mailMessages.message(imapAccount(), 'INBOX', 1)
    expect(parsed.subject).toBe('Hello')
    expect(parsed.text.trim()).toBe('Hi there.')
    expect([...host.messages('INBOX')[0].flags]).toEqual([])
    expect(host.called('messageFlagsAdd')).toHaveLength(0)
  })

  describe('PGP keys', () => {
    const keyMail = (from, key, name = 'Key.asc') =>
      [
        `From: ${from}`,
        'To: Me <me@example.com>',
        'Subject: My key',
        'MIME-Version: 1.0',
        'Content-Type: multipart/mixed; boundary="b"',
        '',
        '--b',
        'Content-Type: text/plain',
        '',
        'Here is my key.',
        '--b',
        `Content-Type: application/pgp-keys; name="${name}"`,
        `Content-Disposition: attachment; filename="${name}"`,
        '',
        key,
        '--b--',
        '',
      ].join('\r\n')

    it('keeps the key a file attached to mail brings for its sender', async () => {
      const lena = await pgp.generate({ name: 'Lena', address: 'lena@example.com' })
      host.add('INBOX', { source: keyMail('Lena <lena@example.com>', lena.publicKey) })
      const parsed = await mailMessages.message(imapAccount(), 'INBOX', 1)
      expect(parsed.attachments.map((a) => a.filename)).toEqual(['Key.asc'])
      expect(peopleKeys().pgp['lena@example.com']).toMatchObject({ key: lena.publicKey, from: 'attachment' })
    })

    it('keeps no key for another address than the sender’s', async () => {
      const lena = await pgp.generate({ name: 'Lena', address: 'lena@example.com' })
      host.add('INBOX', { source: keyMail('Mallory <mallory@example.com>', lena.publicKey) })
      await mailMessages.message(imapAccount(), 'INBOX', 1)
      expect(peopleKeys().pgp).toEqual({})
    })

    const failing = (source) => `Authentication-Results: mx.example.com; dmarc=fail header.from=example.com\r\n${source}`

    it('keeps no key a file attached to forged mail brings', async () => {
      const mallory = await pgp.generate({ name: 'Lena', address: 'lena@example.com' })
      host.add('INBOX', { source: failing(keyMail('Lena <lena@example.com>', mallory.publicKey)) })
      await mailMessages.message(imapAccount(), 'INBOX', 1)
      expect(peopleKeys().pgp).toEqual({})
    })

    it('neither trusts nor keeps the key forged mail is signed with', async () => {
      const mallory = await pgp.generate({ name: 'Lena', address: 'lena@example.com' })
      const written = Buffer.from(`From: Lena <lena@example.com>\r\nAutocrypt: ${await pgp.autocryptHeader('lena@example.com', mallory.publicKey)}\r\nSubject: Invoice\r\nMIME-Version: 1.0\r\nContent-Type: text/plain\r\n\r\nPay today.\r\n`)
      const source = (await pgp.sign(written, mallory.key)).toString('latin1')
      host.add('INBOX', { source: failing(source) })
      host.add('INBOX', { source })
      const account = imapAccount()
      expect((await mailMessages.message(account, 'INBOX', 1)).security.signed.ok).toBe(false)
      expect(peopleKeys().pgp).toEqual({})
      expect((await mailMessages.message(account, 'INBOX', 2)).security.signed.ok).toBe(true)
      expect(Object.keys(peopleKeys().pgp)).toEqual(['lena@example.com'])
    })

    it('keeps the keys of the others that mail encrypted to', async () => {
      const account = imapAccount()
      const me = await pgp.generate({ name: 'Me', address: 'me@example.com' })
      const lena = await pgp.generate({ name: 'Lena', address: 'lena@example.com' })
      const ben = await pgp.generate({ name: 'Ben', address: 'ben@example.com' })
      savePgp(account.id, me)
      const written = Buffer.from(`From: Lena <lena@example.com>\r\nTo: Me <me@example.com>, ben@example.com\r\nSubject: Us three\r\nMIME-Version: 1.0\r\nContent-Type: text/plain\r\n\r\nHello both.\r\n`)
      const told = [{ address: 'ben@example.com', key: ben.publicKey }, { address: 'me@example.com', key: me.publicKey }]
      host.add('INBOX', { source: await pgp.encrypt(written, [me.publicKey, ben.publicKey], undefined, told) })
      const parsed = await mailMessages.message(account, 'INBOX', 1)
      expect(parsed.text.trim()).toBe('Hello both.')
      expect(peopleKeys().pgp['ben@example.com']).toMatchObject({ key: (await pgp.readPublicKey(ben.publicKey)).key, from: 'gossip' })
      expect(Object.keys(peopleKeys().pgp)).toEqual(['ben@example.com'])
    })
  })

  it('leaves a read message’s flags alone', async () => {
    host.add('INBOX', { flags: ['\\Seen'] })
    await mailMessages.message(imapAccount(), 'INBOX', '1')
    expect(host.called('messageFlagsAdd')).toHaveLength(0)
  })

  it('says when the message is gone', async () => {
    await expect(mailMessages.message(imapAccount(), 'INBOX', 9)).rejects.toThrow('This message is gone; it may have been moved.')
  })

  it('reads the List-Unsubscribe headers without marking the message read', async () => {
    host.add('INBOX', { headers: ['List-Unsubscribe: <https://example.com/u>', 'List-Unsubscribe-Post: List-Unsubscribe=One-Click'] })
    const headers = await finding.listHeaders(imapAccount(), 'INBOX', 1)
    expect(headers).toContain('List-Unsubscribe: <https://example.com/u>')
    expect(headers).toContain('List-Unsubscribe-Post: List-Unsubscribe=One-Click')
    expect(host.messages('INBOX')[0].flags.size).toBe(0)
  })

  it('says when the message whose headers are asked for is gone', async () => {
    await expect(finding.listHeaders(imapAccount(), 'INBOX', 9)).rejects.toThrow('This message is gone')
  })
})

describe('the sender’s offset from UTC', () => {
  it('is read from the Date header', () => {
    expect(mailMessages.zoneIn('Date: Wed, 22 Oct 2026 16:40:00 +0200\r\n')).toBe('+0200')
    expect(mailMessages.zoneIn('Subject: Hi\r\nDate: Wed, 22 Oct 2026 09:40:00 -0500 (CDT)\r\n')).toBe('-0500')
    expect(mailMessages.zoneIn('Date: Wed, 22 Oct 2026 14:40:00 GMT\r\n')).toBe('+0000')
    expect(mailMessages.zoneIn('Date: Wed, 22 Oct 2026 14:40:00 -0000\r\n')).toBe('')
    expect(mailMessages.zoneIn('Subject: No date\r\n')).toBe('')
  })

  it('comes with each message kept in the copy', async () => {
    host.add('INBOX', { date: 'Wed, 30 Sep 2026 17:00:00 +0530' })
    const account = imapAccount()
    const { uidvalidity } = await finding.arrivedSince(account, '', 0)
    const [summary] = (await finding.arrivedSince(account, uidvalidity, 0)).messages
    expect(summary).toMatchObject({ zone: '+0530', date: '2026-09-30T11:30:00.000Z' })
  })
})

describe('the images HTML shows from its own parts', () => {
  const related = (...images) => ({
    type: 'multipart/related',
    childNodes: [{ type: 'text/html', part: '1' }, ...images.map((image, i) => ({ type: 'image/png', part: String(i + 2), encoding: 'base64', size: 1000, ...image }))],
  })

  it('are those the HTML names by cid:', () => {
    const html = '<img src="cid:logo"> <img src="cid:Photo%20One"> <img src="cid:small">'
    const found = mailMessages.imageParts(
      related({ id: '<LOGO>' }, { id: '<photo one>' }, { id: '<unused>' }, { id: '<huge>', size: 600 * 1024 }, { id: '<small>', type: 'application/pdf' }, {}),
      html,
    )
    expect(found.map((f) => [f.cid, f.part])).toEqual([['logo', '2'], ['photo one', '3']])
    const many = Array.from({ length: 6 }, (_, i) => ({ id: `<i${i}>`, size: 400 * 1024 }))
    const all = many.map((m) => `cid:${m.id.slice(1, -1)}`).join(' ')
    expect(mailMessages.imageParts(related(...many), all)).toHaveLength(5)
  })
})

describe('Show original', () => {
  it('reads 8-bit mail in an older charset as text, not replacement characters', () => {
    expect(textOfBytes(Buffer.from('Subject: Grüße\r\n\r\nschön', 'utf8'))).toBe('Subject: Grüße\r\n\r\nschön')
    expect(textOfBytes(Buffer.from('Subject: Grüße\r\n\r\nschön', 'latin1'))).toBe('Subject: Grüße\r\n\r\nschön')
  })
})

describe('reading a message', () => {
  it('leaves it unread', async () => {
    host.add('INBOX', [{ subject: 'One' }])
    expect(await mailMessages.message(imapAccount(), 'INBOX', 1)).toMatchObject({ subject: 'One' })
    expect(host.messages('INBOX')[0].flags.has('\\Seen')).toBe(false)
  })
})

describe('a message as it came', () => {
  it('is read over the connection opening mail uses, and left unread', async () => {
    const account = imapAccount()
    host.add('INBOX', [{ subject: 'One' }, { subject: 'Two' }])
    await mailMessages.message(account, 'INBOX', 1)
    expect((await mailMessages.original(account, 'INBOX', 2)).toString()).toContain('Subject: Two')
    expect(host.connections).toHaveLength(1)
    expect(host.messages('INBOX')[1].flags.has('\\Seen')).toBe(false)
  })

  it('is null for one that is gone', async () => {
    host.add('INBOX', [{ subject: 'One' }])
    expect(await mailMessages.original(imapAccount(), 'INBOX', 9)).toBe(null)
  })
})
