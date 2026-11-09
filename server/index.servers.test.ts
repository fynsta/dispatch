// The whole backend over HTTP, as the window uses it, against Dovecot and Mailpit.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { CALDAV, delivered, deliveredRaw, eventually, IMAP, PASSWORD, raw, seeder, serversReady, SMTP } from '../test/mail-servers.ts'
import { updateSettings } from './settings.ts'
import { startServer } from './index.ts'
import * as cache from './mail/cache.ts'

const TOKEN = 'test-token'
let base
let account
let client
const events = []
let stream

async function api(path, body, method = body === undefined ? 'GET' : 'POST') {
  const response = await fetch(`${base}/api/${path}`, {
    method,
    headers: { 'x-dispatch-token': TOKEN, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = await response.json()
  if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status })
  return data
}

const query = (params) => new URLSearchParams(params).toString()
const inbox = async () => (await api(`messages?${query({ account: account.id })}`)).messages
const folder = async (path) => (await api(`messages?${query({ account: account.id, folder: path })}`)).messages
const itemOf = (m) => ({ accountId: m.accountId, folder: m.folder, uid: m.uid, messageId: m.messageId })
const email = `e2e-${Date.now()}@test.local`

beforeAll(async () => {
  await serversReady()
  const staticDir = mkdtempSync(join(tmpdir(), 'dispatch-ui-'))
  writeFileSync(join(staticDir, 'index.html'), '<!doctype html><title>Dispatch</title>')
  // As the app does, the server has a copy of mail, which keeps what waits in the outbox.
  cache.open(mkdtempSync(join(tmpdir(), 'dispatch-copy-')))
  const { url } = await startServer({ port: 0, token: TOKEN, staticDir, openExternal() {} })
  base = new URL(url).origin
  // The server's news, as the window hears it.
  const response = await fetch(`${base}/api/events`, { headers: { 'x-dispatch-token': TOKEN } })
  stream = response.body.getReader()
  ;(async () => {
    const decoder = new TextDecoder()
    for (;;) {
      const { value, done } = await stream.read().catch(() => ({ done: true }))
      if (done) return
      for (const line of decoder.decode(value).split('\n')) if (line.startsWith('data: ')) events.push(JSON.parse(line.slice(6)))
    }
  })()
})

afterAll(async () => {
  await stream?.cancel().catch(() => {})
  if (account) await api(`accounts/${account.id}`, undefined, 'DELETE')
  await client?.logout()
  cache.close()
})

describe('the backend against Dovecot and Mailpit', () => {
  it('refuses an account whose password the server refuses, and saves none', async () => {
    await expect(api('accounts', { email, name: 'E2E', username: '', password: 'wrong', imap: IMAP, smtp: SMTP })).rejects.toMatchObject({
      status: 400,
      message: expect.stringMatching(/^localhost did not take the password for e2e-.*\. Check it, and the username under Server settings/),
    })
    expect(await api('accounts')).toEqual([])
  })

  it('adds an account after logging in to both servers', async () => {
    account = await api('accounts', { email: ` ${email.toUpperCase()} `, name: 'E2E Test', username: '', password: PASSWORD, imap: IMAP, smtp: SMTP })
    expect(account).toMatchObject({ kind: 'password', email, name: 'E2E Test' })
    expect(await api('accounts')).toEqual([{ id: account.id, kind: 'password', name: 'E2E Test', email, calendar: null, smime: null, pgp: null }])
    client = await seeder(account)
  })

  it('lists the folders', async () => {
    const [{ folders }] = await api('folders')
    expect(folders.map((f) => f.role)).toEqual(['inbox', 'sent', 'drafts', 'archive', 'spam', 'trash'])
  })

  it('shows new mail in the inbox, opens it unread and counts it read once marked', async () => {
    await client.append('INBOX', raw({ to: email, subject: 'Lunch on Friday?', id: '<lunch@test.local>', body: 'There is a new place by the river.' }))
    const [message] = await inbox()
    expect(message).toMatchObject({ subject: 'Lunch on Friday?', seen: false, snippet: 'There is a new place by the river.' })
    expect((await api('unread')).accounts[account.id]).toBe(1)

    const opened = await api(`message?${query({ account: account.id, folder: 'INBOX', uid: message.uid })}`)
    expect(opened).toMatchObject({ subject: 'Lunch on Friday?', from: { address: 'anna@example.com', name: 'Anna Schmidt' }, html: null, unsubscribe: false })
    expect(opened.text.trim()).toBe('There is a new place by the river.')
    expect((await api('unread')).accounts[account.id]).toBe(1)
    await api('flag', { items: [itemOf(message)], flag: 'seen', value: true })
    expect((await api('unread')).accounts[account.id]).toBe(0)
  })

  it('marks done, and undoes it', async () => {
    const [message] = await inbox()
    const { undo } = await api('move', { items: [itemOf(message)], to: 'archive' })
    expect(await inbox()).toEqual([])
    expect((await folder('Archive')).map((m) => m.messageId)).toEqual(['<lunch@test.local>'])

    const { restored } = await api('restore', { moves: undo })
    // Its UID back in the inbox is a stand-in until the server has moved it (outbox.js).
    expect(restored).toEqual([{ accountId: account.id, folder: 'INBOX', was: message.uid, uid: expect.any(Number) }])
    expect((await inbox()).map((m) => m.messageId)).toEqual(['<lunch@test.local>'])
    expect(await folder('Archive')).toEqual([])
  })

  it('stars a message', async () => {
    const [message] = await inbox()
    await api('flag', { items: [itemOf(message)], flag: 'starred', value: true })
    expect((await inbox())[0].starred).toBe(true)
  })

  it('finds a conversation with the replies in Sent', async () => {
    // An hour on, so its arrival orders it after the message it answers.
    const later = new Date(Date.now() + 3_600_000)
    await client.append('Sent', raw({ from: email, to: 'anna@example.com', subject: 'Re: Lunch on Friday?', id: '<lunch-reply@test.local>', parents: ['<lunch@test.local>'] }), ['\\Seen'], later)
    const [message] = await inbox()
    const found = await api('conversation', { accountId: account.id, folder: 'INBOX', ids: [message.messageId] })
    expect(found.map((m) => [m.folder, m.messageId])).toEqual([
      ['INBOX', '<lunch@test.local>'],
      ['Sent', '<lunch-reply@test.local>'],
    ])
  })

  it('lists every account’s folder with a role, such as Sent, without naming the account', async () => {
    const { messages } = await api(`messages?${query({ role: 'sent' })}`)
    expect(messages).toEqual(expect.arrayContaining([expect.objectContaining({ accountId: account.id, folder: 'Sent', messageId: '<lunch-reply@test.local>' })]))
    // A role no account has a folder for lists nothing, rather than every inbox.
    expect((await api(`messages?${query({ role: 'history' })}`)).messages).toEqual([])
  })

  it('saves a draft, carries on with it, and discards it', async () => {
    const draft = { accountId: account.id, to: 'Carla Gomez <carla@example.com>', cc: '', bcc: 'boss@example.com', subject: 'Packing list', text: 'Sunscreen', attachments: [] }
    const saved = await api('drafts', draft)
    expect(saved).toEqual({ accountId: account.id, folder: 'Drafts', uid: expect.any(Number), uidvalidity: expect.any(String) })
    const again = await api('drafts', { ...draft, text: 'Sunscreen, hat', saved })
    expect((await folder('Drafts')).map((m) => m.uid)).toEqual([again.uid])

    const opened = await api(`draft?${query({ account: account.id, folder: 'Drafts', uid: again.uid })}`)
    expect(opened).toMatchObject({ to: 'Carla Gomez <carla@example.com>', bcc: 'boss@example.com', subject: 'Packing list', text: 'Sunscreen, hat', saved: { accountId: account.id, folder: 'Drafts', uid: again.uid } })

    await api('drafts/discard', again)
    expect(await folder('Drafts')).toEqual([])
  })

  it('sends, with Bcc only in the envelope, files a copy in Sent that shows it and discards the draft', async () => {
    const subject = `Plans ${Date.now()}`
    const draft = { accountId: account.id, to: 'carla@example.com', cc: 'David Lee <david@example.com>', bcc: 'secret@example.com', subject, text: 'Plans attached.', attachments: [{ filename: 'plan.txt', contentType: 'text/plain', content: Buffer.from('Day 1: Lisbon').toString('base64'), size: 13 }] }
    const saved = await api('drafts', draft)
    await api('send', { ...draft, saved })

    const [sent] = await eventually(() => delivered(`subject:"${subject}"`).then((list) => list.length && list))
    expect(sent.From).toMatchObject({ Name: 'E2E Test', Address: email })
    expect(sent.To.map((p) => p.Address)).toEqual(['carla@example.com'])
    expect(sent.Cc.map((p) => p.Address)).toEqual(['david@example.com'])
    expect(sent.Bcc.map((p) => p.Address)).toEqual(['secret@example.com'])
    expect(sent.Attachments).toBe(1)
    expect(await deliveredRaw(sent.ID)).toContain('Plans attached.')

    // Mailpit writes the envelope's Bcc into what it keeps (send.test.js has what went out); the copy in Sent shows it.
    const copy = (await folder('Sent')).find((m) => m.subject === subject)
    const lock = await client.getMailboxLock('Sent')
    try {
      await client.noop()
      const { source } = await client.fetchOne(String(copy.uid), { source: true }, { uid: true })
      expect(source.toString()).toMatch(/^To: carla@example\.com/im)
      expect(source.toString()).toMatch(/^Bcc: secret@example\.com/im)
    } finally {
      lock.release()
    }
    expect(await folder('Drafts')).toEqual([])
  })

  it('forwards a message with its file, which the saved draft and the sent message carry', async () => {
    const pdf = Buffer.from('%PDF-1.4 signed')
    await client.append(
      'INBOX',
      [
        'From: Anna Schmidt <anna@example.com>',
        `To: ${email}`,
        'Subject: The contract',
        'Message-ID: <contract@test.local>',
        'MIME-Version: 1.0',
        'Content-Type: multipart/mixed; boundary="mixed"',
        '',
        '--mixed',
        'Content-Type: text/plain; charset=utf-8',
        '',
        'Signed and attached.',
        '--mixed',
        'Content-Type: application/pdf',
        'Content-Disposition: attachment; filename="contract.pdf"',
        'Content-Transfer-Encoding: base64',
        '',
        pdf.toString('base64'),
        '--mixed--',
        '',
      ].join('\r\n'),
    )
    const original = (await inbox()).find((m) => m.subject === 'The contract')
    const attachments = await api(`attachments?${query({ account: account.id, folder: 'INBOX', uid: original.uid })}`)
    expect(attachments).toEqual([{ filename: 'contract.pdf', contentType: 'application/pdf', size: pdf.length, content: pdf.toString('base64') }])

    const subject = `Fwd: The contract ${Date.now()}`
    const draft = { accountId: account.id, to: 'carla@example.com', cc: '', bcc: '', subject, text: 'See below.', attachments }
    const saved = await api('drafts', draft)
    expect((await api(`draft?${query({ account: account.id, folder: 'Drafts', uid: saved.uid })}`)).attachments).toEqual(attachments)
    await api('send', { ...draft, saved })

    const [sent] = await eventually(() => delivered(`subject:"${subject}"`).then((list) => list.length && list))
    expect(sent.Attachments).toBe(1)
    expect(await deliveredRaw(sent.ID)).toContain(pdf.toString('base64'))
  })

  it('sends from another address of the account, and files that copy in Sent', async () => {
    const subject = `From the team ${Date.now()}`
    await api('settings', { identities: { [account.id]: [{ name: 'The Team', email: 'team@test.local' }] } })
    expect((await api('identities'))[account.id].map((i) => i.email)).toEqual([email, 'team@test.local'])
    const draft = { accountId: account.id, from: 'team@test.local', to: 'carla@example.com', cc: '', bcc: '', subject, text: 'Hello from all of us.', attachments: [] }
    const saved = await api('drafts', draft)
    expect(await api(`draft?${query({ account: account.id, folder: 'Drafts', uid: saved.uid })}`)).toMatchObject({ from: 'team@test.local' })
    await api('send', { ...draft, saved })

    const [sent] = await eventually(() => delivered(`subject:"${subject}"`).then((list) => list.length && list))
    expect(sent.From).toMatchObject({ Name: 'The Team', Address: 'team@test.local' })
    const copy = await eventually(async () => (await folder('Sent')).find((m) => m.subject === subject))
    expect(copy.from).toEqual({ name: 'The Team', address: 'team@test.local' })
    await expect(api('send', { ...draft, from: 'boss@test.local' })).rejects.toThrow('boss@test.local is not an address')
  })

  it('suggests the people written to', async () => {
    const people = await api('contacts')
    expect(people.map((p) => p.address)).toEqual(expect.arrayContaining(['carla@example.com', 'david@example.com', 'anna@example.com']))
    expect(people.map((p) => p.address)).not.toContain(email)
  })

  it('unsubscribes by mail when the list offers only that', async () => {
    const subject = `leave ${Date.now()}`
    await client.append('INBOX', raw({ to: email, from: 'News <news@shop.example>', subject: 'Autumn sale', headers: [`List-Unsubscribe: <mailto:leave@shop.example?subject=${encodeURIComponent(subject)}>`] }))
    const message = (await inbox()).find((m) => m.subject === 'Autumn sale')
    expect(await api('unsubscribe', itemOf(message))).toEqual({ how: 'mail' })
    const [request] = await eventually(() => delivered(`subject:"${subject}"`).then((list) => list.length && list))
    expect(request.To.map((p) => p.Address)).toEqual(['leave@shop.example'])
  })

  it('sends a read receipt where a message asks, marks it $MDNSent and asks no more; a draft keeps its own request', async () => {
    const subject = `Receipt ${Date.now()}`
    await client.append('INBOX', raw({ to: email, from: 'Anna Schmidt <anna@example.com>', subject, headers: ['Disposition-Notification-To: Anna Schmidt <anna@example.com>'] }))
    const message = (await inbox()).find((m) => m.subject === subject)
    const open = () => api(`message?${query({ account: account.id, folder: 'INBOX', uid: message.uid })}`)
    expect((await open()).asksReceipt).toEqual({ address: 'anna@example.com', name: 'Anna Schmidt', auto: false })

    expect(await api('receipt', { accountId: account.id, folder: 'INBOX', uid: message.uid, send: true })).toEqual({ sent: true })
    const [receipt] = await eventually(() => delivered(`subject:"Read: ${subject}"`).then((list) => list.length && list))
    expect(receipt.To.map((p) => p.Address)).toEqual(['anna@example.com'])
    expect(await deliveredRaw(receipt.ID)).toContain('Disposition: manual-action/MDN-sent-manually; displayed')
    const lock = await client.getMailboxLock('INBOX')
    try {
      await client.noop()
      expect((await client.fetchOne(String(message.uid), { flags: true }, { uid: true })).flags.has('$MDNSent')).toBe(true)
    } finally {
      lock.release()
    }
    expect((await open()).asksReceipt).toBeUndefined()
    // A receipt isn't kept in Sent, as other mail apps don't keep one.
    expect((await folder('Sent')).map((m) => m.subject)).not.toContain(`Read: ${subject}`)

    const draft = { accountId: account.id, to: 'anna@example.com', cc: '', bcc: '', subject: `Asking ${subject}`, text: 'Did it come?', attachments: [], receipt: true }
    const saved = await api('drafts', draft)
    expect(await api(`draft?${query({ account: account.id, folder: saved.folder, uid: saved.uid })}`)).toMatchObject({ receipt: true })
    await api('drafts/delete', { items: [{ accountId: account.id, folder: saved.folder, uid: saved.uid }] }).catch(() => {})
  })

  it('answers an invitation sent to another of the account’s addresses from that address, and shows the answer', async () => {
    const subject = `Offsite ${Date.now()}`
    const alias = `work-${Date.now()}@test.local`
    updateSettings({ identities: { [account.id]: [{ name: 'E2E at Work', email: alias }] } })
    const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'METHOD:REQUEST', 'BEGIN:VEVENT', `UID:${subject.replace(' ', '-')}@example.com`, 'DTSTAMP:20261021T090000Z', 'DTSTART:20261122T080000Z', 'DTEND:20261122T090000Z', 'ORGANIZER;CN=Anna Schmidt:mailto:anna@example.com', `ATTENDEE;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${alias}`, `SUMMARY:${subject}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n')
    const body = ['--b', 'Content-Type: text/plain; charset=utf-8', '', 'You are invited.', '--b', 'Content-Type: text/calendar; charset=utf-8; method=REQUEST', '', ics, '--b--'].join('\r\n')
    await client.append('INBOX', raw({ to: alias, from: 'Anna Schmidt <anna@example.com>', subject, body, contentType: 'multipart/alternative; boundary="b"' }))
    try {
      const message = (await inbox()).find((m) => m.subject === subject)
      expect(await api('rsvp', { accountId: account.id, folder: 'INBOX', uid: message.uid, answer: 'accepted' })).toEqual({ answer: 'accepted' })
      const [reply] = await eventually(() => delivered(`subject:"Accepted: ${subject}"`).then((list) => list.length && list))
      expect(reply.From).toMatchObject({ Name: 'E2E at Work', Address: alias })
      expect((await deliveredRaw(reply.ID)).replace(/\r\n /g, '')).toContain(`ATTENDEE;PARTSTAT=ACCEPTED;CN="E2E at Work":mailto:${alias}`)
      expect((await api(`message?${query({ account: account.id, folder: 'INBOX', uid: message.uid })}`)).invite).toMatchObject({ answer: 'accepted' })
    } finally {
      updateSettings({ identities: undefined })
    }
  })

  it('says which mailing list a message came through, and where to write to it', async () => {
    const list = ['List-Id: Dev talk <dev.lists.example.org>', 'List-Post: <mailto:dev@lists.example.org>']
    await client.append('INBOX', raw({ to: email, from: 'Ben <ben@example.org>', subject: 'Build is red', headers: list }))
    const message = (await inbox()).find((m) => m.subject === 'Build is red')
    const opened = await api(`message?${query({ account: account.id, folder: 'INBOX', uid: message.uid })}`)
    expect(opened.list).toEqual({ id: 'dev.lists.example.org', name: 'Dev talk', post: 'dev@lists.example.org' })
    await api('move', { items: [itemOf(message)], to: 'archive' })
  })

  it('snoozes a conversation and brings it back, unread, when a reply arrives', { timeout: 60_000 }, async () => {
    const message = (await inbox()).find((m) => m.messageId === '<lunch@test.local>')
    const { undo } = await api('snooze', { threads: [{ items: [itemOf(message)], ids: ['<lunch@test.local>'], threadId: null }], at: new Date(Date.now() + 86_400_000).toISOString() })
    expect(undo).toHaveLength(1)
    expect((await inbox()).some((m) => m.messageId === '<lunch@test.local>')).toBe(false)
    expect((await folder('Snoozed')).map((m) => m.messageId)).toEqual(['<lunch@test.local>'])
    const { snoozed } = await api('scheduled')
    expect(snoozed).toEqual([expect.objectContaining({ accountId: account.id, folder: 'Snoozed', messages: [expect.objectContaining({ messageId: '<lunch@test.local>' })] })])

    // The inbox watcher sees the reply, which wakes the conversation.
    await client.append('INBOX', raw({ to: email, subject: 'Re: Lunch on Friday?', id: '<lunch-again@test.local>', parents: ['<lunch@test.local>', '<lunch-reply@test.local>'] }))
    await eventually(async () => (await api('scheduled')).snoozed.length === 0, 45_000)
    const back = (await inbox()).find((m) => m.messageId === '<lunch@test.local>')
    expect(back).toMatchObject({ seen: false, woke: expect.any(String) })
    expect(events).toContainEqual({ type: 'mail', accountId: account.id })
    expect(events).toContainEqual({ type: 'scheduled' })
  })

  it('sends later, at the time asked', { timeout: 60_000 }, async () => {
    const subject = `Later ${Date.now()}`
    const { id } = await api('schedule', { draft: { accountId: account.id, to: 'carla@example.com', cc: '', bcc: '', subject, text: 'Sent later.', attachments: [] }, at: new Date(Date.now() + 1000).toISOString() })
    expect((await api('scheduled')).sends).toEqual([expect.objectContaining({ id, subject, to: 'carla@example.com' })])
    // The schedule looks for what is due every 20 seconds.
    await eventually(() => delivered(`subject:"${subject}"`).then((list) => list.length), 30_000)
    expect((await api('scheduled')).sends).toEqual([])
    // The notice follows once the copy is filed in Sent, a moment after Mailpit has the message.
    await eventually(() => events.some((e) => e.type === 'notice' && e.text === `Sent “${subject}”`))
  })

  it('takes a message off the schedule to write on', async () => {
    const draft = { accountId: account.id, to: 'carla@example.com', cc: '', bcc: '', subject: 'Not yet', text: 'Hold on.', attachments: [] }
    const { id } = await api('schedule', { draft, at: new Date(Date.now() + 3_600_000).toISOString() })
    expect(await api('unschedule', { id })).toEqual(draft)
    await expect(api('unschedule', { id })).rejects.toMatchObject({ status: 404 })
  })

  it('shows the account’s calendars from its CalDAV server, and no longer', async () => {
    const auth = { authorization: `Basic ${Buffer.from(`${email}:${PASSWORD}`).toString('base64')}` }
    const path = `/${encodeURIComponent(email)}/work/`
    await fetch(new URL(path, CALDAV), { method: 'MKCALENDAR', headers: auth })
    const tomorrow = new Date(Date.now() + 86_400_000)
    const stamp = (date) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
    const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Test//EN', 'BEGIN:VEVENT', 'UID:offsite', `DTSTAMP:${stamp(new Date())}`, `DTSTART:${stamp(tomorrow)}`, `DTEND:${stamp(new Date(+tomorrow + 3600_000))}`, 'SUMMARY:Offsite', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n')
    await fetch(new URL(`${path}offsite.ics`, CALDAV), { method: 'PUT', headers: { ...auth, 'content-type': 'text/calendar' }, body: ics })

    const shown = await api(`accounts/${account.id}/calendar`, { url: CALDAV })
    expect(shown.calendar).toBe(new URL(`/${encodeURIComponent(email)}/`, CALDAV).href)
    expect((await api('calendars')).map((c) => [c.name, c.source, c.writable])).toEqual([['work', account.id, true]])
    const span = query({ from: new Date().toISOString(), to: new Date(Date.now() + 2 * 86_400_000).toISOString() })
    expect((await api(`occurrences?${span}`)).map((o) => o.summary)).toEqual(['Offsite'])

    expect((await api(`accounts/${account.id}/calendar`, undefined, 'DELETE')).calendar).toBeNull()
    expect(await api('calendars')).toEqual([])
  })

  it('makes, moves and deletes an event in the account’s calendar, and mails its guest each time', async () => {
    const auth = { authorization: `Basic ${Buffer.from(`${email}:${PASSWORD}`).toString('base64')}` }
    await fetch(new URL(`/${encodeURIComponent(email)}/home/`, CALDAV), { method: 'MKCALENDAR', headers: auth })
    await api(`accounts/${account.id}/calendar`, { url: CALDAV })
    const home = (await api('calendars/writable')).find((c) => c.name === 'home')
    const guest = `guest-${Date.now()}@test.local`
    const start = new Date(Math.ceil(Date.now() / 3600_000) * 3600_000 + 86_400_000)
    const later = (hours) => new Date(start.getTime() + hours * 3600_000).toISOString()
    await api('event', { calendar: home.id, summary: 'Planning', start: later(0), end: later(1), guests: [{ name: 'Gast', address: guest }] })
    const span = query({ from: later(-1), to: later(5) })
    const [made] = (await api(`occurrences?${span}`)).filter((o) => o.calendar === home.id)
    expect(made).toMatchObject({ summary: 'Planning', start: later(0) })

    const invited = await eventually(async () => (await delivered(`to:${guest}`))[0])
    expect(invited.Subject).toBe('Invitation: Planning')
    expect(await deliveredRaw(invited.ID)).toMatch(/Content-Type: text\/calendar; charset=utf-8; method=REQUEST/i)

    await api('event', { id: made.id, start: later(2), end: later(3), allDay: false }, 'PATCH')
    const [moved] = (await api(`occurrences?${span}`)).filter((o) => o.calendar === home.id)
    expect(moved.start).toBe(later(2))
    await eventually(async () => (await delivered(`to:${guest}`)).length === 2)

    await api('event', { id: moved.id }, 'DELETE')
    expect((await api(`occurrences?${span}`)).filter((o) => o.calendar === home.id)).toEqual([])
    const cancelled = await eventually(async () => (await delivered(`to:${guest}`)).find((m) => m.Subject === 'Cancelled: Planning'))
    expect(await deliveredRaw(cancelled.ID)).toMatch(/method=CANCEL/i)
    await api(`accounts/${account.id}/calendar`, undefined, 'DELETE')
  })
})
