// Messages as the server gives them: summaries, a message opened, the sender's offset from UTC, images from its own parts, and its source.
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/electron.js'
import { FakeHost, GMAIL_FOLDERS } from '../../test/fake-imap.js'
import { addWoken, peopleKeys, savePgp, setSecret } from '../accounts/accounts.js'
import * as pgp from '../trust/pgp.js'
import * as mail from './mail.js'

vi.mock('imapflow', () => import('../../test/fake-imap.js'))

vi.mock('../accounts/oauth.js', () => ({ accessToken: vi.fn(async () => 'access-token') }))

const made = []

function imapAccount(fields = {}) {
  const account = {
    id: randomUUID(),
    kind: 'password',
    name: 'Me',
    email: 'me@example.com',
    username: '',
    imap: { host: 'imap.example.com', port: 993 },
    smtp: { host: 'smtp.example.com', port: 465 },
    ...fields,
  }
  setSecret(account.id, 'secret')
  made.push(account)
  return account
}

const day = (n, hour = 10) => new Date(Date.UTC(2026, 9, n, hour))

let host

let gmail

beforeEach(() => {
  host = new FakeHost('imap.example.com')
  gmail = new FakeHost('imap.gmail.com', { folders: GMAIL_FOLDERS })
})

afterEach(async () => {
  vi.useRealTimers()
  await Promise.all(made.splice(0).map((a) => mail.forget(a.id)))
  resetData()
})

