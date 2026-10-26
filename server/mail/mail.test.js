import { randomUUID } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/electron.js'
import { FakeHost, GMAIL_FOLDERS, IMAP_FOLDERS, rawMessage } from '../../test/fake-imap.js'
import { setSecret } from '../accounts/accounts.js'
import * as cache from './cache.js'
import * as mail from './mail.js'
import { accessToken } from '../accounts/oauth.js'

vi.mock('imapflow', () => import('../../test/fake-imap.js'))
vi.mock('../accounts/oauth.js', () => ({ accessToken: vi.fn(async () => 'access-token') }))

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
// Lets the work that timers and events started run to its end.
const settle = () => new Promise((resolve) => setImmediate(resolve))

let host
let gmail

beforeEach(() => {
  host = new FakeHost('imap.example.com')
  gmail = new FakeHost('imap.gmail.com', { folders: GMAIL_FOLDERS })
})

afterEach(async () => {
  vi.useRealTimers()
  await Promise.all(made.splice(0).map((a) => mail.forget(a.id)))
  resetData()
})

describe('connecting', () => {
  it('uses TLS on port 993', async () => {
    const account = imapAccount()
    await mail.folders(account)
    expect(host.connections[0].options).toMatchObject({ host: 'imap.example.com', port: 993, secure: true, doSTARTTLS: undefined, logger: false })
  })

  it('logs in with the password, as the username or else the address', async () => {
    await mail.folders(imapAccount())
    expect(host.connections[0].options.auth).toEqual({ user: 'me@example.com', pass: 'secret' })
    await mail.folders(imapAccount({ username: 'me' }))
    expect(host.connections[1].options.auth).toEqual({ user: 'me', pass: 'secret' })
  })

  it('logs in to Google with an access token', async () => {
    const account = gmailAccount()
    await mail.folders(account)
    expect(accessToken).toHaveBeenCalledWith(account)
    expect(gmail.connections[0].options.auth).toEqual({ user: 'me@gmail.com', accessToken: 'access-token' })
  })

  it('verifies a password and logs out again', async () => {
    const account = imapAccount()
    await mail.verify(account, 'typed')
    const [client] = host.connections
    expect(client.options.auth).toEqual({ user: 'me@example.com', pass: 'typed' })
    expect(client.loggedOut).toBe(true)
  })

  it('fails verification when the host refuses', async () => {
    host.failConnect = 1
    await expect(mail.verify(imapAccount(), 'wrong')).rejects.toThrow('ECONNREFUSED')
  })

  it('keeps one connection per account, made once for requests at the same time', async () => {
    const account = imapAccount()
    await Promise.all([mail.folders(account), mail.unread(account), mail.page(account, 'INBOX')])
    await mail.unread(account)
    expect(host.connections).toHaveLength(1)
  })

  it('connects again once the connection has dropped', async () => {
    const account = imapAccount()
    await mail.unread(account)
    host.connections[0].drop()
    await mail.unread(account)
    expect(host.connections).toHaveLength(2)
  })

  it('tries again after a failed connection', async () => {
    const account = imapAccount()
    host.failConnect = 1
    await expect(mail.unread(account)).rejects.toThrow('ECONNREFUSED')
    await expect(mail.unread(account)).resolves.toBe(0)
    expect(host.connections).toHaveLength(2)
  })

  it('forgets an account: logs out and drops what it knew', async () => {
    const account = imapAccount()
    await mail.folders(account)
    await mail.forget(account.id)
    expect(host.connections[0].loggedOut).toBe(true)
    await mail.folderFor(account, 'sent')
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
    await mail.folders(imapAccount({ imap: { host: name, port } }))
    expect(server.connections[0].options).toMatchObject(expected)
  })
})

describe('page', () => {
  it('is empty for an empty folder', async () => {
    expect(await mail.page(imapAccount(), 'INBOX')).toEqual({ messages: [], next: null, left: 0 })
  })

  it('fetches the newest 50 and says where the next page ends', async () => {
    host.add('INBOX', Array.from({ length: 120 }, (_, i) => ({ subject: `Message ${i + 1}` })))
    const account = imapAccount()
    const first = await mail.page(account, 'INBOX')
    expect(first.messages.map((m) => m.uid)).toEqual(Array.from({ length: 50 }, (_, i) => 71 + i))
    expect(first.next).toBe(70)
    const second = await mail.page(account, 'INBOX', first.next)
    expect(second.messages[0].uid).toBe(21)
    expect(second.next).toBe(20)
    const last = await mail.page(account, 'INBOX', second.next)
    expect(last.messages.map((m) => m.uid)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1))
    expect(last.next).toBeNull()
  })

  it('brings the count up to date for the newest page only', async () => {
    const account = imapAccount()
    host.add('INBOX', [{}, {}])
    await mail.page(account, 'INBOX')
    host.add('INBOX', {})
    await mail.page(account, 'INBOX', 2)
    expect(host.called('noop')).toHaveLength(1)
    const newest = await mail.page(account, 'INBOX')
    expect(host.called('noop')).toHaveLength(2)
    expect(newest.messages.map((m) => m.uid)).toEqual([1, 2, 3])
  })

  it('stops at the end of a mailbox that shrank', async () => {
    const account = imapAccount()
    host.add('INBOX', [{}, {}])
    expect((await mail.page(account, 'INBOX', 40)).messages).toHaveLength(2)
  })
})

