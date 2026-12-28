import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dataFile, resetData } from '../../test/platform.ts'
import { standIn } from '../../test/stand-in.ts'
import { Folders } from '../api/mail.ts'
import * as cache from './cache.ts'
import * as changes from './changes.ts'
import * as connections from './connections.ts'
import * as drafts from './drafts.ts'
import * as folders from './folders.ts'
import * as smtp from './send.ts'
import { jobs, saveJobs } from './schedule.ts'
import { saveAccount } from '../accounts/accounts.ts'
import { updateSettings } from '../settings.ts'

vi.mock('./folders.ts', { spy: true })
vi.mock('./changes.ts', { spy: true })
vi.mock('./drafts.ts', { spy: true })
vi.mock('./connections.ts', { spy: true })
vi.mock('./send.ts', { spy: true })

import * as outbox from './outbox.ts'
import { moveMail, undoMove } from './moving.ts'
import { saveDraft } from './outgoing.ts'
import * as reach from '../net/reach.ts'
import * as schedule from './schedule.ts'
import * as scheduler from '../scheduler.ts'
import { setLanguage } from '../text/words.ts'

const NOW = new Date('2026-10-21T10:00:00Z')
const iso = (ms) => new Date(NOW.getTime() + ms).toISOString()
const MINUTE = 60_000

let account
let events
const settle = () => new Promise((resolve) => setImmediate(resolve))
const scheduledEvents = () => events.filter((e) => e.type === 'scheduled')

function snoozeJob(fields = {}) {
  return {
    id: 'snooze-1',
    kind: 'snooze',
    at: iso(60 * MINUTE),
    accountId: account.id,
    from: 'Snoozed',
    to: 'INBOX',
    messages: [
      { was: 1, uid: 11, messageId: '<1@x>' },
      { was: 2, uid: 12, messageId: '<2@x>' },
    ],
    ids: ['<root@x>'],
    threadId: null,
    ...fields,
  }
}

const sendJob = (fields = {}, draft = {}) => ({
  id: 'send-1',
  kind: 'send',
  at: iso(-MINUTE),
  draft: { accountId: account.id, to: 'anna@example.com', cc: '', bcc: '', subject: 'Hi', text: 'Hello', attachments: [], ...draft },
  ...fields,
})

async function begin(list = []) {
  saveJobs(list)
  schedule.start((event) => events.push(event), { leave: () => false, send: async () => ({}), save: saveDraft })
  await settle()
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
  vi.clearAllMocks()
  reach.reset()
  cache.open(mkdtempSync(join(tmpdir(), 'dispatch-schedule-')))
  events = []
  account = saveAccount({ kind: 'password', name: 'Me', email: 'me@example.com', username: '', imap: {}, smtp: {} })
  standIn(folders, {
    folderFor: async (a, role) => (role === 'snoozed' ? 'Snoozed' : null),
    isShared: async () => false,
    knownFolders: async () => new Folders([{ path: 'INBOX', name: 'INBOX', role: 'inbox' }, { path: 'Junk', name: 'Junk', role: 'spam' }]),
    shownFolders: async () => ['INBOX', 'Archive', 'Snoozed'].map((path) => ({ path, name: path, role: null })),
  })
  standIn(connections, { reconnect: async () => {} })
  standIn(changes, { move: async () => undefined, setFlag: async () => {}, restore: async () => [] })
  standIn(drafts, { saveDraft: async () => ({ folder: 'Drafts', uid: 1 }) })
  standIn(smtp, { send: async () => ({ messageId: '<went@example.com>' }), compose: async () => Buffer.from('raw') })
})

afterEach(async () => {
  await settle()
  vi.clearAllTimers()
  vi.useRealTimers()
  cache.close()
  resetData()
  setLanguage('en')
})

describe('list', () => {
  it('says when snoozed conversations wake and what waits to be sent, without bodies', async () => {
    await begin([snoozeJob(), sendJob({ at: iso(MINUTE * 30) }, { text: 'secret body', attachments: [{ filename: 'a.pdf' }] })])
    expect(schedule.list()).toEqual({
      snoozed: [
        {
          id: 'snooze-1',
          at: iso(60 * MINUTE),
          accountId: account.id,
          folder: 'Snoozed',
          messages: [
            { uid: 11, messageId: '<1@x>' },
            { uid: 12, messageId: '<2@x>' },
          ],
        },
      ],
      sends: [{ id: 'send-1', at: iso(MINUTE * 30), accountId: account.id, to: 'anna@example.com', subject: 'Hi', error: null, soon: false }],
    })
  })

  it('says why a message waiting to be tried again was not sent', async () => {
    await begin([sendJob({ at: iso(-MINUTE), retry: iso(MINUTE), error: 'Connection refused' })])
    expect(schedule.list().sends[0].error).toBe('Connection refused')
  })
})

