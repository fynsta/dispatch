import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { raw, seeder, serversReady, testAccount } from '../test/mail-servers.js'
import { addWoken, updateSettings } from './accounts.js'
import * as mail from './mail.js'
import * as zero from './zero.js'

let account
let client

beforeAll(async () => {
  await serversReady()
  account = testAccount()
  client = await seeder(account)
})

afterAll(async () => {
  await mail.forget(account.id)
  await client.logout()
})

const DAY = 24 * 3600_000
const daysAgo = (n) => new Date(Date.now() - n * DAY)
const put = (subject, days, fields = {}) => client.append('INBOX', raw({ to: account.email, subject, date: daysAgo(days), ...fields }), [], daysAgo(days))
const newsletter = { from: 'Weekly <news@example.com>', headers: ['List-Id: Weekly <weekly.example.com>'] }
const subjectsIn = async (folder) => (await mail.page(account, folder)).messages.map((m) => m.subject).sort()

beforeEach(async () => {
  for (const folder of ['INBOX', 'Archive']) {
    const lock = await client.getMailboxLock(folder)
    try {
      await client.messageDelete('1:*').catch(() => {})
    } finally {
      lock.release()
    }
  }
  updateSettings({ senders: {} })
  await put('Today', 0)
  await put('Last week', 8)
  await put('Old news', 40, newsletter)
  await put('Old note', 40, { id: '<snoozed@test.local>' })
})

describe('get me to zero against Dovecot', () => {
  it('counts what each cutoff would mark done, in all of the inbox or a split', async () => {
    const cutoffs = [daysAgo(1).toISOString(), daysAgo(30).toISOString(), null]
    expect(await zero.count([account], undefined, cutoffs)).toEqual([3, 2, 4])
    expect(await zero.count([account], 'other', cutoffs)).toEqual([1, 1, 1])
    updateSettings({ senders: { 'news@example.com': 'important' } })
    expect(await zero.count([account], 'other', cutoffs)).toEqual([0, 0, 0])
  })

  it('marks done what came before the cutoff, and what it marked done can come back', async () => {
    const { done, undo } = await zero.markDone([account], undefined, daysAgo(7).toISOString())
    expect(done).toBe(3)
    expect(await subjectsIn('INBOX')).toEqual(['Today'])
    expect(await subjectsIn('Archive')).toEqual(['Last week', 'Old news', 'Old note'])
    await mail.restore(account, undo[0])
    expect(await subjectsIn('INBOX')).toEqual(['Last week', 'Old news', 'Old note', 'Today'])
  })

  it('leaves what came back from snoozing after the cutoff', async () => {
    addWoken({ accountId: account.id, folder: 'INBOX', messageId: '<snoozed@test.local>', at: new Date().toISOString() })
    await zero.markDone([account], undefined, daysAgo(1).toISOString())
    expect(await subjectsIn('INBOX')).toEqual(['Old note', 'Today'])
  })
})
