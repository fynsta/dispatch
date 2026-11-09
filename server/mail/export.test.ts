import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { exportMail, folderNames } from './export.ts'
import { messagesIn } from './mailfiles.ts'

const account = { id: 'a', email: 'me@example.com' } as any
const folder = (path: string, name: string, extra: Record<string, unknown> = {}) => ({ path, name, role: null, ...extra }) as any
const raw = (subject: string, body = 'Hello') => Buffer.from(`From: Anna <anna@example.com>\r\nSubject: ${subject}\r\nMessage-ID: <${subject}@x>\r\n\r\n${body}\r\n`)
const message = (uid: number, subject: string, extra: Record<string, unknown> = {}) => ({ uid, source: raw(subject), internalDate: new Date('2026-01-05T09:04:03Z'), flags: new Set(['\\Seen']), ...extra })

let into: string
beforeEach(async () => (into = await mkdtemp(join(tmpdir(), 'dispatch-export-'))))
afterEach(() => rm(into, { recursive: true, force: true }))

const reading = (folders: any[], mail: Record<string, any[]>) => ({ folders: async () => folders, sources: async function* (_: unknown, path: string) { for (const m of mail[path] ?? []) yield m } })

describe('folderNames', () => {
  it('names a folder by the ones above it, with names a file system takes', () => {
    const all = [folder('Archive', 'Archive'), folder('Archive/2025', '2025', { parent: 'Archive' }), folder('Archive/2025/Q1: taxes', 'Q1: taxes', { parent: 'Archive/2025' })]
    expect(folderNames(all[2], all)).toEqual(['Archive', '2025', 'Q1  taxes'])
    expect(folderNames(all[0], all)).toEqual(['Archive'])
  })

  it('stops at a folder that is its own ancestor', () => {
    const loop = [folder('a', 'a', { parent: 'b' }), folder('b', 'b', { parent: 'a' })]
    expect(folderNames(loop[0], loop)).toEqual(['b', 'a'])
  })
})