describe('search', () => {
  it('searches the folder, the inbox, Done and Sent on an IMAP host, newest first', async () => {
    host.add('INBOX', [{ subject: 'Lunch on Friday', date: day(1) }, { subject: 'Invoice', date: day(2) }, { body: 'about lunch', date: day(3) }])
    host.add('Archive', { subject: 'Lunch last year', date: day(2) })
    host.add('Junk', { subject: 'Lunch deals' })
    const account = imapAccount()
    const found = await mail.search(account, 'INBOX', 'lunch')
    expect(found.map((m) => [m.folder, m.uid])).toEqual([
      ['INBOX', 3],
      ['Archive', 1],
      ['INBOX', 1],
    ])
    expect(host.called('search').map((c) => [c.path, c.args[0]])).toEqual([
      ['INBOX', { text: 'lunch' }],
      ['Archive', { text: 'lunch' }],
      ['Sent', { text: 'lunch' }],
    ])
  })

  it('searches Gmail’s inbox and All Mail with Gmail’s own syntax, a message in both once, from the inbox', async () => {
    gmail.add('INBOX', [{ subject: 'Lunch today', messageId: '<today@x>' }, { subject: 'In the inbox' }])
    gmail.add('[Gmail]/All Mail', [{ subject: 'Lunch today', messageId: '<today@x>' }, { subject: 'Lunch' }, { subject: 'Other' }])
    const found = await mail.search(gmailAccount(), 'INBOX', 'lunch')
    expect(found.map((m) => [m.folder, m.subject]).sort()).toEqual([
      ['INBOX', 'Lunch today'],
      ['[Gmail]/All Mail', 'Lunch'],
    ])
    expect(gmail.called('search').map((c) => [c.path, ...c.args])).toEqual([
      ['INBOX', { gmraw: 'lunch' }, { uid: true }],
      ['[Gmail]/All Mail', { gmraw: 'lunch' }, { uid: true }],
    ])
  })

  it('returns the newest 50 matches of a folder', async () => {
    host.add('INBOX', Array.from({ length: 60 }, () => ({ subject: 'Match' })))
    const found = await mail.search(imapAccount(), 'INBOX', 'match')
    expect(found).toHaveLength(50)
    expect([found[0].uid, found.at(-1).uid]).toEqual([60, 11])
  })

  it('finds nothing without fetching', async () => {
    expect(await mail.search(imapAccount(), 'INBOX', 'nothing')).toEqual([])
    expect(host.called('fetchAll')).toHaveLength(0)
  })
})

describe('conversation', () => {
  it('finds the replies in Sent, the earlier messages in Archive and the drafts, oldest first', async () => {
    host.add('Archive', { messageId: '<1@x>', subject: 'Lunch?', date: day(1) })
    host.add('Sent', { messageId: '<2@x>', inReplyTo: '<1@x>', references: '<1@x>', date: day(2) })
    host.add('INBOX', { messageId: '<3@x>', inReplyTo: '<2@x>', references: '<1@x> <2@x>', date: day(3) })
    host.add('Drafts', { messageId: '<4@x>', inReplyTo: '<3@x>', references: '<1@x> <2@x> <3@x>', date: day(5) })
    host.add('INBOX', { messageId: '<other@x>', date: day(4) })
    host.add('Junk', { messageId: '<spam@x>', references: '<1@x>', date: day(4) })
    const found = await mail.conversation(imapAccount(), 'INBOX', { ids: ['<3@x>', '<1@x>', '<2@x>'] })
    expect(found.map((m) => [m.folder, m.messageId])).toEqual([
      ['Archive', '<1@x>'],
      ['Sent', '<2@x>'],
      ['INBOX', '<3@x>'],
      ['Drafts', '<4@x>'],
    ])
  })

  it('shows a message found in two folders once, from the folder itself', async () => {
    host.add('INBOX', { messageId: '<1@x>', date: day(1) })
    host.add('Archive', { messageId: '<1@x>', date: day(1) })
    const found = await mail.conversation(imapAccount(), 'INBOX', { ids: ['<1@x>'] })
    expect(found.map((m) => m.folder)).toEqual(['INBOX'])
  })

  it('keeps messages without a Message-ID', async () => {
    host.add('INBOX', [
      { messageId: null, inReplyTo: '<1@x>', date: day(2) },
      { messageId: null, inReplyTo: '<1@x>', date: day(3) },
    ])
    expect(await mail.conversation(imapAccount(), 'INBOX', { ids: ['<1@x>'] })).toHaveLength(2)
  })

  it('finds a Gmail conversation by its thread ID in the folder and All Mail', async () => {
    gmail.add('INBOX', { messageId: '<b@x>', threadId: 'T', date: day(2) })
    gmail.add('[Gmail]/All Mail', [
      { messageId: '<a@x>', threadId: 'T', date: day(1) },
      { messageId: '<b@x>', threadId: 'T', date: day(2) },
      { messageId: '<c@x>', threadId: 'U', date: day(3) },
    ])
    const found = await mail.conversation(gmailAccount(), 'INBOX', { threadId: 'T', ids: ['<b@x>'] })
    expect(found.map((m) => [m.folder, m.messageId])).toEqual([
      ['[Gmail]/All Mail', '<a@x>'],
      ['INBOX', '<b@x>'],
    ])
    expect(gmail.called('search').every((c) => c.args[0].threadId === 'T')).toBe(true)
  })

  it('knows a Gmail draft in All Mail by its label, as Gmail gives it no \\Draft flag there', async () => {
    gmail.add('INBOX', { messageId: '<a@x>', threadId: 'T', date: day(1) })
    gmail.add('[Gmail]/All Mail', [
      { messageId: '<a@x>', threadId: 'T', date: day(1), labels: ['\\Inbox'] },
      { messageId: '<b@x>', threadId: 'T', date: day(2), labels: ['\\Draft'] },
    ])
    const found = await mail.conversation(gmailAccount(), 'INBOX', { threadId: 'T', ids: ['<a@x>'] })
    expect(found.map((m) => [m.messageId, m.draft])).toEqual([
      ['<a@x>', false],
      ['<b@x>', true],
    ])
  })

  it('looks only at the first 40 IDs', async () => {
    const ids = Array.from({ length: 50 }, (_, i) => `<${i}@x>`)
    await mail.conversation(imapAccount(), 'INBOX', { ids })
    expect(host.called('search')[0].args[0].or).toHaveLength(120)
  })

  it('is empty without IDs or a thread', async () => {
    expect(await mail.conversation(imapAccount(), 'INBOX', { ids: [] })).toEqual([])
    expect(host.called('search')).toHaveLength(0)
  })
})

describe('flags', () => {
  it('sets and clears a flag on several messages', async () => {
    host.add('INBOX', [{}, {}, {}])
    const account = imapAccount()
    await mail.setFlag(account, 'INBOX', [1, 3], '\\Flagged', true)
    expect(host.messages('INBOX').map((m) => m.flags.has('\\Flagged'))).toEqual([true, false, true])
    await mail.setFlag(account, 'INBOX', [1], '\\Flagged', false)
    expect(host.messages('INBOX').map((m) => m.flags.has('\\Flagged'))).toEqual([false, false, true])
  })

  it('counts the unread messages in the inbox', async () => {
    host.add('INBOX', [{}, { flags: ['\\Seen'] }, {}])
    host.add('Archive', {})
    expect(await mail.unread(imapAccount())).toBe(2)
  })

  it('hears of new mail before counting while its connection has the inbox open', async () => {
    const account = imapAccount()
    host.add('INBOX', {})
    host.add('Archive', {})
    await mail.page(account, 'Archive', 1)
    await mail.unread(account)
    expect(host.called('noop')).toHaveLength(0)
    await mail.page(account, 'INBOX', 1)
    await mail.unread(account)
    expect(host.called('noop')).toHaveLength(1)
  })
})

