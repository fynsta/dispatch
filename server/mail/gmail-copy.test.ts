// What the copy of a Gmail account shows once the outbox has done something to it, before the server has: what Gmail
// was measured doing (docs/COPY-FIRST.md, "Gmail, measured"), where a message is one message in every folder at once.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/platform.ts'
import { saveAccount } from '../accounts/accounts.ts'
import * as cache from './cache.ts'

const { mail } = vi.hoisted(() => ({
  mail: {
    setFlag: vi.fn(),
    move: vi.fn(),
    restore: vi.fn(),
    discardDraft: vi.fn(),
    label: vi.fn(),
    folderFor: vi.fn(),
    isShared: vi.fn(async () => false),
    destinationFor: vi.fn(async (account, path, role) => (await mail.folderFor(account, role)) ?? (role === 'archive' ? await mail.folderFor(account, 'all') : undefined)),
    reconnect: vi.fn(),
    uidFor: vi.fn(),
    connection: vi.fn(),
  },
}))
vi.mock('./folders.ts', async (original) => ({ ...(await original()), ...mail }))
vi.mock('./changes.ts', async (original) => ({ ...(await original()), ...mail }))
vi.mock('./drafts.ts', async (original) => ({ ...(await original()), ...mail }))
vi.mock('./connections.ts', async (original) => ({ ...(await original()), ...mail }))
vi.mock('./imap.ts', async (original) => ({ ...(await original()), ...mail }))

import * as outbox from './outbox.ts'
import * as reach from '../net/reach.ts'
import * as cacheGmail from './cacheGmail.ts'

const ROLES = { inbox: 'INBOX', all: '[Gmail]/All Mail', trash: '[Gmail]/Trash', spam: '[Gmail]/Spam', drafts: '[Gmail]/Drafts', sent: '[Gmail]/Sent Mail', starred: '[Gmail]/Starred' }
const { all: ALL, trash: TRASH, spam: SPAM, drafts: DRAFTS } = ROLES
let gmail

/** A message as the copy keeps it in a folder, Gmail's ID `e1`, its labels as Gmail gives them there: without the folder's own. */
const copy = (folder, uid, { labels = [], seen = true, starred = false, draft = false } = {}) => [
  folder,
  [{ uid, emailId: 'e1', messageId: '<lunch@example.com>', threadId: 't1', parents: [], from: { name: 'Lena', address: 'lena@example.com' }, to: [], cc: [], bcc: [], subject: 'Lunch', date: '2026-10-01T10:00:00.000Z', seen, starred, draft, bulk: false, attachment: false, snippet: '', labels: labels.filter((l) => l !== folder) }],
]
/** Puts the message in folders, with the labels it has. */
const has = (...copies) => copies.forEach(([folder, records]) => cache.put(gmail.id, folder, records))

/** Where the copy has the message: each folder, ★ starred, • unread, {its labels there}. */
const where = () =>
  cacheGmail.gmailCopies(gmail.id, ['e1'])
    .map((r) => `${r.folder}${r.starred ? '★' : ''}${r.seen ? '' : '•'}${r.labels.length ? `{${r.labels}}` : ''}`)
    .sort()
const uidIn = (folder) => cacheGmail.gmailCopies(gmail.id, ['e1']).find((r) => r.folder === folder)?.uid
const item = (folder) => [{ uid: uidIn(folder), messageId: '<lunch@example.com>' }]

beforeEach(() => {
  vi.clearAllMocks()
  resetData()
  reach.reset()
  cache.open(mkdtempSync(join(tmpdir(), 'dispatch-gmail-')))
  gmail = saveAccount({ kind: 'google', name: 'Me', email: 'me@gmail.com' })
  // The folders the copy keeps: Gmail's own, and the labels Work and Personal, opened once.
  for (const path of [...Object.values(ROLES).filter((p) => p !== ROLES.starred), 'Work', 'Personal']) cache.saveFolder(gmail.id, path, { uidvalidity: '1', complete: true })
  mail.folderFor.mockImplementation(async (a, role) => ROLES[role] ?? null)
  // Offline: what is done waits, and the copy shows it done.
  mail.reconnect.mockRejectedValue(Object.assign(new Error('getaddrinfo ENOTFOUND imap.gmail.com'), { code: 'ENOTFOUND' }))
  reach.wentDown(gmail.id)
  outbox.start(() => {})
})

afterEach(() => cache.close())

describe('flags, which are the message’s in every folder', () => {
  it('stars it everywhere', async () => {
    has(copy('INBOX', 1, { labels: ['Work'] }), copy(ALL, 101, { labels: ['Work'] }), copy('Work', 201, { labels: ['Work'] }))
    await outbox.flag(gmail, 'INBOX', [1], '\\Flagged', true)
    expect(where()).toEqual(['INBOX★{Work}', 'Work★', '[Gmail]/All Mail★{Work}'])
  })

  it('marks it unread everywhere', async () => {
    has(copy('INBOX', 1, { labels: ['Work'] }), copy(ALL, 101, { labels: ['Work'] }), copy('Work', 201, { labels: ['Work'] }))
    await outbox.flag(gmail, ALL, [101], '\\Seen', false)
    expect(where()).toEqual(['INBOX•{Work}', 'Work•', '[Gmail]/All Mail•{Work}'])
  })
})

