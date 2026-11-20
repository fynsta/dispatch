import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dataFile, resetData } from '../../test/platform.ts'
import { standIn } from '../../test/stand-in.ts'
import * as changes from './changes.ts'
import * as drafts from './drafts.ts'
import * as finding from './finding.ts'
import * as schedule from './schedule.ts'
import * as smtp from './send.ts'
import { saveAccount } from '../accounts/accounts.ts'
import { woken } from './woken.ts'

vi.mock('./changes.ts', { spy: true })
vi.mock('./finding.ts', { spy: true })
vi.mock('./drafts.ts', { spy: true })
vi.mock('./send.ts', { spy: true })

const NOW = new Date('2026-10-21T10:00:00Z')
const iso = (ms) => new Date(NOW.getTime() + ms).toISOString()
const MINUTE = 60_000
const settle = () => new Promise((resolve) => setImmediate(resolve))

let account
let events

const reminder = (fields = {}) => ({ id: 'remind-1', kind: 'remind', at: iso(-MINUTE), accountId: account.id, messageId: '<sent@x>', subject: 'Contract', to: 'anna@example.com', ...fields })

async function begin(list = []) {
  schedule.saveJobs(list)
  schedule.start((event) => events.push(event))
  await settle()
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
  vi.clearAllMocks()
  events = []
  account = saveAccount({ kind: 'password', name: 'Me', email: 'me@example.com', username: '', imap: {}, smtp: {} })
  standIn(changes, { sentToInbox: async () => true, setFlag: async () => {}, restore: async () => undefined })
  standIn(finding, { answeredBySomeone: async () => false })
  standIn(drafts, { saveDraft: async () => undefined })
  standIn(smtp, { send: async () => ({ messageId: '<went@example.com>' }), compose: async () => undefined })
})

afterEach(async () => {
  await settle()
  vi.clearAllTimers()
  vi.useRealTimers()
  resetData()
})

describe('reminders', () => {
  it('lists what waits for a reply, and drops a reminder on request', async () => {
    await begin()
    schedule.remind(account, { messageId: '<sent@x>', subject: 'Contract', to: 'anna@example.com' }, iso(60 * MINUTE))
    const [{ id }] = schedule.reminders()
    expect(schedule.reminders()).toEqual([{ id, at: iso(60 * MINUTE), accountId: account.id, to: 'anna@example.com', subject: 'Contract' }])
    expect(schedule.unremind(id)).toBe(true)
    expect(schedule.unremind(id)).toBe(false)
    expect(schedule.jobs()).toEqual([])
  })

  it('keeps no reminder for a message without a Message-ID', async () => {
    await begin()
    schedule.remind(account, { messageId: null }, iso(MINUTE))
    expect(schedule.jobs()).toEqual([])
  })

  it('brings an unanswered message back to the top when it is due', async () => {
    await begin([reminder()])
    expect(changes.sentToInbox).toHaveBeenCalledWith(expect.objectContaining({ id: account.id }), '<sent@x>')
    expect(woken()).toEqual([{ accountId: account.id, folder: 'INBOX', messageId: '<sent@x>', at: NOW.toISOString() }])
    expect(events).toContainEqual({ type: 'notice', text: 'No reply yet to “Contract”; it is back in your inbox.', alert: true })
    expect(events).toContainEqual({ type: 'mail', accountId: account.id })
    expect(schedule.jobs()).toEqual([])
  })

  it('just lets go of a reminder whose message was answered', async () => {
    vi.mocked(finding.answeredBySomeone).mockResolvedValue(true)
    await begin([reminder()])
    expect(changes.sentToInbox).not.toHaveBeenCalled()
    expect(events.filter((e) => e.type === 'notice')).toEqual([])
    expect(schedule.jobs()).toEqual([])
  })

  it('still says so when the sent message cannot be found', async () => {
    vi.mocked(changes.sentToInbox).mockResolvedValue(false)
    await begin([reminder()])
    expect(events).toContainEqual({ type: 'notice', text: 'No reply yet to “Contract”.', alert: true })
    expect(woken()).toEqual([])
  })

  it('tries again a minute later when the host cannot be reached', async () => {
    vi.mocked(finding.answeredBySomeone).mockRejectedValue(new Error('ECONNREFUSED'))
    await begin([reminder()])
    expect(schedule.jobs()).toEqual([{ ...reminder(), retry: iso(MINUTE), error: 'ECONNREFUSED' }])
  })

  it('ends a reminder when someone else answers, not when you do', async () => {
    await begin([reminder({ at: iso(60 * MINUTE) })])
    schedule.answered(account, [{ from: { address: 'me@example.com' }, parents: ['<sent@x>'], threadId: null }])
    expect(schedule.jobs()).toHaveLength(1)
    schedule.answered(account, [{ from: { address: 'anna@example.com' }, parents: ['<other@x>', '<sent@x>'], threadId: null }])
    expect(schedule.jobs()).toEqual([])
  })

  it('starts a reminder once a scheduled message with one has gone', async () => {
    const draft = { accountId: account.id, to: 'anna@example.com', cc: '', bcc: '', subject: 'Later', text: '', attachments: [], remind: iso(3 * 24 * 60 * MINUTE) }
    // Gmail gives what it sends a Message-ID of its own, which replies then name.
    vi.mocked(smtp.send).mockResolvedValueOnce({ messageId: '<CAP8vNLq@mail.gmail.com>' })
    await begin([{ id: 'send-1', kind: 'send', at: iso(-MINUTE), draft }])
    expect(schedule.jobs()).toEqual([{ id: expect.any(String), kind: 'remind', at: draft.remind, accountId: account.id, messageId: '<CAP8vNLq@mail.gmail.com>', subject: 'Later', to: 'anna@example.com' }])
    expect(dataFile('schedule.json')).toHaveLength(1)
  })
})