describe('mail the connection has not been told of', () => {
  // Gmail answers OK to an action on a UID past what the selected session knows, and does nothing; it tells of new mail at a NOOP, not always.
  const items = (messages) => messages.map((m) => ({ uid: m.uid, messageId: m.envelope.messageId }))
  const arrive = async (account, path) => {
    gmail.add(path, {})
    await mail.page(account, path, 1) // the shared connection selects the folder, knowing the one message
    return gmail.add(path, { messageId: '<new@x>' }) // arrives through another connection, after
  }

  it('flags mail that has just arrived', async () => {
    const account = gmailAccount()
    const fresh = await arrive(account, 'INBOX')
    await mail.setFlag(account, 'INBOX', [fresh.uid], '\\Flagged', true)
    expect(fresh.flags.has('\\Flagged')).toBe(true)
  })

  it('deletes mail that has just arrived in Trash, though a NOOP does not tell of it', async () => {
    const account = gmailAccount()
    const fresh = await arrive(account, '[Gmail]/Trash')
    gmail.lateExists = 1
    expect(await mail.move(account, '[Gmail]/Trash', items([fresh]), { role: 'trash' })).toBeNull()
    expect(gmail.messages('[Gmail]/Trash').map((m) => m.uid)).toEqual([1])
  })

  it('labels a conversation that has just arrived', async () => {
    const account = gmailAccount()
    gmail.add('[Gmail]/All Mail', {})
    await mail.page(account, '[Gmail]/All Mail', 1)
    const fresh = gmail.add('[Gmail]/All Mail', { messageId: '<new@x>', threadId: 'tn' })
    gmail.lateExists = 1
    await mail.label(account, [{ threadId: 'tn', ids: ['<new@x>'] }], { add: ['Work'] })
    expect(fresh.labels.has('Work')).toBe(true)
  })

  it('moves mail that has just arrived', async () => {
    const account = gmailAccount()
    const fresh = await arrive(account, 'INBOX')
    await mail.move(account, 'INBOX', items([fresh]), { role: 'trash' })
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
    const undo = await mail.move(account, 'INBOX', items(messages.slice(0, 2)), { role: 'archive' })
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
    const undo = await mail.move(imapAccount(), 'INBOX', items(messages), { path: 'Projects' })
    expect(undo.from).toBe('Projects')
    expect(host.messages('Projects')).toHaveLength(1)
  })

  it('archives on Gmail by moving to All Mail', async () => {
    const messages = gmail.add('INBOX', [{}])
    const undo = await mail.move(gmailAccount(), 'INBOX', items(messages), { role: 'archive' })
    expect(undo.from).toBe('[Gmail]/All Mail')
    expect(gmail.messages('INBOX')).toHaveLength(0)
  })

  it('deletes for good what is deleted in Trash', async () => {
    const messages = host.add('Trash', [{}, {}])
    expect(await mail.move(imapAccount(), 'Trash', items(messages.slice(0, 1)), { role: 'trash' })).toBeNull()
    expect(host.messages('Trash').map((m) => m.uid)).toEqual([2])
  })

  it('does nothing for a move to the folder the messages are in', async () => {
    const messages = host.add('Archive', [{}])
    expect(await mail.move(imapAccount(), 'Archive', items(messages), { role: 'archive' })).toBeNull()
    expect(host.messages('Archive')).toHaveLength(1)
    expect(host.called('messageMove')).toHaveLength(0)
    expect(host.called('messageDelete')).toHaveLength(0)
  })

  it('says when there is no folder for the role', async () => {
    host = new FakeHost('imap.example.com', { folders: IMAP_FOLDERS.filter((f) => f.path !== 'Junk') })
    const messages = host.add('INBOX', [{}])
    await expect(mail.move(imapAccount(), 'INBOX', items(messages), { role: 'spam' })).rejects.toThrow('me@example.com has no Spam folder.')
  })

  it('says when the host refuses the move', async () => {
    host.refuseMove = true
    const messages = host.add('INBOX', [{}])
    await expect(mail.move(imapAccount(), 'INBOX', items(messages), { role: 'archive' })).rejects.toThrow('The server would not move the messages.')
  })

  it('leaves the new UIDs out where the host does not give them', async () => {
    host = new FakeHost('imap.example.com', { uidplus: false })
    const messages = host.add('INBOX', [{ messageId: '<1@x>' }])
    const undo = await mail.move(imapAccount(), 'INBOX', items(messages), { role: 'archive' })
    expect(undo.messages).toEqual([{ was: 1, uid: undefined, messageId: '<1@x>' }])
  })

  it('deletes in Trash only what it was asked to where the host has no UID EXPUNGE, leaving what another app marked deleted', async () => {
    host = new FakeHost('imap.example.com', { uidplus: false })
    const [marked, doomed] = host.add('Trash', [{ flags: ['\\Deleted'] }, {}])
    await mail.move(imapAccount(), 'Trash', items([doomed]), { role: 'trash' })
    expect(host.messages('Trash')).toEqual([marked])
    expect([...marked.flags]).toEqual(['\\Deleted'])
  })

  it('moves by copying and deleting where the host has no MOVE, leaving what another app marked deleted', async () => {
    host = new FakeHost('imap.example.com', { uidplus: false, move: false })
    const [marked, archived] = host.add('INBOX', [{ flags: ['\\Deleted'] }, { messageId: '<2@x>' }])
    const undo = await mail.move(imapAccount(), 'INBOX', items([archived]), { role: 'archive' })
    expect(undo.messages).toEqual([{ was: 2, uid: undefined, messageId: '<2@x>' }])
    expect(host.messages('INBOX')).toEqual([marked])
    expect([...marked.flags]).toEqual(['\\Deleted'])
    expect(host.messages('Archive').map((m) => m.envelope.messageId)).toEqual(['<2@x>'])
    expect(host.called('messageMove')).toHaveLength(0)
  })

  it('gives the new UIDs of a move without MOVE where the host says them', async () => {
    host = new FakeHost('imap.example.com', { move: false })
    host.add('Archive', {})
    const messages = host.add('INBOX', [{ messageId: '<1@x>' }])
    const undo = await mail.move(imapAccount(), 'INBOX', items(messages), { role: 'archive' })
    expect(undo.messages).toEqual([{ was: 1, uid: 2, messageId: '<1@x>' }])
    expect(host.messages('INBOX')).toHaveLength(0)
  })

  it('says when the host refuses to delete in Trash, and the copy keeps the messages', async () => {
    host.refuseExpunge = true
    const messages = host.add('Trash', [{}])
    await expect(mail.move(imapAccount(), 'Trash', items(messages), { role: 'trash' })).rejects.toThrow('The server would not delete the messages.')
    expect(host.messages('Trash')).toHaveLength(1)
  })
})

