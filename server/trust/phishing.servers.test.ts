import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { raw, seeder, serversReady, testAccount } from '../../test/mail-servers.ts'
import { hintsOf } from './phishing.ts'
import * as connections from '../mail/connections.ts'
import * as changes from '../mail/changes.ts'
import * as messages from '../mail/messages.ts'

let account
let client

beforeAll(async () => {
  await serversReady()
  account = testAccount('Me Test')
  client = await seeder(account)
})

afterAll(async () => {
  await connections.forget(account.id)
  await client.logout()
})

/** Puts a message in the inbox, as delivered, and reads its hints as the reader would. */
async function delivered(message, context = {}) {
  const { uid } = await client.append('INBOX', message)
  // Dispatch's connection may have the inbox open already, and sees the new message once it asks.
  await changes.refresh(account, 'INBOX')
  return hintsOf(await messages.message(account, 'INBOX', uid, { peek: true }), { account, ...context })
}

describe('phishing hints, read from Dovecot', () => {
  it('says why a crafted message may not be from whom it says', async () => {
    const message = raw({
      from: '"PayPal Support" <service@paypa1.com>',
      to: account.email,
      subject: 'Your account is limited',
      // As a filter on this host writes its verdict on delivery, above every Received header.
      headers: ['Reply-To: help@random.ru', 'Received: from mx.random.ru by localhost'],
    }).replace(/^/, 'Authentication-Results: localhost; spf=fail smtp.mailfrom=paypa1.com; dkim=none; dmarc=fail header.from=paypa1.com\r\n')
    expect(await delivered(message)).toEqual([
      'Your mail provider could not confirm that this came from paypa1.com.',
      "This says it's from PayPal, but it was sent from paypa1.com.",
      'Replies would go to help@random.ru, not to paypa1.com.',
    ])
  })

  it('says nothing about mail from someone the user writes to', async () => {
    const message = raw({ from: 'Anna Schmidt <anna@example.com>', to: account.email, headers: ['List-Id: <team.example.com>', 'Reply-To: team@lists.example.net'] })
    expect(await delivered(message, { known: new Set(['anna@example.com']) })).toEqual([])
  })

  it('finds a popular-site lookalike in mail read from the server', async () => {
    expect(await delivered(raw({ from: 'Updates <mail@glthub.com>', to: account.email, subject: 'Account alert' }))).toEqual([
      "This was sent from glthub.com, which looks like github.com but isn't.",
    ])
  })

  it('accepts the sourced official site, without granting a CDN mail authority from an archived RWS declaration', async () => {
    expect(await delivered(raw({ from: 'Stripe <receipts@stripe.com>', to: account.email, subject: 'Receipt' }))).toEqual([])
    expect(await delivered(raw({ from: 'Stripe <receipts@stripecdn.com>', to: account.email, subject: 'Receipt' }))).toEqual(["This says it's from Stripe, but it was sent from stripecdn.com."])
  })
})
