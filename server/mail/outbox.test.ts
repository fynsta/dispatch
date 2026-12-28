import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData, userData } from '../../test/platform.ts'
import { standIn } from '../../test/stand-in.ts'
import * as v from 'valibot'
import { Folders, Moved } from '../api/mail.ts'
import { jobs } from './schedule.ts'
import { removeAccount, saveAccount } from '../accounts/accounts.ts'
import * as cache from './cache.ts'
import { database } from './cacheDb.ts'
import * as changes from './changes.ts'
import * as connections from './connections.ts'
import * as drafts from './drafts.ts'
import * as finding from './finding.ts'
import * as folders from './folders.ts'
import * as folderEdits from './folderedits.ts'
import * as imap from './imap.ts'
import * as junkReport from './junkreport.ts'
import * as folderPaths from './folderpaths.ts'
import * as messages from './messages.ts'

vi.mock('./folders.ts', { spy: true })
vi.mock('./folderedits.ts', { spy: true })
vi.mock('./changes.ts', { spy: true })
vi.mock('./drafts.ts', { spy: true })
vi.mock('./finding.ts', { spy: true })
vi.mock('./messages.ts', { spy: true })
vi.mock('./connections.ts', { spy: true })
vi.mock('./imap.ts', { spy: true })
vi.mock('./folderpaths.ts', { spy: true })
vi.mock('./junkreport.ts', { spy: true })
import * as mute from './mute.ts'
import * as outbox from './outbox.ts'
import * as reach from '../net/reach.ts'
import * as schedule from './schedule.ts'
import * as scheduler from '../scheduler.ts'
import { keepFolders, keptFolders } from './folders.ts'
import * as cachePages from './cachePages.ts'

let account
let events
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
const inFolder = (path) => cachePages.page(account.id, path, 0, 50).map((m) => ({ uid: m.uid, subject: m.subject, seen: m.seen }))
const notices = () => events.filter((e) => e.type === 'notice').map((e) => e.text)
const moved = (was, uid) => ({ accountId: account.id, from: 'Archive', to: 'INBOX', messages: [{ was, uid, messageId: `<m${was}@example.com>` }] })

async function goOffline(who = account) {
  vi.mocked(connections.reconnect).mockRejectedValueOnce(offline())
  await outbox.flag(who, 'INBOX', [1], '\\Seen', true)
  await vi.waitFor(() => expect(reach.isDown(who.id)).toBe(true))
}

const done = () => outbox.flush(account.id)

let copy
beforeEach(() => {
  vi.clearAllMocks()
  resetData()
  reach.reset()
  copy = mkdtempSync(join(tmpdir(), 'dispatch-outbox-'))
  cache.open(copy)
  account = saveAccount({ kind: 'password', name: 'Me', email: 'me@example.com', username: '', imap: {}, smtp: {} })
  cache.put(account.id, 'INBOX', [record(1, 'Lunch on Friday'), record(2, 'Invoice')])
  const roles = { archive: 'Archive', trash: 'Trash', all: null }
  standIn(folders, {
    folderFor: async (a, role) => roles[role],
    isShared: async () => false,
    destinationFor: async (account, path, role) => (await folders.folderFor(account, role)) ?? (role === 'archive' ? await folders.folderFor(account, 'all') : undefined),
    listFolders: async () => undefined,
    knownFolders: async () => new Folders([]),
    roleOf: async (a, path) => (path === 'INBOX' ? 'inbox' : null),
  })
  standIn(folderEdits, {
    folderTree: async () => undefined,
    makeFolderOnServer: async () => undefined,
    renameFolderOnServer: async () => undefined,
    deleteFoldersOnServer: async () => undefined,
  })
  standIn(changes, { setFlag: async () => undefined, move: async () => undefined, restore: async () => undefined, label: async () => undefined, uidFor: async () => undefined, deleteForGood: async () => undefined })
  standIn(drafts, { discardDraft: async () => undefined })
  standIn(messages, { original: async () => undefined })
  standIn(finding, { inList: async () => [] })
  standIn(imap, { connection: async () => undefined })
  standIn(folderPaths, { setFolderColor: async () => undefined })
  standIn(junkReport, { reportMoved: async () => undefined })
  standIn(connections, { reconnect: async () => { throw offline() } })
  events = []
  outbox.start((event) => events.push(event))
})

afterEach(() => (scheduler.stopAll(), cache.close()))