describe('restore', () => {
  const items = (messages) => messages.map((m) => ({ uid: m.uid, messageId: m.envelope.messageId }))

  it('moves messages back by their UIDs and gives their new ones', async () => {
    const account = imapAccount()
    const messages = host.add('INBOX', [{ messageId: '<1@x>' }, { messageId: '<2@x>' }])
    const undo = await mail.move(account, 'INBOX', items(messages), { role: 'trash' })
    expect(await mail.restore(account, undo)).toEqual([
      { was: 1, uid: 3 },
      { was: 2, uid: 4 },
    ])
    expect(host.messages('INBOX').map((m) => m.envelope.messageId)).toEqual(['<1@x>', '<2@x>'])
    expect(host.messages('Trash')).toHaveLength(0)
  })

  it('finds the messages by Message-ID where the host gave no UIDs', async () => {
    host = new FakeHost('imap.example.com', { uidplus: false })
    host.add('Archive', [{}, {}])
    const account = imapAccount()
    const messages = host.add('INBOX', [{ messageId: '<1@x>' }])
    const undo = await mail.move(account, 'INBOX', items(messages), { role: 'archive' })
    expect(await mail.restore(account, undo)).toEqual([{ was: 1, uid: 2 }])
    expect(host.messages('INBOX').map((m) => m.envelope.messageId)).toEqual(['<1@x>'])
    expect(host.messages('Archive')).toHaveLength(2)
  })

  it('skips messages it cannot find', async () => {
    host = new FakeHost('imap.example.com', { uidplus: false })
    const account = imapAccount()
    const restored = await mail.restore(account, { accountId: account.id, from: 'Archive', to: 'INBOX', messages: [{ was: 1, messageId: '<gone@x>' }, { was: 2, messageId: null }] })
    expect(restored).toEqual([])
    expect(host.called('messageMove')).toHaveLength(0)
  })

  it('brings archived Gmail mail back by its Inbox label, leaving it in All Mail', async () => {
    const account = gmailAccount()
    const messages = gmail.add('INBOX', [{ messageId: '<1@x>' }])
    const undo = await mail.move(account, 'INBOX', items(messages), { role: 'archive' })
    const restored = await mail.restore(account, undo)
    expect(gmail.called('messageFlagsAdd')[0].args).toEqual(['1', ['\\Inbox'], { uid: true, useLabels: true }])
    expect(gmail.called('messageMove')).toHaveLength(1)
    expect(gmail.messages('[Gmail]/All Mail')).toHaveLength(1)
    expect(gmail.messages('INBOX').map((m) => m.envelope.messageId)).toEqual(['<1@x>'])
    expect(restored).toEqual([{ was: 1, uid: gmail.messages('INBOX')[0].uid }])
  })

  it('brings Gmail mail back to a label folder by that label', async () => {
    gmail.addFolder({ path: 'Projects' })
    const account = gmailAccount()
    const messages = gmail.add('Projects', [{ messageId: '<1@x>' }])
    const undo = await mail.move(account, 'Projects', items(messages), { path: '[Gmail]/All Mail' })
    await mail.restore(account, undo)
    expect(gmail.called('messageFlagsAdd')[0].args[1]).toEqual(['Projects'])
    expect(gmail.messages('Projects')).toHaveLength(1)
  })

  /** A starred Gmail message in the inbox, labelled Work: in All Mail, INBOX, Work and Starred. */
  function starredAtWork() {
    gmail.addFolder({ path: 'Work' })
    const [message] = gmail.add('[Gmail]/All Mail', [{ messageId: '<1@x>', labels: ['\\Inbox', 'Work'], flags: ['\\Flagged'] }])
    gmail.put('INBOX', message)
    return { work: gmail.put('Work', message), starred: gmail.put('[Gmail]/Starred', message) }
  }
  const where = () => ['INBOX', 'Work', '[Gmail]/Starred', '[Gmail]/All Mail'].filter((path) => gmail.messages(path).length)

  it.each([
    ['Work', 'work'],
    ['[Gmail]/Starred', 'starred'],
  ])('marks Gmail mail done from %s by taking it out of the inbox, keeping its label and star, and Z puts it back', async (path, copy) => {
    const account = gmailAccount()
    const copies = starredAtWork()
    const undo = await mail.move(account, path, items([copies[copy]]), { role: 'archive' })
    expect(where()).toEqual(['Work', '[Gmail]/Starred', '[Gmail]/All Mail'])
    expect([...gmail.messages('[Gmail]/All Mail')[0].labels]).toEqual(['Work'])
    expect(gmail.messages('[Gmail]/All Mail')[0].flags.has('\\Flagged')).toBe(true)
    await mail.restore(account, undo)
    expect(where()).toEqual(['INBOX', 'Work', '[Gmail]/Starred', '[Gmail]/All Mail'])
  })

  /** Keeps what the copy has of Gmail mail just stored, with the IDs the server gave it, as the sync does as it arrives. */
  const keepIds = (account, copies) => {
    for (const [path, message] of Object.entries(copies)) {
      cache.put(account.id, path, [{ uid: message.uid, messageId: message.envelope.messageId, emailId: message.emailId, from: {}, date: new Date().toISOString() }])
    }
  }

  it('marks Gmail mail done that has just come, which a search by Message-ID does not find yet, by its Gmail ID', async () => {
    const account = gmailAccount()
    cache.open(mkdtempSync(join(tmpdir(), 'dispatch-mail-')))
    try {
      gmail.slowIndex = true
      const copies = starredAtWork()
      keepIds(account, { INBOX: gmail.messages('INBOX')[0], Work: copies.work })
      const undo = await mail.move(account, 'Work', items([copies.work]), { role: 'archive' })
      expect(where()).toEqual(['Work', '[Gmail]/Starred', '[Gmail]/All Mail'])
      expect(undo).not.toBeNull()
    } finally {
      cache.close()
    }
  })

  it('brings Gmail mail that has just come back to the inbox, found by its Gmail ID', async () => {
    const account = gmailAccount()
    cache.open(mkdtempSync(join(tmpdir(), 'dispatch-mail-')))
    try {
      gmail.slowIndex = true
      const copies = starredAtWork()
      keepIds(account, { INBOX: gmail.messages('INBOX')[0] })
      const undo = await mail.move(account, 'Work', items([copies.work]), { role: 'archive' })
      await mail.restore(account, { ...undo, messages: undo.messages.map((m) => ({ ...m, uid: undefined })) })
      expect(where()).toEqual(['INBOX', 'Work', '[Gmail]/Starred', '[Gmail]/All Mail'])
    } finally {
      cache.close()
    }
  })

  it('marks nothing done on Gmail from a label of mail no longer in the inbox', async () => {
    const account = gmailAccount()
    const copies = starredAtWork()
    await mail.move(account, 'INBOX', items(gmail.messages('INBOX')), { role: 'archive' })
    expect(await mail.move(account, 'Work', items([copies.work]), { role: 'archive' })).toBeNull()
    expect(where()).toEqual(['Work', '[Gmail]/Starred', '[Gmail]/All Mail'])
  })

  it('marks snoozed Gmail mail done by taking it out of Snoozed, as it is out of the inbox', async () => {
    gmail.addFolder({ path: 'Snoozed' })
    const account = gmailAccount()
    const [message] = gmail.add('[Gmail]/All Mail', [{ messageId: '<1@x>', labels: ['Snoozed'] }])
    const snoozed = gmail.put('Snoozed', message)
    const undo = await mail.move(account, 'Snoozed', items([snoozed]), { role: 'archive' })
    expect(undo.to).toBe('Snoozed')
    expect(gmail.messages('Snoozed')).toEqual([])
  })

  it('moves Gmail mail back from Trash, which is not a label', async () => {
    const account = gmailAccount()
    const messages = gmail.add('INBOX', [{ messageId: '<1@x>' }])
    const undo = await mail.move(account, 'INBOX', items(messages), { role: 'trash' })
    await mail.restore(account, undo)
    expect(gmail.called('messageFlagsAdd')).toHaveLength(0)
    expect(gmail.messages('INBOX')).toHaveLength(1)
    expect(gmail.messages('[Gmail]/Trash')).toHaveLength(0)
  })
})