describe('exportMail', () => {
  it('writes an .eml file for each message in a folder for each folder, named after its subject, numbered where they match, dated as it came', async () => {
    const folders = [folder('INBOX', 'Inbox'), folder('Archive', 'Archive'), folder('Archive/2025', '2025', { parent: 'Archive' })]
    const done = await exportMail(account, into, { format: 'eml', reading: reading(folders, { INBOX: [message(1, 'Lunch?'), message(2, 'Lunch?'), message(3, 'Re: Q3')], 'Archive/2025': [message(4, 'Old')] }) })
    expect(done).toEqual({ folders: 3, messages: 4, failed: [] })
    expect((await readdir(join(into, 'me@example.com', 'Inbox'))).sort()).toEqual(['Lunch 2.eml', 'Lunch.eml', 'Re Q3.eml'])
    expect(await readdir(join(into, 'me@example.com', 'Archive', '2025'))).toEqual(['Old.eml'])
    expect(await readdir(join(into, 'me@example.com', 'Archive'))).toEqual(['2025'])
    expect(await readFile(join(into, 'me@example.com', 'Archive', '2025', 'Old.eml'))).toEqual(raw('Old'))
    expect((await stat(join(into, 'me@example.com', 'Inbox', 'Lunch.eml'))).mtime).toEqual(new Date('2026-01-05T09:04:03Z'))
  })

  it('writes an .mbox file for each folder, which reads back as the messages', async () => {
    const folders = [folder('INBOX', 'Inbox'), folder('Archive', 'Archive'), folder('Archive/2025', '2025', { parent: 'Archive' })]
    const done = await exportMail(account, into, { format: 'mbox', reading: reading(folders, { INBOX: [message(1, 'Lunch?'), message(2, 'From the top', { source: raw('From the top', 'From here on\r\nFrom me') })], 'Archive/2025': [message(4, 'Old')] }) })
    expect(done.messages).toBe(3)
    expect((await readdir(join(into, 'me@example.com'))).sort()).toEqual(['Archive', 'Archive.mbox', 'Inbox.mbox'])
    expect(await readdir(join(into, 'me@example.com', 'Archive'))).toEqual(['2025.mbox'])
    const back = []
    for await (const m of messagesIn((async function* () { yield await readFile(join(into, 'me@example.com', 'Inbox.mbox')) })())) back.push(m)
    expect(back.map((m) => [m.messageId, m.seen])).toEqual([['<Lunch?@x>', true], ['<From the top@x>', true]])
    expect(back[1].raw.toString()).toContain('From here on\r\nFrom me')
  })

  it('never writes one folder’s .mbox over another’s whose name comes out the same', async () => {
    // A Mac's disk takes Work and work as one name; a colon and a space come out the same.
    const folders = [folder('Work', 'Work'), folder('work', 'work'), folder('a:b', 'a:b'), folder('a b', 'a b')]
    await exportMail(account, into, { format: 'mbox', reading: reading(folders, { Work: [message(1, 'One')], work: [message(2, 'Two')], 'a:b': [message(3, 'Three')], 'a b': [message(4, 'Four')] }) })
    const files = await readdir(join(into, 'me@example.com'))
    const held = await Promise.all(files.map((f) => readFile(join(into, 'me@example.com', f), 'utf8')))
    for (const subject of ['One', 'Two', 'Three', 'Four']) expect(held.filter((text) => text.includes(`Subject: ${subject}`))).toHaveLength(1)
  })

  // Windows ignores a folder's mode, so it can't be made to refuse files this way there.
  it.skipIf(process.platform === 'win32')('fails a folder the disk refuses, and goes on, rather than stopping the server', async () => {
    const folders = [folder('INBOX', 'Inbox'), folder('Archive', 'Archive')]
    const { chmod } = await import('node:fs/promises')
    await exportMail(account, into, { format: 'mbox', reading: reading([folders[0]], {}) })
    // Its account folder can't be written now: the next export's files can't be made in it.
    await chmod(join(into, 'me@example.com'), 0o500)
    try {
      const done = await exportMail(account, into, { format: 'mbox', reading: reading(folders, { INBOX: [message(1, 'A')], Archive: [message(2, 'B')] }) })
      expect(done.folders).toBe(0)
      expect(done.failed.map((f) => f.folder)).toEqual(['INBOX', 'Archive'])
    } finally {
      await chmod(join(into, 'me@example.com'), 0o700)
    }
  })

  it('leaves out the folders other users share, as their mail is theirs', async () => {
    const done = await exportMail(account, into, { format: 'eml', reading: reading([folder('INBOX', 'Inbox'), folder('Shared/team', 'team', { shared: { owner: 'team', inbox: true } })], { INBOX: [message(1, 'Mine')], 'Shared/team': [message(2, 'Theirs')] }) })
    expect(done).toMatchObject({ folders: 1, messages: 1 })
    expect(await readdir(join(into, 'me@example.com'))).toEqual(['Inbox'])
  })

  it('writes a Gmail account as Takeout does: All Mail, Spam and Trash alone, each message once with its labels', async () => {
    const gmail = { ...account, kind: 'google' }
    const folders = [
      folder('INBOX', 'Inbox', { role: 'inbox' }),
      folder('[Gmail]/All Mail', 'All Mail', { role: 'all' }),
      folder('[Gmail]/Sent Mail', 'Sent Mail', { role: 'sent' }),
      folder('[Gmail]/Spam', 'Spam', { role: 'spam' }),
      folder('[Gmail]/Trash', 'Trash', { role: 'trash' }),
      folder('Work', 'Work'),
    ]
    const asked: { path: string; labels?: boolean }[] = []
    const sources = async function* (_: unknown, path: string, options?: { labels?: boolean }) {
      asked.push({ path, ...options })
      if (path === '[Gmail]/All Mail') {
        yield message(1, 'Lunch', { labels: new Set(['\\Inbox', '\\Important', 'Work', 'Clients, big']), flags: new Set(['\\Seen', '\\Flagged']) })
        yield message(2, 'Sent one', { labels: new Set(['\\Sent']), flags: new Set() })
      }
      if (path === '[Gmail]/Spam') yield message(3, 'Prize', { labels: new Set(), flags: new Set() })
    }
    const done = await exportMail(gmail, into, { format: 'mbox', reading: { folders: async () => folders, sources } })
    expect(asked).toEqual([{ path: '[Gmail]/All Mail', labels: true }, { path: '[Gmail]/Spam', labels: true }, { path: '[Gmail]/Trash', labels: true }])
    expect(done).toMatchObject({ folders: 3, messages: 3 })
    const all = await readFile(join(into, 'me@example.com', 'All Mail.mbox'), 'utf8')
    expect(all).toContain('X-Gmail-Labels: Inbox,Important,Work,"Clients, big",Starred,Opened\nFrom: Anna')
    expect(all).toContain('X-Gmail-Labels: Sent,Unread\n')
    expect(await readFile(join(into, 'me@example.com', 'Spam.mbox'), 'utf8')).toContain('X-Gmail-Labels: Spam,Unread\n')
    // Read back, as Dispatch imports Takeout's, it is starred and read, and the labels header goes.
    const back = []
    for await (const m of messagesIn((async function* () { yield Buffer.from(all) })())) back.push(m)
    expect(back.map((m) => [m.seen, m.flagged])).toEqual([[true, true], [false, false]])
    expect(back[0].raw.toString()).not.toContain('X-Gmail-Labels')
  })

  it('names the account folder after its label, and leaves feeds out', async () => {
    const done = await exportMail({ ...account, label: 'Work' }, into, { format: 'eml', reading: reading([folder('INBOX', 'Inbox'), folder('feed/news', 'News', { url: 'https://x/rss' })], { INBOX: [message(1, 'Hi')] }) })
    expect(done.folders).toBe(1)
    expect(await readdir(join(into, 'Work'))).toEqual(['Inbox'])
  })

  it('reports a folder it could not read and goes on with the rest', async () => {
    const failing = { folders: async () => [folder('Broken', 'Broken'), folder('INBOX', 'Inbox')], sources: async function* (_: unknown, path: string) { if (path === 'Broken') throw new Error('No such mailbox'); yield message(1, 'Hi') } }
    const done = await exportMail(account, into, { format: 'eml', reading: failing })
    expect(done).toEqual({ folders: 1, messages: 1, failed: [{ folder: 'Broken', error: 'No such mailbox' }] })
  })

  it('tells of each folder and each message, and stops at once when asked, keeping what is written', async () => {
    const stop = new AbortController()
    const folders: string[] = []
    const totals: number[] = []
    const done = await exportMail(account, into, {
      format: 'eml',
      reading: reading([folder('INBOX', 'Inbox'), folder('Archive', 'Archive')], { INBOX: [message(1, 'A'), message(2, 'B'), message(3, 'C')], Archive: [message(4, 'D')] }),
      signal: stop.signal,
      onFolder: (path) => folders.push(path),
      onMessages: (total) => (totals.push(total), total === 2 && stop.abort()),
    })
    expect(folders).toEqual(['INBOX'])
    expect(totals).toEqual([1, 2])
    expect(done.messages).toBe(2)
    expect((await readdir(join(into, 'me@example.com', 'Inbox'))).sort()).toEqual(['A.eml', 'B.eml'])
  })

  it('asks for the next message only once the last is written', async () => {
    const asked: number[] = []
    const written: number[] = []
    const many = async function* () {
      for (let i = 1; i <= 50; i++) {
        asked.push(i)
        yield message(i, `Message ${i}`)
      }
    }
    await exportMail(account, into, { format: 'mbox', reading: { folders: async () => [folder('INBOX', 'Inbox')], sources: many }, onMessages: (total) => (written.push(total), expect(asked.length).toBe(total)) })
    expect(written).toHaveLength(50)
  })
})