describe('what waits, kept with the copy', () => {
  const full = (table, on = 'INSERT') => database().exec(`CREATE TEMP TRIGGER full BEFORE ${on} ON ${table} BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END`)
  const unchanged = [{ uid: 2, subject: 'Invoice', seen: false }, { uid: 1, subject: 'Lunch on Friday', seen: false }]

  it('changes the copy only along with keeping what the server is to do', async () => {
    full('waiting')
    await expect(outbox.flag(account, 'INBOX', [1], '\\Seen', true)).rejects.toThrow('disk is full')
    await expect(outbox.move(account, 'INBOX', [{ uid: 2, messageId: '<m2@example.com>' }], { role: 'archive' })).rejects.toThrow('disk is full')
    expect(() => outbox.empty(account, 'INBOX')).toThrow('disk is full')
    expect(inFolder('INBOX')).toEqual(unchanged)
    expect(inFolder('Archive')).toEqual([])
    expect(outbox.list().waiting).toEqual([])
    expect(events).toEqual([])
  })

  it('keeps nothing when the copy could not be changed', async () => {
    full('messages', 'UPDATE')
    await expect(outbox.flag(account, 'INBOX', [1], '\\Seen', true)).rejects.toThrow('disk is full')
    expect(outbox.list().waiting).toEqual([])
  })

  it('calls off what waits only along with putting the copy back', async () => {
    await outbox.flag(account, 'INBOX', [1], '\\Seen', true)
    const [{ id }] = outbox.list().waiting
    full('messages', 'UPDATE')
    expect(() => outbox.cancel(id)).toThrow('disk is full')
    expect(outbox.list().waiting.map((w) => w.id)).toEqual([id])
    expect(inFolder('INBOX')[1]).toEqual({ uid: 1, subject: 'Lunch on Friday', seen: true })
  })

  it('still has what waits once Dispatch starts again', async () => {
    await outbox.flag(account, 'INBOX', [1], '\\Seen', true)
    cache.close()
    cache.open(copy)
    expect(outbox.list().waiting.map((w) => w.what)).toEqual(['Mark “Lunch on Friday” read'])
  })

  it('tries nothing again while the copy is closed', () => {
    scheduler.stopAll()
    vi.useFakeTimers()
    try {
      outbox.start(() => {})
      cache.close()
      expect(() => vi.advanceTimersByTime(30_000)).not.toThrow()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('while the server answers', () => {
  beforeEach(() => vi.mocked(connections.reconnect).mockResolvedValue())

  it('answers at once and has the server do it behind', async () => {
    let finish
    vi.mocked(changes.setFlag).mockReturnValue(new Promise((resolve) => (finish = resolve)))
    vi.mocked(changes.move).mockResolvedValue(moved(2, 20))
    await outbox.flag(account, 'INBOX', [1], '\\Seen', true)
    const undo = await outbox.move(account, 'INBOX', [{ uid: 2, messageId: '<m2@example.com>' }], { role: 'archive' })
    expect(inFolder('INBOX')).toEqual([{ uid: 1, subject: 'Lunch on Friday', seen: true }])
    expect(inFolder('Archive')).toEqual([{ uid: undo.messages[0].uid, subject: 'Invoice', seen: false }])
    expect(events.filter((e) => e.type === 'mail')).toEqual([
      { type: 'mail', accountId: account.id },
      { type: 'mail', accountId: account.id },
    ])
    finish()
    await done()
    expect(changes.setFlag).toHaveBeenCalledWith(account, 'INBOX', [1], '\\Seen', true)
    expect(changes.move).toHaveBeenCalledWith(account, 'INBOX', [{ uid: 2, messageId: '<m2@example.com>' }], { path: 'Archive' })
    expect(inFolder('Archive').map((m) => m.uid)).toEqual([20])
    expect(outbox.list()).toEqual({ offline: [], cutOff: false, waiting: [] })
    expect(notices()).toEqual([])
  })

  it('reports a move into Junk and its undoing once the server did each', async () => {
    standIn(folders, { folderFor: async (a, role) => ({ spam: 'Junk', trash: 'Trash' })[role] })
    vi.mocked(changes.move).mockResolvedValue({ accountId: account.id, from: 'Junk', to: 'INBOX', messages: [{ was: 2, uid: 20, messageId: '<m2@example.com>' }] })
    vi.mocked(changes.restore).mockResolvedValue([{ was: 2, uid: 30 }])
    const undo = await outbox.move(account, 'INBOX', [{ uid: 2, messageId: '<m2@example.com>' }], { role: 'spam' })
    await done()
    expect(junkReport.reportMoved).toHaveBeenCalledWith(account, 'INBOX', 'Junk', ['<m2@example.com>'])
    await outbox.restore(account, undo)
    await done()
    expect(junkReport.reportMoved).toHaveBeenLastCalledWith(account, 'Junk', 'INBOX', ['<m2@example.com>'])
  })

  it('undoes a move the server is doing once it is done', async () => {
    let finish
    vi.mocked(changes.move).mockReturnValue(new Promise((resolve) => (finish = resolve)))
    vi.mocked(changes.restore).mockResolvedValue([{ was: 2, uid: 30 }])
    const undo = await outbox.move(account, 'INBOX', [{ uid: 2, messageId: '<m2@example.com>' }], { role: 'archive' })
    await vi.waitFor(() => expect(changes.move).toHaveBeenCalled())
    const back = outbox.restore(account, undo)
    finish(moved(2, 20))
    expect(await back).toEqual([{ was: 2, uid: expect.any(Number) }])
    await done()
    expect(changes.restore).toHaveBeenCalledWith(account, { from: 'Archive', to: 'INBOX', messages: [{ was: 2, uid: 20, messageId: '<m2@example.com>' }] })
    expect(inFolder('INBOX').map((m) => m.uid).sort()).toEqual([1, 30])
  })

  it('is done with a move even when finding where the message went fails', async () => {
    vi.mocked(changes.move).mockResolvedValue(moved(2, undefined))
    vi.mocked(changes.uidFor).mockRejectedValueOnce(offline())
    await outbox.move(account, 'INBOX', [{ uid: 2, messageId: '<m2@example.com>' }], { role: 'archive' })
    await done()
    expect(outbox.list()).toEqual({ offline: [], cutOff: false, waiting: [] })
    expect(notices()).toEqual([])
    expect(inFolder('Archive')).toEqual([])
    await done()
    expect(changes.move).toHaveBeenCalledTimes(1)
  })

  it('marks a message answered in every folder it is in, though one refuses', async () => {
    cache.put(account.id, 'Archive', [record(7, 'Lunch on Friday', { messageId: '<m1@example.com>' })])
    vi.mocked(changes.setFlag).mockRejectedValueOnce(new Error('NO [READ-ONLY]'))
    await outbox.markOriginal(account, '<m1@example.com>')
    await done()
    expect(vi.mocked(changes.setFlag).mock.calls.map((c) => c.slice(1)).sort()).toEqual([
      ['Archive', [7], '\\Answered', true],
      ['INBOX', [1], '\\Answered', true],
    ])
    await outbox.markOriginal(account, '<nowhere@example.com>')
    await done()
    expect(changes.setFlag).toHaveBeenCalledTimes(2)
    await outbox.markOriginal(account, '<m2@example.com>', '$Forwarded')
    await done()
    expect(changes.setFlag).toHaveBeenLastCalledWith(account, 'INBOX', [2], '$Forwarded', true)
  })

  it('puts back what the server refuses and says so once', async () => {
    vi.mocked(changes.setFlag).mockRejectedValueOnce(new Error('NO [READ-ONLY]'))
    await outbox.flag(account, 'INBOX', [1], '\\Seen', true)
    expect(inFolder('INBOX').find((m) => m.uid === 1).seen).toBe(true)
    await done()
    expect(inFolder('INBOX').find((m) => m.uid === 1).seen).toBe(false)
    expect(outbox.list().waiting).toEqual([])
    expect(reach.isDown(account.id)).toBe(false)
    expect(events).toContainEqual({ type: 'refused', accountId: account.id, folders: ['INBOX'], relist: false })
    expect(notices()).toEqual(['me@example.com refused: Mark “Lunch on Friday” read (NO [READ-ONLY]).'])
  })

  it('clears Trash in the copy at once and at the server in order', async () => {
    cache.put(account.id, 'Trash', [record(8, 'Old'), record(9, 'Older')])
    let answer
    vi.mocked(changes.setFlag).mockReturnValue(new Promise((resolve) => (answer = resolve)))
    await outbox.flag(account, 'Trash', [8], '\\Seen', true)
    expect(outbox.empty(account, 'Trash')).toBe(2)
    expect(inFolder('Trash')).toEqual([])
    expect(changes.deleteForGood).not.toHaveBeenCalled()
    answer()
    await done()
    expect(changes.deleteForGood).toHaveBeenCalledWith(account, 'Trash', [9, 8])
    expect(vi.mocked(changes.setFlag).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(changes.deleteForGood).mock.invocationCallOrder[0])
  })

  it('clears from Trash what was still on its way there', async () => {
    let answer
    vi.mocked(changes.move).mockReturnValue(new Promise((resolve) => (answer = resolve)))
    await outbox.move(account, 'INBOX', [{ uid: 2, messageId: '<m2@example.com>' }], { role: 'trash' })
    expect(outbox.empty(account, 'Trash')).toBe(1)
    answer({ ...moved(2, 60), from: 'Trash' })
    await done()
    expect(changes.deleteForGood).toHaveBeenCalledWith(account, 'Trash', [60])
  })

  it('wakes a snoozed message by its Message-ID, not a UID from weeks ago', async () => {
    vi.mocked(changes.restore).mockResolvedValue([{ was: 1, uid: 30 }])
    const snoozed = { accountId: account.id, from: 'Snoozed', to: 'INBOX', messages: [{ was: 1, uid: 3, messageId: '<m1@example.com>' }] }
    await outbox.restore(account, snoozed, { wake: true })
    expect(changes.restore).toHaveBeenCalledWith(account, { ...snoozed, messages: [{ was: 1, uid: null, messageId: '<m1@example.com>' }] })
  })

  it('reads a draft from the copy, not the server, for Undo', async () => {
    cache.put(account.id, 'Drafts', [record(4, 'Unfinished', { draft: true })])
    const heard = vi.fn()
    const stop = outbox.onDiscarded(heard)
    vi.mocked(messages.original).mockResolvedValue(Buffer.from('Subject: Unfinished\r\n\r\n'))
    const id = await outbox.discard(account, { folder: 'Drafts', uid: 4 }, { read: true })
    expect(inFolder('Drafts')).toEqual([])
    await done()
    expect(heard).toHaveBeenCalledWith(id, Buffer.from('Subject: Unfinished\r\n\r\n'))
    expect(vi.mocked(messages.original).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(drafts.discardDraft).mock.invocationCallOrder[0])
    stop()
  })

  it('shows a Gmail label’s color while it waits', async () => {
    vi.mocked(folderPaths.setFolderColor).mockRejectedValueOnce(new Error('Label not found'))
    outbox.color(account, 'Work', '#fb4c2f')
    expect(outbox.colors(account.id)).toEqual({ Work: '#fb4c2f' })
    expect(events).toContainEqual({ type: 'folders', accountId: account.id })
    await done()
    expect(outbox.colors(account.id)).toEqual({})
    expect(notices()).toEqual(['me@example.com refused: Color the label “Work” (Label not found).'])
  })

  it('says the account can’t be reached once it finds it so', async () => {
    vi.mocked(connections.reconnect).mockRejectedValueOnce(offline())
    await outbox.flag(account, 'INBOX', [1], '\\Seen', true)
    await vi.waitFor(() => expect(reach.isDown(account.id)).toBe(true))
    expect(notices()).toEqual(['me@example.com is offline. Your changes wait until it’s back.'])
    await done()
    expect(changes.setFlag).toHaveBeenCalledWith(account, 'INBOX', [1], '\\Seen', true)
    expect(notices().at(-1)).toBe('me@example.com is back.')
  })
})

describe('while it cannot be reached', () => {
  it('says once that the account is offline', async () => {
    await goOffline()
    await outbox.flag(account, 'INBOX', [2], '\\Flagged', true)
    expect(inFolder('INBOX').find((m) => m.uid === 1).seen).toBe(true)
    expect(outbox.list()).toEqual({
      offline: [account.id],
      cutOff: false,
      waiting: [
        { id: expect.any(String), accountId: account.id, place: account.email, what: 'Mark “Lunch on Friday” read' },
        { id: expect.any(String), accountId: account.id, place: account.email, what: 'Star “Invoice”' },
      ],
    })
    expect(changes.setFlag).not.toHaveBeenCalled()
    expect(notices()).toEqual(['me@example.com is offline. Your changes wait until it’s back.'])
  })

  it('moves messages in the copy under stand-in UIDs', async () => {
    await goOffline()
    const undo = await outbox.move(account, 'INBOX', [{ uid: 1, messageId: '<m1@example.com>' }], { role: 'archive' })
    const [archived] = inFolder('Archive')
    expect(inFolder('INBOX').map((m) => m.subject)).toEqual(['Invoice'])
    expect(archived).toMatchObject({ subject: 'Lunch on Friday' })
    expect(archived.uid).toBeLessThan(0)
    expect(undo).toEqual({ ...moved(1, archived.uid), queued: expect.any(String) })
    expect(outbox.list().waiting.map((w) => w.what)).toEqual(['Mark “Lunch on Friday” read', 'Archive “Lunch on Friday”'])
  })

  it('undoes a waiting move by calling it off, without the server', async () => {
    await goOffline()
    const undo = v.parse(Moved, await outbox.move(account, 'INBOX', [{ uid: 1, messageId: '<m1@example.com>' }], { role: 'archive' }))
    expect(await outbox.restore(account, undo)).toEqual([{ was: 1, uid: 1 }])
    expect(inFolder('INBOX').map((m) => m.uid).sort()).toEqual([1, 2])
    expect(inFolder('Archive')).toEqual([])
    expect(outbox.list().waiting.map((w) => w.what)).toEqual(['Mark “Lunch on Friday” read'])
    expect(changes.restore).not.toHaveBeenCalled()
  })

  it('marks Gmail mail done from a label without taking the label’s copy out', async () => {
    const gmail = saveAccount({ kind: 'google', name: 'Me', email: 'me@gmail.com' })
    cache.put(gmail.id, 'INBOX', [record(1, 'Lunch on Friday')])
    cache.put(gmail.id, 'Work', [record(9, 'Lunch on Friday', { messageId: '<m1@example.com>' })])
    cache.put(gmail.id, 'All Mail', [record(500, 'Lunch on Friday', { messageId: '<m1@example.com>' })])
    standIn(folders, { folderFor: async (a, role) => (role === 'all' ? 'All Mail' : null) })
    const undo = await outbox.move(gmail, 'Work', [{ uid: 9, messageId: '<m1@example.com>' }], { role: 'archive' })
    const inGmail = (path) => cachePages.page(gmail.id, path, 0, 50).map((m) => m.uid)
    expect([inGmail('INBOX'), inGmail('Work'), inGmail('All Mail')]).toEqual([[], [9], [500]])
    expect(undo).toMatchObject({ from: 'All Mail', to: 'INBOX', messages: [{ was: 1, uid: 500 }] })
    expect(outbox.list().waiting.at(-1)).toMatchObject({ accountId: gmail.id, what: 'Archive “Lunch on Friday”' })
    await outbox.restore(gmail, undo)
    expect(inGmail('INBOX')).toEqual([1])
    removeAccount(gmail.id)
  })

  it('marks nothing done on Gmail from a label of mail not in the inbox', async () => {
    const gmail = saveAccount({ kind: 'google', name: 'Me', email: 'me@gmail.com' })
    cache.put(gmail.id, 'Work', [record(9, 'Lunch on Friday', { messageId: '<m1@example.com>' })])
    standIn(folders, { folderFor: async (a, role) => (role === 'all' ? 'All Mail' : null) })
    expect(await outbox.move(gmail, 'Work', [{ uid: 9, messageId: '<m1@example.com>' }], { role: 'archive' })).toBeNull()
    expect(outbox.list().waiting.filter((w) => w.accountId === gmail.id)).toEqual([])
    removeAccount(gmail.id)
  })

  it('uses the UID a folder’s copy already has for the message', async () => {
    cache.put(account.id, 'All Mail', [record(500, 'Lunch on Friday', { messageId: '<m1@example.com>' })])
    standIn(folders, { folderFor: async (a, role) => (role === 'all' ? 'All Mail' : null) })
    await goOffline()
    const undo = await outbox.move(account, 'INBOX', [{ uid: 1, messageId: '<m1@example.com>' }], { role: 'archive' })
    expect(inFolder('All Mail').map((m) => m.uid)).toEqual([500])
    expect(undo.messages).toEqual([{ was: 1, uid: 500, messageId: '<m1@example.com>' }])
    await outbox.restore(account, undo)
    expect(inFolder('All Mail').map((m) => m.uid)).toEqual([500])
    expect(inFolder('INBOX').map((m) => m.uid).sort()).toEqual([1, 2])
  })

  it('deletes for good what is deleted in Trash', async () => {
    cache.put(account.id, 'Trash', [record(9, 'Old news')])
    await goOffline()
    expect(await outbox.move(account, 'Trash', [{ uid: 9, messageId: '<m9@example.com>' }], { role: 'trash', forGood: true })).toBeNull()
    expect(inFolder('Trash')).toEqual([])
    expect(outbox.list().waiting.at(-1).what).toBe('Delete “Old news” for good')
  })

  it('deletes for good only when told to', async () => {
    cache.put(account.id, 'Trash', [record(9, 'Old news')])
    await expect(outbox.move(account, 'Trash', [{ uid: 9, messageId: '<m9@example.com>' }], { role: 'trash' })).rejects.toThrow('for good')
    expect(inFolder('Trash').map((m) => m.subject)).toEqual(['Old news'])
  })

  it('keeps undoing a move the server did', async () => {
    cache.put(account.id, 'Archive', [record(70, 'Done already')])
    await goOffline()
    const back = await outbox.restore(account, { accountId: account.id, from: 'Archive', to: 'INBOX', messages: [{ was: 3, uid: 70, messageId: '<m70@example.com>' }] })
    expect(back).toEqual([{ was: 3, uid: expect.any(Number) }])
    expect(back[0].uid).toBeLessThan(0)
    expect(inFolder('INBOX').map((m) => m.subject)).toContain('Done already')
    expect(inFolder('Archive')).toEqual([])
    expect(outbox.list().waiting.at(-1).what).toBe('Move “Done already” back')
  })

  it('does not call off waking a snoozed conversation offline', async () => {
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

  it('fetches Drafts again when deleting a draft is called off', async () => {
    cache.put(account.id, 'Drafts', [record(4, 'Unfinished', { draft: true })])
    await goOffline()
    await outbox.discard(account, { folder: 'Drafts', uid: 4 })
    outbox.cancel(outbox.list().waiting.at(-1).id)
    expect(events).toContainEqual({ type: 'refused', accountId: account.id, folders: ['Drafts'] })
  })

  it('fetches a Gmail label’s folder again when taking it off is called off', async () => {
    const gmail = saveAccount({ kind: 'google', name: 'Me', email: 'me@gmail.com' })
    cache.put(gmail.id, 'Work', [record(3, 'Flights', { threadId: 't3', labels: ['Work'] })])
    await goOffline(gmail)
    await outbox.label(gmail, [{ threadId: 't3', ids: [] }], { add: ['Travel'], remove: ['Work'] }, ['Flights'])
    expect(cachePages.page(gmail.id, 'Work', 0, 50)).toEqual([])
    outbox.cancel(outbox.list().waiting.at(-1).id)
    expect(events).toContainEqual({ type: 'refused', accountId: gmail.id, folders: ['Work'] })
    removeAccount(gmail.id)
  })

  it('leaves an Outlook folder named like a label taken off', async () => {
    const outlook = saveAccount({ kind: 'microsoft', name: 'Me', email: 'me@outlook.example' })
    cache.put(outlook.id, 'Work', [record(3, 'Flights', { labels: ['Work'] })])
    await goOffline(outlook)
    await outbox.label(outlook, [{ ids: ['<m3@example.com>'] }], { add: [], remove: ['Work'] }, ['Flights'])
    expect(cachePages.page(outlook.id, 'Work', 0, 50).map((m) => m.labels ?? [])).toEqual([[]])
    removeAccount(outlook.id)
  })

  it('labels a conversation in the copy, and says what waits', async () => {
    cache.put(account.id, 'INBOX', [record(3, 'Flights', { threadId: 't3', labels: ['Work'] })])
    await goOffline()
    await outbox.label(account, [{ threadId: 't3', ids: [] }], { add: ['Travel'], remove: ['Work'] }, ['Flights'])
    expect(cachePages.page(account.id, 'INBOX', 0, 50).find((m) => m.uid === 3).labels).toEqual(['Travel'])
    expect(outbox.list().waiting.at(-1).what).toBe('Label “Flights” Travel; Take Work off “Flights”')
    outbox.cancel(outbox.list().waiting.at(-1).id)
    expect(cachePages.page(account.id, 'INBOX', 0, 50).find((m) => m.uid === 3).labels).toEqual(['Work'])
  })

  it('calls off a flag by setting it back', async () => {
    await goOffline()
    outbox.cancel(outbox.list().waiting[0].id)
    expect(inFolder('INBOX').find((m) => m.uid === 1).seen).toBe(false)
    expect(outbox.list().waiting).toEqual([])
  })

  it('leaves the copy as the later flag says when an earlier one is called off', async () => {
    await goOffline()
    await outbox.flag(account, 'INBOX', [1], '\\Seen', false)
    await outbox.flag(account, 'INBOX', [1], '\\Seen', true)
    outbox.cancel(outbox.list().waiting[0].id)
    expect(inFolder('INBOX').find((m) => m.uid === 1).seen).toBe(true)
    outbox.cancel(outbox.list().waiting[1].id)
    expect(inFolder('INBOX').find((m) => m.uid === 1).seen).toBe(false)
  })

  it('takes a snooze with its move when that is called off', async () => {
    schedule.start(() => {}, { leave: () => false, send: async () => ({}) })
    standIn(folders, { folderFor: async (a, role) => ({ archive: 'Archive', snoozed: 'Snoozed' })[role] })
    await goOffline()
    const thread = { items: [{ accountId: account.id, folder: 'INBOX', uid: 2, messageId: '<m2@example.com>' }], ids: ['<m2@example.com>'], threadId: null }
    const [undo] = await schedule.snooze([thread], new Date(Date.now() + 3600_000).toISOString())
    expect(jobs().filter((j) => j.kind === 'snooze')).toHaveLength(1)
    expect(outbox.cancel(undo.queued)).not.toBeNull()
    expect(inFolder('INBOX').map((m) => m.uid)).toContain(2)
    expect(jobs().filter((j) => j.kind === 'snooze')).toEqual([])
    expect(schedule.list().snoozed).toEqual([])
  })

  it('takes a mute with its move when that is called off', async () => {
    await goOffline()
    const thread = { items: [{ accountId: account.id, folder: 'INBOX', uid: 2, messageId: '<m2@example.com>' }], ids: ['<m2@example.com>'], threadId: null, subject: 'Invoice' }
    const [undo] = await mute.mute([thread])
    expect(mute.muted()).toHaveLength(1)
    outbox.cancel(undo.queued)
    expect(mute.muted()).toEqual([])
    outbox.list().waiting.forEach((a) => outbox.cancel(a.id))
    reach.reset()
    vi.mocked(connections.reconnect).mockResolvedValue()
    vi.mocked(changes.move).mockRejectedValueOnce(new Error('NO [CANNOT] Not allowed'))
    await mute.mute([thread])
    await done()
    expect(mute.muted()).toEqual([])
    expect(notices().at(-1)).toMatch(/refused: Archive “Invoice” \(NO \[CANNOT\] Not allowed\)/)
  })

  it('mutes a mailing list’s mail from the copy without asking the server', async () => {
    await goOffline()
    cache.put(account.id, 'INBOX', [record(3, 'Digest 1', { list: 'news.example.com' }), record(4, 'Digest 2', { list: 'news.example.com' })])
    cache.saveFolder(account.id, 'INBOX', { uidvalidity: '1', complete: true })
    const thread = { items: [{ accountId: account.id, folder: 'INBOX', uid: 3, messageId: '<m3@example.com>' }], ids: ['<m3@example.com>'], threadId: null }
    const undo = await mute.muteList({ accountId: account.id, id: 'news.example.com', name: 'News' }, [thread])
    expect(finding.inList).not.toHaveBeenCalled()
    expect(undo).toHaveLength(2)
    expect(inFolder('INBOX').map((m) => m.subject)).not.toContain('Digest 2')
  })
})

describe('once the server answers again', () => {
  it('does what waited in order with the UIDs the server gives', async () => {
    await goOffline()
    const undo = await outbox.move(account, 'INBOX', [{ uid: 1, messageId: '<m1@example.com>' }], { role: 'archive' })
    await outbox.flag(account, 'Archive', [undo.messages[0].uid], '\\Flagged', true)
    vi.mocked(connections.reconnect).mockResolvedValue()
    vi.mocked(changes.move).mockResolvedValue(moved(1, 41))
    await expect(outbox.flush(account.id)).resolves.toBe(3)
    expect(changes.setFlag).toHaveBeenNthCalledWith(1, account, 'INBOX', [1], '\\Seen', true)
    expect(changes.move).toHaveBeenCalledWith(account, 'INBOX', [{ uid: 1, messageId: '<m1@example.com>' }], { path: 'Archive' })
    expect(changes.setFlag).toHaveBeenNthCalledWith(2, account, 'Archive', [41], '\\Flagged', true)
    expect(inFolder('Archive').map((m) => m.uid)).toEqual([41])
    expect(outbox.list()).toEqual({ offline: [], cutOff: false, waiting: [] })
    expect(notices().at(-1)).toBe('me@example.com is back.')
    expect(events).toContainEqual({ type: 'mail', accountId: account.id })
  })

  it('labels what was labelled offline', async () => {
    await goOffline()
    await outbox.label(account, [{ threadId: 't3', ids: [] }, { threadId: 't4', ids: [] }], { add: ['Travel'], remove: [] })
    expect(outbox.list().waiting.at(-1).what).toBe('Label 2 conversations Travel')
    vi.mocked(connections.reconnect).mockResolvedValue()
    await expect(outbox.flush(account.id)).resolves.toBe(2)
    expect(changes.label).toHaveBeenCalledWith(account, [{ threadId: 't3', ids: [] }, { threadId: 't4', ids: [] }], expect.objectContaining({ add: ['Travel'], remove: [] }))
  })

  it('finds by Message-ID what a host without UIDPLUS moved', async () => {
    await goOffline()
    await outbox.move(account, 'INBOX', [{ uid: 1, messageId: '<m1@example.com>' }], { role: 'archive' })
    vi.mocked(connections.reconnect).mockResolvedValue()
    vi.mocked(changes.move).mockResolvedValue(moved(1, undefined))
    vi.mocked(changes.uidFor).mockResolvedValue(77)
    await outbox.flush(account.id)
    expect(changes.uidFor).toHaveBeenCalledWith(account, 'Archive', '<m1@example.com>')
    expect(inFolder('Archive').map((m) => m.uid)).toEqual([77])
  })

  it('undoes a move that went since by its new UIDs', async () => {
    await goOffline()
    const undo = await outbox.move(account, 'INBOX', [{ uid: 1, messageId: '<m1@example.com>' }], { role: 'archive' })
    vi.mocked(connections.reconnect).mockResolvedValue()
    vi.mocked(changes.move).mockResolvedValue(moved(1, 41))
    await outbox.flush(account.id)
    vi.mocked(changes.restore).mockResolvedValue([{ was: 1, uid: 90 }])
    const back = await outbox.restore(account, undo)
    expect(back).toEqual([{ was: 1, uid: expect.any(Number) }])
    expect(inFolder('INBOX').map((m) => m.uid)).toContain(back[0].uid)
    await done()
    expect(changes.restore).toHaveBeenCalledWith(account, { from: 'Archive', to: 'INBOX', messages: [{ was: 1, uid: 41, messageId: '<m1@example.com>' }] })
    expect(inFolder('INBOX').map((m) => m.uid)).toContain(90)
  })

  describe('a message moved since, named by its stand-in UID', () => {
    let stand
    beforeEach(async () => {
      await goOffline()
      const undo = await outbox.move(account, 'INBOX', [{ uid: 1, messageId: '<m1@example.com>' }], { role: 'archive' })
      stand = undo.messages[0].uid
      vi.mocked(connections.reconnect).mockResolvedValue()
      vi.mocked(changes.move).mockResolvedValue(moved(1, 812))
      await outbox.flush(account.id)
      vi.clearAllMocks()
    })

    it('is flagged', async () => {
      await outbox.flag(account, 'Archive', [stand], '\\Flagged', true)
      await done()
      expect(changes.setFlag).toHaveBeenCalledWith(account, 'Archive', [812], '\\Flagged', true)
      expect(cachePages.page(account.id, 'Archive', 0, 50)).toMatchObject([{ uid: 812, starred: true }])
    })

    it('is moved on', async () => {
      const undo = await outbox.move(account, 'Archive', [{ uid: stand, messageId: '<m1@example.com>' }], { role: 'trash' })
      await done()
      expect(changes.move).toHaveBeenCalledWith(account, 'Archive', [{ uid: 812, messageId: '<m1@example.com>' }], { path: 'Trash' })
      expect(undo.messages[0].was).toBe(812)
      expect(inFolder('Archive')).toEqual([])
    })

    it('is discarded', async () => {
      await outbox.discard(account, { folder: 'Archive', uid: stand })
      await done()
      expect(drafts.discardDraft).toHaveBeenCalledWith(account, { folder: 'Archive', uid: 812 })
      expect(inFolder('Archive')).toEqual([])
    })
  })

  it('refuses to clear a Trash made anew since', async () => {
    cache.saveFolder(account.id, 'Trash', { uidvalidity: '100' })
    cache.put(account.id, 'Trash', [record(8, 'Old')])
    await goOffline()
    outbox.empty(account, 'Trash')
    vi.mocked(imap.connection).mockResolvedValue({ status: async (path) => ({ uidValidity: path === 'Trash' ? 200n : 1n }), logout: async () => {} })
    vi.mocked(connections.reconnect).mockResolvedValue()
    await outbox.flush(account.id)
    expect(changes.deleteForGood).not.toHaveBeenCalled()
    expect(notices().at(-1)).toMatch(/refused: Clear Trash \(“Trash” was made anew/)
  })

  it('wakes the snoozed message, not another given its UID since', async () => {
    cache.put(account.id, 'Snoozed', [record(3, 'Another'), record(4, 'Lunch on Friday', { messageId: '<m1@example.com>' })])
    await goOffline()
    await outbox.restore(account, { accountId: account.id, from: 'Snoozed', to: 'INBOX', messages: [{ was: 1, uid: 3, messageId: '<m1@example.com>' }] }, { wake: true })
    expect(inFolder('Snoozed').map((m) => m.subject)).toEqual(['Another'])
    vi.mocked(connections.reconnect).mockResolvedValue()
    vi.mocked(changes.restore).mockResolvedValue([{ was: 1, uid: 30 }])
    await outbox.flush(account.id)
    expect(changes.restore).toHaveBeenCalledWith(account, { from: 'Snoozed', to: 'INBOX', messages: [{ was: 1, uid: 4, messageId: '<m1@example.com>' }] })
  })

  it('drops what the server refuses and does the rest', async () => {
    await goOffline()
    await outbox.move(account, 'INBOX', [{ uid: 2, messageId: '<m2@example.com>' }], { role: 'archive' })
    vi.mocked(connections.reconnect).mockResolvedValue()
    vi.mocked(changes.setFlag).mockRejectedValueOnce(new Error('Message is gone'))
    vi.mocked(changes.move).mockResolvedValue(moved(2, 50))
    await expect(outbox.flush(account.id)).resolves.toBe(1)
    expect(outbox.list().waiting).toEqual([])
    expect(notices().at(-1)).toBe('me@example.com is back but refused: Mark “Lunch on Friday” read (Message is gone).')
  })

  it('keeps what the server could not do just now rather than drop it', async () => {
    await goOffline()
    await outbox.flag(account, 'INBOX', [2], '\\Seen', true)
    vi.mocked(connections.reconnect).mockResolvedValue()
    const busy = Object.assign(new Error('Command failed'), { responseText: '[ALERT] Too many simultaneous connections. (Failure)' })
    vi.mocked(changes.setFlag).mockRejectedValueOnce(busy)
    await expect(outbox.flush(account.id)).rejects.toThrow('Command failed')
    expect(outbox.list().waiting.map((w) => w.what)).toEqual(['Mark “Lunch on Friday” read', 'Mark “Invoice” read'])
    expect(notices().at(-1)).not.toMatch(/would not do/)
    await expect(outbox.flush(account.id)).resolves.toBe(2)
    expect(outbox.list().waiting).toEqual([])
    await goOffline()
    vi.mocked(connections.reconnect).mockResolvedValue()
    vi.mocked(changes.setFlag).mockRejectedValue(busy)
    for (let i = 0; i < 30 && outbox.waits(account.id); i++) await outbox.flush(account.id).catch(() => {})
    expect(outbox.waits(account.id)).toBe(false)
    expect(notices().at(-1)).toMatch(/is back but refused:/)
      })

  it('stops where the connection fails again, to go on next time', async () => {
    await goOffline()
    await outbox.flag(account, 'INBOX', [2], '\\Seen', true)
    vi.mocked(connections.reconnect).mockResolvedValue()
    vi.mocked(changes.setFlag).mockResolvedValueOnce().mockRejectedValueOnce(offline())
    await expect(outbox.flush(account.id)).rejects.toThrow('ENOTFOUND')
    expect(outbox.list().waiting.map((w) => w.what)).toEqual(['Mark “Invoice” read'])
    expect(reach.isDown(account.id)).toBe(true)
  })

  it('waits while the server still cannot be reached', async () => {
    await goOffline()
    await expect(outbox.flush(account.id)).rejects.toThrow('ENOTFOUND')
    expect(outbox.list().waiting).toHaveLength(1)
  })

  it('tries anew when the attempt under way began before the server was back', async () => {
    await goOffline()
    const { promise: cutOff, reject: cut } = Promise.withResolvers()
    vi.mocked(connections.reconnect).mockReturnValueOnce(cutOff)
    const underWay = outbox.flush(account.id)
    vi.mocked(connections.reconnect).mockResolvedValue()
    const asked = outbox.flush(account.id)
    cut(offline())
    await expect(underWay).rejects.toThrow('ENOTFOUND')
    await expect(asked).resolves.toBe(1)
  })

  it('goes on by itself once the account is back', async () => {
    await goOffline()
    vi.mocked(connections.reconnect).mockResolvedValue()
    reach.cameBack(account.id)
    await vi.waitFor(() => expect(outbox.list().waiting).toEqual([]))
    expect(changes.setFlag).toHaveBeenCalledTimes(1)
  })

  it('drops what waited for an account that is gone', async () => {
    await goOffline()
    removeAccount(account.id)
    await expect(outbox.flush(account.id)).resolves.toBe(0)
    expect(outbox.list().waiting).toEqual([])
  })

  it('keeps what waits while the accounts cannot be read', async () => {
    await goOffline()
    rmSync(join(userData, 'accounts.json'))
    mkdirSync(join(userData, 'accounts.json'))
    await expect(outbox.flush(account.id)).rejects.toThrow()
    rmSync(join(userData, 'accounts.json'), { recursive: true })
    writeFileSync(join(userData, 'accounts.json'), JSON.stringify([account]))
    expect(outbox.list().waiting).toHaveLength(1)
  })

  it('refuses what names UIDs in a folder whose UIDVALIDITY changed', async () => {
    cache.saveFolder(account.id, 'INBOX', { uidvalidity: '100' })
    cache.saveFolder(account.id, 'Archive', { uidvalidity: '7' })
    cache.put(account.id, 'Archive', [record(30, 'Receipt')])
    await goOffline()
    await outbox.move(account, 'INBOX', [{ uid: 2, messageId: '<m2@example.com>' }], { role: 'trash' })
    await outbox.flag(account, 'Archive', [30], '\\Flagged', true)
    const status = vi.fn(async (path) => ({ uidValidity: path === 'INBOX' ? 200n : 7n }))
    const logout = vi.fn(async () => {})
    vi.mocked(imap.connection).mockResolvedValue({ status, logout })
    vi.mocked(connections.reconnect).mockResolvedValue()
    await expect(outbox.flush(account.id)).resolves.toBe(1)
    expect(changes.setFlag).toHaveBeenCalledTimes(1)
    expect(changes.setFlag).toHaveBeenLastCalledWith(account, 'Archive', [30], '\\Flagged', true)
    expect(changes.move).not.toHaveBeenCalled()
    expect(imap.connection).toHaveBeenCalledTimes(1)
    expect(logout).toHaveBeenCalled()
    expect(outbox.list().waiting).toEqual([])
    expect(notices().at(-1)).toMatch(/is back but refused: Mark “Lunch on Friday” read \(“INBOX” was made anew on the server since, .*\); Delete “Invoice” \(“INBOX” was made anew/)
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
    vi.mocked(folderEdits.folderTree).mockImplementation(async () => ({ list: keptFolders(account), delimiter: '/' }))
    cache.put(account.id, 'Clients/Acme', [record(3, 'Acme quote')])
  })

  it('names a folder with a dot in its name whole', async () => {
    await goOffline()
    await outbox.makeFolder(account, 'Offer v1.2', 'Clients')
    expect(outbox.list().waiting.map((w) => w.what)).toContain('Make the folder “Offer v1.2”')
  })

  it('makes, renames and deletes folders in the list, the copy and on the server in order', async () => {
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
    await expect(outbox.renameFolder(account, 'Archive', { name: 'Old' })).rejects.toThrow('stays as it is')
    await expect(outbox.makeFolder(account, 'Customers')).rejects.toThrow('already')
    expect(outbox.list().waiting.map((w) => w.what)).toEqual([
      'Mark “Lunch on Friday” read',
      'Make the folder “Projects”',
      'Rename “Clients” to “Customers”',
      'Delete the folder “Projects”',
    ])
    vi.mocked(connections.reconnect).mockResolvedValue()
    await expect(outbox.flush(account.id)).resolves.toBe(4)
    expect(folderEdits.makeFolderOnServer).toHaveBeenCalledWith(account, 'Projects', null)
    expect(folderEdits.renameFolderOnServer).toHaveBeenCalledWith(account, 'Clients', 'Customers')
    expect(folderEdits.deleteFoldersOnServer).toHaveBeenCalledWith(account, ['Projects'])
    const order = [folderEdits.makeFolderOnServer, folderEdits.renameFolderOnServer, folderEdits.deleteFoldersOnServer].map((f) => vi.mocked(f).mock.invocationCallOrder[0])
    expect(order).toEqual(order.toSorted((a, b) => a - b))
    expect(events).toContainEqual({ type: 'folders', accountId: account.id, moved: [{ from: 'Clients', to: 'Customers' }, { from: 'Clients/Acme', to: 'Customers/Acme' }] })
    expect(events).toContainEqual({ type: 'folders', accountId: account.id, moved: [{ from: 'Projects', to: null }] })
  })

  it('refuses what waits on a folder whose making or renaming was refused', async () => {
    await goOffline()
    await outbox.renameFolder(account, 'Clients', { name: 'Customers' })
    await outbox.move(account, 'INBOX', [{ uid: 2, messageId: '<m2@example.com>' }], { path: 'Customers' })
    await outbox.flag(account, 'Customers/Acme', [3], '\\Flagged', true)
    await outbox.makeFolder(account, 'Projects')
    await outbox.makeFolder(account, 'Plans', 'Projects')
    await outbox.move(account, 'INBOX', [{ uid: 1, messageId: '<m1@example.com>' }], { path: 'Archive' })
    await outbox.deleteFolder(account, 'Customers')
    vi.mocked(connections.reconnect).mockResolvedValue()
    vi.mocked(folderEdits.renameFolderOnServer).mockRejectedValueOnce(new Error('Mailbox already exists'))
    vi.mocked(folderEdits.makeFolderOnServer).mockRejectedValueOnce(new Error('Not allowed'))
    vi.mocked(changes.move).mockResolvedValue(moved(1, 60))
    await expect(outbox.flush(account.id)).resolves.toBe(2)
    expect(changes.move).toHaveBeenCalledTimes(1)
    expect(changes.move).toHaveBeenCalledWith(account, 'INBOX', [{ uid: 1, messageId: '<m1@example.com>' }], { path: 'Archive' })
    expect(changes.setFlag).toHaveBeenCalledTimes(1)
    expect(folderEdits.makeFolderOnServer).toHaveBeenCalledTimes(1)
    expect(folderEdits.deleteFoldersOnServer).not.toHaveBeenCalled()
    expect(outbox.list().waiting).toEqual([])
    expect(notices().at(-1)).toContain('Move “Invoice” to Customers (the server did not make the folder “Customers”)')
    expect(notices().at(-1)).toContain('Make the folder “Plans” (the server did not make the folder “Projects”)')
  })

  it('calls off a folder change', async () => {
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

  it('makes the Snoozed folder the first time something is snoozed offline', async () => {
    await goOffline()
    expect(await outbox.snoozeFolder(account)).toBe('Snoozed')
    expect(keptFolders(account).find((f) => f.path === 'Snoozed')).toMatchObject({ role: 'snoozed', parent: null })
    expect(outbox.list().waiting.at(-1).what).toBe('Make the folder “Snoozed”')
    vi.mocked(folders.folderFor).mockResolvedValueOnce('Snoozed')
    expect(await outbox.snoozeFolder(account)).toBe('Snoozed')
    expect(outbox.list().waiting).toHaveLength(2)
  })

  it('makes the Done folder once', async () => {
    await goOffline()
    vi.mocked(folders.folderFor).mockResolvedValueOnce(undefined)
    keepFolders(account, [folder('INBOX', 'inbox')])
    expect(await outbox.doneFolder(account)).toBe('Archive')
    expect(keptFolders(account).find((f) => f.path === 'Archive')).toMatchObject({ role: 'archive', parent: null })
    expect(await outbox.doneFolder(account)).toBe('Archive')
    expect(outbox.list().waiting.at(-1).what).toBe('Make the folder “Archive”')
    expect(outbox.list().waiting).toHaveLength(2)
  })

  it('shows a folder at once and makes it behind', async () => {
    vi.mocked(connections.reconnect).mockResolvedValue()
    expect(await outbox.makeFolder(account, 'Projects')).toBe('Projects')
    expect(paths()).toContain('Projects')
    expect(events).toContainEqual({ type: 'folders', accountId: account.id })
    expect(await outbox.deleteFolder(account, 'Projects')).toEqual(['Projects'])
    expect(paths()).not.toContain('Projects')
    await done()
    expect(folderEdits.makeFolderOnServer).toHaveBeenCalledWith(account, 'Projects', null)
    expect(folderEdits.deleteFoldersOnServer).toHaveBeenCalledWith(account, ['Projects'])
    expect(outbox.list().waiting).toEqual([])
  })

  it('takes a folder the server would not make out of the list again', async () => {
    vi.mocked(connections.reconnect).mockResolvedValue()
    vi.mocked(folderEdits.makeFolderOnServer).mockRejectedValueOnce(new Error('[LIMIT] Too many labels'))
    await outbox.makeFolder(account, 'Projects')
    await done()
    expect(paths()).not.toContain('Projects')
    expect(events).toContainEqual({ type: 'refused', accountId: account.id, folders: [], relist: true })
    expect(notices()).toEqual(['me@example.com refused: Make the folder “Projects” ([LIMIT] Too many labels).'])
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
    expect(reach.refusedForNow(said('[ALERT] Too many simultaneous connections. (Failure)'))).toBe(true)
    expect(reach.refusedForNow(said('[UNAVAILABLE] Temporary System Problem'))).toBe(true)
    expect(reach.refusedForNow(said('Please try again later'))).toBe(true)
    expect(reach.refusedForNow(said('Request is throttled. Suggested Backoff Time: 92415 milliseconds'))).toBe(true)
    expect(reach.refusedForNow(Object.assign(new Error('x'), { serverResponseCode: 'INUSE' }))).toBe(true)
    expect(reach.refusedForNow(said('[READ-ONLY] Mailbox is read-only'))).toBe(false)
    expect(reach.refusedForNow(new Error('Message is gone'))).toBe(false)
    expect(reach.refusedForNow(offline())).toBe(false)
  })
})
