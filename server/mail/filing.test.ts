import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/platform.ts'
import { standIn } from '../../test/stand-in.ts'
import * as changes from './changes.ts'
import * as finding from './finding.ts'
import * as messages from './messages.ts'
import * as send from './send.ts'
import { file, sweep } from './filing.ts'
import { ran, rulesRun, saveLocalRules, saveRulesRun } from './rules.ts'
import { saveMuted } from './mute.ts'
import { saveAccount } from '../accounts/accounts.ts'

vi.mock('./changes.ts', { spy: true })
vi.mock('./finding.ts', { spy: true })
vi.mock('./messages.ts', { spy: true })
vi.mock('./send.ts', { spy: true })

const source = Buffer.from('Subject: Your order\r\n\r\nThanks for buying')
const composed = Buffer.from('composed')

beforeEach(() => {
  standIn(changes, { refresh: async () => {}, setFlag: async () => {}, move: async () => null })
  standIn(messages, { original: async () => source })
  standIn(send, { compose: async () => composed, deliver: async () => ({}) })
  standIn(finding, { arrivedSince: async () => undefined, inList: async () => [], inConversation: async () => [] })
})

const account = () => saveAccount({ kind: 'password', name: 'Me', email: 'me@example.com', username: 'me', imap: { host: 'imap.example.com', port: 993 }, smtp: { host: 'smtp.example.com', port: 465 } })
const message = (uid, fields = {}) => ({ uid, messageId: `<m${uid}@x>`, from: { name: 'Anna', address: 'anna@shop.com' }, to: [{ address: 'me@example.com' }], cc: [], subject: 'Your order', snippet: 'Thanks for buying', ...fields })

afterEach(() => {
  vi.clearAllMocks()
  resetData()
})

describe('file', () => {
  let a
  beforeEach(() => {
    a = account()
    saveLocalRules({
      [a.id]: [
        { id: 'r1', when: { from: 'shop.com' }, then: { read: true, folder: 'Receipts' } },
        { id: 'r2', when: { subject: 'order' }, then: { star: true, trash: true } },
        { id: 'r3', when: { from: 'boss' }, then: { star: true } },
      ],
    })
  })

  it('marks a message as every filter says and moves it as the first says', async () => {
    const shop = message(1)
    const boss = message(2, { from: { address: 'boss@example.com' }, subject: 'Hi' })
    const other = message(3, { from: { address: 'friend@x' }, subject: 'Hi' })
    expect(await file(a, [shop, boss, other])).toEqual([boss, other])
    expect(vi.mocked(changes.setFlag).mock.calls.map((c) => [c[2], c[3]])).toEqual([
      [[1], '\\Seen'],
      [[1, 2], '\\Flagged'],
    ])
    expect(changes.move).toHaveBeenCalledTimes(1)
    expect(changes.move).toHaveBeenCalledWith(a, 'INBOX', [{ uid: 1, messageId: '<m1@x>' }], { path: 'Receipts' })
  })

  it('forwards a copy before moving the mail, and leaves mail only forwarded in the inbox', async () => {
    saveLocalRules({
      [a.id]: [
        { id: 'r1', when: { from: 'shop.com' }, then: { forward: 'phone@example.com', archive: true } },
        { id: 'r2', when: { from: 'boss' }, then: { forward: 'phone@example.com' } },
      ],
    })
    const shop = message(1)
    const boss = message(2, { from: { address: 'boss@example.com' }, subject: 'Hi' })
    expect(await file(a, [shop, boss])).toEqual([boss])
    expect(vi.mocked(messages.original).mock.calls).toEqual([
      [a, 'INBOX', 1],
      [a, 'INBOX', 2],
    ])
    const attached = { filename: 'message.eml', contentType: 'message/rfc822', content: source.toString('base64'), size: source.length }
    expect(vi.mocked(send.compose).mock.calls.map((c) => c[1])).toEqual([
      { to: 'phone@example.com', subject: 'Fwd: Your order', text: 'Forwarded by a filter.', attachments: [attached] },
      { to: 'phone@example.com', subject: 'Fwd: Hi', text: 'Forwarded by a filter.', attachments: [attached] },
    ])
    expect(send.deliver).toHaveBeenCalledTimes(2)
    expect(send.deliver).toHaveBeenCalledWith(a, composed, { from: 'me@example.com', recipients: ['phone@example.com'], toSent: false })
    expect(vi.mocked(send.deliver).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(changes.move).mock.invocationCallOrder[0])
  })

  it('files mail whose copy could not be forwarded', async () => {
    saveLocalRules({ [a.id]: [{ id: 'r1', when: { from: 'shop.com' }, then: { forward: 'phone@example.com', archive: true } }] })
    vi.mocked(send.deliver).mockRejectedValueOnce(new Error('Refused'))
    expect(await file(a, [message(1)])).toEqual([])
    expect(changes.move).toHaveBeenCalledTimes(1)
  })

  it('leaves mail in the inbox where a move fails', async () => {
    vi.mocked(changes.move).mockRejectedValueOnce(new Error('No such folder'))
    const shop = message(1)
    expect(await file(a, [shop])).toEqual([shop])
  })

  it('does nothing for an account without filters', async () => {
    const list = [message(1)]
    saveLocalRules({})
    expect(await file(a, list)).toBe(list)
    expect(changes.refresh).not.toHaveBeenCalled()
  })

  it('takes muted mail to Done, read, past the filters', async () => {
    saveMuted([{ id: 'm', accountId: a.id, threadId: null, ids: ['<m1@x>'], subject: 'Your order' }])
    const muted = message(1)
    const boss = message(2, { from: { address: 'boss@example.com' }, subject: 'Hi' })
    expect(await file(a, [muted, boss])).toEqual([boss])
    expect(vi.mocked(changes.setFlag).mock.calls.map((c) => [c[2], c[3]])).toEqual([
      [[1], '\\Seen'],
      [[2], '\\Flagged'],
    ])
    expect(vi.mocked(changes.move).mock.calls.map((c) => [c[2], c[3]])).toEqual([[[{ uid: 1, messageId: '<m1@x>' }], { role: 'archive' }]])
  })
})

