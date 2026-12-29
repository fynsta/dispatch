import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { simpleParser } from 'mailparser'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/platform.ts'
import { FakeHost, GMAIL_FOLDERS } from '../../test/fake-imap.ts'
import { standInImapFlow } from '../../test/fake-imapflow.ts'
import { standIn } from '../../test/stand-in.ts'
import { saveAccount } from '../accounts/accounts.ts'
import * as oauth from '../accounts/oauth.ts'
import { setSecret } from '../secrets.ts'
import { updateSettings } from '../settings.ts'
import { copyCursor } from './cursors.ts'
import * as cache from './cache.ts'
import * as cacheSources from './cacheSources.ts'
import * as reach from '../net/reach.ts'
import * as calendars from '../calendar/calendars.ts'
import { parse } from './messages.ts'
import { firstFound } from './searching.ts'
import { restOf, sourceOf } from './sources.ts'
import { filesOf, readMessage } from './reading.ts'
import { gmailAddsUntil } from '../bookings/inMail.ts'
import * as sync from './sync.ts'
import * as connections from './connections.ts'
import * as mailMessages from './messages.ts'
import * as outbox from './outbox.ts'
import { unreadCounts } from '../unread.ts'

vi.mock('imapflow', { spy: true })
vi.mock('../accounts/oauth.ts', { spy: true })

let host
let account

beforeEach(() => {
  standInImapFlow()
  resetData()
  cache.open(mkdtempSync(join(tmpdir(), 'dispatch-sources-')))
  host = new FakeHost('imap.example.com')
  account = saveAccount({ kind: 'password', name: 'Me', email: 'me@example.com', username: '', imap: { host: 'imap.example.com', port: 993 }, smtp: {} })
  setSecret(account.id, 'secret')
})

afterEach(async () => {
  await connections.forget(account.id)
  cache.close()
})

const kept = (uid, fields) => {
  cache.put(account.id, 'INBOX', [{ uid, subject: 'Hello', date: new Date().toISOString(), seen: true, from: { address: 'anna@example.com' }, to: [], ...fields }])
  cache.putHeaders(account.id, 'INBOX', new Map([[uid, 'From: anna@example.com\r\nSubject: Hello']]))
}

describe('a conversation opened while its account is first downloaded', () => {
  beforeEach(() => {
    host.add('INBOX', { messageId: '<1@x>', subject: 'Lunch?' })
    host.add('Sent', { messageId: '<2@x>', references: '<1@x>', subject: 'Re: Lunch?' })
  })
  afterEach(() => sync.stopAll())
  const lunch = () => sourceOf(account.id).conversation('INBOX', { threadId: null, ids: ['<1@x>'] })

  it('searches the server for none of it, and is whole once downloaded', async () => {
    const told = vi.fn()
    sync.start(told)
    await sync.soon(account, 'INBOX')
    const rest = Promise.all(['Sent', 'Archive', 'Drafts'].map((path) => sync.soon(account, path)))
    host.calls.length = 0
    const searched = () => host.called('search').filter((c) => c.args[0].or || c.args[0].header)
    expect((await lunch()).map((m) => m.messageId)).toEqual(['<1@x>'])
    expect(searched()).toEqual([])
    told.mockClear()
    await rest
    expect(told).toHaveBeenCalledWith(account.id)
    expect((await lunch()).map((m) => m.messageId)).toEqual(['<1@x>', '<2@x>'])
    expect(searched()).toEqual([])
  })

  it('is searched for on the server where nothing is being downloaded', async () => {
    expect((await lunch()).map((m) => m.messageId)).toEqual(['<1@x>', '<2@x>'])
  })
})

describe('mail in Spam', () => {
  it('says why it may be spam only there', async () => {
    const unsigned = { from: 'Shop <x@random.example>', headers: ['Authentication-Results: imap.example.com; spf=pass smtp.mailfrom=b@other.example'] }
    host.add('INBOX', unsigned)
    host.add('Junk', unsigned)
    expect((await sourceOf(account.id).message('INBOX', 1)).hints ?? []).toEqual([])
    expect((await sourceOf(account.id).message('Junk', 1)).hints).toEqual(['Nothing confirms that this came from random.example.'])
  })
})