describe('snooze', () => {
  const item = (fields = {}) => ({ accountId: account.id, folder: 'INBOX', uid: 1, messageId: '<1@x>', ...fields })

  it('moves a conversation to Snoozed and keeps when it wakes', async () => {
    await begin()
    const record = { accountId: account.id, from: 'Snoozed', to: 'INBOX', messages: [{ was: 1, uid: 11, messageId: '<1@x>' }] }
    vi.mocked(changes.move).mockResolvedValue(record)
    const items = [item()]
    const undo = await schedule.snooze([{ items, ids: ['<1@x>'], threadId: 't1' }], iso(60 * MINUTE))
    expect(undo).toEqual([{ ...record, messages: [{ was: 1, uid: expect.any(Number), messageId: '<1@x>' }], queued: expect.any(String) }])
    expect(scheduledEvents()).toHaveLength(1)
    await outbox.flush(account.id)
    expect(changes.move).toHaveBeenCalledWith(account, 'INBOX', [{ uid: 1, messageId: '<1@x>' }], { path: 'Snoozed' })
    expect(jobs()).toEqual([{ id: expect.any(String), kind: 'snooze', at: iso(60 * MINUTE), ...record, ids: ['<1@x>'], threadId: 't1' }])
  })

  it('snoozes several conversations, each with its own record', async () => {
    await begin()
    vi.mocked(changes.move).mockImplementation(async (a, folder, items) => ({ accountId: a.id, from: 'Snoozed', to: folder, messages: items.map((m) => ({ was: m.uid, uid: m.uid + 10, messageId: m.messageId })) }))
    const undo = await schedule.snooze([{ items: [item()] }, { items: [item({ uid: 2, messageId: '<2@x>' })] }], iso(MINUTE * 5))
    expect(undo).toHaveLength(2)
    await outbox.flush(account.id)
    expect(jobs().map((j) => j.messages[0].uid)).toEqual([11, 12])
    expect(jobs().every((j) => j.ids.length === 0 && j.threadId === null)).toBe(true)
  })

  it('snoozes while the server cannot be reached, and gets the UIDs once the move is done', async () => {
    await begin()
    vi.mocked(connections.reconnect).mockRejectedValue(Object.assign(new Error('getaddrinfo ENOTFOUND imap.example.com'), { code: 'ENOTFOUND' }))
    const [undo] = await schedule.snooze([{ items: [item()], ids: ['<1@x>'] }], iso(60 * MINUTE))
    await outbox.flush(account.id).catch(() => {})
    const [job] = jobs()
    expect(job).toMatchObject({ kind: 'snooze', from: 'Snoozed', to: 'INBOX', messages: [{ was: 1, uid: expect.any(Number), messageId: '<1@x>' }] })
    expect(job.messages[0].uid).toBeLessThan(0)
    expect(undo.queued).toEqual(expect.any(String))
    expect(job).not.toHaveProperty('queued')
    expect(outbox.list().waiting.map((w) => w.what)).toEqual(['Move a message to Snoozed'])
    vi.mocked(connections.reconnect).mockResolvedValue()
    vi.mocked(changes.move).mockResolvedValue({ accountId: account.id, from: 'Snoozed', to: 'INBOX', messages: [{ was: 1, uid: 31, messageId: '<1@x>' }] })
    await outbox.flush(account.id)
    expect(jobs()[0].messages).toEqual([{ was: 1, uid: 31, messageId: '<1@x>' }])
  })

  it('brings a conversation snoozed from another folder back to the inbox', async () => {
    await begin()
    const record = { accountId: account.id, from: 'Snoozed', to: 'Archive', messages: [{ was: 1, uid: 11, messageId: '<1@x>' }] }
    vi.mocked(changes.move).mockResolvedValue(record)
    const undo = await schedule.snooze([{ items: [item({ folder: 'Archive' })] }], iso(MINUTE))
    expect(undo).toEqual([{ ...record, messages: [{ was: 1, uid: expect.any(Number), messageId: '<1@x>' }], queued: expect.any(String) }])
    expect(jobs()[0]).toMatchObject({ from: 'Snoozed', to: 'INBOX' })
  })

  it('only changes the time of a conversation already in Snoozed', async () => {
    await begin([snoozeJob({ to: 'Archive' })])
    const undo = await schedule.snooze([{ items: [item({ folder: 'Snoozed', uid: 11 }), item({ folder: 'Snoozed', uid: 12, messageId: '<2@x>' })] }], iso(120 * MINUTE))
    expect(undo).toEqual([])
    expect(changes.move).not.toHaveBeenCalled()
    expect(jobs()).toEqual([
      {
        id: expect.any(String),
        kind: 'snooze',
        at: iso(120 * MINUTE),
        accountId: account.id,
        from: 'Snoozed',
        to: 'INBOX',
        messages: [
          { was: 11, uid: 11, messageId: '<1@x>' },
          { was: 12, uid: 12, messageId: '<2@x>' },
        ],
        ids: [],
        threadId: null,
      },
    ])
  })

  it('snoozes a conversation found in Snoozed without a job', async () => {
    await begin()
    await schedule.snooze([{ items: [item({ folder: 'Snoozed', uid: 11 })] }], iso(MINUTE))
    expect(jobs()).toEqual([expect.objectContaining({ from: 'Snoozed', to: 'INBOX', at: iso(MINUTE), messages: [{ was: 11, uid: 11, messageId: '<1@x>' }] })])
  })

  it('drops the snooze when the server refuses its move', async () => {
    await begin()
    vi.mocked(changes.move).mockRejectedValue(new Error('No room'))
    await schedule.snooze([{ items: [item()] }], iso(MINUTE))
    expect(jobs()).toHaveLength(1)
    await outbox.flush(account.id)
    expect(jobs()).toEqual([])
  })

  it('refuses mail in Spam or Trash', async () => {
    await begin()
    await expect(schedule.snooze([{ items: [item()] }, { items: [item({ folder: 'Junk' })] }], iso(MINUTE))).rejects.toThrow('Mail in Spam or Trash isn’t snoozed.')
    expect(changes.move).not.toHaveBeenCalled()
    expect(jobs()).toEqual([])
  })
})