describe('summaries', () => {
  it('describe each message for the list', async () => {
    host.add('INBOX', {
      from: 'Anna Schmidt <anna@example.com>',
      to: 'Me <me@example.com>, Ben <ben@example.com>',
      subject: 'Re: Lunch',
      messageId: '<3@example.com>',
      inReplyTo: '<2@example.com>',
      references: '<1@example.com>\r\n <2@example.com>',
      date: day(1),
      internalDate: day(2),
      flags: ['\\Seen', '\\Flagged'],
      body: 'See you there.',
    })
    const account = imapAccount()
    const [summary] = (await mail.page(account, 'INBOX')).messages
    expect(summary).toEqual({
      id: `${account.id}:INBOX:1`,
      accountId: account.id,
      folder: 'INBOX',
      uid: 1,
      messageId: '<3@example.com>',
      parents: ['<1@example.com>', '<2@example.com>'],
      threadId: null,
      emailId: null,
      from: { name: 'Anna Schmidt', address: 'anna@example.com' },
      to: [
        { name: 'Me', address: 'me@example.com' },
        { name: 'Ben', address: 'ben@example.com' },
      ],
      subject: 'Re: Lunch',
      date: day(2).toISOString(),
      woke: null,
      seen: true,
      starred: true,
      draft: false,
      answered: false,
      forwarded: false,
      bulk: false,
      snippet: 'See you there.',
    })
  })

  it('date a message by its Date header when the server’s arrival date is none ImapFlow can read, rather than failing the page', async () => {
    host.add('INBOX', [{ subject: 'Odd server', date: day(3), internalDate: '3rd of Oct, ten o’clock' }, { subject: 'Fine', date: day(4) }])
    const { messages } = await mail.page(imapAccount(), 'INBOX')
    expect(messages.map((m) => [m.subject, m.date])).toEqual([
      ['Odd server', day(3).toISOString()],
      ['Fine', day(4).toISOString()],
    ])
  })

  it('says whether the user has answered or forwarded a message', async () => {
    host.add('INBOX', { flags: ['\\Answered', '$Forwarded'] })
    const [summary] = (await mail.page(imapAccount(), 'INBOX')).messages
    expect(summary).toMatchObject({ answered: true, forwarded: true })
  })

  it('takes the thread ID the host gives and marks drafts', async () => {
    host.add('INBOX', { threadId: 'T1', flags: ['\\Draft'] })
    const [summary] = (await mail.page(imapAccount(), 'INBOX')).messages
    expect(summary).toMatchObject({ threadId: 'T1', draft: true, seen: false, starred: false, parents: [] })
  })

  it('lists the In-Reply-To parent when References leave it out', async () => {
    host.add('INBOX', { inReplyTo: '<parent@example.com>' })
    const [summary] = (await mail.page(imapAccount(), 'INBOX')).messages
    expect(summary.parents).toEqual(['<parent@example.com>'])
  })

  it('places a message back from snoozing by when it woke, in its own folder and account only', async () => {
    const account = imapAccount()
    host.add('INBOX', { messageId: '<woke@example.com>' })
    host.add('Archive', { messageId: '<woke@example.com>' })
    addWoken({ accountId: account.id, folder: 'INBOX', messageId: '<woke@example.com>', at: '2026-10-20T08:00:00.000Z' })
    addWoken({ accountId: 'someone else', folder: 'Archive', messageId: '<woke@example.com>', at: '2026-10-20T09:00:00.000Z' })
    expect((await mail.page(account, 'INBOX')).messages[0].woke).toBe('2026-10-20T08:00:00.000Z')
    expect((await mail.page(account, 'Archive')).messages[0].woke).toBeNull()
  })

  it('previews HTML mail as text, without the links and images in brackets', async () => {
    host.add('INBOX', {
      contentType: 'text/html; charset=utf-8',
      encoding: 'quoted-printable',
      body: '<p>Gr=C3=BC=C3=9Fe   aus <a href=3D"https://example.com/x">Berlin</a></p>\r\n<p><img src=3D"https://example.com/a.png" alt=3D"Bild"> und mehr</p>',
    })
    const [summary] = (await mail.page(imapAccount(), 'INBOX')).messages
    expect(summary.snippet).toBe('Grüße aus Berlin Bild und mehr')
  })

  it('previews mailto links without the address in brackets', async () => {
    host.add('INBOX', { contentType: 'text/html', body: '<p>Write to <a href="mailto:a@example.com">us</a> today</p>' })
    const [summary] = (await mail.page(imapAccount(), 'INBOX')).messages
    expect(summary.snippet).toBe('Write to us today')
  })

  it('previews the text part of a multipart message', async () => {
    host.add('INBOX', {
      contentType: 'multipart/alternative; boundary="b"',
      body: '--b\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nPlain words.\r\n--b\r\nContent-Type: text/html\r\n\r\n<p>HTML words.</p>\r\n--b--',
    })
    const [summary] = (await mail.page(imapAccount(), 'INBOX')).messages
    expect(summary.snippet).toBe('Plain words.')
  })

  it('previews plain text that holds a stray HTML tag without it', async () => {
    host.add('INBOX', { body: '<link rel=stylesheet href=https://example.com/font.css>\r\nThe Economist\r\n\r\nWrite to <jo@example.com> or 2 < 3' })
    const [summary] = (await mail.page(imapAccount(), 'INBOX')).messages
    expect(summary.snippet).toBe('The Economist Write to <jo@example.com> or 2 < 3')
  })

  it('keeps the preview to 240 characters on one line', async () => {
    host.add('INBOX', { body: `${'word '.repeat(100)}\r\n\r\n${'more '.repeat(100)}` })
    const [summary] = (await mail.page(imapAccount(), 'INBOX')).messages
    expect(summary.snippet).toHaveLength(240)
    expect(summary.snippet).not.toContain('\n')
  })

  it('previews mail from hosts that leave out the blank line after the headers', async () => {
    host = new FakeHost('imap.example.com', { headersEnd: '' })
    host.add('INBOX', { encoding: 'base64', body: Buffer.from('Encoded words.').toString('base64') })
    const [summary] = (await mail.page(imapAccount(), 'INBOX')).messages
    expect(summary.snippet).toBe('Encoded words.')
  })

  it('has an empty preview for an empty body', async () => {
    host.add('INBOX', { body: '' })
    const [summary] = (await mail.page(imapAccount(), 'INBOX')).messages
    expect(summary.snippet).toBe('')
  })
})

