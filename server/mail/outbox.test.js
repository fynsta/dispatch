import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData, userData } from '../../test/electron.js'
import { jobs, removeAccount, saveAccount } from '../accounts/accounts.js'
import * as cache from './cache.js'

const { mail } = vi.hoisted(() => ({
  mail: {
    setFlag: vi.fn(),
    move: vi.fn(),
    restore: vi.fn(),
    discardDraft: vi.fn(),
    label: vi.fn(),
    folderFor: vi.fn(),
    isShared: vi.fn(async () => false),
    // As mail.js's own does for the user's own folders: by the folder of that role, or for Done, All Mail.
    destinationFor: vi.fn(async (account, path, role) => (await mail.folderFor(account, role)) ?? (role === 'archive' ? await mail.folderFor(account, 'all') : undefined)),
    reconnect: vi.fn(),
    uidFor: vi.fn(),
    folderTree: vi.fn(),
    makeFolder: vi.fn(),
    renameFolder: vi.fn(),
    deleteFolder: vi.fn(),
    makeFolderOnServer: vi.fn(),
    renameFolderOnServer: vi.fn(),
    folders: vi.fn(),
    deleteFoldersOnServer: vi.fn(),
    connection: vi.fn(),
  },
}))
// What says where folders go, and keeps their list, is mail.js's own; what asks the server is not.
vi.mock('./mail.js', async (original) => ({ ...(await original()), ...mail }))

import { keepFolders, keptFolders } from './mail.js'
import * as mute from './mute.js'
import * as outbox from './outbox.js'
import * as reach from './reach.js'
import * as schedule from './schedule.js'

let account
let events
// A connection that never came, as Node reports one to a host that is not there.
const offline = () => Object.assign(new Error('getaddrinfo ENOTFOUND imap.example.com'), { code: 'ENOTFOUND' })
const record = (uid, subject, rest = {}) => ({
  uid,
  messageId: `<m${uid}@example.com>`,
  parents: [],
  threadId: null,
  from: { name: 'Anna', address: 'anna@example.com' },
  to: [],
  cc: [],
  bcc: [],
  subject,
  date: '2026-10-01T10:00:00.000Z',
  seen: false,
  starred: false,
  draft: false,
  bulk: false,
  attachment: false,
  snippet: '',
  ...rest,
})
const inFolder = (path) => cache.page(account.id, path, 0, 50).map((m) => ({ uid: m.uid, subject: m.subject, seen: m.seen }))
const notices = () => events.filter((e) => e.type === 'notice').map((e) => e.text)
const moved = (was, uid) => ({ accountId: account.id, from: 'Archive', to: 'INBOX', messages: [{ was, uid, messageId: `<m${was}@example.com>` }] })

/** Takes the account offline: the next thing done to its mail finds its server gone. */
function goOffline() {
  mail.setFlag.mockRejectedValueOnce(offline())
  return outbox.flag(account, 'INBOX', [1], '\\Seen', true)
}

beforeEach(() => {
  vi.clearAllMocks()
  resetData()
  reach.reset()
  cache.open(mkdtempSync(join(tmpdir(), 'dispatch-outbox-')))
  account = saveAccount({ kind: 'password', name: 'Me', email: 'me@example.com', username: '', imap: {}, smtp: {} })
  cache.put(account.id, 'INBOX', [record(1, 'Lunch on Friday'), record(2, 'Invoice')])
  mail.folderFor.mockImplementation(async (a, role) => ({ archive: 'Archive', trash: 'Trash', all: null })[role])
  mail.reconnect.mockRejectedValue(offline())
  events = []
  outbox.start((event) => events.push(event))
})

afterEach(() => cache.close())