describe('snoozing for the user alone, where others read the mail too', () => {
  const item = (fields = {}) => ({ folder: 'INBOX', uid: 1, messageId: '<1@x>', ...fields })

  it('leaves a shared mailbox’s conversation unmoved', async () => {
    await begin()
    const shared = saveAccount({ kind: 'microsoft', via: account.id, name: 'Info', email: 'info@example.com', username: '', imap: {}, smtp: {} })
    const items = [item({ accountId: shared.id }), item({ accountId: shared.id, uid: 2, messageId: '<2@x>' })]
    const undo = await schedule.snooze([{ items, ids: ['<1@x>'], threadId: null }], iso(60 * MINUTE))
    expect(changes.move).not.toHaveBeenCalled()
    expect(undo).toEqual([{ accountId: shared.id, from: 'INBOX', to: 'INBOX', messages: [{ was: 1, uid: 1, messageId: '<1@x>' }, { was: 2, uid: 2, messageId: '<2@x>' }], here: expect.any(String) }])
    const hidden = schedule.snoozedHere()
    expect([hidden({ accountId: shared.id, folder: 'INBOX', uid: 2 }), hidden({ accountId: shared.id, folder: 'INBOX', uid: 3, messageId: '<3@x>' })]).toEqual([true, false])
    expect(schedule.list().snoozed).toEqual([expect.objectContaining({ accountId: shared.id, folder: 'INBOX', here: true })])
    await vi.advanceTimersByTimeAsync(61 * MINUTE)
    expect(jobs()).toEqual([])
    expect(changes.restore).not.toHaveBeenCalled()
    expect(dataFile('woken.json')).toEqual([{ accountId: shared.id, folder: 'INBOX', messageId: '<2@x>', at: expect.any(String) }])
    expect(events).toContainEqual({ type: 'mail', accountId: shared.id })
  })

  it('in a folder another user shares, and undoing it calls it off', async () => {
    await begin()
    vi.mocked(folders.isShared).mockResolvedValue(true)
    const [undo] = await schedule.snooze([{ items: [item({ accountId: account.id, folder: 'Shared/team@x/Support' })] }], iso(60 * MINUTE))
    expect(changes.move).not.toHaveBeenCalled()
    expect(folders.isShared).toHaveBeenCalledWith(account, 'Shared/team@x/Support')
    expect(await schedule.undoMoves([undo])).toEqual([{ accountId: account.id, folder: 'Shared/team@x/Support', was: 1, uid: 1 }])
    expect(changes.restore).not.toHaveBeenCalled()
    expect(jobs()).toEqual([])
    expect(schedule.snoozedHere()({ accountId: account.id, folder: 'Shared/team@x/Support', uid: 1 })).toBe(false)
  })
})

describe('forget', () => {
  it('takes messages that left Snoozed off their conversation’s job', async () => {
    await begin([snoozeJob()])
    schedule.forget(account.id, 'Snoozed', [{ uid: 11 }])
    expect(jobs()[0].messages).toEqual([{ was: 2, uid: 12, messageId: '<2@x>' }])
    expect(scheduledEvents()).toHaveLength(1)
  })

  it('drops the job once all its messages are gone', async () => {
    await begin([snoozeJob(), sendJob({ at: iso(MINUTE) })])
    schedule.forget(account.id, 'Snoozed', [{ uid: 11 }, { messageId: '<2@x>' }])
    expect(jobs().map((j) => j.kind)).toEqual(['send'])
  })

  it('leaves the schedule as it is, and quiet, when nothing matches', async () => {
    await begin([snoozeJob()])
    schedule.forget(account.id, 'INBOX', [{ uid: 11 }])
    schedule.forget('other', 'Snoozed', [{ uid: 11 }])
    schedule.forget(account.id, 'Snoozed', [{ uid: 99, messageId: '<99@x>' }])
    expect(jobs()).toEqual([snoozeJob()])
    expect(scheduledEvents()).toHaveLength(0)
  })

  it('does not match a message without a UID by UID', async () => {
    await begin([snoozeJob({ messages: [{ was: 1, uid: undefined, messageId: null }] })])
    schedule.forget(account.id, 'Snoozed', [{ uid: undefined, messageId: null }])
    expect(jobs()).toHaveLength(1)
  })
})

describe('undoing a move out of Snoozed', () => {
  const snoozed = (uid, messageId) => ({ accountId: account.id, folder: 'Snoozed', uid, messageId })

  it('snoozes the conversation again, until the time it had', async () => {
    await begin([snoozeJob()])
    vi.mocked(changes.move).mockResolvedValue({ accountId: account.id, from: 'Archive', to: 'Snoozed', messages: [{ was: 11, uid: 41, messageId: '<1@x>' }, { was: 12, uid: 42, messageId: '<2@x>' }] })
    const [undo] = await moveMail([snoozed(11, '<1@x>'), snoozed(12, '<2@x>')], { accountId: account.id, path: 'Archive' })
    await outbox.flush(account.id)
    expect(jobs()).toEqual([])
    vi.mocked(changes.restore).mockResolvedValue([{ was: 11, uid: 51 }, { was: 12, uid: 52 }])
    await undoMove(undo)
    await outbox.flush(account.id)
    expect(jobs()).toEqual([{ ...snoozeJob(), id: expect.any(String), messages: [{ was: 1, uid: 51, messageId: '<1@x>' }, { was: 2, uid: 52, messageId: '<2@x>' }] }])
  })

  it('snoozes again only the messages that left', async () => {
    await begin([snoozeJob()])
    vi.mocked(changes.move).mockResolvedValue({ accountId: account.id, from: 'Archive', to: 'Snoozed', messages: [{ was: 11, uid: 41, messageId: '<1@x>' }] })
    const [undo] = await moveMail([snoozed(11, '<1@x>')], { accountId: account.id, path: 'Archive' })
    await outbox.flush(account.id)
    vi.mocked(changes.restore).mockResolvedValue([{ was: 11, uid: 51 }])
    await undoMove(undo)
    await outbox.flush(account.id)
    expect(jobs().map((j) => j.messages)).toEqual([[{ was: 2, uid: 12, messageId: '<2@x>' }], [{ was: 1, uid: 51, messageId: '<1@x>' }]])
    expect(jobs()[1]).toMatchObject({ at: iso(60 * MINUTE), to: 'INBOX', ids: ['<root@x>'] })
  })

  it('takes from the window only what a snooze is', async () => {
    await begin([])
    const message = { was: 11, uid: 41, messageId: '<1@x>' }
    const snooze = { at: iso(60 * MINUTE), to: 'INBOX', messages: [message], ids: [], threadId: null }
    const crafted = { ...snooze, id: 'mine', kind: 'send', accountId: 'someone-else', from: 'Elsewhere' }
    schedule.resnooze({ accountId: account.id, from: 'Archive', to: 'Snoozed', messages: [message], snoozes: [crafted, { ...snooze, at: 'never' }] }, [{ was: 41, uid: 51 }])
    expect(jobs()).toEqual([{ ...snooze, id: expect.not.stringMatching(/^mine$/), kind: 'snooze', accountId: account.id, from: 'Snoozed', messages: [{ ...message, uid: 51 }] }])
  })
})