describe('labels', () => {
  /** A Gmail conversation of two messages, in the inbox and All Mail, the first also labelled Work. */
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
    const { messages } = await mail.page(gmailAccount(), 'INBOX')
    expect(messages.map((m) => m.labels)).toEqual([['Work'], []])
  })

  it('lists no labels where the host has none', async () => {
    host.add('INBOX', [{}])
    const { messages } = await mail.page(imapAccount(), 'INBOX')
    expect(messages[0]).not.toHaveProperty('labels')
  })

  it('puts labels on every message of a conversation, found in All Mail by its thread, without moving it', async () => {
    conversation()
    const account = gmailAccount()
    await mail.label(account, [{ threadId: 't1', ids: ['<2@x>'] }], { add: ['Travel'], remove: [] })
    expect(gmail.called('messageFlagsAdd').at(-1).args).toEqual(['1:2', ['Travel'], { uid: true, useLabels: true }])
    expect(gmail.called('messageFlagsAdd').at(-1).path).toBe('[Gmail]/All Mail')
    expect(gmail.messages('Travel').map((m) => m.envelope.messageId)).toEqual(['<1@x>', '<2@x>'])
    expect(gmail.messages('INBOX')).toHaveLength(2)
    expect(gmail.messages('Work')).toHaveLength(1)
    expect(gmail.called('messageMove')).toHaveLength(0)
  })

  it('takes a label off, which takes the conversation out of its folder only', async () => {
    conversation()
    await mail.label(gmailAccount(), [{ threadId: 't1', ids: [] }], { add: [], remove: ['Work'] })
    expect(gmail.messages('Work')).toEqual([])
    expect(gmail.messages('INBOX')).toHaveLength(2)
    expect([...gmail.messages('INBOX')[0].labels]).toEqual(['\\Inbox'])
  })

  it('finds a conversation without a thread ID by its Message-IDs', async () => {
    gmail.addFolder({ path: 'Travel' })
    gmail.add('[Gmail]/All Mail', [{ messageId: '<1@x>' }, { messageId: '<2@x>' }])
    await mail.label(gmailAccount(), [{ threadId: null, ids: ['<2@x>'] }], { add: ['Travel'], remove: [] })
    expect(gmail.messages('Travel').map((m) => m.envelope.messageId)).toEqual(['<2@x>'])
  })

  it('labels a Gmail conversation without a thread ID that has just come, found by its Gmail ID', async () => {
    const account = gmailAccount()
    cache.open(mkdtempSync(join(tmpdir(), 'dispatch-mail-')))
    try {
      gmail.addFolder({ path: 'Travel' })
      gmail.slowIndex = true
      const [message] = gmail.add('[Gmail]/All Mail', [{ messageId: '<1@x>' }])
      cache.put(account.id, '[Gmail]/All Mail', [{ uid: message.uid, messageId: '<1@x>', emailId: message.emailId, from: {}, date: new Date().toISOString() }])
      await mail.label(account, [{ threadId: null, ids: ['<1@x>'] }], { add: ['Travel'], remove: [] })
      expect(gmail.messages('Travel').map((m) => m.envelope.messageId)).toEqual(['<1@x>'])
    } finally {
      cache.close()
    }
  })

  it('has no labels for hosts with folders', async () => {
    await expect(mail.label(imapAccount(), [{ threadId: null, ids: ['<1@x>'] }], { add: ['Work'] })).rejects.toThrow('has folders, not labels')
  })
})