describe('sweep', () => {
  it('starts from what arrives next, then runs on what came since', async () => {
    const a = account()
    saveLocalRules({ [a.id]: [{ id: 'r1', when: { from: 'shop.com' }, then: { archive: true } }] })
    vi.mocked(finding.arrivedSince).mockResolvedValueOnce({ uidvalidity: '7', uidNext: 11, messages: [] })
    expect(await sweep(a)).toBe(0)
    expect(rulesRun()[a.id]).toEqual({ uidvalidity: '7', uid: 10 })
    vi.mocked(finding.arrivedSince).mockResolvedValueOnce({ uidvalidity: '7', uidNext: 14, messages: [message(11), message(13, { from: { address: 'x@y' } })] })
    expect(await sweep(a)).toBe(1)
    expect(finding.arrivedSince).toHaveBeenLastCalledWith(a, '7', 10)
    expect(changes.move).toHaveBeenCalledWith(a, 'INBOX', [{ uid: 11, messageId: '<m11@x>' }], { role: 'archive' })
    expect(rulesRun()[a.id]).toEqual({ uidvalidity: '7', uid: 13 })
  })

  it('starts again when the inbox’s UIDs change', async () => {
    const a = account()
    saveLocalRules({ [a.id]: [{ id: 'r1', when: { from: 'x' }, then: { read: true } }] })
    saveRulesRun({ [a.id]: { uidvalidity: '7', uid: 10 } })
    vi.mocked(finding.arrivedSince).mockResolvedValueOnce({ uidvalidity: '8', uidNext: 3, messages: [] })
    expect(await sweep(a)).toBe(0)
    expect(rulesRun()[a.id]).toEqual({ uidvalidity: '8', uid: 2 })
  })

  it('keeps the furthest mark', () => {
    const a = account()
    ran(a, '7', [message(5)])
    ran(a, '7', [message(3)])
    expect(rulesRun()[a.id]).toEqual({ uidvalidity: '7', uid: 5 })
  })
})