describe('answered', () => {
  const reply = (fields = {}) => ({ threadId: null, parents: [], ...fields })

  it('wakes a snoozed conversation when a reply arrives', async () => {
    await begin([snoozeJob()])
    vi.mocked(changes.restore).mockResolvedValue([
      { was: 11, uid: 5 },
      { was: 12, uid: 6 },
    ])
    schedule.answered(account, [reply({ parents: ['<2@x>'] })])
    await settle()
    expect(changes.restore).toHaveBeenCalledWith(account, expect.objectContaining({ id: 'snooze-1', at: NOW.toISOString() }))
    expect(jobs()).toEqual([])
    expect(events).toContainEqual({ type: 'mail', accountId: account.id })
  })

  it('wakes it by a Message-ID the conversation refers to', async () => {
    await begin([snoozeJob()])
    schedule.answered(account, [reply({ parents: ['<root@x>'] })])
    await settle()
    expect(changes.restore).toHaveBeenCalled()
  })

  it('wakes it by the host’s thread ID', async () => {
    await begin([snoozeJob({ threadId: 'T1', ids: [] })])
    schedule.answered(account, [reply({ threadId: 'T1' })])
    await settle()
    expect(changes.restore).toHaveBeenCalled()
  })

  it('leaves conversations the mail does not answer', async () => {
    await begin([snoozeJob()])
    schedule.answered(account, [reply({ parents: ['<other@x>'], threadId: 'T9' })])
    schedule.answered({ ...account, id: 'other' }, [reply({ parents: ['<1@x>'] })])
    await settle()
    expect(changes.restore).not.toHaveBeenCalled()
    expect(jobs()).toEqual([snoozeJob()])
  })

  it('keeps a reminder when the reply is the user’s own, from any of their addresses', async () => {
    const remind = { id: 'r', kind: 'remind', at: iso(60 * MINUTE), accountId: account.id, messageId: '<m@x>', subject: 'Hi', to: 'anna@example.com' }
    updateSettings({ identities: { [account.id]: [{ name: 'Me', email: 'Me@Alias.de' }] } })
    await begin([remind])
    schedule.answered(account, [reply({ parents: ['<m@x>'], from: { address: 'me@alias.de' } })])
    expect(jobs()).toEqual([remind])
    schedule.answered(account, [reply({ parents: ['<m@x>'], from: { address: 'anna@example.com' } })])
    expect(jobs()).toEqual([])
  })

  it('clears a pending retry so the conversation wakes now', async () => {
    await begin([snoozeJob({ retry: iso(10 * MINUTE), error: 'earlier' })])
    schedule.answered(account, [reply({ parents: ['<1@x>'] })])
    await settle()
    expect(changes.restore).toHaveBeenCalled()
  })
})

describe('sending later', () => {
  it('keeps a message to send later and gives back its ID', async () => {
    await begin()
    const draft = sendJob().draft
    const id = schedule.sendLater(draft, iso(MINUTE * 30))
    expect(jobs()).toEqual([{ id, kind: 'send', at: iso(MINUTE * 30), draft }])
    expect(scheduledEvents()).toHaveLength(1)
  })

  it('takes a message off the schedule and gives it back', async () => {
    await begin()
    const draft = sendJob().draft
    const id = schedule.sendLater(draft, iso(MINUTE * 30))
    expect(schedule.unschedule(id)).toEqual(draft)
    expect(jobs()).toEqual([])
    expect(scheduledEvents()).toHaveLength(2)
  })

  it('gives nothing back for a message that is gone', async () => {
    await begin([snoozeJob()])
    expect(schedule.unschedule('nope')).toBeNull()
    expect(schedule.unschedule('snooze-1')).toBeNull()
    expect(jobs()).toHaveLength(1)
  })
})