describe('sent mail and drafts', () => {
  const raw = Buffer.from(rawMessage({ subject: 'Written' }))

  it('files a copy of sent mail, read, in Sent', async () => {
    await mail.saveToSent(imapAccount(), raw)
    const [copy] = host.messages('Sent')
    expect(copy.envelope.subject).toBe('Written')
    expect([...copy.flags]).toEqual(['\\Seen'])
  })

  it('files nothing without a Sent folder', async () => {
    host = new FakeHost('imap.example.com', { folders: [{ path: 'INBOX' }] })
    await mail.saveToSent(imapAccount(), raw)
    expect(host.called('append')).toHaveLength(0)
  })

  it('saves a draft, read, in Drafts and says where', async () => {
    const account = imapAccount()
    expect(await mail.saveDraft(account, raw, null)).toEqual({ folder: 'Drafts', uid: 1, uidvalidity: '1' })
    expect([...host.messages('Drafts')[0].flags]).toEqual(['\\Draft', '\\Seen'])
  })

  it('replaces the version saved before', async () => {
    const account = imapAccount()
    const first = await mail.saveDraft(account, raw, null)
    const second = await mail.saveDraft(account, raw, first)
    expect(second).toEqual({ folder: 'Drafts', uid: 2, uidvalidity: '1' })
    expect(host.messages('Drafts').map((m) => m.uid)).toEqual([2])
  })

  it('counts a saved draft at once, where the copy has all of Drafts, rather than once Drafts syncs', async () => {
    const account = imapAccount()
    cache.open(mkdtempSync(join(tmpdir(), 'dispatch-mail-')))
    try {
      cache.saveFolder(account.id, 'Drafts', { uidvalidity: '1', complete: true })
      const first = await mail.saveDraft(account, raw, null)
      expect(await mail.draftCount(account)).toBe(1)
      await mail.saveDraft(account, raw, first)
      expect(await mail.draftCount(account)).toBe(1)
      expect(cache.page(account.id, 'Drafts', 0, 10).map((m) => [m.uid, m.subject])).toEqual([[2, 'Written']])
    } finally {
      cache.close()
    }
  })

  it('takes out a copy an earlier save left, which the server took though its answer never came', async () => {
    const account = imapAccount()
    const draft = (body) => Buffer.from(rawMessage({ messageId: '<draft.k1@example.com>', subject: 'Draft', body }))
    // The connection dropped after the server took it: the composer never heard where it was.
    host.add('Drafts', { messageId: '<draft.k1@example.com>', subject: 'Draft', body: 'First' })
    const other = host.add('Drafts', { subject: 'Another draft' })
    expect(await mail.saveDraft(account, draft('Second'), null)).toMatchObject({ uid: 3 })
    expect(host.messages('Drafts')).toEqual([other, expect.objectContaining({ uid: 3 })])
  })

  it('leaves another draft be that has the earlier version’s UID in a Drafts made anew', async () => {
    const account = imapAccount()
    const first = await mail.saveDraft(account, raw, null)
    // The server made Drafts anew (another UIDVALIDITY), and its UIDs start again: UID 1 is now another draft. It hangs up
    // on the connection that had the old one open.
    Object.assign(host.box('Drafts'), { messages: [], nextUid: 1, uidValidity: 2n })
    host.clients.forEach((client) => client.drop())
    const other = host.add('Drafts', { subject: 'Another draft' })
    await mail.saveDraft(account, raw, first)
    expect(host.messages('Drafts')).toContain(other)
  })

  it('finds the saved draft by its Message-ID where the host does not give its UID', async () => {
    host = new FakeHost('imap.example.com', { uidplus: false })
    host.add('Drafts', {})
    expect(await mail.saveDraft(imapAccount(), raw, null)).toEqual({ folder: 'Drafts', uid: 2, uidvalidity: '1' })
  })

  it('replaces the version saved before where the host does not give UIDs', async () => {
    host = new FakeHost('imap.example.com', { uidplus: false })
    const account = imapAccount()
    const first = await mail.saveDraft(account, Buffer.from(rawMessage({ subject: 'Draft', body: 'First' })), null)
    await mail.saveDraft(account, Buffer.from(rawMessage({ subject: 'Draft', body: 'Second' })), first)
    expect(host.messages('Drafts').map((m) => m.source.toString())).toEqual([expect.stringContaining('Second')])
  })

  it('gives no UID where the host does not say it and the draft has no Message-ID', async () => {
    host = new FakeHost('imap.example.com', { uidplus: false })
    expect(await mail.saveDraft(imapAccount(), Buffer.from(rawMessage({ messageId: null })), null)).toEqual({ folder: 'Drafts', uid: null })
  })

  it('says when there is no Drafts folder', async () => {
    host = new FakeHost('imap.example.com', { folders: [{ path: 'INBOX' }] })
    await expect(mail.saveDraft(imapAccount(), raw, null)).rejects.toThrow('me@example.com has no Drafts folder.')
  })

  it('deletes a discarded draft', async () => {
    host.add('Drafts', [{}, {}])
    await mail.discardDraft(imapAccount(), { folder: 'Drafts', uid: 1 })
    expect(host.messages('Drafts').map((m) => m.uid)).toEqual([2])
    expect(host.messages('Trash')).toHaveLength(0)
  })

  it('discards a Gmail draft through Trash, so All Mail does not keep it', async () => {
    gmail.add('[Gmail]/Drafts', {})
    await mail.discardDraft(gmailAccount(), { folder: '[Gmail]/Drafts', uid: 1 })
    expect(gmail.messages('[Gmail]/Drafts')).toHaveLength(0)
    expect(gmail.messages('[Gmail]/Trash')).toHaveLength(0)
    expect(gmail.called('messageDelete')[0].path).toBe('[Gmail]/Trash')
  })

  it('says when the host refuses to delete a discarded draft', async () => {
    host.refuseExpunge = true
    host.add('Drafts', [{}])
    await expect(mail.discardDraft(imapAccount(), { folder: 'Drafts', uid: 1 })).rejects.toThrow('The server would not delete the messages.')
  })

  it('discards a draft where the host has no UID EXPUNGE, leaving what another app marked deleted', async () => {
    host = new FakeHost('imap.example.com', { uidplus: false })
    const [marked] = host.add('Drafts', [{ flags: ['\\Deleted'] }, {}])
    await mail.discardDraft(imapAccount(), { folder: 'Drafts', uid: 2 })
    expect(host.messages('Drafts')).toEqual([marked])
  })

  it('discards nothing that was never saved', async () => {
    await mail.discardDraft(imapAccount(), { folder: 'Drafts', uid: null })
    expect(host.calls).toHaveLength(0)
  })
})