describe('a message sent on behalf of another address', () => {
  it('says who sent it, from its Sender', async () => {
    host.add('INBOX', { from: 'Support <support@acme.de>', headers: ['Sender: Lena Vogel <lena@acme.de>'] })
    host.add('INBOX', { from: 'Lena Vogel <lena@acme.de>', headers: ['Sender: lena@ACME.de'] })
    host.add('INBOX', { from: 'Lena Vogel <lena@acme.de>' })
    const [behalf, herself, plain] = await Promise.all([1, 2, 3].map((uid) => sourceOf(account.id).message('INBOX', uid)))
    expect(behalf.by).toEqual({ name: 'Lena Vogel', address: 'lena@acme.de' })
    expect(herself.by).toBeUndefined()
    expect(plain.by).toBeUndefined()
  })
})

describe('a message in another language', () => {
  it('says which language from what it says itself, not what it quotes', async () => {
    const quoted = 'Hi Claire, thanks for the update. Can we move the meeting to Thursday afternoon? I have a conflict on Wednesday. Best, Fynn'
    host.add('INBOX', { body: `Bonjour Fynn, merci pour ton message. Jeudi après-midi me convient très bien, on se voit au bureau. Bonne journée, Claire\n\nOn Mon, Fynn wrote:\n> ${quoted}` })
    host.add('INBOX', { body: 'Merci !' })
    const [french, short] = await Promise.all([1, 2].map((uid) => sourceOf(account.id).message('INBOX', uid)))
    expect(french.language).toBe('fr')
    expect(short.language).toBeUndefined()
  })
})

describe('a booking Gmail may still put in the calendar', () => {
  it('says so for a few minutes after a Google account’s mail comes', () => {
    const makes = vi.spyOn(calendars, 'gmailMakesEvents').mockReturnValue(true)
    const google = { id: 'g1', kind: 'google' }
    const came = new Date(Date.now() - 2 * 60_000)
    const until = new Date(came.getTime() + 10 * 60_000).toISOString()
    expect(gmailAddsUntil(google, came, [{ name: 'Bellavista' }])).toBe(until)
    expect(gmailAddsUntil(google, came, [{ name: 'Bellavista', event: {} }])).toBeNull()
    expect(gmailAddsUntil(google, new Date(Date.now() - 11 * 60_000), [{ name: 'Bellavista' }])).toBeNull()
    expect(gmailAddsUntil({ id: 'p1', kind: 'password' }, came, [{ name: 'Bellavista' }])).toBeNull()
    makes.mockReturnValue(false)
    expect(gmailAddsUntil(google, came, [{ name: 'Bellavista' }])).toBeNull()
    expect(makes).toHaveBeenLastCalledWith('g1')
    makes.mockRestore()
  })
})

