import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { raw, seeder, serversReady, testAccount } from '../../test/mail-servers.ts'
import * as connections from './connections.ts'
import * as finding from './finding.ts'

let account
let client

beforeAll(async () => {
  await serversReady()
  account = testAccount()
  client = await seeder(account)
})

afterAll(async () => {
  await connections.forget(account.id)
  await client.logout()
})

const put = (subject, fields = {}) => client.append('INBOX', raw({ to: account.email, subject, ...fields }), ['\\Seen'])

describe('bulk mail against Dovecot', () => {
  it('marks mail from lists and machines as bulk, and mail from people and from you as not', async () => {
    await put('From Anna')
    await put('Newsletter', { from: 'Weekly <news@example.com>', headers: ['List-Id: Weekly <weekly.example.com>', 'List-Unsubscribe: <https://example.com/u>'] })
    await put('Bulk', { from: 'Shop <shop@example.com>', headers: ['Precedence: bulk'] })
    await put('Receipt', { from: 'Billing <noreply@example.com>' })
    await put('Auto', { from: 'Server <ops@example.com>', headers: ['Auto-Submitted: auto-generated'] })
    await put('Not auto', { from: 'Ben <ben@example.com>', headers: ['Auto-Submitted: no'] })
    await put('To myself', { from: `Me <${account.email}>`, headers: ['List-Id: Mine <mine.example.com>'] })
    const { messages } = await finding.page(account, 'INBOX')
    expect(Object.fromEntries(messages.map((m) => [m.subject, m.bulk]))).toEqual({
      'From Anna': false,
      Newsletter: true,
      Bulk: true,
      Receipt: true,
      Auto: true,
      'Not auto': false,
      'To myself': false,
    })
  })
})