describe('moves, which change its labels', () => {
  const labelled = () => has(copy('INBOX', 1, { labels: ['Work'] }), copy(ALL, 101, { labels: ['Work'] }), copy('Work', 201, { labels: ['Work'] }))

  it('archives it from the inbox, leaving its label', async () => {
    labelled()
    await outbox.move(gmail, 'INBOX', item('INBOX'), { role: 'archive' })
    expect(where()).toEqual(['Work', '[Gmail]/All Mail{Work}'])
  })

  it('deletes it from the inbox: in Trash alone, with its labels', async () => {
    labelled()
    await outbox.move(gmail, 'INBOX', item('INBOX'), { role: 'trash' })
    expect(where()).toEqual(['[Gmail]/Trash{Work}'])
  })

  it('deletes it from All Mail just as from the inbox', async () => {
    labelled()
    await outbox.move(gmail, ALL, item(ALL), { role: 'trash' })
    expect(where()).toEqual(['[Gmail]/Trash{Work}'])
  })

  it('deletes it from a label, which takes that label off', async () => {
    labelled()
    await outbox.move(gmail, 'Work', item('Work'), { role: 'trash' })
    expect(where()).toEqual(['[Gmail]/Trash'])
  })

  it('marks it spam: in Spam alone', async () => {
    labelled()
    await outbox.move(gmail, 'INBOX', item('INBOX'), { role: 'spam' })
    expect(where()).toEqual(['[Gmail]/Spam{Work}'])
  })

  it('moves it from the inbox into a label', async () => {
    has(copy('INBOX', 1), copy(ALL, 101))
    await outbox.move(gmail, 'INBOX', item('INBOX'), { path: 'Work' })
    expect(where()).toEqual(['Work', '[Gmail]/All Mail{Work}'])
  })

  it('moves it from one label into another', async () => {
    has(copy(ALL, 101, { labels: ['Work'] }), copy('Work', 201, { labels: ['Work'] }))
    await outbox.move(gmail, 'Work', item('Work'), { path: 'Personal' })
    expect(where()).toEqual(['Personal', '[Gmail]/All Mail{Personal}'])
  })

  it('brings it back to the inbox from All Mail, where it stays', async () => {
    has(copy(ALL, 101, { labels: ['Work'] }), copy('Work', 201, { labels: ['Work'] }))
    await outbox.move(gmail, ALL, item(ALL), { role: 'inbox' })
    expect(where()).toEqual(['INBOX{Work}', 'Work', '[Gmail]/All Mail{Work}'])
  })

  it('brings it back to the inbox from Trash, with its labels and its star', async () => {
    has(copy(TRASH, 301, { labels: ['Work'], starred: true }))
    await outbox.move(gmail, TRASH, item(TRASH), { role: 'inbox' })
    expect(where()).toEqual(['INBOX★{Work}', 'Work★', '[Gmail]/All Mail★{Work}'])
  })

  it('brings it back to the inbox from Spam', async () => {
    has(copy(SPAM, 401))
    await outbox.move(gmail, SPAM, item(SPAM), { role: 'inbox' })
    expect(where()).toEqual(['INBOX', '[Gmail]/All Mail'])
  })

  it('deletes it for good from Trash', async () => {
    has(copy(TRASH, 301, { labels: ['Work'] }))
    await outbox.move(gmail, TRASH, item(TRASH), { role: 'trash' })
    expect(where()).toEqual([])
  })

  it('undoes a delete that waits: every copy back as it was, under its own UID', async () => {
    labelled()
    const undo = await outbox.move(gmail, 'INBOX', item('INBOX'), { role: 'trash' })
    await outbox.restore(gmail, undo)
    expect(where()).toEqual(['INBOX{Work}', 'Work', '[Gmail]/All Mail{Work}'])
    expect([uidIn('INBOX'), uidIn(ALL), uidIn('Work')]).toEqual([1, 101, 201])
  })
})

describe('labels', () => {
  const conversation = [{ threadId: 't1', ids: ['<lunch@example.com>'] }]

  it('adds one: the label’s folder has it', async () => {
    has(copy('INBOX', 1), copy(ALL, 101))
    await outbox.label(gmail, conversation, { add: ['Work'] })
    expect(where()).toEqual(['INBOX{Work}', 'Work', '[Gmail]/All Mail{Work}'])
  })

  it('takes one off: out of the label’s folder', async () => {
    has(copy('INBOX', 1, { labels: ['Work'] }), copy(ALL, 101, { labels: ['Work'] }), copy('Work', 201, { labels: ['Work'] }))
    await outbox.label(gmail, conversation, { remove: ['Work'] })
    expect(where()).toEqual(['INBOX', '[Gmail]/All Mail'])
  })
})

describe('drafts', () => {
  it('deletes a draft from All Mail too', async () => {
    has(copy(DRAFTS, 501, { draft: true }), copy(ALL, 101, { draft: true }))
    await outbox.discard(gmail, { folder: DRAFTS, uid: 501 })
    expect(where()).toEqual([])
  })
})
