// The copy of mail on this Mac against Dovecot: how sync.js fills it, how changes.ts keeps it in step, and how the backend reads it.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ImapFlow } from 'imapflow'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { eventually, raw, seeder, serversReady, testAccount } from '../../test/mail-servers.ts'
import * as cache from './cache.ts'
import { startServer } from '../index.ts'
import { headOf } from '../text/mime.ts'
import * as outbox from './outbox.ts'
import * as sync from './sync.ts'
import * as cachePages from './cachePages.ts'
import * as connections from './connections.ts'
import * as mailMessages from './messages.ts'
import * as finding from './finding.ts'
import * as changes from './changes.ts'
import * as mailFolders from './folders.ts'

const TOKEN = 'test-token'
const YEAR = 365 * 24 * 3600_000
let base
let account
let client
const events = []
let stream

async function api(path, body) {
  const response = await fetch(`${base}/api/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'x-dispatch-token': TOKEN, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(data.error)
  return data
}

const query = (params) => new URLSearchParams(params).toString()
const put = async (folder, message, flags = ['\\Seen']) => (await client.append(folder, raw({ to: account.email, ...message }), flags, message.date)).uid
const subjects = (messages) => messages.map((m) => m.subject).sort()
const kept = (path) => subjects(cachePages.page(account.id, path, 0, 500))
// Removes a message the way another mail app would, which Dispatch hears of only from the server.
async function expunge(folder, uid) {
  const lock = await client.getMailboxLock(folder)
  try {
    await client.messageDelete(String(uid), { uid: true })
  } finally {
    lock.release()
  }
}

beforeAll(async () => {
  await serversReady()
  account = testAccount()
  client = await seeder(account)
  await put('INBOX', { subject: 'Budget for Q3', id: '<budget@test.local>', date: new Date(Date.now() - 3 * 24 * 3600_000), body: 'The quarterly numbers are in.' }, [])
  await put('INBOX', { subject: 'Lunch?', from: 'Ben Okafor <ben@example.com>', date: new Date(Date.now() - 2 * 24 * 3600_000) })
  await put('Sent', { subject: 'Re: Budget for Q3', from: `Me <${account.email}>`, to: 'Ben Okafor <ben@example.com>', id: '<budget-reply@test.local>', parents: ['<budget@test.local>'], date: new Date(Date.now() - 24 * 3600_000) })
  await put('Archive', { subject: 'Budget for 2024', date: new Date(Date.now() - 2 * YEAR), body: 'Ancient figures.' })
  await put('Trash', { subject: 'Old budget', date: new Date(Date.now() - 30 * 24 * 3600_000) })
  // A file, an image the HTML shows inline, and one Apple Mail's way, inline with a name.
  await client.mailboxCreate('Shared files')
  await put('Shared files', {
    subject: 'Plan with files',
    from: 'Lea Brandt <lea@brandt.example>',
    contentType: 'multipart/mixed; boundary="mixed"',
    body: [
      '--mixed',
      'Content-Type: multipart/related; boundary="related"',
      '',
      '--related',
      'Content-Type: text/html; charset=utf-8',
      '',
      '<p>The plan, and our logo: <img src="cid:logo"></p>',
      '--related',
      'Content-Type: image/png; name="logo.png"',
      'Content-ID: <logo>',
      'Content-Transfer-Encoding: base64',
      '',
      'iVBORw0KGgo=',
      '--related--',
      '--mixed',
      'Content-Type: application/pdf; name="plan.pdf"',
      'Content-Disposition: attachment; filename="plan.pdf"',
      'Content-Transfer-Encoding: base64',
      '',
      Buffer.alloc(300, 1).toString('base64'),
      '--mixed',
      'Content-Type: image/jpeg; name="site.jpg"',
      'Content-Disposition: inline; filename="site.jpg"',
      'Content-Transfer-Encoding: base64',
      '',
      '/9j/4AAQ',
      '--mixed--',
    ].join('\r\n'),
  })

  const staticDir = mkdtempSync(join(tmpdir(), 'dispatch-ui-'))
  writeFileSync(join(staticDir, 'index.html'), '<!doctype html><title>Dispatch</title>')
  const { url } = await startServer({ port: 0, token: TOKEN, staticDir, openExternal() {}, keepCache: true })
  base = new URL(url).origin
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
  // Starting, the backend syncs every account; this waits for it.
  await sync.everything(account)
})

afterAll(async () => {
  await stream?.cancel().catch(() => {})
  await sync.stopAll()
  await connections.forget(account.id)
  await client.logout()
  cache.close()
})

describe('the copy of mail against Dovecot', () => {
  it('copies every folder, with the plain text of recent mail', async () => {
    expect(kept('INBOX')).toEqual(['Budget for Q3', 'Lunch?'])
    expect(kept('Sent')).toEqual(['Re: Budget for Q3'])
    expect(kept('Archive')).toEqual(['Budget for 2024'])
    expect(cache.folder(account.id, 'INBOX')).toMatchObject({ complete: true, uidvalidity: expect.any(String), modseq: expect.any(String) })
    expect(cachePages.search(account.id, [{ path: 'INBOX' }], 'quarterly').map((m) => m.subject)).toEqual(['Budget for Q3'])
    // Mail older than a year keeps its headers only.
    expect(cachePages.search(account.id, [{ path: 'Archive' }], 'ancient')).toEqual([])
    expect(cachePages.search(account.id, [{ path: 'Archive' }], 'budget')).toHaveLength(1)
  })

  it('follows what changed on the server: new mail, flags and what went', async () => {
    const [lunch] = cachePages.page(account.id, 'INBOX', 0, 50)
    const added = await put('INBOX', { subject: 'Offsite plans' }, [])
    const lock = await client.getMailboxLock('INBOX')
    try {
      await client.messageFlagsAdd(String(lunch.uid), ['\\Flagged'], { uid: true })
    } finally {
      lock.release()
    }
    await expunge('Sent', cachePages.page(account.id, 'Sent', 0, 1)[0].uid)
    // The connection idling in the inbox may have started the sync already; either way, this one comes after it.
    await sync.soon(account, 'INBOX')
    await sync.soon(account, 'Sent')
    expect(cachePages.page(account.id, 'INBOX', 0, 50).map((m) => [m.uid, m.subject, m.starred])).toEqual([
      [added, 'Offsite plans', false],
      [lunch.uid, 'Lunch?', true],
      [expect.any(Number), 'Budget for Q3', false],
    ])
    expect(kept('Sent')).toEqual([])
    // Nothing changed since, so the next sync has nothing to do.
    expect(await sync.soon(account, 'INBOX')).toBe(0)
  })

  it('asks STATUS before opening a folder, and opens it only when something changed, a flag too', async () => {
    await sync.soon(account, 'INBOX')
    const opened = vi.spyOn(ImapFlow.prototype, 'mailboxOpen')
    try {
      expect(await sync.soon(account, 'INBOX')).toBe(0)
      expect(opened).not.toHaveBeenCalled()
      const lunch = cachePages.page(account.id, 'INBOX', 0, 50).find((m) => m.subject === 'Lunch?')
      const lock = await client.getMailboxLock('INBOX')
      try {
        await (lunch.starred ? client.messageFlagsRemove : client.messageFlagsAdd).call(client, String(lunch.uid), ['\\Flagged'], { uid: true })
      } finally {
        lock.release()
      }
      expect(await sync.soon(account, 'INBOX')).toBe(1)
      expect(opened).toHaveBeenCalledWith('INBOX', expect.anything())
      expect(cachePages.page(account.id, 'INBOX', 0, 50).find((m) => m.uid === lunch.uid).starred).toBe(!lunch.starred)
    } finally {
      opened.mockRestore()
    }
  })

  it('asks Dovecot with QRESYNC what changed since the last sync, rather than for all its UIDs', async () => {
    await put('Archive', { subject: 'Old minutes' })
    await put('Archive', { subject: 'Board pack' })
    await sync.soon(account, 'Archive')
    const state = cache.folder(account.id, 'Archive')
    const [pack, minutes] = cachePages.page(account.id, 'Archive', 0, 50).filter((m) => m.subject !== 'Budget for 2024')
    const lock = await client.getMailboxLock('Archive')
    try {
      await client.messageFlagsAdd(String(pack.uid), ['\\Flagged'], { uid: true })
      await client.messageDelete(String(minutes.uid), { uid: true })
    } finally {
      lock.release()
    }
    const added = await put('Archive', { subject: 'Agenda' })
    const opened = vi.spyOn(ImapFlow.prototype, 'mailboxOpen')
    const searched = vi.spyOn(ImapFlow.prototype, 'search')
    try {
      expect(await sync.soon(account, 'Archive')).toBe(3)
      expect(opened).toHaveBeenCalledWith('Archive', { uidValidity: state.uidvalidity, changedSince: state.modseq })
      expect(searched.mock.calls.map(([query]) => query)).toEqual([{ uid: `${state.uidnext}:*` }])
    } finally {
      opened.mockRestore()
      searched.mockRestore()
    }
    expect(cachePages.page(account.id, 'Archive', 0, 50).map((m) => [m.uid, m.subject, m.starred])).toEqual([
      [added, 'Agenda', false],
      [pack.uid, 'Board pack', true],
      [expect.any(Number), 'Budget for 2024', false],
    ])
    expect(cache.folder(account.id, 'Archive').uidnext).toBe(added + 1)
    // What went, QRESYNC says too.
    await expunge('Archive', added)
    await expunge('Archive', pack.uid)
    expect(await sync.soon(account, 'Archive')).toBe(2)
    expect(kept('Archive')).toEqual(['Budget for 2024'])
  })

  it('keeps the HTML of recent mail, also from a message of several parts', async () => {
    const [plan] = cachePages.page(account.id, 'Shared files', 0, 50)
    expect(cache.kept(account.id, 'Shared files', plan.uid).html).toContain('<p>The plan, and our logo:')
    // Its own image is kept too, and shown from the copy as a data: URI; the PDF and the inline photo with a name are files, not that.
    expect(cache.kept(account.id, 'Shared files', plan.uid).html).toContain('<img src="data:image/png;base64,iVBORw0KGgo=">')
    expect(cache.kept(account.id, 'INBOX', cachePages.page(account.id, 'INBOX', 0, 50).find((m) => m.subject === 'Lunch?').uid).html).toBeNull()
  })

  it('works out a whole message’s text, HTML, images and files as fetching each of them gives them', async () => {
    await client.mailboxCreate('Pieces')
    await put('Pieces', { subject: 'Plain', body: 'Just words, and a [link](https://example.com).' })
    await put('Pieces', {
      subject: 'Newsletter',
      contentType: 'multipart/alternative; boundary="alt"',
      body: ['--alt', 'Content-Type: text/plain; charset=utf-8', '', 'Grüße aus Hamburg', '--alt', 'Content-Type: text/html; charset=utf-8', 'Content-Transfer-Encoding: quoted-printable', '', '<p>Gr=C3=BC=C3=9Fe aus <b>Hamburg</b></p>', '--alt--'].join('\r\n'),
    })
    const [shared] = cachePages.page(account.id, 'Shared files', 0, 50)
    for (const [folder, uids] of [['Pieces', [1, 2]], ['Shared files', [shared.uid]]]) {
      const lock = await client.getMailboxLock(folder)
      try {
        const whole = await mailMessages.sourcesOf(client, uids)
        for (const uid of uids) {
          const html = (await mailMessages.htmlOf(client, [uid])).get(uid)
          const [text] = await client.fetchAll(String(uid), finding.BODY, { uid: true })
          const [structure] = await client.fetchAll(String(uid), { uid: true, bodyStructure: true }, { uid: true })
          expect(await mailMessages.piecesOf(whole.get(uid))).toEqual({
            body: (await mailMessages.bodyText(text)).slice(0, mailMessages.BODY_MOST),
            headers: headOf(text.headers.toString()),
            html,
            images: (await mailMessages.imagesOf(client, [{ uid, html }])).get(uid),
            files: mailMessages.filesIn(structure.bodyStructure),
          })
        }
      } finally {
        lock.release()
      }
    }
  })

  it('counts unread mail from the copy', async () => {
    const unread = await api('unread')
    expect(unread.accounts[account.id]).toBe(cachePages.unseen(account.id, 'INBOX'))
    expect(unread.accounts[account.id]).toBeGreaterThan(0)
  })

  it('changes with what Dispatch does on the server', async () => {
    const offsite = cachePages.page(account.id, 'INBOX', 0, 50).find((m) => m.subject === 'Offsite plans')
    await changes.setFlag(account, 'INBOX', [offsite.uid], '\\Seen', true)
    expect(cachePages.page(account.id, 'INBOX', 0, 1)[0].seen).toBe(true)
    const undo = await changes.move(account, 'INBOX', [{ uid: offsite.uid, messageId: offsite.messageId }], { role: 'archive' })
    expect(kept('INBOX')).not.toContain('Offsite plans')
    expect(cachePages.page(account.id, 'Archive', 0, 50).map((m) => [m.uid, m.subject])).toContainEqual([undo.messages[0].uid, 'Offsite plans'])
    const [back] = await changes.restore(account, undo)
    expect(cachePages.page(account.id, 'INBOX', 0, 1).map((m) => [m.uid, m.subject])).toEqual([[back.uid, 'Offsite plans']])
    expect(kept('Archive')).toEqual(['Budget for 2024'])
    // The server agrees.
    expect(await sync.soon(account, 'INBOX')).toBe(0)
    expect(await sync.soon(account, 'Archive')).toBe(0)
  })

  it('starts a folder again when its UIDs mean other messages', async () => {
    await client.mailboxCreate('Projects')
    await put('Projects', { subject: 'First' })
    await sync.soon(account, 'Projects')
    const before = cache.folder(account.id, 'Projects').uidvalidity
    await client.mailboxDelete('Projects')
    // Dovecot's UIDVALIDITY is the second the folder was made in.
    await new Promise((resolve) => setTimeout(resolve, 1100))
    await client.mailboxCreate('Projects')
    await put('Projects', { subject: 'Second' })
    await sync.soon(account, 'Projects')
    expect(cache.folder(account.id, 'Projects').uidvalidity).not.toBe(before)
    expect(kept('Projects')).toEqual(['Second'])
  })

  // In a folder no connection idles in, Dispatch hears of a change only when it syncs.
  it('lists a folder from the copy, and again once the sync the list started has changed it', async () => {
    const list = async () => subjects((await api(`messages?${query({ account: account.id, folder: 'Projects' })}`)).messages)
    await expunge('Projects', cachePages.page(account.id, 'Projects', 0, 1)[0].uid)
    events.length = 0
    expect(await list()).toEqual(['Second'])
    await eventually(() => events.some((e) => e.type === 'mail' && e.accountId === account.id))
    expect(await list()).toEqual([])
  })

  it('hears of new mail in the inbox as it arrives', async () => {
    await put('INBOX', { subject: 'Heard while idling' }, [])
    await eventually(() => kept('INBOX').includes('Heard while idling'))
  })

  it('pages through a folder from the copy', async () => {
    for (let i = 0; i < 55; i++) await put('Junk', { subject: `Offer ${i}`, date: new Date(Date.now() - i * 60_000) })
    await sync.soon(account, 'Junk')
    const first = await api(`messages?${query({ account: account.id, folder: 'Junk' })}`)
    expect(first.messages).toHaveLength(50)
    // The next page goes after the last message loaded, by its date and UID, and the server says how many are left.
    const last = first.messages.at(-1)
    expect(last.subject).toBe('Offer 49')
    expect(first.cursor).toEqual({ [account.id]: `cache:${last.date} ${last.uid}` })
    expect(first.left).toBe(5)
    const second = await api(`messages?${query({ account: account.id, folder: 'Junk', cursor: JSON.stringify(first.cursor) })}`)
    expect(second.messages.map((m) => m.subject)).toEqual(['Offer 50', 'Offer 51', 'Offer 52', 'Offer 53', 'Offer 54'])
    expect(second.cursor).toBeNull()
  })

  it('finds a conversation in the copy, with the reply in Sent', async () => {
    await put('Sent', { subject: 'Re: Budget for Q3', from: account.email, id: '<budget-reply-2@test.local>', parents: ['<budget@test.local>'] })
    await sync.soon(account, 'Sent')
    const found = await api('conversation', { accountId: account.id, folder: 'INBOX', ids: ['<budget@test.local>'] })
    expect(found.map((m) => [m.folder, m.messageId])).toEqual([
      ['INBOX', '<budget@test.local>'],
      ['Sent', '<budget-reply-2@test.local>'],
    ])
  })

  it('searches every folder but Spam and Trash in the copy, and older mail on the server', async () => {
    const found = await api(`messages?${query({ q: 'budget' })}`)
    expect(subjects(found.messages)).toEqual(['Budget for 2024', 'Budget for Q3', 'Re: Budget for Q3'])
    expect(found.deeper).toBe(true)
    expect(subjects((await api(`messages?${query({ q: 'from:anna is:unread' })}`)).messages)).toEqual(['Budget for Q3', 'Heard while idling'])
    expect((await api(`messages?${query({ q: 'from:anna' })}`)).deeper).toBeUndefined()
    expect(subjects((await api(`messages?${query({ q: 'budget in:trash' })}`)).messages)).toEqual(['Old budget'])
    // The words of mail older than the plain text kept are the server's to find.
    expect(subjects((await api(`messages?${query({ q: 'ancient' })}`)).messages)).toEqual([])
    expect(subjects((await api(`messages?${query({ q: 'ancient', deep: 1 })}`)).messages)).toEqual(['Budget for 2024'])
    expect(subjects((await api(`messages?${query({ q: 'budget', deep: 1 })}`)).messages)).toEqual(['Budget for 2024'])
  })

  it('keeps the names of attachments, as the reader lists them', async () => {
    const [plan] = cachePages.page(account.id, 'Shared files', 0, 50)
    const [kept] = cachePages.withAddress(account.id, 'lea@brandt.example')
    expect(kept.files).toEqual([
      { name: 'plan.pdf', size: 300, type: 'application/pdf' },
      { name: 'site.jpg', size: expect.any(Number), type: 'image/jpeg' },
    ])
    const message = await api(`message?${query({ account: account.id, folder: 'Shared files', uid: plan.uid, peek: 1 })}`)
    expect(message.attachments.map((a) => a.filename)).toEqual(kept.files.map((f) => f.name))
  })

  it('says who someone is and what you have to do with each other, from the copy', async () => {
    const lea = await api(`person?${query({ address: 'lea@brandt.example' })}`)
    expect(lea).toMatchObject({ name: 'Lea Brandt', count: 1, fromThem: { count: 1 }, fromYou: { count: 0 }, domain: 'brandt.example' })
    expect(lea.files.map((f) => f.name)).toEqual(['plan.pdf', 'site.jpg'])
    // From Ben, and to him: the reply to him went from Sent before.
    await put('Sent', { subject: 'Lunch!', from: account.email, to: 'Ben Okafor <ben@example.com>' })
    await sync.soon(account, 'Sent')
    expect(subjects((await api(`messages?${query({ q: 'with:ben@example.com' })}`)).messages)).toEqual(['Lunch!', 'Lunch?'])
  })

  it('moves the copy of a folder that is renamed with those in it, and drops a deleted one’s', async () => {
    const clients = await api('folders', { accountId: account.id, name: 'Clients' })
    const acme = await api('folders', { accountId: account.id, name: 'Acme', parent: clients.path })
    // Mail put in them as another app would, once the server has them.
    await outbox.ready(account.id)
    await put(clients.path, { subject: 'Retainer' })
    await put(acme.path, { subject: 'Acme quote', body: 'Twelve widgets.' })
    await sync.soon(account, clients.path)
    await sync.soon(account, acme.path)
    expect(kept(acme.path)).toEqual(['Acme quote'])
    const renamed = await api('folders/rename', { accountId: account.id, path: clients.path, name: 'Customers' })
    const inside = renamed.path + acme.path.slice(clients.path.length)
    expect(kept(renamed.path)).toEqual(['Retainer'])
    expect(kept(inside)).toEqual(['Acme quote'])
    expect(kept(acme.path)).toEqual([])
    // The next sync finds the copy as the server has it, under the new paths.
    expect(await sync.soon(account, inside)).toBe(0)
    expect(cachePages.search(account.id, [{ path: inside }], 'widgets').map((m) => m.subject)).toEqual(['Acme quote'])
    expect(await api(`folders/size?${query({ account: account.id, path: renamed.path })}`)).toEqual({ folders: 2, messages: 2 })
    expect((await api('folders/delete', { accountId: account.id, path: renamed.path })).deleted).toEqual([inside, renamed.path])
    expect(kept(renamed.path)).toEqual([])
    expect(kept(inside)).toEqual([])
    expect(cache.folder(account.id, inside)).toBeNull()
    expect((await mailFolders.folders(account)).map((f) => f.path)).not.toContain(renamed.path)
  })

  it('opens recent mail from the copy, files and all, and marks it read on the server behind it', async () => {
    await client.mailboxCreate('Copy first')
    const uid = await put('Copy first', {
      subject: 'Slides',
      contentType: 'multipart/mixed; boundary="mixed"',
      body: ['--mixed', 'Content-Type: text/plain', '', 'The slides.', '--mixed', 'Content-Type: application/pdf; name="slides.pdf"', 'Content-Disposition: attachment; filename="slides.pdf"', '', '%PDF-1.4', '--mixed--'].join('\r\n'),
    }, [])
    const unread = await put('Copy first', { subject: 'Unread' }, [])
    await sync.everything(account)
    expect(cache.keptSource(account.id, 'Copy first', uid)).toBeTruthy()
    // The server no longer has it, so whatever opens has come from the copy.
    await expunge('Copy first', uid)
    const at = query({ account: account.id, folder: 'Copy first', uid: String(uid) })
    expect((await api(`message?${at}`)).attachments).toEqual([expect.objectContaining({ filename: 'slides.pdf' })])
    const file = await fetch(`${base}/api/attachment?${at}&index=0`, { headers: { 'x-dispatch-token': TOKEN } })
    expect(await file.text()).toBe('%PDF-1.4')
    const eml = await fetch(`${base}/api/eml?${at}`, { headers: { 'x-dispatch-token': TOKEN } })
    expect(await eml.text()).toContain('The slides.')
    expect((await api(`source?${at}`)).source).toContain('Subject: Slides')
    await api(`message?${query({ account: account.id, folder: 'Copy first', uid: String(unread) })}`)
    await eventually(async () => {
      const lock = await client.getMailboxLock('Copy first')
      try {
        await client.noop()
        return (await client.fetchOne(String(unread), { flags: true }, { uid: true }))?.flags?.has('\\Seen')
      } finally {
        lock.release()
      }
    })
  })

  it('lists the folders from the copy at once, and tells the windows once another app has changed them', async () => {
    const paths = async () => (await api('folders')).find((a) => a.accountId === account.id).folders.map((f) => f.path)
    await paths()
    await client.mailboxCreate('Made elsewhere')
    const told = events.length
    expect(await paths()).not.toContain('Made elsewhere')
    await eventually(() => events.slice(told).some((e) => e.type === 'folders' && e.accountId === account.id))
    expect(await paths()).toContain('Made elsewhere')
  })

  it('finds how to unsubscribe from a list in the copy', async () => {
    await client.mailboxCreate('Lists')
    const uid = await put('Lists', { subject: 'Weekly news', headers: ['List-Unsubscribe: <https://news.example/u>', 'List-Unsubscribe-Post: List-Unsubscribe=One-Click'] })
    await sync.everything(account)
    await expunge('Lists', uid)
    const headers = await finding.listHeaders(account, 'Lists', uid)
    expect(headers).toContain('List-Unsubscribe: <https://news.example/u>')
    expect(headers).toContain('List-Unsubscribe-Post: List-Unsubscribe=One-Click')
  })

  it('asks the server only whether a receipt was sent, for mail from the copy that asks for one', async () => {
    await client.mailboxCreate('Receipts')
    const asking = { headers: ['Disposition-Notification-To: Anna Schmidt <anna@example.com>'] }
    const open = await put('Receipts', { subject: 'Read me', ...asking }, [])
    const answered = await put('Receipts', { subject: 'Read elsewhere', ...asking }, ['$MDNSent'])
    await sync.everything(account)
    expect(cache.keptSource(account.id, 'Receipts', open)).toBeTruthy()
    const read = (uid) => api(`message?${query({ account: account.id, folder: 'Receipts', uid: String(uid) })}`)
    expect((await read(open)).asksReceipt).toMatchObject({ address: 'anna@example.com' })
    expect((await read(answered)).asksReceipt).toBeUndefined()
  })

  it('forgets an account’s mail with the account', async () => {
    const other = testAccount('Other')
    await sync.everything(other)
    expect(cache.folder(other.id, 'INBOX')).not.toBeNull()
    await fetch(`${base}/api/accounts/${other.id}`, { method: 'DELETE', headers: { 'x-dispatch-token': TOKEN } })
    // Once its connections have closed, behind the answer.
    await vi.waitFor(() => expect(cache.folder(other.id, 'INBOX')).toBeNull())
    expect(cache.folderList(other.id)).toBeNull()
  })
})