describe('a message that brings a one-time code', () => {
  it('leaves a hotel booking’s PIN in the message', async () => {
    const body = readFileSync(new URL('../../test/hotels/booking-confirmed.html', import.meta.url), 'utf8')
    const { subject, sent, hotels } = JSON.parse(readFileSync(new URL('../../test/hotels/booking-confirmed.json', import.meta.url), 'utf8'))
    host.add('INBOX', { from: 'Booking <bookings@acme.de>', subject, date: sent, contentType: 'text/html; charset=utf-8', body })
    const message = await sourceOf(account.id).message('INBOX', 1)
    expect(message.hotels).toEqual(hotels)
    expect(message.html).toContain('PIN: 4417')
    expect(message.code).toBeUndefined()
  })

  it('leaves a flight’s confirmation code with its booking', async () => {
    host.add('INBOX', { from: 'Airline <bookings@acme.de>', subject: 'Your flight', body: 'Your confirmation code: X7K2PQ\nLX 1902\nZRH\nFCO\n20 November 2026' })
    const message = await sourceOf(account.id).message('INBOX', 1)
    expect(message.flights).toMatchObject([{ airline: 'LX', number: '1902', departs: '2026-11-20' }])
    expect(message.text).toContain('X7K2PQ')
    expect(message.code).toBeUndefined()
  })

  it('warns of a look-alike of any of the user’s own addresses', async () => {
    updateSettings({ identities: { [account.id]: [{ name: 'Me', email: 'me@weber-moebel.de' }] } })
    host.add('INBOX', { from: 'Boss <boss@weber-rnoebel.de>', subject: 'Transfer' })
    expect((await sourceOf(account.id).message('INBOX', 1)).hints).toEqual(['This was sent from weber-rnoebel.de, which looks like weber-moebel.de but isn’t.'])
  })

  it('reads no flight from mail it warns about', async () => {
    const flight = { from: '"booking.com" <trips@acme.de>', subject: 'Your flight', body: 'Booking reference: X7K2PQ\nLX 1902\nZRH\nFCO\n20 November 2026' }
    host.add('INBOX', { ...flight, messageId: '<one@acme.de>' })
    host.add('INBOX', { ...flight, messageId: '<two@acme.de>' })
    const open = (uid) => sourceOf(account.id).message('INBOX', uid)
    const warned = await open(1)
    expect(warned.hints).toEqual([expect.stringContaining('booking.com')])
    expect(warned.flights).toBeUndefined()
    updateSettings({ dismissedWarnings: ['<one@acme.de>'] })
    expect((await open(1)).flights).toMatchObject([{ number: '1902' }])
    expect((await open(2)).flights).toBeUndefined()
    updateSettings({ trustedSenders: ['trips@acme.de'] })
    expect((await open(2)).flights).toMatchObject([{ number: '1902' }])
  })

  it('says its code, from its HTML where it has no text', async () => {
    host.add('INBOX', { from: 'Acme <accounts@acme.de>', subject: 'Your sign-in code', contentType: 'text/html; charset=utf-8', body: '<h2>Sign in</h2><p>Use this code to finish signing in.</p><p style="font-size:32px">724403</p><p>© 2026 Acme</p>' })
    host.add('INBOX', { from: 'Lena Vogel <lena@acme.de>', subject: 'Offsite', body: 'Room 4021 at 1400.' })
    const [code, none] = await Promise.all([1, 2].map((uid) => sourceOf(account.id).message('INBOX', uid)))
    expect(code.code).toBe('724403')
    expect(none.code).toBeUndefined()
  })
})

describe('a message to groups of addresses', () => {
  it('lists the members of a group as the people it went to', async () => {
    host.add('INBOX', { from: 'Lena <lena@acme.de>', headers: ['Cc: undisclosed-recipients:;, Board: anna@acme.de, ben@acme.de;, Carl <carl@acme.de>'] })
    const message = await sourceOf(account.id).message('INBOX', 1)
    expect(message.cc.map((p) => p.address)).toEqual(['anna@acme.de', 'ben@acme.de', 'carl@acme.de'])
  })
})

describe('recent mail with attachments, offline', () => {
  const ticket = (subject) =>
    [
      `From: Trip.com <noreply@trip.com>`,
      'To: me@example.com',
      `Subject: ${subject}`,
      `Date: ${new Date().toUTCString()}`,
      `Message-ID: <${subject}@trip.com>`,
      'Content-Type: multipart/mixed; boundary=b',
      '',
      '--b',
      'Content-Type: text/plain',
      '',
      'Your ticket is attached.',
      '--b',
      'Content-Type: application/pdf; name=ticket.pdf',
      'Content-Disposition: attachment; filename=ticket.pdf',
      'Content-Transfer-Encoding: base64',
      '',
      Buffer.from('%PDF-1.4 ticket').toString('base64'),
      '--b--',
      '',
    ].join('\r\n')
  const synced = async () => {
    sync.start(() => {})
    try {
      await sync.soon(account, 'INBOX')
    } finally {
      await sync.stopAll()
    }
    await connections.forget(account.id)
  }

  it('opens in full from the copy', async () => {
    const source = ticket('Ticket')
    host.add('INBOX', { source })
    await synced()
    host.down = true
    reach.wentDown(account.id)
    try {
      const message = await sourceOf(account.id).message('INBOX', 1)
      expect(message).toMatchObject({ subject: 'Ticket', attachments: [{ filename: 'ticket.pdf', contentType: 'application/pdf' }] })
      expect((await mailMessages.message(account, 'INBOX', 1)).attachments[0].content.toString()).toBe('%PDF-1.4 ticket')
      expect(await mailMessages.source(account, 'INBOX', 1)).toBe(source)
    } finally {
      reach.reset()
    }
  })

  it('opens in full from the copy while an offline move waits', async () => {
    host.add('INBOX', { source: ticket('Ticket') })
    await synced()
    cache.copy(account.id, 'INBOX', 'Archive', [{ from: 1, to: -7 }])
    expect(await sourceOf(account.id).message('Archive', -7)).toMatchObject({ subject: 'Ticket', attachments: [{ filename: 'ticket.pdf' }] })
    expect((await readMessage(account, 'Archive', -7)).attachments[0].content.toString()).toBe('%PDF-1.4 ticket')
  })

  it('opens right after a move is undone, before its real UID is known', async () => {
    updateSettings({ keepOriginals: 0 })
    host.add('INBOX', { source: ticket('Ticket') })
    await synced()
    const undo = await outbox.move(account, 'INBOX', [{ uid: 1, messageId: '<Ticket@trip.com>' }], { role: 'archive' })
    await outbox.ready(account.id)
    const [{ uid }] = await outbox.restore(account, undo)
    expect(uid).toBeLessThan(0)
    expect(await sourceOf(account.id).message('INBOX', uid)).toMatchObject({ subject: 'Ticket', attachments: [{ filename: 'ticket.pdf' }] })
    expect(await mailMessages.source(account, 'INBOX', uid)).toContain('Subject: Ticket')
  })

  it('isn’t kept where Settings → Advanced keeps none', async () => {
    updateSettings({ keepOriginals: 0 })
    host.add('INBOX', { source: ticket('Ticket') })
    await synced()
    expect(cacheSources.keptSource(account.id, 'INBOX', 1)).toBeNull()
  })
})

