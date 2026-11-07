import { simpleParser } from 'mailparser'
import { describe, expect, it } from 'vitest'
import { bounceOf, reasonOf } from './bounce.ts'
import { filesOf } from './reading.ts'

// A report as messages.ts parses it, keeping its delivery-status part an attachment.
const parse = (source) => simpleParser(Buffer.from(source.replace(/\n/g, '\r\n')), { keepDeliveryStatus: true })

const report = ({ type = 'message/delivery-status', status, original = '' }) => `From: Mail Delivery Subsystem <mailer-daemon@googlemail.com>
To: fynn@example.org
Subject: Delivery Status Notification (Failure)
MIME-Version: 1.0
Content-Type: multipart/report; boundary="b1"; report-type=delivery-status

--b1
Content-Type: text/html; charset="UTF-8"

<h2>Address not found</h2><p>Your message wasn't delivered to <b>test@test.com</b>.</p>

--b1
Content-Type: ${type}

${status}
${original}--b1--
`

// Gmail's, for the invitation that went to test@test.com.
const GMAIL = report({
  status: `Reporting-MTA: dns; googlemail.com
X-Original-Message-ID: <calendar-74cbde19@google.com>

Final-Recipient: rfc822; test@test.com
Action: failed
Status: 5.4.3
Diagnostic-Code: smtp; DNS Error: DNS type 'mx' lookup of test.com responded with code NOERROR
 DNS type 'mx' lookup of test.com had no relevant answers.
`,
  original: `
--b1
Content-Type: message/rfc822

From: Fynn <fynn@example.org>
To: test@test.com
Subject: Invitation: Anna and Fynn
Date: Thu, 22 Oct 2026 20:22:20 +0000
Message-ID: <calendar-74cbde19@google.com>

You're invited.
`,
})

describe('a delivery report', () => {
  it('takes the UID of the invitation that came back whole', async () => {
    const invitation = report({
      status: 'Reporting-MTA: dns; x\n\nFinal-Recipient: rfc822; test@test.com\nAction: failed\nStatus: 5.1.2\n',
      original: `
--b1
Content-Type: message/rfc822

Subject: Invitation: Test and Fynn
Message-ID: <calendar-1@google.com>
Content-Type: text/calendar; method=REQUEST

BEGIN:VCALENDAR
METHOD:REQUEST
BEGIN:VEVENT
UID:booked-1@google.com
DTSTART:20261023T080000Z
DTEND:20261023T090000Z
SUMMARY:Test and Fynn
END:VEVENT
END:VCALENDAR
`,
    })
    expect((await bounceOf(await parse(invitation))).original).toMatchObject({ uid: 'booked-1@google.com', subject: 'Invitation: Test and Fynn' })
  })

  it('says to whom it couldn’t go, why, in the server’s words, and what it was', async () => {
    const parsed = await parse(GMAIL)
    expect(await bounceOf(parsed)).toEqual({
      delayed: false,
      recipients: [{ address: 'test@test.com', action: 'failed', status: '5.4.3', reason: 'domain', said: "DNS Error: DNS type 'mx' lookup of test.com responded with code NOERROR DNS type 'mx' lookup of test.com had no relevant answers." }],
      original: { subject: 'Invitation: Anna and Fynn', date: '2026-10-22T20:22:20.000Z', messageId: '<calendar-74cbde19@google.com>', to: [{ name: '', address: 'test@test.com' }], uid: null },
    })
  })

  it('shows its message without the report’s fields, the report as the bounce, and what bounced as a file named after it', async () => {
    const parsed = await parse(GMAIL)
    expect(parsed.text ?? '').not.toContain('Reporting-MTA')
    expect(parsed.html).not.toContain('Reporting-MTA')
    const files = filesOf(parsed, null, await bounceOf(parsed))
    expect(files.map((f) => [f.contentType, f.filename])).toEqual([['message/rfc822', 'Invitation Anna and Fynn.eml']])
  })

  it('reads a report with only the headers of what bounced, as Postfix sends', async () => {
    const parsed = await parse(
      report({
        status: `Reporting-MTA: dns; mail.example.org

Final-Recipient: rfc822; Anne@Example.com
Original-Recipient: rfc822;anne@example.com
Action: failed
Status: 5.1.1
Diagnostic-Code: smtp; 550 5.1.1 <anne@example.com>: Recipient address rejected: User unknown

Final-Recipient: rfc822; bo@example.com
Action: delivered
Status: 2.0.0
`,
        original: `
--b1
Content-Type: text/rfc822-headers

Subject: Lunch?
Message-ID: <lunch-1@example.org>
`,
      }),
    )
    const bounce = await bounceOf(parsed)
    expect(bounce.recipients).toEqual([{ address: 'anne@example.com', action: 'failed', status: '5.1.1', reason: 'address', said: '550 5.1.1 <anne@example.com>: Recipient address rejected: User unknown' }])
    expect(bounce.original).toMatchObject({ subject: 'Lunch?', messageId: '<lunch-1@example.org>', date: null })
    expect(filesOf(parsed, null, bounce).map((f) => f.filename)).toEqual(['Lunch.txt'])
  })

  it('says when it is only delayed, and nothing for a report of mail delivered', async () => {
    const delayed = await bounceOf(await parse(report({ status: 'Reporting-MTA: dns; x\n\nFinal-Recipient: rfc822; a@example.com\nAction: delayed\nStatus: 4.4.7\n' })))
    expect(delayed).toMatchObject({ delayed: true, recipients: [{ reason: 'late' }], original: null })
    expect(await bounceOf(await parse(report({ status: 'Reporting-MTA: dns; x\n\nFinal-Recipient: rfc822; a@example.com\nAction: delivered\nStatus: 2.0.0\n' })))).toBeNull()
    expect(await bounceOf(await parse('From: a@example.com\nSubject: Hi\n\nHello\n'))).toBeNull()
  })

  it('reads why from the code, and a missing domain from the server’s words', () => {
    expect(reasonOf('5.2.2')).toBe('full')
    expect(reasonOf('5.7.26')).toBe('unproven')
    expect(reasonOf('5.7.99')).toBe('refused')
    expect(reasonOf('5.0.0', 'Host or domain name not found')).toBe('domain')
    expect(reasonOf('5.0.0', 'mailbox unavailable')).toBeNull()
    expect(reasonOf('')).toBeNull()
  })
})