describe('while the server answers', () => {
  it('does it at once, and keeps nothing', async () => {
    mail.move.mockResolvedValue(moved(2, 20))
    await outbox.flag(account, 'INBOX', [1], '\\Seen', true)
    await outbox.move(account, 'INBOX', [{ uid: 2, messageId: '<m2@example.com>' }], { role: 'archive' })
    expect(mail.setFlag).toHaveBeenCalledWith(account, 'INBOX', [1], '\\Seen', true)
    expect(mail.move).toHaveBeenCalled()
    expect(outbox.list()).toEqual({ offline: [], waiting: [] })
  })

  it('marks a message answered in every folder the copy has it in, and is not stopped by one the server refuses', async () => {
    cache.put(account.id, 'Archive', [record(7, 'Lunch on Friday', { messageId: '<m1@example.com>' })])
    mail.setFlag.mockRejectedValueOnce(new Error('NO [READ-ONLY]'))
    await outbox.markOriginal(account, '<m1@example.com>')
    expect(mail.setFlag.mock.calls.map((c) => c.slice(1)).sort()).toEqual([
      ['Archive', [7], '\\Answered', true],
      ['INBOX', [1], '\\Answered', true],
    ])
    await outbox.markOriginal(account, '<nowhere@example.com>')
    expect(mail.setFlag).toHaveBeenCalledTimes(2)
    await outbox.markOriginal(account, '<m2@example.com>', '$Forwarded')
    expect(mail.setFlag).toHaveBeenLastCalledWith(account, 'INBOX', [2], '$Forwarded', true)
  })

  it('passes on what the server refuses, and keeps nothing', async () => {
    mail.setFlag.mockRejectedValueOnce(new Error('NO [READ-ONLY]'))
    await expect(outbox.flag(account, 'INBOX', [1], '\\Seen', true)).rejects.toThrow('READ-ONLY')
    expect(outbox.list().waiting).toEqual([])
    expect(reach.isDown(account.id)).toBe(false)
  })
})