describe('contacts', () => {
  it('weighs the people written to above the people who wrote', async () => {
    host.add('Sent', [
      { from: 'Me <me@example.com>', to: 'Carla <carla@example.com>', cc: 'David Lee <david@example.com>' },
      { from: 'Me <me@example.com>', to: 'carla@example.com, ME@example.com' },
    ])
    host.add('INBOX', [
      { from: 'Carla Gomez <Carla@Example.com>' },
      { from: 'Anna <anna@example.com>' },
      { from: 'Me <me@example.com>' },
      { from: 'Shop <noreply@shop.example>' },
      { from: 'no-reply@bank.example' },
      { from: 'Mail Delivery <mailer-daemon@example.com>' },
      { from: 'GitHub <notifications@github.com>' },
      { from: 'donotreply@example.com' },
      { from: 'bounce@lists.example' },
      { from: 'postmaster@example.com' },
    ])
    const people = await mail.contacts(imapAccount())
    expect(people.toSorted((a, b) => b.weight - a.weight)).toEqual([
      { name: 'Carla', address: 'carla@example.com', weight: 7 },
      { name: 'David Lee', address: 'david@example.com', weight: 3 },
      { name: 'Anna', address: 'anna@example.com', weight: 1 },
    ])
  })

  it('reads only the newest 500 messages of each folder', async () => {
    host.add('INBOX', [...Array.from({ length: 5 }, () => ({ from: 'old@example.com' })), ...Array.from({ length: 500 }, () => ({ from: 'new@example.com' }))])
    const people = await mail.contacts(imapAccount())
    expect(people).toEqual([{ name: '', address: 'new@example.com', weight: 500 }])
  })

  it('works without a Sent folder and with empty folders', async () => {
    host = new FakeHost('imap.example.com', { folders: [{ path: 'INBOX' }] })
    expect(await mail.contacts(imapAccount())).toEqual([])
  })

  it('remembers them for 15 minutes', async () => {
    vi.useFakeTimers({ now: day(1), toFake: ['Date'] })
    host.add('INBOX', { from: 'anna@example.com' })
    const account = imapAccount()
    await mail.contacts(account)
    host.add('INBOX', { from: 'ben@example.com' })
    vi.setSystemTime(day(1).getTime() + 14 * 60_000)
    expect((await mail.contacts(account)).map((p) => p.address)).toEqual(['anna@example.com'])
    vi.setSystemTime(day(1).getTime() + 16 * 60_000)
    expect((await mail.contacts(account)).map((p) => p.address)).toEqual(['anna@example.com', 'ben@example.com'])
  })
})

describe('why a message would not come', () => {
  const gmail = { kind: 'google', email: 'me@gmail.com', imap: { host: 'imap.gmail.com' } }
  const failed = (responseText, code) => Object.assign(new Error('Command failed'), { responseText, code })

  it('says in words what the server answered', () => {
    expect(mail.failedWhy(gmail, failed('[ALERT] Too many simultaneous connections. (Failure)')).message).toBe(
      'Gmail has too many connections open for me@gmail.com just now, from Dispatch and the other apps and devices that read it. Try again in a few minutes.',
    )
    expect(mail.failedWhy(gmail, failed('Temporary system problem.  Please try again later. e09e53db590de')).message).toMatch(/^Gmail has a passing problem/)
    expect(mail.failedWhy(gmail, Object.assign(new Error('Connection not available'), { code: 'NoConnection' })).message).toBe('Gmail broke off the connection before it sent this message. Try again in a moment.')
    expect(mail.failedWhy({ kind: 'password', email: 'me@example.com', imap: { host: 'mail.example.com' } }, failed('Message is too large (Failure)')).message).toBe('mail.example.com wouldn’t send this message: “Message is too large.”')
  })

  it('leaves an error the server said nothing more of as it was', () => {
    const error = new Error('Something else')
    expect(mail.failedWhy(gmail, error)).toBe(error)
  })
})