describe('sending what is due', () => {
  it('sends the message, marked as being sent meanwhile, and takes it off the schedule', async () => {
    let scheduledWhileSending
    vi.mocked(smtp.send).mockImplementation(async () => {
      scheduledWhileSending = jobs()
      return { messageId: '<went@example.com>' }
    })
    await begin([sendJob()])
    expect(smtp.send).toHaveBeenCalledWith(account, sendJob().draft)
    expect(scheduledWhileSending).toEqual([{ ...sendJob(), sending: NOW.toISOString() }])
    expect(jobs()).toEqual([])
    expect(events).toContainEqual({ type: 'notice', text: 'Sent “Hi”' })
  })

  it('says whom the server refused and sends it no more', async () => {
    vi.mocked(smtp.send).mockResolvedValueOnce({ messageId: '<went@example.com>', unsaved: Object.assign(new Error('550 5.1.1 No such mailbox'), { refused: ['bad@example.com'] }) })
    await begin([sendJob()])
    expect(jobs()).toEqual([])
    expect(events).toContainEqual({ type: 'notice', text: 'Sent “Hi”, but not to bad@example.com: the server refused them (550 5.1.1 No such mailbox).', alert: true })
  })

  it('names a message without a subject as such', async () => {
    await begin([sendJob({}, { subject: '' })])
    expect(events).toContainEqual({ type: 'notice', text: 'Sent A message without a subject' })
  })

  it('leaves a message that is not due yet', async () => {
    await begin([sendJob({ at: iso(MINUTE) })])
    expect(smtp.send).not.toHaveBeenCalled()
    expect(jobs()).toHaveLength(1)
  })

  it('puts a message that could not be sent in Drafts and says so', async () => {
    vi.mocked(smtp.send).mockRejectedValue(new Error('Connection refused'))
    await begin([sendJob()])
    expect(smtp.compose).toHaveBeenCalledWith(account, sendJob().draft, { forDrafts: true })
    expect(drafts.saveDraft).toHaveBeenCalledWith(account, Buffer.from('raw'), null)
    expect(events).toContainEqual({ type: 'notice', text: '“Hi” was not sent (Connection refused). It is in Drafts.', alert: true })
    expect(jobs()).toEqual([])
  })

  it('tries again a minute later when it could not be put in Drafts', async () => {
    vi.mocked(smtp.send).mockRejectedValueOnce(new Error('Connection refused'))
    vi.mocked(drafts.saveDraft).mockRejectedValueOnce(new Error('Offline'))
    await begin([sendJob()])
    expect(jobs()).toEqual([{ ...sendJob(), retry: iso(MINUTE), error: 'Connection refused' }])
    expect(events.filter((e) => e.type === 'notice')).toEqual([])

    await vi.advanceTimersByTimeAsync(40_000)
    expect(smtp.send).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(20_000)
    await settle()
    expect(smtp.send).toHaveBeenCalledTimes(2)
    expect(jobs()).toEqual([])
    expect(events).toContainEqual({ type: 'notice', text: 'Sent “Hi”' })
  })

  it('keeps a message sent offline to send once the server answers, not in Drafts', async () => {
    vi.mocked(smtp.send).mockRejectedValueOnce(Object.assign(new Error('getaddrinfo ENOTFOUND smtp.example.com'), { code: 'ENOTFOUND' }))
    await begin([sendJob({ soon: true })])
    expect(drafts.saveDraft).not.toHaveBeenCalled()
    expect(jobs()).toEqual([{ ...sendJob({ soon: true }), retry: iso(MINUTE), error: 'getaddrinfo ENOTFOUND smtp.example.com' }])
    expect(schedule.list().sends[0]).toMatchObject({ soon: true })

    schedule.resume(account.id)
    await settle()
    expect(smtp.send).toHaveBeenCalledTimes(2)
    expect(jobs()).toEqual([])
    expect(events).toContainEqual({ type: 'notice', text: 'Sent “Hi”' })
  })

  it('gives the first reason when a connection fails on every address', async () => {
    vi.mocked(smtp.send).mockRejectedValue(new AggregateError([new Error('connect ECONNREFUSED ::1:25'), new Error('connect ECONNREFUSED 127.0.0.1:25')], ''))
    await begin([sendJob()])
    expect(events).toContainEqual({ type: 'notice', text: '“Hi” was not sent (connect ECONNREFUSED ::1:25). It is in Drafts.', alert: true })
  })

  it('falls back to the error code, or to “unknown error”', async () => {
    vi.mocked(smtp.send).mockRejectedValueOnce(Object.assign(new Error(''), { code: 'ETIMEDOUT' }))
    vi.mocked(drafts.saveDraft).mockRejectedValueOnce(new Error('Offline'))
    await begin([sendJob()])
    expect(jobs()[0].error).toBe('ETIMEDOUT')

    saveJobs([])
    vi.mocked(smtp.send).mockRejectedValueOnce(new Error(''))
    await begin([sendJob()])
    expect(events).toContainEqual({ type: 'notice', text: '“Hi” was not sent (unknown error). It is in Drafts.', alert: true })
  })

  it('keeps a message whose account was removed, and says so once', async () => {
    await begin([sendJob({}, { accountId: 'removed' })])
    expect(smtp.send).not.toHaveBeenCalled()
    const told = { type: 'notice', text: '“Hi” was not sent: its account was removed. Edit it to send it from another account.', alert: true }
    expect(events).toContainEqual(told)
    expect(jobs()).toEqual([{ ...sendJob({}, { accountId: 'removed' }), retry: iso(MINUTE), error: 'its account was removed from Dispatch', orphaned: true }])
    await vi.advanceTimersByTimeAsync(80_000)
    expect(events.filter((e) => e.type === 'notice')).toEqual([told])
    expect(schedule.unschedule('send-1')).toMatchObject({ accountId: 'removed', subject: 'Hi' })
  })

  it('says why in the language Dispatch shows, and still once', async () => {
    setLanguage('de')
    await begin([sendJob({}, { accountId: 'removed' })])
    const told = {
      type: 'notice',
      text: '„Hi“ wurde nicht gesendet: Ihr Konto wurde entfernt. Bearbeite sie, um sie von einem anderen Konto zu senden.',
      alert: true,
    }
    expect(events).toContainEqual(told)
    expect(schedule.list().sends[0].error).toBe('ihr Konto wurde aus Dispatch entfernt')
    await vi.advanceTimersByTimeAsync(80_000)
    expect(events.filter((e) => e.type === 'notice')).toEqual([told])
  })

  it('does not send again a message found being sent at start', async () => {
    await begin([sendJob({ sending: iso(-30_000) })])
    expect(smtp.send).not.toHaveBeenCalled()
    expect(drafts.saveDraft).toHaveBeenCalledWith(account, Buffer.from('raw'), null)
    expect(jobs()).toEqual([])
    expect(events).toContainEqual({
      type: 'notice',
      text: '“Hi” may not have been sent: Dispatch quit while sending it. It is in Drafts; check Sent before sending it again.',
      alert: true,
    })
  })

  it('keeps a message found being sent and never sends it', async () => {
    vi.mocked(drafts.saveDraft).mockRejectedValueOnce(new Error('Offline'))
    await begin([sendJob({ sending: iso(-30_000) })])
    expect(jobs()).toEqual([{ ...sendJob({ sending: iso(-30_000) }), retry: iso(MINUTE), error: 'Offline' }])
    await vi.advanceTimersByTimeAsync(60_000)
    await settle()
    expect(drafts.saveDraft).toHaveBeenCalledTimes(2)
    expect(smtp.send).not.toHaveBeenCalled()
    expect(jobs()).toEqual([])
  })

  it('keeps a message found being sent whose account was removed', async () => {
    await begin([sendJob({ sending: iso(-30_000) }, { accountId: 'removed' })])
    expect(smtp.send).not.toHaveBeenCalled()
    expect(jobs()).toHaveLength(1)
    expect(events).toContainEqual(expect.objectContaining({ text: expect.stringContaining('its account was removed. Edit it') }))
  })

  it('puts a message sent offline in Drafts instead of sending it again when the connection broke', async () => {
    const broke = Object.assign(new Error('Connection closed unexpectedly'), { code: 'ECONNECTION', command: 'CONN' })
    vi.mocked(smtp.send).mockRejectedValueOnce(broke)
    await begin([sendJob({ soon: true })])
    expect(smtp.send).toHaveBeenCalledTimes(1)
    expect(drafts.saveDraft).toHaveBeenCalled()
    expect(jobs()).toEqual([])
    expect(events).toContainEqual({
      type: 'notice',
      text: '“Hi” may not have been sent: the connection broke (Connection closed unexpectedly). It is in Drafts; check Sent before sending it again.',
      alert: true,
    })
  })

  it('puts one sent through an API in Drafts instead of sending it again when the connection broke', async () => {
    const broke = new TypeError('fetch failed', { cause: Object.assign(new Error('other side closed'), { code: 'UND_ERR_SOCKET' }) })
    vi.mocked(smtp.send).mockRejectedValueOnce(broke)
    await begin([sendJob({ soon: true })])
    await vi.advanceTimersByTimeAsync(MINUTE + 1000)
    await settle()
    expect(smtp.send).toHaveBeenCalledTimes(1)
    expect(drafts.saveDraft).toHaveBeenCalled()
    expect(jobs()).toEqual([])
    expect(events).toContainEqual(expect.objectContaining({ text: expect.stringContaining('“Hi” may not have been sent') }))
  })

  it('keeps one that may have gone marked when Drafts cannot be reached, so it is never sent again', async () => {
    const timedOut = Object.assign(new Error('Timeout'), { code: 'ETIMEDOUT', timeoutType: 'SOCKET_TIMEOUT', command: 'CONN' })
    vi.mocked(smtp.send).mockRejectedValueOnce(timedOut)
    vi.mocked(drafts.saveDraft).mockRejectedValueOnce(new Error('Offline'))
    await begin([sendJob({ soon: true })])
    expect(jobs()).toEqual([{ ...sendJob({ soon: true }), sending: NOW.toISOString(), retry: iso(MINUTE), error: 'Timeout' }])
    schedule.resume(account.id)
    await settle()
    expect(smtp.send).toHaveBeenCalledTimes(1)
    expect(drafts.saveDraft).toHaveBeenCalledTimes(2)
    expect(jobs()).toEqual([])
  })

  it('cannot be taken off while it is being sent', async () => {
    let takenOff = 'not asked'
    vi.mocked(smtp.send).mockImplementation(async () => {
      takenOff = schedule.unschedule('send-1')
      return { messageId: '<went@example.com>' }
    })
    await begin([sendJob()])
    expect(takenOff).toBeNull()
    expect(jobs()).toEqual([])
  })

  it('does everything that is due in one go', async () => {
    await begin([sendJob(), sendJob({ id: 'send-2' }, { subject: 'Second' })])
    expect(smtp.send).toHaveBeenCalledTimes(2)
    expect(jobs()).toEqual([])
  })
})