describe('a message the server won’t send', () => {
  it('opens from the copy when the copy has its text', async () => {
    host.add('INBOX', { subject: 'Hello', body: 'Hi there', unreadable: 'all' })
    kept(1)
    cache.putBodies(account.id, 'INBOX', new Map([[1, 'Hi there']]))
    expect(await sourceOf(account.id).message('INBOX', 1)).toMatchObject({ subject: 'Hello', text: 'Hi there', offline: true })
  })

  it('opens from the copy when the server refuses to connect', async () => {
    host.add('INBOX', { subject: 'Hello' })
    host.refuseLogin = '[ALERT] Too many simultaneous connections. (Failure)'
    kept(1)
    cache.putHtml(account, 'INBOX', new Map([[1, '<p>Hi there</p>']]))
    expect(await sourceOf(account.id).message('INBOX', 1)).toMatchObject({ subject: 'Hello', html: expect.stringContaining('Hi there'), offline: true })
  })

  it('still warns of a link whose text is an address on another site', async () => {
    host.add('INBOX', { subject: 'Hello' })
    host.refuseLogin = '[ALERT] Too many simultaneous connections. (Failure)'
    kept(1)
    cache.putHtml(account, 'INBOX', new Map([[1, '<p><a href="https://evil.example/collect">https://paypal.com</a></p>']]))
    expect(await sourceOf(account.id).message('INBOX', 1)).toMatchObject({
      deceptive: [{ href: 'https://evil.example/collect', says: 'paypal.com', goes: 'evil.example' }],
      offline: true,
    })
  })

  it('brings the code a sign-in mail carries', async () => {
    host.add('INBOX', { subject: 'Hello', unreadable: 'all' })
    kept(1)
    cache.putHtml(account, 'INBOX', new Map([[1, '<p>Your verification code is 482913</p>']]))
    expect(await sourceOf(account.id).message('INBOX', 1)).toMatchObject({ code: '482913', offline: true })
  })

  it('warns, and brings no code, when the provider could not confirm the sender', async () => {
    host.add('INBOX', {
      subject: 'Your sign-in code',
      from: 'PayPal <service@paypal.com>',
      headers: ['Authentication-Results: imap.example.com; dkim=none; dmarc=fail header.from=paypal.com'],
      body: 'Your verification code is 482913',
    })
    updateSettings({ keepOriginals: 0 })
    sync.start(() => {})
    try {
      await sync.soon(account, 'INBOX')
    } finally {
      await sync.stopAll()
    }
    await connections.forget(account.id)
    host.refuseLogin = '[ALERT] Too many simultaneous connections. (Failure)'
    const message = await sourceOf(account.id).message('INBOX', 1)
    expect(message).toMatchObject({ hints: [expect.stringContaining('could not confirm')], offline: true })
    expect(message.code).toBeUndefined()
  })

  it('brings no code from mail with a deceptive link', async () => {
    host.add('INBOX', { subject: 'Hello', unreadable: 'all' })
    kept(1)
    cache.putHtml(account, 'INBOX', new Map([[1, '<p>Your verification code is 482913</p><p><a href="https://evil.example/collect">https://paypal.com</a></p>']]))
    expect((await sourceOf(account.id).message('INBOX', 1)).code).toBeFalsy()
  })

  it('keeps whom to answer, its Reply-To', async () => {
    host.add('INBOX', { subject: 'Hello', from: 'Anna <anna@example.com>', headers: ['Reply-To: Support <support@example.com>'], body: 'Hi there' })
    updateSettings({ keepOriginals: 0 })
    sync.start(() => {})
    try {
      await sync.soon(account, 'INBOX')
    } finally {
      await sync.stopAll()
    }
    await connections.forget(account.id)
    host.refuseLogin = '[ALERT] Too many simultaneous connections. (Failure)'
    cache.putBodies(account.id, 'INBOX', new Map([[1, 'Hi there']]))
    expect(await sourceOf(account.id).message('INBOX', 1)).toMatchObject({ replyTo: [{ name: 'Support', address: 'support@example.com' }], offline: true })
  })

  it('isn’t opened from a copy that kept no headers', async () => {
    host.add('INBOX', { subject: 'Hello', unreadable: 'all' })
    cache.put(account.id, 'INBOX', [{ uid: 1, subject: 'Hello', date: new Date().toISOString(), seen: true, from: { address: 'anna@example.com' }, to: [] }])
    cache.putBodies(account.id, 'INBOX', new Map([[1, 'Your verification code is 482913']]))
    await expect(sourceOf(account.id).message('INBOX', 1)).rejects.toThrow()
  })

  it('says why in words when the copy has only its headers', async () => {
    host.add('INBOX', { subject: 'Hello' })
    host.refuseLogin = '[ALERT] Too many simultaneous connections. (Failure)'
    kept(1)
    await expect(sourceOf(account.id).message('INBOX', 1)).rejects.toThrow(
      'imap.example.com has too many connections open for me@example.com. Try again in a few minutes.',
    )
  })
})