describe('while it cannot be reached', () => {
  it('keeps what is done, shows it done in the copy, and says once that the account is offline', async () => {
    await goOffline()
    await outbox.flag(account, 'INBOX', [2], '\\Flagged', true)
    expect(inFolder('INBOX').find((m) => m.uid === 1).seen).toBe(true)
    expect(outbox.list()).toEqual({
      offline: [account.id],
      waiting: [
        { id: expect.any(String), accountId: account.id, at: expect.any(String), what: 'Mark “Lunch on Friday” read' },
        { id: expect.any(String), accountId: account.id, at: expect.any(String), what: 'Star “Invoice”' },
      ],
    })
    // Once offline, the server is not asked again until it answers.
    expect(mail.setFlag).toHaveBeenCalledTimes(1)
    expect(notices()).toEqual(['me@example.com can’t be reached. Dispatch does what you do once it can.'])
  })

  it('moves messages in the copy under stand-in UIDs, and says how to undo it', async () => {
    await goOffline()
    const undo = await outbox.move(account, 'INBOX', [{ uid: 1, messageId: '<m1@example.com>' }], { role: 'archive' })
    const [archived] = inFolder('Archive')
    expect(inFolder('INBOX').map((m) => m.subject)).toEqual(['Invoice'])
    expect(archived).toMatchObject({ subject: 'Lunch on Friday' })
    expect(archived.uid).toBeLessThan(0)
    expect(undo).toEqual({ ...moved(1, archived.uid), queued: expect.any(String) })
    expect(outbox.list().waiting.map((w) => w.what)).toEqual(['Mark “Lunch on Friday” read', 'Archive “Lunch on Friday”'])
  })

  it('undoes a move that waits by calling it off, without the server', async () => {
    await goOffline()
    const undo = await outbox.move(account, 'INBOX', [{ uid: 1, messageId: '<m1@example.com>' }], { role: 'archive' })
    expect(await outbox.restore(account, undo)).toEqual([{ was: 1, uid: 1 }])
    expect(inFolder('INBOX').map((m) => m.uid).sort()).toEqual([1, 2])
    expect(inFolder('Archive')).toEqual([])
    expect(outbox.list().waiting.map((w) => w.what)).toEqual(['Mark “Lunch on Friday” read'])
    expect(mail.restore).not.toHaveBeenCalled()
  })

  it('marks Gmail mail done from a label by taking the inbox’s copy out, leaving the label’s', async () => {
    const gmail = saveAccount({ kind: 'google', name: 'Me', email: 'me@gmail.com' })
    cache.put(gmail.id, 'INBOX', [record(1, 'Lunch on Friday')])
    cache.put(gmail.id, 'Work', [record(9, 'Lunch on Friday', { messageId: '<m1@example.com>' })])
    cache.put(gmail.id, 'All Mail', [record(500, 'Lunch on Friday', { messageId: '<m1@example.com>' })])
    mail.folderFor.mockImplementation(async (a, role) => (role === 'all' ? 'All Mail' : null))
    mail.move.mockRejectedValue(offline())
    const undo = await outbox.move(gmail, 'Work', [{ uid: 9, messageId: '<m1@example.com>' }], { role: 'archive' })
    const inGmail = (path) => cache.page(gmail.id, path, 0, 50).map((m) => m.uid)
    expect([inGmail('INBOX'), inGmail('Work'), inGmail('All Mail')]).toEqual([[], [9], [500]])
    expect(undo).toMatchObject({ from: 'All Mail', to: 'INBOX', messages: [{ was: 1, uid: 500 }] })
    expect(mail.move.mock.calls.map((c) => c[1])).toEqual(['Work'])
    // Undone, it is back in the inbox.
    await outbox.restore(gmail, undo)
    expect(inGmail('INBOX')).toEqual([1])
    removeAccount(gmail.id)
  })

  it('uses the UID a folder’s copy has for the message already, as Gmail’s All Mail has the inbox', async () => {
    cache.put(account.id, 'All Mail', [record(500, 'Lunch on Friday', { messageId: '<m1@example.com>' })])
    mail.folderFor.mockImplementation(async (a, role) => (role === 'all' ? 'All Mail' : null))
    await goOffline()
    const undo = await outbox.move(account, 'INBOX', [{ uid: 1, messageId: '<m1@example.com>' }], { role: 'archive' })
    expect(inFolder('All Mail').map((m) => m.uid)).toEqual([500])
    expect(undo.messages).toEqual([{ was: 1, uid: 500, messageId: '<m1@example.com>' }])
    // Called off, it is in both again.
    await outbox.restore(account, undo)
    expect(inFolder('All Mail').map((m) => m.uid)).toEqual([500])
    expect(inFolder('INBOX').map((m) => m.uid).sort()).toEqual([1, 2])
  })

  it('deletes for good what is deleted in Trash', async () => {
    cache.put(account.id, 'Trash', [record(9, 'Old news')])
    await goOffline()
    expect(await outbox.move(account, 'Trash', [{ uid: 9, messageId: '<m9@example.com>' }], { role: 'trash' })).toBeNull()
    expect(inFolder('Trash')).toEqual([])
    expect(outbox.list().waiting.at(-1).what).toBe('Delete “Old news” for good')
  })

  it('keeps undoing a move the server did, with the message back in the copy at once', async () => {
    cache.put(account.id, 'Archive', [record(70, 'Done already')])
    await goOffline()
    const back = await outbox.restore(account, { accountId: account.id, from: 'Archive', to: 'INBOX', messages: [{ was: 3, uid: 70, messageId: '<m70@example.com>' }] })
    expect(back).toEqual([{ was: 3, uid: expect.any(Number) }])
    expect(back[0].uid).toBeLessThan(0)
    expect(inFolder('INBOX').map((m) => m.subject)).toContain('Done already')
    expect(inFolder('Archive')).toEqual([])
    expect(outbox.list().waiting.at(-1).what).toBe('Move “Done already” back')
  })

  it('wakes a snoozed conversation offline for good: it can’t be called off, or it would stay in Snoozed with nothing to wake it', async () => {
    cache.put(account.id, 'Snoozed', [record(71, 'Later')])
    await goOffline()
    await outbox.restore(account, { accountId: account.id, from: 'Snoozed', to: 'INBOX', messages: [{ was: 3, uid: 71, messageId: '<m71@example.com>' }] }, { wake: true })
    const waking = outbox.list().waiting.at(-1)
    expect(waking).toMatchObject({ what: 'Move “Later” back', wakes: true })
    expect(outbox.cancel(waking.id)).toBeNull()
    expect(inFolder('INBOX').map((m) => m.subject)).toContain('Later')
    expect(outbox.list().waiting.at(-1).id).toBe(waking.id)
  })

  it('takes a saved draft out of the copy', async () => {
    cache.put(account.id, 'Drafts', [record(4, 'Unfinished', { draft: true })])
    await goOffline()
    await outbox.discard(account, { folder: 'Drafts', uid: 4 })
    expect(inFolder('Drafts')).toEqual([])
    expect(outbox.list().waiting.at(-1).what).toBe('Delete a draft')
  })

  it('labels a conversation in the copy, and says what waits', async () => {
    cache.put(account.id, 'INBOX', [record(3, 'Flights', { threadId: 't3', labels: ['Work'] })])
    await goOffline()
    await outbox.label(account, [{ threadId: 't3', ids: [] }], { add: ['Travel'], remove: ['Work'] }, ['Flights'])
    expect(cache.page(account.id, 'INBOX', 0, 50).find((m) => m.uid === 3).labels).toEqual(['Travel'])
    expect(outbox.list().waiting.at(-1).what).toBe('Label “Flights” Travel; Take Work off “Flights”')
    outbox.cancel(outbox.list().waiting.at(-1).id)
    expect(cache.page(account.id, 'INBOX', 0, 50).find((m) => m.uid === 3).labels).toEqual(['Work'])
  })

  it('calls off a flag by setting it back', async () => {
    await goOffline()
    outbox.cancel(outbox.list().waiting[0].id)
    expect(inFolder('INBOX').find((m) => m.uid === 1).seen).toBe(false)
    expect(outbox.list().waiting).toEqual([])
  })

  it('leaves the copy as the flag that waits after it says, when an earlier one is called off', async () => {
    await goOffline()
    await outbox.flag(account, 'INBOX', [1], '\\Seen', false)
    await outbox.flag(account, 'INBOX', [1], '\\Seen', true)
    outbox.cancel(outbox.list().waiting[0].id)
    expect(inFolder('INBOX').find((m) => m.uid === 1).seen).toBe(true)
    outbox.cancel(outbox.list().waiting[1].id)
    expect(inFolder('INBOX').find((m) => m.uid === 1).seen).toBe(false)
  })

  it('takes a snooze with it when its move is called off, so that nothing wakes that was never snoozed', async () => {
    schedule.start(() => {})
    mail.folderFor.mockImplementation(async (a, role) => ({ archive: 'Archive', snoozed: 'Snoozed' })[role])
    await goOffline()
    const thread = { items: [{ accountId: account.id, folder: 'INBOX', uid: 2, messageId: '<m2@example.com>' }], ids: ['<m2@example.com>'], threadId: null }
    const [undo] = await schedule.snooze([thread], new Date(Date.now() + 3600_000).toISOString())
    expect(jobs().filter((j) => j.kind === 'snooze')).toHaveLength(1)
    expect(outbox.cancel(undo.queued)).not.toBeNull()
    expect(inFolder('INBOX').map((m) => m.uid)).toContain(2)
    expect(jobs().filter((j) => j.kind === 'snooze')).toEqual([])
    expect(schedule.list().snoozed).toEqual([])
  })

  it('takes a mute with it when its move is called off, and keeps none that failed', async () => {
    await goOffline()
    const thread = { items: [{ accountId: account.id, folder: 'INBOX', uid: 2, messageId: '<m2@example.com>' }], ids: ['<m2@example.com>'], threadId: null, subject: 'Invoice' }
    const [undo] = await mute.mute([thread])
    expect(mute.list()).toHaveLength(1)
    outbox.cancel(undo.queued)
    expect(mute.list()).toEqual([])
    // A Done the server refuses is not a mute either.
    outbox.list().waiting.forEach((a) => outbox.cancel(a.id))
    reach.reset()
    mail.move.mockRejectedValueOnce(new Error('NO [CANNOT] Not allowed'))
    await expect(mute.mute([thread])).rejects.toThrow('Not allowed')
    expect(mute.list()).toEqual([])
  })
})