describe('message', () => {
  it('parses the message and marks it read', async () => {
    host.add('INBOX', { subject: 'Hello', body: 'Hi there.' })
    const parsed = await mail.message(imapAccount(), 'INBOX', 1)
    expect(parsed.subject).toBe('Hello')
    expect(parsed.text.trim()).toBe('Hi there.')
    expect([...host.messages('INBOX')[0].flags]).toEqual(['\\Seen'])
  })

  describe('PGP keys', () => {
    const keyMail = (from, key, name = 'Key.asc') =>
      [
        `From: ${from}`,
        'To: Me <me@example.com>',
        'Subject: My key',
        'MIME-Version: 1.0',
        'Content-Type: multipart/mixed; boundary="b"',
        '',
        '--b',
        'Content-Type: text/plain',
        '',
        'Here is my key.',
        '--b',
        `Content-Type: application/pgp-keys; name="${name}"`,
        `Content-Disposition: attachment; filename="${name}"`,
        '',
        key,
        '--b--',
        '',
      ].join('\r\n')

    it('keeps the key a file attached to mail brings for its sender', async () => {
      const lena = await pgp.generate({ name: 'Lena', address: 'lena@example.com' })
      host.add('INBOX', { source: keyMail('Lena <lena@example.com>', lena.publicKey) })
      const parsed = await mail.message(imapAccount(), 'INBOX', 1)
      expect(parsed.attachments.map((a) => a.filename)).toEqual(['Key.asc'])
      expect(peopleKeys().pgp['lena@example.com']).toMatchObject({ key: lena.publicKey, from: 'attachment' })
    })

    it('keeps no key for another address than the sender’s', async () => {
      const lena = await pgp.generate({ name: 'Lena', address: 'lena@example.com' })
      host.add('INBOX', { source: keyMail('Mallory <mallory@example.com>', lena.publicKey) })
      await mail.message(imapAccount(), 'INBOX', 1)
      expect(peopleKeys().pgp).toEqual({})
    })

    it('keeps the keys of the others that mail encrypted to several tells of', async () => {
      const account = imapAccount()
      const me = await pgp.generate({ name: 'Me', address: 'me@example.com' })
      const lena = await pgp.generate({ name: 'Lena', address: 'lena@example.com' })
      const ben = await pgp.generate({ name: 'Ben', address: 'ben@example.com' })
      savePgp(account.id, me)
      const written = Buffer.from(`From: Lena <lena@example.com>\r\nTo: Me <me@example.com>, ben@example.com\r\nSubject: Us three\r\nMIME-Version: 1.0\r\nContent-Type: text/plain\r\n\r\nHello both.\r\n`)
      const told = [{ address: 'ben@example.com', key: ben.publicKey }, { address: 'me@example.com', key: me.publicKey }]
      host.add('INBOX', { source: await pgp.encrypt(written, [me.publicKey, ben.publicKey], undefined, told) })
      const parsed = await mail.message(account, 'INBOX', 1)
      expect(parsed.text.trim()).toBe('Hello both.')
      expect(peopleKeys().pgp['ben@example.com']).toMatchObject({ key: (await pgp.readPublicKey(ben.publicKey)).key, from: 'gossip' })
      // Not the account's own, which it has.
      expect(Object.keys(peopleKeys().pgp)).toEqual(['ben@example.com'])
    })
  })

  it('leaves a message unread when it is only fetched ahead', async () => {
    host.add('INBOX', { subject: 'Hello' })
    const parsed = await mail.message(imapAccount(), 'INBOX', 1, { peek: true })
    expect(parsed.subject).toBe('Hello')
    expect([...host.messages('INBOX')[0].flags]).toEqual([])
    expect(host.called('messageFlagsAdd')).toHaveLength(0)
  })

  it('leaves a read message’s flags alone', async () => {
    host.add('INBOX', { flags: ['\\Seen'] })
    await mail.message(imapAccount(), 'INBOX', '1')
    expect(host.called('messageFlagsAdd')).toHaveLength(0)
  })

  it('says when the message is gone', async () => {
    await expect(mail.message(imapAccount(), 'INBOX', 9)).rejects.toThrow('This message is gone; it may have been moved.')
  })

  it('reads the List-Unsubscribe headers without marking the message read', async () => {
    host.add('INBOX', { headers: ['List-Unsubscribe: <https://example.com/u>', 'List-Unsubscribe-Post: List-Unsubscribe=One-Click'] })
    const headers = await mail.listHeaders(imapAccount(), 'INBOX', 1)
    expect(headers).toContain('List-Unsubscribe: <https://example.com/u>')
    expect(headers).toContain('List-Unsubscribe-Post: List-Unsubscribe=One-Click')
    expect(host.messages('INBOX')[0].flags.size).toBe(0)
  })

  it('says when the message whose headers are asked for is gone', async () => {
    await expect(mail.listHeaders(imapAccount(), 'INBOX', 9)).rejects.toThrow('This message is gone')
  })
})

