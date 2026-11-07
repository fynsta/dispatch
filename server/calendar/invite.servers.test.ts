import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { delivered, deliveredRaw, seeder, serversReady, testAccount } from '../../test/mail-servers.ts'
import { inviteText, readInvite, replyTo } from './invite.ts'
import * as smtp from '../mail/send.ts'
import * as connections from '../mail/connections.ts'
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

// An invitation as Google Calendar mails one: text, and the calendar beside it, and the same again as an attached file.
const calendar = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'METHOD:REQUEST',
  'BEGIN:VEVENT',
  'DTSTART:20261022T080000Z',
  'DTEND:20261022T090000Z',
  'DTSTAMP:20261021T090000Z',
  'ORGANIZER;CN=Anna Schmidt:mailto:anna@example.com',
  'UID:budget-review@example.com',
  'SUMMARY:Q3 budget review',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n')
const invitation = (to) =>
  [
    'From: Anna Schmidt <anna@example.com>',
    `To: ${to}`,
    'Subject: Invitation: Q3 budget review',
    'Message-ID: <invitation@example.com>',
    'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="mixed"',
    '',
    '--mixed',
    'Content-Type: multipart/alternative; boundary="alt"',
    '',
    '--alt',
    'Content-Type: text/plain; charset=UTF-8',
    '',
    'You have been invited.',
    '--alt',
    'Content-Type: text/calendar; charset=UTF-8; method=REQUEST',
    '',
    calendar,
    '--alt--',
    '--mixed',
    'Content-Type: application/ics; name="invite.ics"',
    'Content-Disposition: attachment; filename="invite.ics"',
    '',
    calendar,
    '--mixed--',
    '',
  ].join('\r\n')

describe('invitations against Dovecot and Mailpit', () => {
  it('reads an invitation from the mailbox and sends the answer as a calendar reply', async () => {
    const { uid } = await client.append('INBOX', invitation(account.email), [])
    const parsed = await messages.message(account, 'INBOX', uid)
    const ics = inviteText(parsed.attachments)
    expect(readInvite(ics)).toMatchObject({ method: 'REQUEST', summary: 'Q3 budget review', organizer: { address: 'anna@example.com' } })

    const content = replyTo(ics, { name: account.name, address: account.email }, 'tentative')
    await smtp.send(account, {
      to: 'anna@example.com',
      subject: 'Tentatively accepted: Q3 budget review',
      text: 'Me Test has tentatively accepted this invitation.',
      inReplyTo: parsed.messageId,
      icalEvent: { method: 'REPLY', content },
    })
    const [sent] = await delivered('subject:"Tentatively accepted: Q3 budget review"')
    const raw = await deliveredRaw(sent.ID)
    expect(raw).toMatch(/Content-Type: text\/calendar; charset=utf-8; method=REPLY/i)
    expect(raw).toContain('In-Reply-To: <invitation@example.com>')
    const answer = readInvite(raw.slice(raw.indexOf('BEGIN:VCALENDAR'), raw.indexOf('END:VCALENDAR') + 'END:VCALENDAR'.length))
    expect(answer).toMatchObject({ method: 'REPLY', attendees: [{ address: account.email, status: 'tentative' }] })
  })
})
