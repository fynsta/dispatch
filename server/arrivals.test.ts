import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../test/platform.ts'
import { standIn } from '../test/stand-in.ts'
import { saveAccount } from './accounts/accounts.ts'
import { startArrivals } from './arrivals.ts'
import * as changes from './mail/changes.ts'
import * as finding from './mail/finding.ts'
import { saveMuted } from './mail/mute.ts'
import { saveLocalRules, saveRulesRun } from './mail/rules.ts'
import * as sync from './mail/sync.ts'
import * as mailWatch from './mail/watch.ts'
import * as scheduler from './scheduler.ts'

vi.mock('./mail/changes.ts', { spy: true })
vi.mock('./mail/finding.ts', { spy: true })
vi.mock('./mail/sync.ts', { spy: true })
vi.mock('./mail/watch.ts', { spy: true })

const cutOff = () => Object.assign(new Error('Connection not available'), { code: 'NoConnection' })
const message = (uid, fields = {}) => ({ uid, messageId: `<m${uid}@example.com>`, parents: [], threadId: null, from: { name: 'Shop', address: 'orders@shop.example' }, to: [], cc: [], subject: 'Your order', snippet: '', date: '2026-12-01T10:00:00.000Z', seen: true, ...fields })

let account
let inbox
let arrive

beforeEach(async () => {
  resetData()
  vi.useFakeTimers()
  inbox = []
  account = saveAccount({ kind: 'password', name: 'Me', email: 'me@example.com', username: '', imap: {}, smtp: {} })
  saveRulesRun({ [account.id]: { uidvalidity: '7', uid: 10 } })
  standIn(sync, { everyFolder: () => {}, soon: async () => {} })
  standIn(mailWatch, { watch: (who, onNew) => (arrive = (messages) => (inbox.push(...messages), onNew(who, messages, { uidvalidity: '7' }))) })
  standIn(finding, {
    arrivedSince: async (who, uidvalidity, uid) => ({ uidvalidity: '7', uidNext: 100, messages: inbox.filter((m) => m.uid > uid) }),
    inConversation: async () => inbox,
  })
  standIn(changes, {
    refresh: async () => {},
    setFlag: async () => {},
    move: async (who, path, moved) => void (inbox = inbox.filter((m) => !moved.some(({ uid }) => uid === m.uid))),
  })
  startArrivals({ broadcast: () => {}, calendarNews: () => {}, showWhatIsAllowed: () => {} }).watchAll()
  await vi.advanceTimersByTimeAsync(0)
})

afterEach(() => {
  scheduler.stopAll()
  vi.useRealTimers()
  vi.clearAllMocks()
})

const HOUR = 60 * 60_000

describe('mail that could not be filed as it came', () => {
  it('is filed by a filter once the server can be reached again', async () => {
    saveLocalRules({ [account.id]: [{ id: 'r1', when: { from: 'shop.example' }, then: { archive: true } }] })
    vi.mocked(changes.refresh).mockRejectedValueOnce(cutOff())
    await arrive([message(11)])
    await arrive([message(12)])
    expect(inbox.map((m) => m.uid)).toEqual([11])
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(inbox).toEqual([])
    expect(vi.mocked(changes.move).mock.calls.map((c) => c[2].map((m) => m.uid))).toEqual([[12], [11]])
  })

  it('is taken to Done in a muted conversation once the server can be reached again', async () => {
    saveMuted([{ id: 'm', accountId: account.id, threadId: null, ids: ['<m11@example.com>'], subject: 'Your order' }])
    vi.mocked(changes.move).mockRejectedValueOnce(cutOff())
    await arrive([message(11)])
    expect(inbox).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(inbox).toEqual([])
  })
})