describe('a page asked for by the copy’s cursor once the copy is gone', () => {
  it('is the end of the list, not an error', async () => {
    host.add('INBOX', { subject: 'Hello' })
    const source = sourceOf(account.id)
    const at = copyCursor.write({ date: '2026-10-01T10:00:00.000Z', uid: 3, folder: 'INBOX', id: null })
    await expect(source.page('INBOX', at)).resolves.toMatchObject({ messages: [], next: null })
    await expect(source.search('INBOX', 'hello', { at })).resolves.toMatchObject({ messages: [], next: null })
  })
})

describe('searching an account', () => {
  const subjectsOf = (found) => found.messages.map((m) => m.subject).sort()

  it('asks the server for an operator the copy can’t answer', async () => {
    host.add('INBOX', [{ subject: 'Big', body: 'x'.repeat(4000) }, { subject: 'Small', body: 'hi' }])
    kept(1, { subject: 'Big' })
    kept(2, { subject: 'Small' })
    cache.saveFolder(account.id, 'INBOX', { uidvalidity: '1', modseq: null, complete: true })
    expect(subjectsOf(await sourceOf(account.id).search('INBOX', 'larger:2K'))).toEqual(['Big'])
    expect(host.called('search').map((c) => c.args[0])).toContainEqual({ larger: 2000 })
  })

  it('asks the server for an attachment’s name before the copy is complete', async () => {
    host.add('INBOX', [
      {
        subject: 'Report attached',
        contentType: 'multipart/mixed; boundary="parts"',
        body: '--parts\r\nContent-Type: text/plain\r\n\r\nHello\r\n--parts\r\nContent-Type: application/pdf; name="report.pdf"\r\nContent-Disposition: attachment; filename="report.pdf"\r\n\r\nPDF content\r\n--parts--',
      },
      { subject: 'Nothing attached', body: 'Hello' },
    ])
    expect(subjectsOf(await sourceOf(account.id).search('INBOX', 'filename:pdf'))).toEqual(['Report attached'])
  })

  it('pages the server’s search past its first page', async () => {
    host.add('INBOX', Array.from({ length: 60 }, (_, i) => ({ subject: `Report ${i}`, body: 'quarterly numbers' })))
    const source = sourceOf(account.id)
    const first = await source.search('INBOX', 'quarterly')
    expect(first.messages).toHaveLength(50)
    expect(first.left).toBe(10)
    const second = await source.search('INBOX', 'quarterly', { at: first.next })
    expect(second).toMatchObject({ next: null, left: 0 })
    expect(new Set([...first.messages, ...second.messages].map((m) => m.subject)).size).toBe(60)
  })

  it('pages the server’s search of older mail too', async () => {
    const old = Array.from({ length: 60 }, (_, i) => ({ subject: `Report ${i}`, date: '2024-01-01T10:00:00.000Z' }))
    host.add('INBOX', old.map((m) => ({ ...m, body: 'quarterly numbers' })))
    old.forEach((m, i) => kept(i + 1, m))
    cache.saveFolder(account.id, 'INBOX', { uidvalidity: '1', modseq: null, complete: true })
    const source = sourceOf(account.id)
    expect(await source.search('INBOX', 'quarterly')).toMatchObject({ messages: [], deeper: true })
    const first = await source.search('INBOX', 'quarterly', { deep: true })
    expect(first.messages).toHaveLength(50)
    expect(first.left).toBe(10)
    const second = await source.search('INBOX', 'quarterly', { deep: true, at: first.next })
    expect(second).toMatchObject({ next: null, left: 0 })
    expect(new Set([...first.messages, ...second.messages].map((m) => m.subject)).size).toBe(60)
  })
})

