import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/platform.ts'
import { standIn } from '../../test/stand-in.ts'
import { removeAccount, saveAccount } from '../accounts/accounts.ts'
import * as reach from '../net/reach.ts'
import * as scheduler from '../scheduler.ts'
import * as saving from './saving.ts'
import * as cache from './cache.ts'
import * as cachePages from './cachePages.ts'
import * as changes from './changes.ts'
import * as connections from './connections.ts'
import * as imap from './imap.ts'
import * as junkReport from './junkreport.ts'
import * as messages from './messages.ts'
import * as moving from './moving.ts'
import * as outbox from './outbox.ts'
import * as schedule from './schedule.ts'

vi.mock('./saving.ts', { spy: true })
vi.mock('./changes.ts', { spy: true })
vi.mock('./connections.ts', { spy: true })
vi.mock('./imap.ts', { spy: true })
vi.mock('./junkreport.ts', { spy: true })
vi.mock('./messages.ts', { spy: true })

const RAW = Buffer.from('Message-ID: <m1@example.com>\r\nSubject: Lease\r\n\r\nSigned.')
const FOLDERS = [
  { path: 'INBOX', name: 'Inbox', role: 'inbox' },
  { path: 'Archive', name: 'Archive', role: 'archive' },
  { path: 'Trash', name: 'Trash', role: 'trash' },
  { path: 'Home', name: 'Home', role: null },
]
const offline = () => Object.assign(new Error('getaddrinfo ENOTFOUND imap.example.com'), { code: 'ENOTFOUND' })
const record = (uid, subject, rest = {}) => ({
  uid, messageId: `<m${uid}@example.com>`, parents: ['<before@example.com>'], threadId: null,
  from: { name: 'Anna', address: 'anna@example.com' }, to: [], cc: [], bcc: [],
  subject, date: '2026-10-01T10:00:00.000Z', seen: true, starred: true, draft: false, bulk: false, attachment: false, snippet: '', ...rest,
})

let work
let home
let events
let down
const inFolder = (account, path) => cachePages.page(account.id, path, 0, 50).map((m) => m.subject)
const item = (uid, folder = 'INBOX') => ({ accountId: work.id, folder, uid, messageId: `<m${uid}@example.com>` })
const intoHome = () => ({ accountId: home.id, path: 'Home' })
const settled = async () => {
  for (let i = 0; i < 3; i++) for (const account of [work, home]) await outbox.flush(account.id).catch(() => {})
}
const notices = () => events.filter((e) => e.type === 'notice').map((e) => e.text)

beforeEach(() => {
  vi.clearAllMocks()
  resetData()
  reach.reset()
  cache.open(mkdtempSync(join(tmpdir(), 'dispatch-bringing-')))
  const account = (name, email) => saveAccount({ kind: 'password', name, email, username: '', imap: {}, smtp: {} })
  work = account('Work', 'me@work.example')
  home = account('Home', 'me@home.example')
  cache.put(work.id, 'INBOX', [record(1, 'Lease'), record(2, 'Invoice')])
  down = new Set()
  for (const { id } of [work, home]) cache.saveFolderList(id, FOLDERS, '/')
  let next = 100
  standIn(changes, {
    move: async (account, from, items, to) => ({ accountId: account.id, from: to.path, to: from, messages: items.map((m) => ({ was: m.uid, uid: m.uid + 50, messageId: m.messageId })) }),
    restore: async (account, { messages }) => messages.map((m) => ({ was: m.was, uid: next++ })),
    uidFor: async () => undefined,
    uidValidityOf: async () => null,
    setFlag: async () => undefined,
  })
  standIn(saving, { upload: async () => ({ uid: next++ }), keepInCopy: async () => undefined, fetchInto: async (account, folder, uid) => cache.put(account.id, folder, [record(uid, 'Found on the server')]) })
  standIn(messages, { original: async () => RAW })
  standIn(imap, { connection: async () => ({ status: async () => null, logout: async () => {}, close: () => {} }) })
  standIn(junkReport, { reportMoved: async () => undefined })
  standIn(connections, { reconnect: async (account) => { if (down.has(account.id)) throw offline() } })
  events = []
  outbox.start((event) => events.push(event))
})
afterEach(() => (scheduler.stopAll(), cache.close()))

