import { simpleParser } from 'mailparser'
import { afterEach, describe, expect, it } from 'vitest'
import { resetData } from '../../test/platform.ts'
import { saveReceipt } from './receipts.ts'
import { updateSettings } from '../settings.ts'
import { receiptAsked, receiptFor, receiptOf } from './receipts.ts'
import { filesOf } from './reading.ts'

afterEach(() => resetData())

// Mail as messages.ts parses it.
const parse = (source) => simpleParser(Buffer.from(source.replace(/\r?\n/g, '\r\n')), { keepDeliveryStatus: true })

const asking = ({ to = 'Me <me@example.com>', returnPath = 'anna@example.org', asks = 'Anna <anna@example.org>', from = 'Anna <anna@example.org>' } = {}) =>
  parse(`Return-Path: <${returnPath}>
From: ${from}
To: ${to}
Subject: The plan
Date: Thu, 22 Oct 2026 09:30:00 +0000
Message-ID: <plan-1@example.org>
Received: from mx.example.org by mail.example.com
${asks ? `Disposition-Notification-To: ${asks}\n` : ''}
Here is the plan.
`)

const OWN = ['me@example.com']

describe('receiptAsked', () => {
  it('offers to send one where the mail asks, to where it asks', async () => {
    expect(receiptAsked(await asking(), { own: OWN })).toEqual({ address: 'anna@example.org', name: 'Anna', auto: false })
  })

  it('offers none where it is not wanted', async () => {
    expect(receiptAsked(await asking({ asks: '' }), { own: OWN })).toBeNull()
    expect(receiptAsked(await asking({ from: 'me@example.com' }), { own: OWN })).toBeNull()
    expect(receiptAsked(await asking(), { own: OWN, flags: new Set(['\\Seen', '$MDNSent']) })).toBeNull()
    saveReceipt('<plan-1@example.org>', 'refused')
    expect(receiptAsked(await asking(), { own: OWN })).toBeNull()
  })

  it('offers none with receipts turned off', async () => {
    updateSettings({ receipts: 'never' })
    expect(receiptAsked(await asking(), { own: OWN })).toBeNull()
  })

  it('sends one by itself only back to where the mail came from, and asks otherwise', async () => {
    updateSettings({ receipts: 'always' })
    expect(receiptAsked(await asking(), { own: OWN }).auto).toBe(true)
    // Elsewhere than it came from (RFC 8098 2.1), to the user in Bcc or through a list, or with reasons to distrust it, it asks.
    expect(receiptAsked(await asking({ returnPath: 'bounces@lists.example.net' }), { own: OWN }).auto).toBe(false)
    expect(receiptAsked(await asking({ to: 'team@example.org' }), { own: OWN }).auto).toBe(false)
    expect(receiptAsked(await asking(), { own: OWN, careful: true }).auto).toBe(false)
  })

  it('counts the user named in a group of To as a direct recipient', async () => {
    updateSettings({ receipts: 'always' })
    expect(receiptAsked(await asking({ to: 'Board: Me <me@example.com>, Ben <ben@example.org>;' }), { own: OWN }).auto).toBe(true)
  })
})

describe('receiptFor', () => {
  it('says to where it asks that the message was displayed', async () => {
    const raw = await receiptFor(await asking(), { name: 'Me', address: 'me@example.com' })
    const sent = await parse(raw.toString())
    expect(sent.headers.get('content-type').value).toBe('multipart/report')
    expect(sent.headers.get('content-type').params['report-type']).toBe('disposition-notification')
    expect(sent.to.value).toEqual([{ address: 'anna@example.org', name: 'Anna' }])
    expect(sent.from.value).toEqual([{ address: 'me@example.com', name: 'Me' }])
    expect(sent.subject).toBe('Read: The plan')
    expect(sent.inReplyTo).toBe('<plan-1@example.org>')
    expect(sent.headers.has('auto-submitted')).toBe(false)
    const report = sent.attachments.find((a) => a.contentType === 'message/disposition-notification').content.toString()
    expect(report).toContain('Final-Recipient: rfc822;me@example.com')
    expect(report).toContain('Original-Message-ID: <plan-1@example.org>')
    expect(report).toContain('Disposition: manual-action/MDN-sent-manually; displayed')
    // The headers that say which message it was, but not where it went on its way.
    const headers = sent.attachments.find((a) => a.contentType === 'text/rfc822-headers').content.toString()
    expect(headers).toContain('Subject: The plan')
    expect(headers).not.toContain('Received')
    expect(await receiptOf(sent)).toEqual({ by: 'me@example.com', disposition: 'displayed', original: { messageId: '<plan-1@example.org>', subject: 'The plan', date: '2026-10-22T09:30:00.000Z' } })
    expect(filesOf(sent, null, null, await receiptOf(sent))).toEqual([])
  })

  it('says when it was sent by itself, so it isn’t answered in turn', async () => {
    const sent = await parse((await receiptFor(await asking(), { name: '', address: 'me@example.com' }, { automatically: true })).toString())
    expect(sent.headers.get('auto-submitted')).toBe('auto-replied')
    expect(sent.attachments.find((a) => a.contentType === 'message/disposition-notification').content.toString()).toContain('Disposition: automatic-action/MDN-sent-automatically; displayed')
  })
})

describe('receiptOf', () => {
  // As Thunderbird sends one: the report, then the original's headers.
  const THUNDERBIRD = (disposition) => `From: Anna <anna@example.org>
To: me@example.com
Subject: Return Receipt (displayed) - The plan
Content-Type: multipart/report; report-type=disposition-notification; boundary="b"

--b
Content-Type: text/plain; charset=UTF-8

This is a Return Receipt for the mail that you sent to anna@example.org.

--b
Content-Type: message/disposition-notification; name="MDNPart2.txt"
Content-Disposition: inline

Reporting-UA: example.org; Thunderbird 128.0
Final-Recipient: rfc822;anna@example.org
Original-Message-ID: <mine-1@example.com>
Disposition: ${disposition}

--b
Content-Type: text/rfc822-headers; name="MDNPart3.txt"
Content-Disposition: inline

Subject: The plan
Date: Thu, 22 Oct 2026 09:30:00 +0000
Message-ID: <mine-1@example.com>

--b--
`

  it('reads who opened which message', async () => {
    expect(await receiptOf(await parse(THUNDERBIRD('manual-action/MDN-sent-manually; displayed')))).toEqual({
      by: 'anna@example.org',
      disposition: 'displayed',
      original: { messageId: '<mine-1@example.com>', subject: 'The plan', date: '2026-10-22T09:30:00.000Z' },
    })
  })

  it('reads one deleted unopened, and a disposition with modifiers', async () => {
    expect((await receiptOf(await parse(THUNDERBIRD('automatic-action/MDN-sent-automatically; deleted')))).disposition).toBe('deleted')
    expect((await receiptOf(await parse(THUNDERBIRD('manual-action/MDN-sent-manually; displayed/error')))).disposition).toBe('displayed')
  })

  it('is null for other mail', async () => {
    expect(await receiptOf(await asking())).toBeNull()
  })
})