describe('waking', () => {
  const due = (fields) => snoozeJob({ at: iso(-MINUTE), ...fields })

  it('moves the conversation back with its newest message unread', async () => {
    vi.mocked(changes.restore).mockResolvedValue([
      { was: 11, uid: 5 },
      { was: 12, uid: 6 },
    ])
    await begin([due()])
    expect(changes.restore).toHaveBeenCalledWith(account, due({ messages: due().messages.map((m) => ({ ...m, uid: null })) }))
    expect(changes.setFlag).toHaveBeenCalledTimes(1)
    expect(changes.setFlag).toHaveBeenCalledWith(account, 'INBOX', [6], '\\Seen', false)
    expect(vi.mocked(changes.restore).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(changes.setFlag).mock.invocationCallOrder[0])
    expect(dataFile('woken.json')).toEqual([{ accountId: account.id, folder: 'INBOX', messageId: '<2@x>', at: NOW.toISOString() }])
    expect(jobs()).toEqual([])
    expect(events).toContainEqual({ type: 'mail', accountId: account.id })
  })

  it('wakes while the server cannot be reached', async () => {
    vi.mocked(changes.restore).mockRejectedValueOnce(Object.assign(new Error('getaddrinfo ENOTFOUND imap.example.com'), { code: 'ENOTFOUND' }))
    await begin([due()])
    expect(jobs()).toEqual([])
    expect(outbox.list().waiting.map((w) => w.what)).toEqual(['Move 2 messages back', 'Mark a message unread'])
    expect(dataFile('woken.json')).toEqual([{ accountId: account.id, folder: 'INBOX', messageId: '<2@x>', at: NOW.toISOString() }])
    expect(outbox.list().waiting[0].wakes).toBe(true)
  })

  it('marks the newest message unread when its UID in Snoozed is unknown', async () => {
    vi.mocked(changes.restore).mockResolvedValue([{ was: 11, uid: 7 }])
    await begin([due({ messages: [{ was: 11, messageId: '<1@x>' }] })])
    expect(changes.setFlag).toHaveBeenCalledTimes(1)
    expect(changes.setFlag).toHaveBeenCalledWith(account, 'INBOX', [7], '\\Seen', false)
  })

  it('marks nothing when the message cannot be found anywhere', async () => {
    vi.mocked(changes.restore).mockResolvedValue([{ was: 11, uid: null }])
    await begin([due({ messages: [{ was: 11, uid: null, messageId: '<1@x>' }] })])
    expect(changes.setFlag).not.toHaveBeenCalled()
    expect(jobs()).toEqual([])
  })

  it('remembers no wake time for a message without a Message-ID', async () => {
    await begin([due({ messages: [{ was: 1, uid: 11, messageId: null }] })])
    expect(dataFile('woken.json')).toBeUndefined()
  })

  it('tries again a minute later when the move back fails', async () => {
    vi.mocked(changes.restore).mockRejectedValueOnce(new Error('Mailbox is locked'))
    await begin([due()])
    expect(jobs()).toEqual([{ ...due(), retry: iso(MINUTE), error: 'Mailbox is locked' }])
    expect(events).not.toContainEqual({ type: 'mail', accountId: account.id })
    expect(scheduledEvents()).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(60_000)
    await settle()
    expect(changes.restore).toHaveBeenCalledTimes(2)
    expect(jobs()).toEqual([])
  })

  it('drops the job of an account removed since', async () => {
    await begin([due({ accountId: 'removed' })])
    expect(changes.restore).not.toHaveBeenCalled()
    expect(jobs()).toEqual([])
    expect(scheduledEvents()).toHaveLength(1)
  })

  it('wakes on time, checking every 20 seconds', async () => {
    await begin([snoozeJob({ at: iso(30_000) })])
    expect(changes.restore).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(changes.restore).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(20_000)
    await settle()
    expect(changes.restore).toHaveBeenCalledTimes(1)
  })

  it('does one thing at a time, even when asked again while busy', async () => {
    let finish
    vi.mocked(changes.restore).mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
    await begin([due()])
    expect(changes.restore).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(20_000)
    schedule.answered(account, [{ threadId: null, parents: ['<1@x>'] }])
    await settle()
    expect(changes.restore).toHaveBeenCalledTimes(1)
    finish([])
    await settle()
    expect(jobs()).toEqual([])
    expect(changes.restore).toHaveBeenCalledTimes(1)
  })
})