describe('moving mail to another account', () => {
  it('shows it there at once and uploads it before the original goes to Trash', async () => {
    let uploaded
    vi.mocked(saving.upload).mockReturnValue(new Promise((resolve) => (uploaded = resolve)))
    await moving.moveMail([item(1)], intoHome())
    expect(inFolder(work, 'INBOX')).toEqual(['Invoice'])
    expect(inFolder(work, 'Trash')).toEqual(['Lease'])
    expect(inFolder(home, 'Home')).toEqual(['Lease'])
    expect(events).toEqual(expect.arrayContaining([{ type: 'mail', accountId: work.id }, { type: 'mail', accountId: home.id }]))
    await vi.waitFor(() => expect(saving.upload).toHaveBeenCalled())
    await outbox.flush(work.id)
    expect(changes.move).not.toHaveBeenCalled()
    uploaded({ uid: 7 })
    await settled()
    expect(saving.upload).toHaveBeenCalledExactlyOnceWith(home, 'Home', RAW, ['\\Seen', '\\Flagged'], new Date('2026-10-01T10:00:00.000Z'))
    expect(changes.move).toHaveBeenCalledExactlyOnceWith(work, 'INBOX', [{ uid: 1, messageId: '<m1@example.com>' }], { path: 'Trash' })
    expect(cachePages.page(home.id, 'Home', 0, 50).map((m) => m.uid)).toEqual([7])
    expect(outbox.list().waiting).toEqual([])
  })

  it('puts the original back and says why when the other server refuses it', async () => {
    vi.mocked(saving.upload).mockRejectedValue(new Error('Message too large'))
    await moving.moveMail([item(1)], intoHome())
    await settled()
    expect(inFolder(work, 'INBOX').toSorted()).toEqual(['Invoice', 'Lease'])
    expect(inFolder(work, 'Trash')).toEqual([])
    expect(inFolder(home, 'Home')).toEqual([])
    expect(changes.move).not.toHaveBeenCalled()
    expect(notices()).toEqual(['me@home.example refused: Move “Lease” to Home (Message too large).'])
  })

  it('moves the others when one is refused', async () => {
    vi.mocked(saving.upload).mockRejectedValueOnce(new Error('Message too large'))
    vi.mocked(messages.original).mockImplementation(async (account, path, uid) => Buffer.from(`Message-ID: <m${uid}@example.com>\r\n\r\n`))
    await moving.moveMail([item(1), item(2)], intoHome())
    await settled()
    expect(inFolder(work, 'INBOX')).toEqual(['Lease'])
    expect(inFolder(home, 'Home')).toEqual(['Invoice'])
  })

  it('waits for the other account while the first goes on', async () => {
    down.add(home.id)
    await moving.moveMail([item(1)], intoHome())
    await outbox.flag(work, 'INBOX', [2], '\\Seen', false)
    await settled()
    expect(changes.setFlag).toHaveBeenCalled()
    expect(changes.move).not.toHaveBeenCalled()
    expect(outbox.list().waiting).toMatchObject([{ accountId: home.id, place: 'me@home.example', what: 'Move “Lease” to Home' }])
    down.clear()
    await settled()
    expect(changes.move).toHaveBeenCalledOnce()
    expect(outbox.list().waiting).toEqual([])
  })

  it('waits for the first account without calling the other one offline', async () => {
    vi.mocked(messages.original).mockRejectedValueOnce(offline())
    down.add(work.id)
    await moving.moveMail([item(1)], intoHome())
    await settled()
    expect(reach.isDown(home.id)).toBe(false)
    expect(saving.upload).not.toHaveBeenCalled()
    down.clear()
    await outbox.retryNow()
    await vi.waitFor(() => expect(changes.move).toHaveBeenCalledOnce())
    expect(inFolder(home, 'Home')).toEqual(['Lease'])
  })

  const lostWhileUploading = (found) => {
    vi.mocked(saving.upload).mockImplementationOnce(async () => {
      vi.mocked(changes.uidFor).mockResolvedValue(9)
      vi.mocked(messages.original).mockImplementation(async (account, path, uid) => (account.id === home.id && uid === 9 ? found : RAW))
      throw offline()
    })
  }

  it('uploads nothing twice after losing the connection', async () => {
    lostWhileUploading(RAW)
    await moving.moveMail([item(1)], intoHome())
    await settled()
    expect(saving.upload).toHaveBeenCalledOnce()
    expect(cachePages.page(home.id, 'Home', 0, 50).map((m) => m.uid)).toEqual([9])
    expect(changes.move).toHaveBeenCalledOnce()
  })

  it('takes no other message with its Message-ID for the one uploaded', async () => {
    lostWhileUploading(Buffer.from('Message-ID: <m1@example.com>\r\n\r\nSomething else.'))
    await moving.moveMail([item(1)], intoHome())
    await settled()
    expect(saving.upload).toHaveBeenCalledTimes(2)
  })

  it('uploads it though the folder has one with its Message-ID', async () => {
    cache.put(home.id, 'Home', [record(1, 'Not the lease')])
    await moving.moveMail([item(1)], intoHome())
    await settled()
    expect(saving.upload).toHaveBeenCalledOnce()
    expect(inFolder(home, 'Home').toSorted()).toEqual(['Lease', 'Not the lease'])
  })

  it('leaves mail without a Message-ID where it is once its folder was made anew', async () => {
    cache.saveFolder(work.id, 'INBOX', { uidvalidity: '7' })
    cache.put(work.id, 'INBOX', [record(3, 'No ID', { messageId: null })])
    vi.mocked(changes.uidValidityOf).mockResolvedValue('8')
    await moving.moveMail([{ ...item(3), messageId: null }], intoHome())
    await settled()
    expect(saving.upload).not.toHaveBeenCalled()
    expect(inFolder(work, 'INBOX')).toContain('No ID')
  })

  it('does an earlier move of it first', async () => {
    down.add(work.id)
    const [first] = await moving.moveMail([item(1)], { accountId: work.id, path: 'Archive' })
    await moving.moveMail([{ ...item(first.messages[0].uid, 'Archive'), messageId: '<m1@example.com>' }], intoHome())
    await settled()
    expect(saving.upload).not.toHaveBeenCalled()
    down.clear()
    await outbox.retryNow()
    await vi.waitFor(() => expect(changes.move).toHaveBeenCalledTimes(2))
    expect(messages.original).toHaveBeenCalledWith(work, 'Archive', 51)
    expect(inFolder(home, 'Home')).toEqual(['Lease'])
    expect(inFolder(work, 'Archive')).toEqual([])
  })

  it('never uploads another message its UID now names', async () => {
    vi.mocked(messages.original).mockResolvedValue(Buffer.from('Message-ID: <other@example.com>\r\n\r\n'))
    await moving.moveMail([item(1)], intoHome())
    await settled()
    expect(saving.upload).not.toHaveBeenCalled()
    expect(inFolder(work, 'INBOX').toSorted()).toEqual(['Invoice', 'Lease'])
  })

  it('leaves the original where it is when the other account is removed', async () => {
    down.add(home.id)
    await moving.moveMail([item(1)], intoHome())
    await settled()
    await removeAccount(home.id)
    outbox.forget(home.id)
    await outbox.flush(work.id)
    expect(inFolder(work, 'INBOX').toSorted()).toEqual(['Invoice', 'Lease'])
    expect(changes.move).not.toHaveBeenCalled()
  })

  it('gives up, saying so, when its own account is removed before it could be read', async () => {
    down.add(work.id)
    vi.mocked(messages.original).mockRejectedValue(offline())
    await moving.moveMail([item(1)], intoHome())
    await settled()
    await removeAccount(work.id)
    outbox.forget(work.id)
    await settled()
    expect(outbox.list().waiting).toEqual([])
    expect(inFolder(home, 'Home')).toEqual([])
    expect(notices().at(-1)).toContain('me@home.example refused')
  })

  it('leaves mail already in Trash there', async () => {
    cache.put(work.id, 'Trash', [record(1, 'Old')])
    await moving.moveMail([item(1, 'Trash')], intoHome())
    await settled()
    expect(inFolder(work, 'Trash')).toEqual(['Old'])
    expect(inFolder(home, 'Home')).toEqual(['Old'])
    expect(changes.move).not.toHaveBeenCalled()
  })

  it('moves mail the copy doesn’t have', async () => {
    vi.mocked(messages.original).mockResolvedValue(Buffer.from('Message-ID: <m5@example.com>\r\n\r\n'))
    await moving.moveMail([item(5, 'Archive')], intoHome())
    await settled()
    expect(inFolder(home, 'Home')).toEqual(['Found on the server'])
    expect(changes.move).toHaveBeenCalledOnce()
  })

  it('says what stayed, and how to undo the rest, when it stops partway', async () => {
    const gone = { ...item(9), messageId: '<m9@example.com>' }
    vi.mocked(saving.fetchInto).mockResolvedValue()
    const stopped = await moving.moveMail([item(1), gone, item(2)], intoHome()).catch((error) => error)
    expect(stopped).toBeInstanceOf(moving.PartlyMoved)
    expect(stopped).toMatchObject({ left: 2, message: 'This message is gone; it may have been moved.' })
    expect(stopped.undo).toHaveLength(1)
    await settled()
    await schedule.undoMoves(stopped.undo)
    await settled()
    expect(inFolder(work, 'INBOX').toSorted()).toEqual(['Invoice', 'Lease'])
  })

  it('refuses another account’s Trash', async () => {
    await expect(moving.moveMail([item(1)], { accountId: home.id, path: 'Trash' })).rejects.toThrow('Mail can’t be moved into Trash.')
  })
})