describe('the sender’s offset from UTC', () => {
  it('is read from the Date header, as the sender’s clock gave it', () => {
    expect(mail.zoneIn('Date: Wed, 22 Oct 2026 16:40:00 +0200\r\n')).toBe('+0200')
    expect(mail.zoneIn('Subject: Hi\r\nDate: Wed, 22 Oct 2026 09:40:00 -0500 (CDT)\r\n')).toBe('-0500')
    expect(mail.zoneIn('Date: Wed, 22 Oct 2026 14:40:00 GMT\r\n')).toBe('+0000')
    expect(mail.zoneIn('Date: Wed, 22 Oct 2026 14:40:00 -0000\r\n')).toBe('')
    expect(mail.zoneIn('Subject: No date\r\n')).toBe('')
  })

  it('comes with each message kept in the copy', async () => {
    host.add('INBOX', { date: 'Wed, 30 Sep 2026 17:00:00 +0530' })
    const account = imapAccount()
    const { uidvalidity } = await mail.arrivedSince(account, '', 0)
    const [summary] = (await mail.arrivedSince(account, uidvalidity, 0)).messages
    expect(summary).toMatchObject({ zone: '+0530', date: '2026-09-30T11:30:00.000Z' })
  })
})

describe('the images HTML shows from its own parts', () => {
  const related = (...images) => ({
    type: 'multipart/related',
    childNodes: [{ type: 'text/html', part: '1' }, ...images.map((image, i) => ({ type: 'image/png', part: String(i + 2), encoding: 'base64', size: 1000, ...image }))],
  })

  it('are those the HTML names by cid:, by Content-ID in any case, up to the limits', () => {
    const html = '<img src="cid:logo"> <img src="cid:Photo%20One"> <img src="cid:small">'
    const found = mail.imageParts(
      related({ id: '<LOGO>' }, { id: '<photo one>' }, { id: '<unused>' }, { id: '<huge>', size: 600 * 1024 }, { id: '<small>', type: 'application/pdf' }, {}),
      html,
    )
    expect(found.map((f) => [f.cid, f.part])).toEqual([['logo', '2'], ['photo one', '3']])
    // Past 2 MB a message's images stop.
    const many = Array.from({ length: 6 }, (_, i) => ({ id: `<i${i}>`, size: 400 * 1024 }))
    const all = many.map((m) => `cid:${m.id.slice(1, -1)}`).join(' ')
    expect(mail.imageParts(related(...many), all)).toHaveLength(5)
  })
})

describe('Show original', () => {
  it('reads 8-bit mail in an older charset as text, not as replacement characters', () => {
    expect(mail.sourceText(Buffer.from('Subject: Grüße\r\n\r\nschön', 'utf8'))).toBe('Subject: Grüße\r\n\r\nschön')
    expect(mail.sourceText(Buffer.from('Subject: Grüße\r\n\r\nschön', 'latin1'))).toBe('Subject: Grüße\r\n\r\nschön')
  })
})

describe('a message as it came', () => {
  it('is read over the connection opening mail uses, rather than one of its own, and left unread', async () => {
    const account = imapAccount()
    host.add('INBOX', [{ subject: 'One' }, { subject: 'Two' }])
    await mail.message(account, 'INBOX', 1, { peek: true })
    expect((await mail.original(account, 'INBOX', 2)).toString()).toContain('Subject: Two')
    expect(host.connections).toHaveLength(1)
    expect(host.messages('INBOX')[1].flags.has('\\Seen')).toBe(false)
  })

  it('is null for one that is gone', async () => {
    host.add('INBOX', [{ subject: 'One' }])
    expect(await mail.original(imapAccount(), 'INBOX', 9)).toBe(null)
  })
})