describe('handed over', () => {
  it('leaves what another runs, and runs the rest', async () => {
    saveJobs([sendJob({ id: 'theirs' }), sendJob({ id: 'ours' }, { sign: true })])
    schedule.start((event) => events.push(event), { leave: (job) => !job.draft.sign, send: async () => ({}), save: saveDraft })
    await settle()
    expect(smtp.send).toHaveBeenCalledTimes(1)
    expect(jobs().map((j) => j.id)).toEqual(['theirs'])
  })

  it('leaves out jobs that lack what running them reads', async () => {
    await begin()
    const due = { at: '2026-10-21T10:00:00Z', accountId: account.id }
    expect(schedule.take([{ id: 'no-messages', kind: 'snooze', ...due }, { id: 'no-draft', kind: 'send', at: due.at }, { id: 'no-time', kind: 'remind', accountId: account.id, messageId: '<1@x>', at: 'never' }, { id: 'no-id' }])).toBe(0)
    expect(jobs()).toEqual([])
    expect(() => schedule.forget(account.id, 'Snoozed', undefined)).not.toThrow()
  })

  it('takes jobs whole, each once, and runs them', async () => {
    await begin()
    expect(schedule.take([sendJob({ id: 'a' }), { id: 'b', kind: 'nonsense' }, null])).toBe(1)
    expect(schedule.take([sendJob({ id: 'a' })])).toBe(0)
    await settle()
    expect(smtp.send).toHaveBeenCalledTimes(1)
    expect(scheduledEvents().length).toBeGreaterThan(0)
  })

  it('does not take a job again once it has been done', async () => {
    await begin()
    expect(schedule.take([sendJob({ id: 'a' })])).toBe(1)
    await settle()
    expect(jobs()).toEqual([])
    expect(schedule.take([sendJob({ id: 'a' })])).toBe(0)
    await settle()
    expect(smtp.send).toHaveBeenCalledTimes(1)
  })

  it('takes a job again that it gave back', async () => {
    await begin()
    schedule.take([sendJob({ id: 'a', at: iso(MINUTE) })])
    expect(schedule.give('a')).toMatchObject({ id: 'a' })
    expect(schedule.take([sendJob({ id: 'a', at: iso(MINUTE) })])).toBe(1)
  })

  it('gives a job back whole, but not one being sent', async () => {
    await begin([snoozeJob(), sendJob({ id: 'busy', at: iso(MINUTE), sending: iso(0) })])
    expect(schedule.give('snooze-1')).toMatchObject({ kind: 'snooze', messages: [{ uid: 11 }, { uid: 12 }] })
    expect(schedule.give('nope')).toBeNull()
    expect(schedule.give('busy')).toBeNull()
    expect(jobs().map((j) => j.id)).toEqual(['busy'])
  })

  it('gives a job back again when asked again, for two days', async () => {
    await begin([sendJob({ at: iso(MINUTE) })])
    const given = schedule.give('send-1')
    expect(schedule.give('send-1')).toEqual(given)
    vi.setSystemTime(NOW.getTime() + 49 * 60 * MINUTE)
    expect(schedule.give('send-1')).toBeNull()
  })

  it('gives nothing back of a job taken again and done', async () => {
    await begin([sendJob({ at: iso(MINUTE) })])
    const given = schedule.give('send-1')
    schedule.take([{ ...given, at: iso(-MINUTE) }])
    await settle()
    expect(smtp.send).toHaveBeenCalledTimes(1)
    expect(schedule.give('send-1')).toBeNull()
  })

  it('lists and reminds from the jobs it is given', async () => {
    await begin()
    const all = [snoozeJob(), { id: 'r', kind: 'remind', at: iso(MINUTE), accountId: account.id, messageId: '<m@x>', subject: 'Hi', to: 'anna@example.com' }]
    expect(schedule.list(all).snoozed.map((s) => s.id)).toEqual(['snooze-1'])
    expect(schedule.reminders(all).map((r) => r.id)).toEqual(['r'])
  })
})