describe('searching the servers for what the copy doesn’t keep', () => {
  const DAY = 86_400_000
  const before = (days) => {
    const date = new Date(Date.now() - days * DAY)
    return `before:${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`
  }
  const asked = async (fake, id) => {
    for (const { path } of GMAIL_FOLDERS) cache.saveFolder(id, path, { uidvalidity: '1', modseq: null, complete: true })
    await sourceOf(id).search('INBOX', 'notice', { deep: true })
    return fake.called('search').map((c) => c.args[0])
  }

  it('asks Gmail about mail with files older than the originals kept', async () => {
    const gmail = new FakeHost('imap.gmail.com', { folders: GMAIL_FOLDERS })
    standIn(oauth, { accessToken: async () => 'token' })
    const me = saveAccount({ kind: 'google', name: 'Me', email: 'me@gmail.com', imap: { host: 'imap.gmail.com', port: 993 } })
    updateSettings({ keepMail: 365, keepOriginals: 90 })
    expect(await asked(gmail, me.id)).toContainEqual({ gmraw: `notice {${before(365)} (has:attachment ${before(90)})}` })
    updateSettings({ keepOriginals: 0 })
    expect(await asked(gmail, me.id)).toContainEqual({ gmraw: `notice {${before(365)} has:attachment}` })
    await connections.forget(me.id)
  })
})

describe('the unread mail of a folder', () => {
  it('is found on the server where the copy lacks the folder, and only there', async () => {
    host.addFolder({ path: 'Work' })
    host.add('Work', [{ subject: 'Read', flags: ['\\Seen'] }, { subject: 'New' }])
    kept(5, { subject: 'Unread in the inbox', seen: false })
    cache.saveFolder(account.id, 'INBOX', { uidvalidity: '1', modseq: null, complete: true })
    expect(await sourceOf(account.id).unreadUids('Work')).toEqual([2])
  })
})

describe('the rest of a conversation the list has not loaded', () => {
  const conversation = () => ({ items: [{ accountId: account.id, folder: 'INBOX', uid: 3, messageId: '<c@example.com>' }], ids: ['<c@example.com>', '<a@example.com>'], threadId: null })
  const thread = () => {
    host.add('INBOX', [
      { subject: 'Budget', messageId: '<a@example.com>', date: '2026-09-01T10:00:00.000Z' },
      { subject: 'Other', messageId: '<z@example.com>' },
      { subject: 'Re: Budget', messageId: '<c@example.com>', inReplyTo: '<a@example.com>', references: '<a@example.com>' },
    ])
    host.add('Sent', { subject: 'Re: Budget', messageId: '<b@example.com>', inReplyTo: '<a@example.com>', references: '<a@example.com>' })
  }

  it('is found through the server in a folder not all kept', async () => {
    thread()
    expect(await restOf([conversation()])).toEqual([{ accountId: account.id, folder: 'INBOX', uid: 1, messageId: '<a@example.com>' }])
  })

  it('is found in the copy of a folder it keeps whole', async () => {
    thread()
    for (const [uid, messageId, parents] of [[1, '<a@example.com>', []], [3, '<c@example.com>', ['<a@example.com>']]]) kept(uid, { messageId, parents })
    cache.saveFolder(account.id, 'INBOX', { uidvalidity: '1', modseq: null, complete: true })
    host.down = true
    expect(await restOf([conversation()])).toEqual([{ accountId: account.id, folder: 'INBOX', uid: 1, messageId: '<a@example.com>' }])
  })
})

