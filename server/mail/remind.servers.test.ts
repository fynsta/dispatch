import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { delivered, raw, seeder, serversReady, testAccount } from '../../test/mail-servers.ts'
import * as smtp from './send.ts'
import * as connections from './connections.ts'
import * as finding from './finding.ts'
import * as changes from './changes.ts'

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

const inbox = async () => (await finding.page(account, 'INBOX')).messages.map((m) => [m.subject, m.seen])

describe('reminders against Dovecot and Mailpit', () => {
  it('sends with the Message-ID chosen for it, brings the sent message back unread, and sees when someone answers', async () => {
    const messageId = '<contract-draft@test.local>'
    const draft = { accountId: account.id, to: 'anna@example.com', cc: '', bcc: '', subject: 'Contract draft', text: 'Thoughts?', attachments: [], messageId }
    await smtp.send(account, draft)
    expect((await delivered(`subject:"Contract draft"`))[0].MessageID).toBe('contract-draft@test.local')

    expect(await changes.answeredBySomeone(account, messageId)).toBe(false)
    expect(await changes.sentToInbox(account, messageId)).toBe(true)
    expect(await inbox()).toEqual([['Contract draft', false]])
    // Still in Sent: what comes back is a copy.
    expect((await finding.page(account, 'Sent')).messages.map((m) => m.subject)).toEqual(['Contract draft'])

    // Your own follow-up is no answer; Anna's is.
    await client.append('INBOX', raw({ from: `Me <${account.email}>`, to: 'anna@example.com', subject: 'Re: Contract draft', parents: [messageId] }), ['\\Seen'])
    expect(await changes.answeredBySomeone(account, messageId)).toBe(false)
    await client.append('Archive', raw({ to: account.email, subject: 'Re: Contract draft', parents: [messageId] }), ['\\Seen'])
    expect(await changes.answeredBySomeone(account, messageId)).toBe(true)
  })

  it('finds nothing to bring back for a message that is not in Sent', async () => {
    expect(await changes.sentToInbox(account, '<never-sent@test.local>')).toBe(false)
  })
})