describe('held for Undo', () => {
  const draft = () => ({ accountId: account.id, to: 'anna@example.com', subject: 'Hi', text: 'Hello', attachments: [] })
  let deliver
  async function holding(list = [], leave = () => false, answer = async () => ({ messageId: '<sent@x>' })) {
    saveJobs(list)
    deliver = vi.fn(answer)
    schedule.start((event) => events.push(event), { leave, send: deliver, save: saveDraft })
    await settle()
  }

  it('sends once Undo’s seconds are up', async () => {
    await holding()
    const answer = schedule.hold('h1', draft(), iso(5000))
    expect(jobs()).toMatchObject([{ id: 'h1', kind: 'send', held: true, at: iso(5000) }])
    expect(schedule.list().sends).toEqual([])
    await vi.advanceTimersByTimeAsync(4900)
    expect(deliver).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(100)
    await settle()
    expect(deliver).toHaveBeenCalledWith(draft())
    expect(await answer).toEqual({ messageId: '<sent@x>' })
    expect(jobs()).toEqual([])
  })

  it('takes it back, which answers that it was undone', async () => {
    await holding()
    const answer = schedule.hold('h1', draft(), iso(5000))
    expect(schedule.unschedule('h1')).toEqual(draft())
    expect(await answer).toEqual({ undone: true })
    await vi.advanceTimersByTimeAsync(6000)
    expect(deliver).not.toHaveBeenCalled()
  })

  it('sends at once as Dispatch quits', async () => {
    await holding()
    schedule.hold('h1', draft(), iso(5000))
    expect(schedule.holding()).toBe(true)
    await schedule.leaving()
    expect(deliver).toHaveBeenCalledWith(draft())
    expect(jobs()).toEqual([])
    expect(schedule.holding()).toBe(false)
  })

  it('waits for the next start rather than send behind a closed server', async () => {
    await holding()
    schedule.hold('h1', draft(), iso(5000))
    scheduler.stopAll()
    await vi.advanceTimersByTimeAsync(6000)
    expect(deliver).not.toHaveBeenCalled()
    expect(jobs()).toMatchObject([{ id: 'h1', held: true }])
    schedule.release('h1')
  })

  it('sends what a quit cut off rather than put it in Drafts', async () => {
    await holding([{ id: 'h1', kind: 'send', at: iso(-1000), draft: draft(), held: true }])
    expect(deliver).toHaveBeenCalledWith(draft())
    expect(drafts.saveDraft).not.toHaveBeenCalled()
    expect(events).toContainEqual({ type: 'notice', text: 'Sent “Hi”' })
    expect(jobs()).toEqual([])
  })

  it('says in Dispatch’s language that what a quit cut off was sent', async () => {
    setLanguage('de')
    await holding(
      [
        { id: 'h1', kind: 'send', at: iso(-1000), draft: draft(), held: true },
        { id: 'h2', kind: 'send', at: iso(-1000), draft: { ...draft(), subject: '' }, held: true },
      ],
      undefined,
      async (sent) => (sent.subject ? { warning: '„Hi“ gesendet, aber die Kopie fehlt.' } : { messageId: '<sent@x>' }),
    )
    expect(events).toContainEqual({ type: 'notice', text: '„Hi“ gesendet, aber die Kopie fehlt.' })
    expect(events).toContainEqual({ type: 'notice', text: 'Eine Nachricht ohne Betreff gesendet' })
  })

  it('tells the waiting app why it was not sent', async () => {
    await holding()
    const answer = schedule.hold('h1', draft(), iso(1000))
    answer.catch(() => {})
    deliver.mockRejectedValueOnce(new Error('Mailbox full'))
    await vi.advanceTimersByTimeAsync(1000)
    await expect(answer).rejects.toThrow('Mailbox full')
    expect(drafts.saveDraft).not.toHaveBeenCalled()

    schedule.hold('h2', draft(), iso(2000))
    schedule.release('h2')
    deliver.mockRejectedValueOnce(new Error('Mailbox full'))
    await vi.advanceTimersByTimeAsync(1000)
    await settle()
    expect(drafts.saveDraft).toHaveBeenCalledTimes(1)
    expect(events).toContainEqual({ type: 'notice', text: '“Hi” was not sent (Mailbox full). It is in Drafts.', alert: true })
    expect(jobs()).toEqual([])
  })

  it('says one may have gone when nobody waits', async () => {
    await holding()
    schedule.hold('h1', draft(), iso(1000))
    schedule.release('h1')
    const broke = new TypeError('fetch failed', { cause: Object.assign(new Error('other side closed'), { code: 'UND_ERR_SOCKET' }) })
    deliver.mockRejectedValueOnce(new Error('It may not have been sent: the connection broke (fetch failed). Check Sent before sending it again.', { cause: broke }))
    await vi.advanceTimersByTimeAsync(1000)
    await settle()
    expect(drafts.saveDraft).toHaveBeenCalledTimes(1)
    expect(events).toContainEqual({
      type: 'notice',
      text: '“Hi” may not have been sent: the connection broke (fetch failed). It is in Drafts; check Sent before sending it again.',
      alert: true,
    })
  })

  describe('and saved in Drafts before', () => {
    const saved = () => ({ accountId: account.id, folder: 'Drafts', uid: 7 })
    const refused = async () => {
      throw new Error('Mailbox full')
    }
    const refusedWith = (fields) => holding([{ id: 'h1', kind: 'send', at: iso(-1000), held: true, draft: { ...draft(), saved: saved(), ...fields } }], undefined, refused)
    const cutOffWith = (fields) => holding([{ id: 'h1', kind: 'send', at: iso(-1000), held: true, sending: iso(-1000), draft: { ...draft(), saved: saved(), ...fields } }])

    it('puts newer text that was not sent in place of the saved copy', async () => {
      await refusedWith({ newer: true })
      expect(drafts.saveDraft.mock.calls).toEqual([[account, Buffer.from('raw'), saved()]])
      expect(events).toContainEqual({ type: 'notice', text: '“Hi” was not sent (Mailbox full). It is in Drafts.', alert: true })
      expect(jobs()).toEqual([])
    })

    it('puts newer text a quit cut off in place of the saved copy', async () => {
      await cutOffWith({ newer: true })
      expect(drafts.saveDraft.mock.calls).toEqual([[account, Buffer.from('raw'), saved()]])
      expect(jobs()).toEqual([])
    })

    it('leaves a saved copy with the newest text alone', async () => {
      await refusedWith({})
      await cutOffWith({})
      expect(drafts.saveDraft).not.toHaveBeenCalled()
      expect(jobs()).toEqual([])
    })
  })

  it('keeps what was not sent to write on when its account was removed', async () => {
    await holding([{ id: 'h1', kind: 'send', at: iso(-1000), held: true, draft: { ...draft(), accountId: 'removed' } }], undefined, async () => {
      throw new Error('No such account')
    })
    expect(schedule.list().sends).toMatchObject([{ id: 'h1' }])
    expect(events).toContainEqual({ type: 'notice', text: '“Hi” was not sent: its account was removed. Edit it to send it from another account.', alert: true })
    expect(schedule.unschedule('h1')).toMatchObject({ text: 'Hello' })
  })

  it('stays on this Mac, though another runs what is scheduled', async () => {
    await holding([], () => true)
    schedule.hold('h1', draft(), iso(1000))
    await vi.advanceTimersByTimeAsync(1000)
    expect(deliver).toHaveBeenCalled()
  })
})