describe('a conversation', () => {
  it('asks the server when a reply came after the copy was synced', async () => {
    host.add('INBOX', [
      { subject: 'Budget', messageId: '<a@example.com>' },
      { subject: 'Re: Budget', messageId: '<c@example.com>', inReplyTo: '<a@example.com>', references: '<a@example.com>' },
    ])
    cache.saveFolder(account.id, 'INBOX', { uidvalidity: '1', modseq: null, complete: true })
    cache.saveFolderList(account.id, [{ path: 'INBOX', role: 'inbox' }])
    kept(2, { messageId: '<c@example.com>', parents: ['<a@example.com>'], date: new Date(Date.now() + 60_000).toISOString() })
    const found = await sourceOf(account.id).conversation('INBOX', { threadId: null, ids: ['<c@example.com>', '<a@example.com>'] })
    expect(found.map((m) => m.messageId)).toEqual(['<a@example.com>', '<c@example.com>'])
  })

  it('stays in the copy when what a reply answers never came', async () => {
    kept(1, { messageId: '<c@example.com>', parents: ['<issue@github.example>'] })
    cache.saveFolder(account.id, 'INBOX', { uidvalidity: '1', modseq: null, complete: true })
    cache.saveFolderList(account.id, [{ path: 'INBOX', role: 'inbox' }])
    host.down = true
    const found = await sourceOf(account.id).conversation('INBOX', { threadId: null, ids: ['<c@example.com>'] })
    expect(found.map((m) => m.messageId)).toEqual(['<c@example.com>'])
  })
})

describe('the messages of a conversation in Trash', () => {
  const of = { threadId: null, ids: ['<c@example.com>', '<a@example.com>'] }
  const trashed = async (folder) => (await sourceOf(account.id).trashed(folder, of)).map((m) => m.messageId)

  it('are found through the server, without drafts', async () => {
    host.add('Trash', [
      { subject: 'Budget', messageId: '<a@example.com>' },
      { subject: 'Other', messageId: '<z@example.com>' },
      { subject: 'Re: Budget', messageId: '<d@example.com>', inReplyTo: '<a@example.com>', references: '<a@example.com>', flags: ['\\Draft'] },
    ])
    expect(await trashed('INBOX')).toEqual(['<a@example.com>'])
    expect(await trashed('Trash')).toEqual([])
  })

  it('are found in a copy that keeps Trash whole', async () => {
    cache.saveFolderList(account.id, [{ path: 'INBOX', role: 'inbox' }, { path: 'Trash', role: 'trash' }])
    cache.saveFolder(account.id, 'Trash', { uidvalidity: '1', modseq: null, complete: true })
    cache.put(account.id, 'Trash', [{ uid: 1, subject: 'Budget', messageId: '<a@example.com>', date: new Date().toISOString(), seen: true, from: { address: 'anna@example.com' }, to: [] }])
    host.down = true
    expect(await trashed('INBOX')).toEqual(['<a@example.com>'])
  })
})

describe('the mail that books or calls off an event', () => {
  it('is looked for in the copy of an inbox it keeps whole', async () => {
    kept(1, { subject: 'Your flight QR124', messageId: '<qr124@example.com>' })
    cache.putBodies(account.id, 'INBOX', new Map([[1, 'Doha to Munich']]))
    cache.saveFolder(account.id, 'INBOX', { uidvalidity: '1', modseq: null, complete: true })
    cache.saveFolderList(account.id, [{ path: 'INBOX', role: 'inbox' }])
    host.down = true
    const found = await firstFound([account], 'QR124', async (account, m) => m.messageId)
    expect(found).toMatchObject({ found: '<qr124@example.com>', m: { uid: 1 } })
  })
})

