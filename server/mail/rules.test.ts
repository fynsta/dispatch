import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/platform.ts'
import { standIn } from '../../test/stand-in.ts'
import * as changes from './changes.ts'
import * as finding from './finding.ts'
import { apply, matches, ran, rulesRun, saveLocalRules, saveRulesRun, sweep } from './rules.ts'
import { saveAccount } from '../accounts/accounts.ts'

vi.mock('./changes.ts', { spy: true })
vi.mock('./finding.ts', { spy: true })

beforeEach(() => {
  standIn(changes, { refresh: async () => {}, setFlag: async () => {}, move: async () => null })
  standIn(finding, { arrivedSince: async () => undefined })
})

const account = () => saveAccount({ kind: 'password', name: 'Me', email: 'me@example.com', username: 'me', imap: { host: 'imap.example.com', port: 993 }, smtp: { host: 'smtp.example.com', port: 465 } })
const message = (uid, fields = {}) => ({ uid, messageId: `<m${uid}@x>`, from: { name: 'Anna', address: 'anna@shop.com' }, to: [{ address: 'me@example.com' }], cc: [], subject: 'Your order', snippet: 'Thanks for buying', ...fields })

afterEach(() => {
  vi.clearAllMocks()
  resetData()
})

describe('matches', () => {
  const m = message(1, { cc: [{ name: 'Team', address: 'team@example.com' }], attachment: true })
  it('matches every part a filter names, in any case', () => {
    expect(matches({ when: { from: 'SHOP.com', subject: 'order' } }, m)).toBe(true)
    expect(matches({ when: { from: 'anna', to: 'team' } }, m)).toBe(true)
    expect(matches({ when: { words: 'buying', attachment: true } }, m)).toBe(true)
    expect(matches({ when: { from: 'anna', subject: 'invoice' } }, m)).toBe(false)
    expect(matches({ when: { attachment: true } }, message(2))).toBe(false)
  })

  it('matches as search does: ß as ss, accents off, ae and ue for ä and ü', () => {
    const big = message(3, { from: { name: 'Jürgen Müller', address: 'jm@example.de' }, subject: 'Die Straße' })
    expect(matches({ when: { subject: 'strasse' } }, big)).toBe(true)
    expect(matches({ when: { from: 'MUELLER' } }, big)).toBe(true)
    expect(matches({ when: { from: 'jurgen' } }, big)).toBe(true)
    expect(matches({ when: { subject: 'strase' } }, big)).toBe(false)
  })

  it('matches a sender’s whole address only, in any case', () => {
    const from = (address) => message(2, { from: { name: 'Anne', address } })
    expect(matches({ when: { sender: 'anne@company.com' } }, from('Anne@Company.com'))).toBe(true)
    expect(matches({ when: { sender: 'anne@company.com' } }, from('marianne@company.com'))).toBe(false)
    expect(matches({ when: { sender: 'anne@company.com' } }, from('anne@company.com.au'))).toBe(false)
  })
})

describe('apply', () => {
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

  it('marks each message as every filter for it says, and moves it where the first that moves it says', async () => {
    const shop = message(1)
    const boss = message(2, { from: { address: 'boss@example.com' }, subject: 'Hi' })
    const other = message(3, { from: { address: 'friend@x' }, subject: 'Hi' })
    expect(await apply(a, [shop, boss, other])).toEqual([boss, other])
    expect(vi.mocked(changes.setFlag).mock.calls.map((c) => [c[2], c[3]])).toEqual([
      [[1], '\\Seen'],
      [[1, 2], '\\Flagged'],
    ])
    expect(changes.move).toHaveBeenCalledTimes(1)
    expect(changes.move).toHaveBeenCalledWith(a, 'INBOX', [{ uid: 1, messageId: '<m1@x>' }], { path: 'Receipts' })
  })

  it('leaves mail in the inbox where a move fails', async () => {
    vi.mocked(changes.move).mockRejectedValueOnce(new Error('No such folder'))
    const shop = message(1)
    expect(await apply(a, [shop])).toEqual([shop])
  })

  it('does nothing for an account without filters', async () => {
    const list = [message(1)]
    saveLocalRules({})
    expect(await apply(a, list)).toBe(list)
    expect(changes.refresh).not.toHaveBeenCalled()
  })
})

describe('sweep', () => {
  it('starts from what arrives next the first time, then runs on what came since', async () => {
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
