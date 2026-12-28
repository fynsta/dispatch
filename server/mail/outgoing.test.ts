import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/platform.ts'
import { standIn } from '../../test/stand-in.ts'
import { saveAccount } from '../accounts/accounts.ts'
import * as reach from '../net/reach.ts'
import * as scheduler from '../scheduler.ts'
import * as cache from './cache.ts'
import * as connections from './connections.ts'
import * as drafts from './drafts.ts'
import * as messages from './messages.ts'
import * as outbox from './outbox.ts'
import { deleteDrafts, undeleteDrafts } from './outgoing.ts'

vi.mock('./connections.ts', { spy: true })
vi.mock('./drafts.ts', { spy: true })
vi.mock('./messages.ts', { spy: true })

let account
const raw = (uid) => Buffer.from(`Subject: Draft ${uid}\r\n\r\nHello\r\n`)
const offline = () => Object.assign(new Error('getaddrinfo ENOTFOUND imap.example.com'), { code: 'ENOTFOUND' })
const at = (uid) => ({ accountId: account.id, folder: 'Drafts', uid })
const deleted = async (...uids) => {
  const undo = await deleteDrafts(uids.map(at))
  await outbox.flush(account.id)
  return undo
}
const saved = () => drafts.saveDraft.mock.calls.map(([, source]) => source.toString())

beforeEach(() => {
  vi.clearAllMocks()
  resetData()
  reach.reset()
  cache.open(mkdtempSync(join(tmpdir(), 'dispatch-outgoing-')))
  account = saveAccount({ kind: 'password', name: 'Me', email: 'me@example.com', username: '', imap: {}, smtp: {} })
  standIn(connections, { reconnect: async () => {} })
  standIn(messages, { original: async (a, folder, uid) => raw(uid) })
  standIn(drafts, { discardDraft: async () => {}, saveDraft: async () => ({ folder: 'Drafts', uid: 30 }) })
  outbox.start(() => {})
})

afterEach(() => (scheduler.stopAll(), cache.close()))

describe('undoing the deletion of drafts', () => {
  it('can be tried again when the server could not be reached', async () => {
    const undo = await deleted(4)
    drafts.saveDraft.mockRejectedValueOnce(offline())
    expect((await undeleteDrafts(undo)).failure.message).toMatch(/ENOTFOUND/)
    expect(await undeleteDrafts(undo)).toEqual({ restored: [at(30)], failure: null })
    expect(await undeleteDrafts(undo)).toBeNull()
  })

  it('tries again only the drafts not yet back', async () => {
    const undo = await deleted(4, 5)
    drafts.saveDraft.mockRejectedValueOnce(offline())
    expect((await undeleteDrafts(undo)).restored).toEqual([at(30)])
    await undeleteDrafts(undo)
    expect(saved()).toEqual([raw(4), raw(5), raw(4)].map(String))
  })

  it('saves a draft once when asked twice at the same time', async () => {
    const undo = await deleted(4)
    await Promise.all([undeleteDrafts(undo), undeleteDrafts(undo)])
    expect(drafts.saveDraft).toHaveBeenCalledTimes(1)
  })

  it('brings back a draft being deleted right then', async () => {
    let read
    messages.original.mockReturnValueOnce(new Promise((resolve) => (read = resolve)))
    const undo = await deleteDrafts([at(4)])
    await vi.waitFor(() => expect(messages.original).toHaveBeenCalled())
    const undone = undeleteDrafts(undo)
    read(raw(4))
    expect(await undone).toEqual({ restored: [at(30)], failure: null })
    expect(saved()).toEqual([raw(4).toString()])
  })

  it('says so when a draft can’t be brought back', async () => {
    messages.original.mockRejectedValueOnce(new Error('No such message'))
    const undo = await deleted(4, 5)
    const { restored, failure } = await undeleteDrafts(undo)
    expect(restored).toEqual([at(30)])
    expect(failure).toMatchObject({ status: 404, message: 'That can’t be undone.' })
  })
})