describe('a split by what only the server can tell', () => {
  const inbox = async () => {
    host.add('INBOX', [
      { subject: 'Small', messageId: '<small@example.com>', body: 'Hi' },
      { subject: 'Large', messageId: '<large@example.com>', body: 'x'.repeat(4000) },
    ])
    kept(1, { subject: 'Small', messageId: '<small@example.com>' })
    kept(2, { subject: 'Large', messageId: '<large@example.com>' })
    cache.saveFolder(account.id, 'INBOX', { uidvalidity: '1', modseq: null, complete: true })
  }
  const split = (homes) => ({ queries: ['larger:2K'], homes, own: [] })

  it('lists the mail the server finds, but not in the inbox’s own list', async () => {
    await inbox()
    const subjects = async (homes) => (await sourceOf(account.id).page('INBOX', null, split(homes))).messages.map((m) => m.subject)
    expect(await subjects([0])).toEqual(['Large'])
    expect(await subjects([-1])).toEqual(['Small'])
  })

  it('lists the inbox from the copy while the server can’t be searched', async () => {
    await inbox()
    host.down = true
    await expect(sourceOf(account.id).page('INBOX', null, split([-1]))).resolves.toMatchObject({ messages: expect.any(Array) })
  })

  it('counts the mail the server finds as the split’s, apart from the inbox’s own', async () => {
    host.add('INBOX', [
      { subject: 'Small', messageId: '<small@example.com>', body: 'Hi' },
      { subject: 'Large', messageId: '<large@example.com>', body: 'x'.repeat(4000) },
    ])
    kept(1, { subject: 'Small', messageId: '<small@example.com>', seen: false })
    kept(2, { subject: 'Large', messageId: '<large@example.com>', seen: false })
    cache.saveFolder(account.id, 'INBOX', { uidvalidity: '1', modseq: null, complete: true })
    updateSettings({ searches: [{ id: 's1', name: 'Big', query: 'larger:2K', split: true }] })
    const counts = await unreadCounts({ withdrawRead: () => {} })
    expect(counts.splits[account.id]).toEqual({ '': 1, s1: 1 })
  })
})

describe('the files of a message that names none', () => {
  it('calls an attached message by its subject', async () => {
    const raw = ['From: a@example.org', 'To: me@example.com', 'Subject: Files', 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary=b', '', '--b', 'Content-Type: text/plain', '', 'See attached.', '--b', 'Content-Type: message/rfc822', '', 'From: Inner <inner@example.org>', 'Subject: =?UTF-8?Q?Gr=C3=BC=C3=9Fe?= aus Köln', 'Content-Type: text/plain', '', 'Inner body', '--b', 'Content-Type: application/octet-stream', 'Content-Transfer-Encoding: base64', '', 'AAAA', '--b--', ''].join('\r\n')
    const parsed = await simpleParser(Buffer.from(raw))
    expect(filesOf(parsed, null, null, null).map((f) => f.filename)).toEqual(['Grüße aus Köln.eml', 'attachment-2'])
  })

  it('lists no file for the AMP version of a message', async () => {
    const raw = ['From: drive-shares-dm-noreply@google.com', 'To: me@example.com', 'Subject: Share request', 'MIME-Version: 1.0', 'Content-Type: multipart/alternative; boundary=b', '', '--b', 'Content-Type: text/plain; charset="UTF-8"', '', 'Someone requests access.', '--b', 'Content-Type: text/x-amp-html; charset="UTF-8"', '', '<!doctype html><html amp4email><body>Share a document?</body></html>', '--b', 'Content-Type: text/html; charset="UTF-8"', '', '<html><body>Share a document?</body></html>', '--b--', ''].join('\r\n')
    expect(filesOf(await parse(Buffer.from(raw)), null, null, null)).toEqual([])
  })

  it('lists no file for a version of the body in multipart/alternative', async () => {
    const raw = ['From: a@example.org', 'To: me@example.com', 'Subject: Notes', 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary=m', '', '--m', 'Content-Type: multipart/alternative; boundary=b', '', '--b', 'Content-Type: text/plain', '', 'Notes attached.', '--b', 'Content-Type: text/watch-html', '', '<b>Notes attached.</b>', '--b', 'Content-Type: text/html', '', '<p>Notes attached.</p>', '--b--', '--m', 'Content-Type: text/watch-html', '', '<b>Notes</b>', '--m--', ''].join('\r\n')
    expect(filesOf(await parse(Buffer.from(raw)), null, null, null).map((f) => f.filename)).toEqual(['attachment-2'])
  })
})