describe('watch', () => {
  const watcherOf = (server) => server.connections.filter((c) => c.options.maxIdleTime)

  it('idles in the inbox on a connection of its own, from the moment it opens it', async () => {
    const account = imapAccount()
    mail.watch(account, () => {})
    await settle()
    const [watcher] = watcherOf(host)
    expect(watcher.options.maxIdleTime).toBe(4 * 60_000)
    expect(watcher.options.autoIdleDelay).toBe(0)
    expect(watcher.watching).toBe('INBOX')
    expect(host.connections).toHaveLength(1)
  })

  it('passes on the messages that arrive, read ones too, which muting and filters are for as well, in order', async () => {
    const account = imapAccount()
    host.add('INBOX', { subject: 'Before' })
    const onNew = vi.fn()
    mail.watch(account, onNew)
    await settle()
    host.add('INBOX', [{ subject: 'First' }, { subject: 'Read elsewhere', flags: ['\\Seen'] }])
    host.add('INBOX', { subject: 'Second' })
    // What arrived by the time the first is fetched comes with it.
    await vi.waitFor(() => expect(onNew.mock.calls.flatMap(([, messages]) => messages.map((m) => m.subject))).toEqual(['First', 'Read elsewhere', 'Second']))
    expect(onNew.mock.calls.every(([a]) => a.id === account.id)).toBe(true)
    expect(onNew.mock.calls[0][1][0]).toMatchObject({ folder: 'INBOX', uid: 2, seen: false })
  })

  it('passes on mail that arrives though an earlier message leaves before it is fetched', async () => {
    const account = imapAccount()
    host.add('INBOX', [{ subject: 'Old one' }, { subject: 'Old two' }])
    const onNew = vi.fn()
    mail.watch(account, onNew)
    await settle()
    // EXISTS 3 is heard, then EXPUNGE 1 before the new mail is fetched: it is message 2 now, though still UID 3.
    host.add('INBOX', { subject: 'New mail' })
    host.messages('INBOX').shift()
    watcherOf(host)[0].mailbox.exists--
    await vi.waitFor(() => expect(onNew).toHaveBeenCalled())
    expect(onNew.mock.calls.flatMap(([, messages]) => messages.map((m) => m.subject))).toEqual(['New mail'])
  })

  it('leaves out the rows of flags changed while it fetches, which have no message in them', async () => {
    const account = imapAccount()
    const onNew = vi.fn()
    mail.watch(account, onNew)
    await settle()
    // A message moved back to the inbox is marked unread at once: the server's answer holds that FETCH as a row of its own.
    host.flagRows = true
    host.add('INBOX', { subject: 'Woken' })
    await vi.waitFor(() => expect(onNew).toHaveBeenCalled())
    const arrived = onNew.mock.calls.flatMap(([, messages]) => messages)
    expect(arrived.map((m) => m.subject)).toEqual(['Woken'])
  })

  it('hands on mail again that it could not handle, with the next that arrives', async () => {
    const account = imapAccount()
    const onNew = vi.fn().mockRejectedValueOnce(new Error('Could not move it'))
    mail.watch(account, onNew)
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
    mail.watch(account, onNew)
    await settle()
    watcherOf(host)[0].emit('exists', { path: 'INBOX', count: 0, prevCount: 1 })
    await settle()
    await settle()
    expect(onNew).not.toHaveBeenCalled()
  })

  it('closes a connection that signed in but could not open the inbox, and tries again with another', async () => {
    vi.useFakeTimers()
    host.failOpen = 1
    mail.watch(imapAccount(), () => {})
    await vi.advanceTimersByTimeAsync(0)
    const [failed] = watcherOf(host)
    expect(failed.loggedOut).toBe(true)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(watcherOf(host)).toHaveLength(2)
    expect(watcherOf(host)[1].watching).toBe('INBOX')
    expect(host.clients.size).toBe(1)
  })

  it('waits longer for each time it signs in but cannot open the inbox', async () => {
    vi.useFakeTimers()
    host.failOpen = 2
    mail.watch(imapAccount(), () => {})
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(watcherOf(host)).toHaveLength(2)
    // The second failed too: the third comes after a minute, not half of one.
    await vi.advanceTimersByTimeAsync(30_000)
    expect(watcherOf(host)).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(watcherOf(host)).toHaveLength(3)
  })

  it('passes on mail that came while its connection was down, as late, once it is back', async () => {
    vi.useFakeTimers()
    host.add('INBOX', { subject: 'Before' })
    const onNew = vi.fn()
    mail.watch(imapAccount(), onNew)
    await vi.advanceTimersByTimeAsync(0)
    watcherOf(host)[0].drop()
    host.add('INBOX', [{ subject: 'While down' }, { subject: 'Read meanwhile', flags: ['\\Seen'] }])
    await vi.advanceTimersByTimeAsync(30_000)
    await vi.waitFor(() => expect(onNew).toHaveBeenCalledTimes(1))
    expect(onNew.mock.calls.map(([, messages, options]) => [messages.map((m) => m.subject), options.late])).toEqual([[['While down', 'Read meanwhile'], true]])
    // Heard once: what comes next is announced as it is.
    host.add('INBOX', { subject: 'Next' })
    await vi.waitFor(() => expect(onNew).toHaveBeenCalledTimes(2))
    expect(onNew.mock.calls.map(([, messages, options]) => [messages.map((m) => m.subject), options.late])).toEqual([[['While down', 'Read meanwhile'], true], [['Next'], undefined]])
  })

  it('does not look for mail that came while it was down in an inbox whose UIDs have changed', async () => {
    vi.useFakeTimers()
    host.add('INBOX', { subject: 'Before' })
    const onNew = vi.fn()
    mail.watch(imapAccount(), onNew)
    await vi.advanceTimersByTimeAsync(0)
    watcherOf(host)[0].drop()
    host.box('INBOX').uidValidity = 99n
    host.add('INBOX', { subject: 'After the change' })
    await vi.advanceTimersByTimeAsync(30_000)
    await vi.waitFor(() => expect(watcherOf(host)[1]?.watching).toBe('INBOX'))
    await vi.advanceTimersByTimeAsync(1000)
    expect(onNew).not.toHaveBeenCalled()
  })

  it('logs out every connection when Dispatch quits, the shared ones and those idling', async () => {
    const account = imapAccount()
    mail.watch(account, () => {})
    await mail.folders(account)
    await settle()
    expect(host.clients.size).toBe(2)
    await mail.closeAll()
    expect(host.connections.every((c) => c.loggedOut)).toBe(true)
    expect(host.clients.size).toBe(0)
  })

  it('keeps new mail in the copy with its text and HTML, over its own connection, but not what leaves the inbox', async () => {
    const account = imapAccount()
    cache.open(mkdtempSync(join(tmpdir(), 'dispatch-mail-')))
    try {
      cache.saveFolder(account.id, 'INBOX', { uidvalidity: '1' })
      // Muted, it leaves the inbox at once.
      mail.watch(account, async (a, messages) => messages.filter((m) => m.subject !== 'Muted'))
      await settle()
      host.add('INBOX', [
        { subject: 'Hello', body: 'Hi there' },
        { subject: 'Newsletter', contentType: 'text/html; charset=utf-8', body: '<p>All the news</p>' },
        { subject: 'Muted', body: 'Shh' },
      ])
      await vi.waitFor(() => expect(cache.kept(account.id, 'INBOX', 2)?.html).toContain('All the news'))
      expect(cache.kept(account.id, 'INBOX', 1).body).toContain('Hi there')
      expect(cache.kept(account.id, 'INBOX', 3)).toBeFalsy()
      expect(host.connections).toHaveLength(1)
    } finally {
      cache.close()
    }
  })

  it('watches each account once', async () => {
    const account = imapAccount()
    mail.watch(account, () => {})
    mail.watch(account, () => {})
    await settle()
    expect(host.connections).toHaveLength(1)
  })

  it('tries again after 30 seconds, waiting twice as long each time up to ten minutes', async () => {
    vi.useFakeTimers()
    host.down = true
    mail.watch(imapAccount(), () => {})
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
    // Once connected, the next drop waits 30 seconds again.
    watcherOf(host).at(-1).drop()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(host.connections).toHaveLength(10)
    expect(host.connections.at(-1).watching).toBe('INBOX')
  })

  it('stops watching when the account is forgotten', async () => {
    vi.useFakeTimers()
    const account = imapAccount()
    const onNew = vi.fn()
    mail.watch(account, onNew)
    await vi.advanceTimersByTimeAsync(0)
    const [watcher] = watcherOf(host)
    await mail.forget(account.id)
    expect(watcher.loggedOut).toBe(true)
    host.add('INBOX', {})
    await vi.advanceTimersByTimeAsync(20 * 60_000)
    expect(host.connections).toHaveLength(1)
    expect(onNew).not.toHaveBeenCalled()
  })

  it('logs out a connection that comes up after the account was forgotten', async () => {
    const account = imapAccount()
    mail.watch(account, () => {})
    await mail.forget(account.id)
    await settle()
    expect(host.connections[0].loggedOut).toBe(true)
  })

  it('stops retrying once forgotten', async () => {
    vi.useFakeTimers()
    host.down = true
    const account = imapAccount()
    mail.watch(account, () => {})
    await vi.advanceTimersByTimeAsync(0)
    await mail.forget(account.id)
    await vi.advanceTimersByTimeAsync(60 * 60_000)
    expect(host.connections).toHaveLength(1)
  })
})