describe('undoing it', () => {
  it('calls it off while it waits', async () => {
    down.add(home.id)
    const undo = await moving.moveMail([item(1)], intoHome())
    const restored = await schedule.undoMoves(undo)
    expect(restored).toEqual([{ accountId: work.id, folder: 'INBOX', was: 1, uid: 1 }])
    expect(inFolder(work, 'INBOX').toSorted()).toEqual(['Invoice', 'Lease'])
    expect(inFolder(home, 'Home')).toEqual([])
    down.clear()
    await settled()
    expect(saving.upload).not.toHaveBeenCalled()
    expect(changes.move).not.toHaveBeenCalled()
  })

  it('brings the original back and puts the copy in Trash once done', async () => {
    const undo = await moving.moveMail([item(1)], intoHome())
    await settled()
    await schedule.undoMoves(undo)
    await settled()
    expect(inFolder(work, 'INBOX').toSorted()).toEqual(['Invoice', 'Lease'])
    expect(inFolder(home, 'Home')).toEqual([])
    expect(inFolder(home, 'Trash')).toEqual(['Lease'])
  })
})

describe('copying mail', () => {
  it('leaves the original', async () => {
    await moving.copyMail([item(1)], intoHome())
    await settled()
    expect(inFolder(work, 'INBOX').toSorted()).toEqual(['Invoice', 'Lease'])
    expect(inFolder(home, 'Home')).toEqual(['Lease'])
    expect(changes.move).not.toHaveBeenCalled()
  })

  it('copies within an account', async () => {
    await moving.copyMail([item(1)], { accountId: work.id, path: 'Home' })
    await settled()
    expect(inFolder(work, 'INBOX')).toContain('Lease')
    expect(inFolder(work, 'Home')).toEqual(['Lease'])
  })

  it('finds the original elsewhere once its folder is gone', async () => {
    cache.put(work.id, 'Archive', [record(1, 'Lease', { uid: 31, messageId: '<m1@example.com>' })])
    vi.mocked(messages.original).mockImplementation(async (account, path) => {
      if (path === 'INBOX') throw new Error('Mailbox doesn’t exist')
      return RAW
    })
    await moving.copyMail([item(1)], intoHome())
    await settled()
    expect(saving.upload).toHaveBeenCalledOnce()
    expect(inFolder(home, 'Home')).toEqual(['Lease'])
  })

  it('is undone by putting the copy in Trash', async () => {
    const undo = await moving.copyMail([item(1)], intoHome())
    await settled()
    await schedule.undoMoves(undo)
    await settled()
    expect(inFolder(work, 'INBOX')).toContain('Lease')
    expect(inFolder(home, 'Home')).toEqual([])
    expect(inFolder(home, 'Trash')).toEqual(['Lease'])
  })
})