describe('once the server answers again', () => {
  it('does what waited, in order, with the UIDs the server gives moved messages', async () => {
    await goOffline()
    const undo = await outbox.move(account, 'INBOX', [{ uid: 1, messageId: '<m1@example.com>' }], { role: 'archive' })
    // Starred in the Archive while still offline, under its stand-in.
    await outbox.flag(account, 'Archive', [undo.messages[0].uid], '\\Flagged', true)
    mail.reconnect.mockResolvedValue()
    mail.move.mockResolvedValue(moved(1, 41))
    await expect(outbox.flush(account.id)).resolves.toBe(3)
    expect(mail.setFlag).toHaveBeenNthCalledWith(2, account, 'INBOX', [1], '\\Seen', true)
    expect(mail.move).toHaveBeenCalledWith(account, 'INBOX', [{ uid: 1, messageId: '<m1@example.com>' }], { path: 'Archive' })
    expect(mail.setFlag).toHaveBeenNthCalledWith(3, account, 'Archive', [41], '\\Flagged', true)
    expect(inFolder('Archive').map((m) => m.uid)).toEqual([41])
    expect(outbox.list()).toEqual({ offline: [], waiting: [] })
    expect(notices().at(-1)).toBe('me@example.com is back. What you did offline is done.')
    expect(events).toContainEqual({ type: 'mail', accountId: account.id })
  })

  it('labels what was labelled offline', async () => {
    await goOffline()
    await outbox.label(account, [{ threadId: 't3', ids: [] }, { threadId: 't4', ids: [] }], { add: ['Travel'], remove: [] })
    expect(outbox.list().waiting.at(-1).what).toBe('Label 2 conversations Travel')
    mail.reconnect.mockResolvedValue()
    await expect(outbox.flush(account.id)).resolves.toBe(2)
    expect(mail.label).toHaveBeenCalledWith(account, [{ threadId: 't3', ids: [] }, { threadId: 't4', ids: [] }], expect.objectContaining({ add: ['Travel'], remove: [] }))
  })

  it('finds by Message-ID what a host without UIDPLUS moved', async () => {
    await goOffline()
    await outbox.move(account, 'INBOX', [{ uid: 1, messageId: '<m1@example.com>' }], { role: 'archive' })
    mail.reconnect.mockResolvedValue()
    mail.move.mockResolvedValue(moved(1, undefined))
    mail.uidFor.mockResolvedValue(77)
    await outbox.flush(account.id)
    expect(mail.uidFor).toHaveBeenCalledWith(account, 'Archive', '<m1@example.com>')
    expect(inFolder('Archive').map((m) => m.uid)).toEqual([77])
  })

  it('undoes a move that went since by its new UIDs', async () => {
    await goOffline()
    const undo = await outbox.move(account, 'INBOX', [{ uid: 1, messageId: '<m1@example.com>' }], { role: 'archive' })
    mail.reconnect.mockResolvedValue()
    mail.move.mockResolvedValue(moved(1, 41))
    await outbox.flush(account.id)
    mail.restore.mockResolvedValue([{ was: 1, uid: 90 }])
    expect(await outbox.restore(account, undo)).toEqual([{ was: 1, uid: 90 }])
    expect(mail.restore).toHaveBeenCalledWith(account, { ...undo, messages: [{ was: 1, uid: 41, messageId: '<m1@example.com>' }] })
  })

  it('drops what the server refuses and tells of it, and does the rest', async () => {
    await goOffline()
    await outbox.move(account, 'INBOX', [{ uid: 2, messageId: '<m2@example.com>' }], { role: 'archive' })
    mail.reconnect.mockResolvedValue()
    mail.setFlag.mockRejectedValueOnce(new Error('Message is gone'))
    mail.move.mockResolvedValue(moved(2, 50))
    await expect(outbox.flush(account.id)).resolves.toBe(1)
    expect(outbox.list().waiting).toEqual([])
    expect(notices().at(-1)).toBe('me@example.com is back, but would not do all you did offline: Mark “Lunch on Friday” read (Message is gone).')
  })

  it('keeps what the server only could not do just now, to try again, rather than drop it', async () => {
    await goOffline()
    await outbox.flag(account, 'INBOX', [2], '\\Seen', true)
    mail.reconnect.mockResolvedValue()
    const busy = Object.assign(new Error('Command failed'), { responseText: '[ALERT] Too many simultaneous connections. (Failure)' })
    mail.setFlag.mockRejectedValueOnce(busy)
    await expect(outbox.flush(account.id)).rejects.toThrow('Command failed')
    expect(outbox.list().waiting.map((w) => w.what)).toEqual(['Mark “Lunch on Friday” read', 'Mark “Invoice” read'])
    expect(notices().at(-1)).not.toMatch(/would not do/)
    // Asked again, it goes through; one the server keeps refusing is dropped after a while all the same.
    await expect(outbox.flush(account.id)).resolves.toBe(2)
    expect(outbox.list().waiting).toEqual([])
    await goOffline()
    mail.reconnect.mockResolvedValue()
    mail.setFlag.mockRejectedValue(busy)
    for (let i = 0; i < 30 && outbox.waits(account.id); i++) await outbox.flush(account.id).catch(() => {})
    expect(outbox.waits(account.id)).toBe(false)
    expect(notices().at(-1)).toMatch(/would not do all you did offline/)
    mail.setFlag.mockReset()
  })

  it('stops where the connection fails again, to go on next time', async () => {
    await goOffline()
    await outbox.flag(account, 'INBOX', [2], '\\Seen', true)
    mail.reconnect.mockResolvedValue()
    mail.setFlag.mockResolvedValueOnce().mockRejectedValueOnce(offline())
    await expect(outbox.flush(account.id)).rejects.toThrow('ENOTFOUND')
    expect(outbox.list().waiting.map((w) => w.what)).toEqual(['Mark “Invoice” read'])
    expect(reach.isDown(account.id)).toBe(true)
  })

  it('waits while the server still cannot be reached', async () => {
    await goOffline()
    await expect(outbox.flush(account.id)).rejects.toThrow('ENOTFOUND')
    expect(outbox.list().waiting).toHaveLength(1)
  })

  it('goes on by itself once the account is back', async () => {
    await goOffline()
    mail.reconnect.mockResolvedValue()
    reach.cameBack(account.id)
    await vi.waitFor(() => expect(outbox.list().waiting).toEqual([]))
    expect(mail.setFlag).toHaveBeenCalledTimes(2)
  })

  it('drops what waited for an account that is no longer among the accounts', async () => {
    await goOffline()
    removeAccount(account.id)
    await expect(outbox.flush(account.id)).resolves.toBe(0)
    expect(outbox.list().waiting).toEqual([])
  })

  it('keeps what waits while the accounts cannot be read', async () => {
    await goOffline()
    // A folder where the file should be: reading it fails, and not because there are no accounts.
    rmSync(join(userData, 'accounts.json'))
    mkdirSync(join(userData, 'accounts.json'))
    await expect(outbox.flush(account.id)).rejects.toThrow()
    rmSync(join(userData, 'accounts.json'), { recursive: true })
    writeFileSync(join(userData, 'accounts.json'), JSON.stringify([account]))
    expect(outbox.list().waiting).toHaveLength(1)
  })

  it('refuses what names messages by UID in a folder whose UIDVALIDITY changed since, and does the rest', async () => {
    cache.saveFolder(account.id, 'INBOX', { uidvalidity: '100' })
    cache.saveFolder(account.id, 'Archive', { uidvalidity: '7' })
    cache.put(account.id, 'Archive', [record(30, 'Receipt')])
    await goOffline()
    await outbox.move(account, 'INBOX', [{ uid: 2, messageId: '<m2@example.com>' }], { role: 'trash' })
    await outbox.flag(account, 'Archive', [30], '\\Flagged', true)
    const status = vi.fn(async (path) => ({ uidValidity: path === 'INBOX' ? 200n : 7n }))
    const logout = vi.fn(async () => {})
    mail.connection.mockResolvedValue({ status, logout })
    mail.reconnect.mockResolvedValue()
    await expect(outbox.flush(account.id)).resolves.toBe(1)
    expect(mail.setFlag).toHaveBeenCalledTimes(2)
    expect(mail.setFlag).toHaveBeenLastCalledWith(account, 'Archive', [30], '\\Flagged', true)
    expect(mail.move).not.toHaveBeenCalled()
    expect(mail.connection).toHaveBeenCalledTimes(1)
    expect(logout).toHaveBeenCalled()
    expect(outbox.list().waiting).toEqual([])
    expect(notices().at(-1)).toMatch(/would not do all you did offline: Mark “Lunch on Friday” read \(“INBOX” was made anew on the server since, .*\); Delete “Invoice” \(“INBOX” was made anew/)
  })

  it('drops what waited for an account that was removed', async () => {
    await goOffline()
    outbox.forget(account.id)
    expect(outbox.list().waiting).toEqual([])
  })
})

describe('folders while it cannot be reached', () => {
  const folder = (path, role = null) => ({ path, name: path.split('/').at(-1), role, parent: path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : null })
  const paths = () => keptFolders(account).map((f) => f.path)

  beforeEach(() => {
    keepFolders(account, [folder('INBOX', 'inbox'), folder('Archive', 'archive'), folder('Clients'), folder('Clients/Acme')])
    mail.folderTree.mockImplementation(async () => ({ list: keptFolders(account), delimiter: '/' }))
    cache.put(account.id, 'Clients/Acme', [record(3, 'Acme quote')])
  })

  it('names a folder with a dot in its name whole, where the server separates folders by a slash', async () => {
    await goOffline()
    await outbox.makeFolder(account, 'Offer v1.2', 'Clients')
    expect(outbox.list().waiting.map((w) => w.what)).toContain('Make the folder “Offer v1.2”')
  })

  it('makes, renames and deletes folders in the list and the copy, and on the server once it answers, in order', async () => {
    await goOffline()
    expect(await outbox.makeFolder(account, 'Projects')).toBe('Projects')
    expect(await outbox.renameFolder(account, 'Clients', { name: 'Customers' })).toEqual({
      path: 'Customers',
      moved: [
        { from: 'Clients', to: 'Customers' },
        { from: 'Clients/Acme', to: 'Customers/Acme' },
      ],
    })
    expect(await outbox.deleteFolder(account, 'Projects')).toEqual(['Projects'])
    expect(paths()).toEqual(['INBOX', 'Archive', 'Customers', 'Customers/Acme'])
    expect(keptFolders(account).find((f) => f.path === 'Customers/Acme')).toMatchObject({ name: 'Acme', parent: 'Customers' })
    expect(inFolder('Customers/Acme').map((m) => m.subject)).toEqual(['Acme quote'])
    expect(inFolder('Clients/Acme')).toEqual([])
    // What may not be done offline either is refused at once.
    await expect(outbox.renameFolder(account, 'Archive', { name: 'Old' })).rejects.toThrow('stays as it is')
    await expect(outbox.makeFolder(account, 'Customers')).rejects.toThrow('already')
    expect(outbox.list().waiting.map((w) => w.what)).toEqual([
      'Mark “Lunch on Friday” read',
      'Make the folder “Projects”',
      'Rename “Clients” to “Customers”',
      'Delete the folder “Projects”',
    ])
    expect(mail.makeFolder).not.toHaveBeenCalled()
    mail.reconnect.mockResolvedValue()
    await expect(outbox.flush(account.id)).resolves.toBe(4)
    expect(mail.makeFolderOnServer).toHaveBeenCalledWith(account, 'Projects')
    expect(mail.renameFolderOnServer).toHaveBeenCalledWith(account, 'Clients', 'Customers')
    expect(mail.deleteFoldersOnServer).toHaveBeenCalledWith(account, ['Projects'])
    const order = [mail.makeFolderOnServer, mail.renameFolderOnServer, mail.deleteFoldersOnServer].map((f) => f.mock.invocationCallOrder[0])
    expect(order).toEqual(order.toSorted((a, b) => a - b))
    // What names folders by path follows, filters on the server too.
    expect(events).toContainEqual({ type: 'folders', accountId: account.id, moved: [{ from: 'Clients', to: 'Customers' }, { from: 'Clients/Acme', to: 'Customers/Acme' }] })
    expect(events).toContainEqual({ type: 'folders', accountId: account.id, moved: [{ from: 'Projects', to: null }] })
  })

  it('refuses what waits on a folder whose making or renaming the server refused, rather than act on another of that name', async () => {
    await goOffline()
    await outbox.renameFolder(account, 'Clients', { name: 'Customers' })
    await outbox.move(account, 'INBOX', [{ uid: 2, messageId: '<m2@example.com>' }], { path: 'Customers' })
    await outbox.flag(account, 'Customers/Acme', [3], '\\Flagged', true)
    await outbox.makeFolder(account, 'Projects')
    await outbox.makeFolder(account, 'Plans', 'Projects')
    await outbox.move(account, 'INBOX', [{ uid: 1, messageId: '<m1@example.com>' }], { path: 'Archive' })
    await outbox.deleteFolder(account, 'Customers')
    mail.reconnect.mockResolvedValue()
    mail.renameFolderOnServer.mockRejectedValueOnce(new Error('Mailbox already exists'))
    mail.makeFolderOnServer.mockRejectedValueOnce(new Error('Not allowed'))
    mail.move.mockResolvedValue(moved(1, 60))
    await expect(outbox.flush(account.id)).resolves.toBe(2)
    expect(mail.move).toHaveBeenCalledTimes(1)
    expect(mail.move).toHaveBeenCalledWith(account, 'INBOX', [{ uid: 1, messageId: '<m1@example.com>' }], { path: 'Archive' })
    expect(mail.setFlag).toHaveBeenCalledTimes(2)
    expect(mail.makeFolderOnServer).toHaveBeenCalledTimes(1)
    expect(mail.deleteFoldersOnServer).not.toHaveBeenCalled()
    expect(outbox.list().waiting).toEqual([])
    expect(notices().at(-1)).toContain('Move “Invoice” to Customers (the server did not make the folder “Customers”)')
    expect(notices().at(-1)).toContain('Make the folder “Plans” (the server did not make the folder “Projects”)')
  })

  it('calls off a folder made, renamed or deleted, and the list is as it was', async () => {
    await goOffline()
    await outbox.makeFolder(account, 'Projects', 'Clients')
    await outbox.renameFolder(account, 'Clients/Acme', { parent: null })
    await outbox.deleteFolder(account, 'Clients')
    expect(paths()).toEqual(['INBOX', 'Archive', 'Acme'])
    expect(inFolder('Acme').map((m) => m.subject)).toEqual(['Acme quote'])
    const [, made, renamed, deleted] = outbox.list().waiting
    outbox.cancel(deleted.id)
    outbox.cancel(renamed.id)
    outbox.cancel(made.id)
    expect(paths().toSorted()).toEqual(['Archive', 'Clients', 'Clients/Acme', 'INBOX'])
    expect(inFolder('Clients/Acme').map((m) => m.subject)).toEqual(['Acme quote'])
  })

  it('makes the Snoozed folder, the first time something is snoozed offline', async () => {
    await goOffline()
    expect(await outbox.snoozeFolder(account)).toBe('Snoozed')
    expect(keptFolders(account).find((f) => f.path === 'Snoozed')).toMatchObject({ role: 'snoozed', parent: null })
    expect(outbox.list().waiting.at(-1).what).toBe('Make the folder “Snoozed”')
    mail.folderFor.mockResolvedValueOnce('Snoozed')
    expect(await outbox.snoozeFolder(account)).toBe('Snoozed')
    expect(outbox.list().waiting).toHaveLength(2)
  })

  it('does it at once while the server answers', async () => {
    mail.makeFolder.mockResolvedValue('Projects')
    mail.deleteFolder.mockResolvedValue(['Projects'])
    expect(await outbox.makeFolder(account, 'Projects')).toBe('Projects')
    expect(await outbox.deleteFolder(account, 'Projects')).toEqual(['Projects'])
    expect(outbox.list().waiting).toEqual([])
  })
})

describe('reach', () => {
  it('tells a server that cannot be reached from one that refuses', () => {
    expect(reach.unreachable(offline())).toBe(true)
    expect(reach.unreachable(Object.assign(new Error(''), { errors: [{ code: 'ECONNREFUSED' }, { code: 'ETIMEDOUT' }] }))).toBe(true)
    expect(reach.unreachable(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }))).toBe(true)
    expect(reach.unreachable(Object.assign(new Error('Connection not available'), { code: 'NoConnection' }))).toBe(true)
    expect(reach.unreachable(Object.assign(new Error('Invalid credentials'), { authenticationFailed: true }))).toBe(false)
    expect(reach.unreachable(new Error('NO [READ-ONLY]'))).toBe(false)
  })

  it('tells a server that is busy just now from one that refuses', () => {
    const said = (responseText) => Object.assign(new Error('Command failed'), { responseText })
    expect(reach.passing(said('[ALERT] Too many simultaneous connections. (Failure)'))).toBe(true)
    expect(reach.passing(said('[UNAVAILABLE] Temporary System Problem'))).toBe(true)
    expect(reach.passing(said('Please try again later'))).toBe(true)
    expect(reach.passing(Object.assign(new Error('x'), { serverResponseCode: 'INUSE' }))).toBe(true)
    expect(reach.passing(said('[READ-ONLY] Mailbox is read-only'))).toBe(false)
    expect(reach.passing(new Error('Message is gone'))).toBe(false)
    expect(reach.passing(offline())).toBe(false)
  })
})
