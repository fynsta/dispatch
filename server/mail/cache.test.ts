import { mkdtempSync, readdirSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { addWoken } from './woken.ts'
import { saveAccount } from '../accounts/accounts.ts'
import * as cache from './cache.ts'
import * as cached from './cacheReading.ts'
import { database } from './cacheDb.ts'
import { keepSavedNames } from '../contacts/saved-names.ts'
import * as cachePages from './cachePages.ts'
import * as cacheGmail from './cacheGmail.ts'

let dir
let made = 0

// A message as mail.summaries gives it with `full`, from a few fields.
function record({ uid = ++made, subject = 'Hello', from = { name: 'Anna Schmidt', address: 'anna@example.com' }, date = '2026-10-01T10:00:00.000Z', ...rest } = {}) {
  return { uid, messageId: `<m${uid}@example.com>`, parents: [], threadId: null, from, to: [{ name: 'Me', address: 'me@example.com' }], cc: [], bcc: [], subject, date, seen: true, starred: false, draft: false, bulk: false, attachment: false, snippet: '', ...rest }
}
const subjects = (messages) => messages.map((m) => m.subject).sort()
const search = (query, places = [{ path: 'INBOX' }, { path: 'Archive' }, { path: 'Sent' }]) => subjects(cachePages.search('a', places, query, new Date('2026-10-21T12:00:00Z')))

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dispatch-cache-'))
  cache.open(dir)
})

afterEach(() => cache.close())

describe('the copy of mail', () => {
  it('keeps nothing until it is open', () => {
    cache.close()
    cache.put('a', 'INBOX', [record()])
    expect(cachePages.page('a', 'INBOX', 0, 50)).toEqual([])
    expect(cached.folder('a', 'INBOX')).toBeNull()
  })

  it('is the user’s file alone', () => {
    // Windows has no such modes: there a file is the user's by the ACL of the folder it is in.
    if (process.platform !== 'win32') expect(statSync(join(dir, 'mail.db')).mode & 0o777).toBe(0o600)
  })

  it('lists a folder newest first, a page at a time, as the list shows messages', () => {
    cache.put('a', 'INBOX', [record({ uid: 1, subject: 'Old', date: '2026-10-01T10:00:00.000Z' }), record({ uid: 2, subject: 'New', date: '2026-10-02T10:00:00.000Z' })])
    cache.put('a', 'Archive', [record({ uid: 3, subject: 'Done' })])
    const [first, second] = cachePages.page('a', 'INBOX', 0, 50)
    expect(first).toEqual({
      id: 'a:INBOX:2',
      accountId: 'a',
      folder: 'INBOX',
      uid: 2,
      messageId: '<m2@example.com>',
      parents: [],
      threadId: null,
      from: { name: 'Anna Schmidt', address: 'anna@example.com' },
      to: [{ name: 'Me', address: 'me@example.com' }],
      subject: 'New',
      date: '2026-10-02T10:00:00.000Z',
      woke: null,
      seen: true,
      starred: false,
      draft: false,
      answered: false,
      forwarded: false,
      bulk: false,
      snippet: '',
    })
    expect(second.subject).toBe('Old')
    expect(cachePages.page('a', 'INBOX', 1, 50).map((m) => m.uid)).toEqual([1])
    expect(cachePages.page('b', 'INBOX', 0, 50)).toEqual([])
  })

  it('pages a folder after the last message listed, newest or oldest first, with how many come after', () => {
    cache.put('a', 'INBOX', [1, 2, 3, 4, 5].map((uid) => record({ uid, subject: `M${uid}`, date: `2026-10-0${uid}T10:00:00.000Z` })))
    const first = cachePages.pageAfter('a', 'INBOX', null, 2)
    expect(first.messages.map((m) => m.uid)).toEqual([5, 4])
    expect(first.left).toBe(3)
    // One of those listed moved away meanwhile: the next page is still the two after them.
    cache.remove('a', 'INBOX', [5])
    expect(cachePages.pageAfter('a', 'INBOX', first.messages[1], 2).messages.map((m) => m.uid)).toEqual([3, 2])
    const oldest = cachePages.pageAfter('a', 'INBOX', null, 2, undefined, true)
    expect(oldest.messages.map((m) => m.uid)).toEqual([1, 2])
    expect(cachePages.pageAfter('a', 'INBOX', oldest.messages[1], 2, undefined, true)).toMatchObject({ messages: [{ uid: 3 }, { uid: 4 }], left: 0 })
  })

  it('counts the conversations after a page that it has not begun', () => {
    cache.put('a', 'INBOX', [
      record({ uid: 1, date: '2026-10-01T10:00:00.000Z' }),
      record({ uid: 2, date: '2026-10-02T10:00:00.000Z' }),
      record({ uid: 3, date: '2026-10-03T10:00:00.000Z', parents: ['<m1@example.com>'] }),
      record({ uid: 4, date: '2026-10-04T10:00:00.000Z', threadId: 'T' }),
      record({ uid: 5, date: '2026-10-05T10:00:00.000Z', threadId: 'T' }),
      record({ uid: 6, date: '2026-10-06T10:00:00.000Z', parents: ['<m1@example.com>', '<m3@example.com>'] }),
    ])
    const first = cachePages.pageAfter('a', 'INBOX', null, 1)
    expect(first.left).toBe(2)
    expect(cachePages.pageAfter('a', 'INBOX', first.messages[0], 2).left).toBe(1)
  })

  it('brings a message up to date and keeps its plain text', () => {
    cache.put('a', 'INBOX', [record({ uid: 1, body: 'the quarterly numbers' })])
    cache.put('a', 'INBOX', [record({ uid: 1, subject: 'Changed', seen: false })])
    expect(cachePages.page('a', 'INBOX', 0, 50)).toMatchObject([{ subject: 'Changed', seen: false }])
    expect(search('quarterly')).toEqual(['Changed'])
  })

  it('says when messages came back from snoozing', () => {
    cache.put('a', 'INBOX', [record({ uid: 1 })])
    addWoken({ accountId: 'a', folder: 'INBOX', messageId: '<m1@example.com>', at: '2026-10-20T08:00:00.000Z' })
    expect(cachePages.page('a', 'INBOX', 0, 50)[0].woke).toBe('2026-10-20T08:00:00.000Z')
  })

  it('lists a message back from snoozing at the top, by when it came back, however old it is', () => {
    cache.put('a', 'INBOX', Array.from({ length: 60 }, (_, i) => record({ uid: i + 1, date: new Date(Date.UTC(2026, 8, 1) + i * 3600_000).toISOString() })))
    // The oldest of them, from below the first page, woke after the newest came.
    addWoken({ accountId: 'a', folder: 'INBOX', messageId: '<m1@example.com>', at: '2026-10-20T08:00:00.000Z' })
    const first = cachePages.pageAfter('a', 'INBOX', null, 50)
    expect(first.messages[0]).toMatchObject({ uid: 1, woke: '2026-10-20T08:00:00.000Z' })
    expect(first.messages.slice(1, 3).map((m) => m.uid)).toEqual([60, 59])
    expect(first.left).toBe(10)
    const second = cachePages.pageAfter('a', 'INBOX', first.messages.at(-1), 50)
    expect(second.messages.map((m) => m.uid)).toEqual([11, 10, 9, 8, 7, 6, 5, 4, 3, 2])
    expect(second.left).toBe(0)
    // Oldest first, it comes last.
    const oldest = cachePages.pageAfter('a', 'INBOX', null, 59, undefined, true)
    expect(oldest.messages.map((m) => m.uid)).toEqual(Array.from({ length: 59 }, (_, i) => i + 2))
    expect(cachePages.pageAfter('a', 'INBOX', oldest.messages.at(-1), 59, undefined, true).messages.map((m) => m.uid)).toEqual([1])
  })

  it('sets flags, and counts what changed', () => {
    cache.put('a', 'INBOX', [record({ uid: 1, seen: false }), record({ uid: 2, seen: true })])
    expect(cache.setFlag('a', 'INBOX', [1, 2], '\\Seen', true)).toBe(1)
    expect(cache.putFlags('a', 'INBOX', new Map([[1, new Set(['\\Flagged'])], [2, new Set(['\\Seen'])]]))).toBe(1)
    expect(cachePages.page('a', 'INBOX', 0, 50).map((m) => [m.uid, m.seen, m.starred])).toEqual([[2, true, false], [1, false, true]])
  })

  it('says whether a message is read, as another app may have marked it, or that it is not there', () => {
    cache.put('a', 'INBOX', [record({ uid: 1, seen: false })])
    expect(cached.seen('a', 'INBOX', 1)).toBe(false)
    cache.putFlags('a', 'INBOX', new Map([[1, new Set(['\\Seen'])]]))
    expect(cached.seen('a', 'INBOX', 1)).toBe(true)
    expect(cached.seen('a', 'INBOX', 2)).toBeNull()
  })

  it('keeps whether the user has answered or forwarded a message, from its flags', () => {
    cache.put('a', 'INBOX', [record({ uid: 1 }), record({ uid: 2, answered: true })])
    expect(cache.putFlags('a', 'INBOX', new Map([[1, new Set(['\\Answered', '$Forwarded'])], [2, new Set()]]))).toBe(2)
    expect(cache.setFlag('a', 'INBOX', [2], '\\Answered', true)).toBe(1)
    expect(cache.setFlag('a', 'INBOX', [2], '$Forwarded', true)).toBe(1)
    expect(cachePages.page('a', 'INBOX', 0, 50).map((m) => [m.uid, m.answered, m.forwarded])).toEqual([[2, true, true], [1, true, true]])
  })

  it('moves messages to another folder under their UIDs there, and drops those whose UID is not known', () => {
    cache.put('a', 'INBOX', [record({ uid: 1, subject: 'Kept', body: 'budget', parents: ['<x@example.com>'] }), record({ uid: 2, subject: 'Unknown' })])
    cache.copy('a', 'INBOX', 'Archive', [{ from: 1, to: 11 }, { from: 2 }])
    expect(cachePages.page('a', 'INBOX', 0, 50)).toEqual([])
    expect(cachePages.page('a', 'Archive', 0, 50).map((m) => [m.uid, m.subject])).toEqual([[11, 'Kept']])
    // What was found of it is found there now.
    expect(search('budget')).toEqual(['Kept'])
    expect(cachePages.conversation('a', ['Archive'], { ids: ['<x@example.com>'] }).map((m) => m.uid)).toEqual([11])
  })

  it('copies, keeping the message where it was, in place of one there with that UID', () => {
    cache.put('a', 'All', [record({ uid: 5, subject: 'In All Mail' })])
    cache.put('a', 'INBOX', [record({ uid: 9, subject: 'Stale' })])
    cache.copy('a', 'All', 'INBOX', [{ from: 5, to: 9 }], { keep: true })
    expect(subjects(cachePages.page('a', 'All', 0, 50))).toEqual(['In All Mail'])
    expect(subjects(cachePages.page('a', 'INBOX', 0, 50))).toEqual(['In All Mail'])
    expect(search('stale', [{ path: 'INBOX' }])).toEqual([])
  })

  it('removes messages, a folder and an account', () => {
    cache.put('a', 'INBOX', [record({ uid: 1 }), record({ uid: 2 })])
    cache.put('a', 'Archive', [record({ uid: 3 })])
    cache.put('b', 'INBOX', [record({ uid: 4 })])
    cache.saveFolder('a', 'INBOX', { uidvalidity: '7', complete: true })
    cache.saveFolderList('a', [{ path: 'INBOX', role: 'inbox' }])
    cache.remove('a', 'INBOX', [1])
    expect(cache.uids('a', 'INBOX')).toEqual([2])
    cache.dropFolder('a', 'INBOX')
    expect(cache.uids('a', 'INBOX')).toEqual([])
    expect(cached.folder('a', 'INBOX')).toBeNull()
    cache.forget('a')
    expect(cache.uids('a', 'Archive')).toEqual([])
    expect(cached.folderList('a')).toBeNull()
    expect(cache.uids('b', 'INBOX')).toEqual([4])
    expect(search('hello')).toEqual([])
  })

  it('remembers how far each folder synced', () => {
    cache.saveFolder('a', 'INBOX', { uidvalidity: '7', modseq: '120' })
    expect(cached.folder('a', 'INBOX')).toMatchObject({ uidvalidity: '7', modseq: '120', complete: false })
    cache.saveFolder('a', 'INBOX', { uidvalidity: '7', modseq: '130', complete: true })
    expect(cached.folder('a', 'INBOX')).toMatchObject({ modseq: '130', complete: true })
    // What QRESYNC and the daily flags go by stays until a sync says otherwise.
    cache.saveFolder('a', 'INBOX', { uidvalidity: '7', modseq: '140', complete: true, uidnext: 31, flagsChecked: '2026-10-21T00:00:00.000Z' })
    cache.saveFolder('a', 'INBOX', { uidvalidity: '7', modseq: '150', complete: true })
    expect(cached.folder('a', 'INBOX')).toMatchObject({ modseq: '150', uidnext: 31, flagsChecked: '2026-10-21T00:00:00.000Z' })
  })

  it('counts the unread messages of a folder', () => {
    cache.put('a', 'INBOX', [record({ uid: 1, seen: false }), record({ uid: 2, seen: false }), record({ uid: 3 })])
    cache.put('a', 'Archive', [record({ uid: 4, seen: false })])
    expect(cachePages.unseen('a', 'INBOX')).toBe(2)
    cache.setFlag('a', 'INBOX', [1], '\\Seen', true)
    expect(cachePages.unseen('a', 'INBOX')).toBe(1)
  })

  it('keeps the HTML of messages, compressed, and gives it with the message', () => {
    cache.put('a', 'INBOX', [
      record({ uid: 1, date: '2026-10-01T00:00:00.000Z' }),
      record({ uid: 2, date: '2026-10-02T00:00:00.000Z' }),
      record({ uid: 3, date: '2025-01-01T00:00:00.000Z' }),
    ])
    expect(cache.wantingHtml('a', 'INBOX', '2026-09-01', 10)).toEqual([2, 1])
    const html = `<p>${'Quarterly numbers. '.repeat(500)}</p>`
    cache.putHtml('a', 'INBOX', new Map([[1, html], [2, '']]))
    expect(cache.wantingHtml('a', 'INBOX', '2026-09-01', 10)).toEqual([])
    expect(cache.kept('a', 'INBOX', 1).html).toBe(html)
    expect(cache.kept('a', 'INBOX', 2).html).toBeNull()
    expect(cache.kept('a', 'INBOX', 3).html).toBeNull()
    // Moved, it keeps it.
    cache.copy('a', 'INBOX', 'Archive', [{ from: 1, to: 9 }])
    expect(cache.kept('a', 'Archive', 9).html).toBe(html)
  })

  it('previews a message by the hidden line its HTML opens with, as Outlook does, once the HTML is kept', () => {
    const junk = '<link rel=stylesheet href=https://example.com/font.css> The Economist'
    cache.put('a', 'INBOX', [record({ uid: 1, snippet: junk }), record({ uid: 2, snippet: 'Plain words.' })])
    cache.putHtml('a', 'INBOX', new Map([[1, '<div class="preheader" style="display: none !important;">Also: Germany’s chancellor goes East</div><p>Hi</p>'], [2, '<p>Plain words.</p>']]))
    // Fetched again with the start of its text, it keeps the line.
    cache.put('a', 'INBOX', [record({ uid: 1, snippet: junk }), record({ uid: 2, snippet: 'Plain words.' })])
    expect(cachePages.page('a', 'INBOX', 0, 50).map((m) => m.snippet).sort()).toEqual(['Also: Germany’s chancellor goes East', 'Plain words.'])
  })

  it('lets go of the text, HTML and images of older messages, which are not wanted again', () => {
    cache.put('a', 'INBOX', [record({ uid: 1, date: '2026-10-01T00:00:00.000Z' }), record({ uid: 2, date: '2026-01-01T00:00:00.000Z' })])
    cache.putHtml('a', 'INBOX', new Map([[1, '<img src="cid:a">'], [2, '<img src="cid:a">']]))
    cache.putImages('a', 'INBOX', new Map([[1, [{ cid: 'a', type: 'image/png', data: Buffer.from('x') }]], [2, [{ cid: 'a', type: 'image/png', data: Buffer.from('yy') }]]]))
    cache.dropOld('2026-06-01T00:00:00.000Z')
    expect(cache.kept('a', 'INBOX', 1).html).toContain('data:image/png')
    expect(cache.kept('a', 'INBOX', 2).html).toBeNull()
    expect(cache.kept('a', 'INBOX', 2).body).toBeNull()
    expect(cache.imageBytes()).toBe(1)
    expect(cache.wantingHtml('a', 'INBOX', '2026-06-01', 10)).toEqual([])
  })

  it('keeps the images a message’s HTML shows from its own parts, shows them as data: URIs, and drops them with the message', () => {
    cache.put('a', 'INBOX', [record({ uid: 1, date: '2026-10-01T00:00:00.000Z' }), record({ uid: 2, date: '2026-10-02T00:00:00.000Z' })])
    cache.putHtml('a', 'INBOX', new Map([[1, '<p>Hi <img src="cid:logo"> <img src="cid:Missing"></p>'], [2, '']]))
    // Only a message with HTML is looked at.
    expect(cache.wantingImages('a', 'INBOX', '2026-09-01', 10).map((m) => m.uid)).toEqual([1])
    cache.putImages('a', 'INBOX', new Map([[1, [{ cid: 'logo', type: 'image/png', data: Buffer.from('PNG!') }]]]))
    expect(cache.wantingImages('a', 'INBOX', '2026-09-01', 10)).toEqual([])
    expect(cache.imageBytes()).toBe(4)
    const shown = `<p>Hi <img src="data:image/png;base64,${Buffer.from('PNG!').toString('base64')}"> <img src="cid:Missing"></p>`
    expect(cache.kept('a', 'INBOX', 1).html).toBe(shown)
    // Moved, it keeps them.
    cache.copy('a', 'INBOX', 'Archive', [{ from: 1, to: 9 }])
    expect(cache.kept('a', 'Archive', 9).html).toBe(shown)
    expect(cache.imageBytes()).toBe(4)
    cache.remove('a', 'Archive', [9])
    expect(cache.imageBytes()).toBe(0)
    // And with the account.
    cache.putImages('a', 'INBOX', new Map([[1, [{ cid: 'logo', type: 'image/png', data: Buffer.from('PNG!') }]]]))
    cache.forget('a')
    expect(cache.imageBytes()).toBe(0)
  })

  it('keeps the page a message’s HTML points to, for the list to show', () => {
    const github = { name: 'GitHub', address: 'notifications@github.com' }
    const pr = '<script type="application/ld+json">{"@context":"http://schema.org","@type":"ViewAction","url":"https://github.com/o/r/pull/7","name":"View Pull Request"}</script>'
    cache.put('a', 'INBOX', [record({ uid: 1, from: github }), record({ uid: 2 })])
    cache.putHtml('a', 'INBOX', new Map([[1, pr], [2, pr]]))
    // Only for the sender's own site: Anna's mail doesn't come from github.com.
    expect(cachePages.page('a', 'INBOX', 0, 50).map((m) => [m.uid, m.action])).toEqual([
      [2, undefined],
      [1, { name: 'View Pull Request', url: 'https://github.com/o/r/pull/7' }],
    ])
    cache.copy('a', 'INBOX', 'Archive', [{ from: 1, to: 9 }])
    expect(cachePages.page('a', 'Archive', 0, 50)[0].action).toEqual({ name: 'View Pull Request', url: 'https://github.com/o/r/pull/7' })
  })

  it('remembers what separates folders on each account', () => {
    cache.saveFolderList('a', [{ path: 'INBOX' }], '.')
    expect(cache.folderDelimiter('a')).toBe('.')
    cache.saveFolderList('a', [{ path: 'INBOX' }, { path: 'INBOX.Clients' }])
    expect(cache.folderDelimiter('a')).toBe('.')
    expect(cache.folderDelimiter('b')).toBeNull()
  })

  it('finds recent messages without their plain text or their headers, newest first', () => {
    cache.put('a', 'INBOX', [
      record({ uid: 1, date: '2025-01-01T00:00:00.000Z' }),
      record({ uid: 2, date: '2026-10-01T00:00:00.000Z' }),
      record({ uid: 3, date: '2026-10-02T00:00:00.000Z' }),
      record({ uid: 4, date: '2026-10-03T00:00:00.000Z', body: 'kept' }),
    ])
    expect(cache.wantingBodies('a', 'INBOX', '2026-01-01T00:00:00.000Z', 10)).toEqual([4, 3, 2])
    cache.putBodies('a', 'INBOX', new Map([[3, ''], [2, 'text']]))
    cache.putHeaders('a', 'INBOX', new Map([[4, 'Subject: Hello'], [3, 'Subject: Hello'], [2, 'Subject: Hello']]))
    expect(cache.wantingBodies('a', 'INBOX', '2026-01-01T00:00:00.000Z', 10)).toEqual([])
  })

  it('keeps nobody for an entry of a header with neither a name nor an address', () => {
    cache.put('a', 'INBOX', [record({ to: [{}, { name: 'Ida Roth', address: 'ida@example.org' }], cc: [{}, { name: 'Tom Berger', address: 'tom@example.org' }] })])
    expect(cached.correspondence('a', []).flatMap((m) => m.to)).toEqual([{ name: 'Ida Roth', address: 'ida@example.org' }, { name: 'Tom Berger', address: 'tom@example.org' }])
  })

  it('says whom the messages of folders went to, To and Cc', () => {
    cache.put('a', 'Sent', [record({ to: [{ name: 'Ben', address: 'Ben@Example.org' }], cc: [{ address: 'carla@example.net' }] })])
    cache.put('a', 'INBOX', [record({ to: [{ address: 'dora@example.com' }] })])
    cache.put('b', 'Sent', [record({ to: [{ address: 'emil@example.com' }] })])
    expect([...cached.recipients([{ account: 'a', path: 'Sent' }, { account: 'b', path: 'Sent' }])].sort()).toEqual(['ben@example.org', 'carla@example.net', 'emil@example.com'])
  })

  it('starts again when the copy was made by another version, older or newer, and lets go of the messages it kept as they came', () => {
    for (const version of [14, 999]) {
      cache.put('a', 'INBOX', [record({ uid: 1, attachment: true })])
      cache.putSources('a', 'INBOX', new Map([[1, Buffer.from('Subject: Kept\r\n\r\nHi\r\n')]]))
      cache.close()
      const db = new DatabaseSync(join(dir, 'mail.db'))
      db.exec(`PRAGMA user_version = ${version}`)
      db.close()
      cache.open(dir)
      expect(cache.uids('a', 'INBOX')).toEqual([])
      expect(readdirSync(join(dir, 'sources'))).toEqual([])
    }
    cache.put('a', 'INBOX', [record({ uid: 2, subject: 'Fresh' })])
    expect(search('fresh')).toEqual(['Fresh'])
  })

  it('keeps whom a forward passes on mail from, and finds it in the forwards a copy from before kept the text of', () => {
    const forward = '---------- Forwarded message ---------\nFrom: Anna Becker <anna@example.org>\nDate: Tue, 28 Oct 2026\nTo: Lea <lea@example.org>\n\nHi'
    cache.put('a', 'INBOX', [record({ uid: 1, origin: { name: 'Anna Becker', address: 'anna@example.org' } }), record({ uid: 2, subject: 'Fwd: Kept', body: forward }), record({ uid: 3 })])
    expect(cachePages.page('a', 'INBOX', 0, 50).map((m) => [m.uid, m.origin])).toEqual([[3, undefined], [2, undefined], [1, { name: 'Anna Becker', address: 'anna@example.org' }]])
    cache.close()
    const db = new DatabaseSync(join(dir, 'mail.db'))
    db.exec('ALTER TABLE messages DROP COLUMN headers; ALTER TABLE messages DROP COLUMN origin; ALTER TABLE messages DROP COLUMN meeting; ALTER TABLE messages DROP COLUMN list; PRAGMA user_version = 16')
    db.close()
    cache.open(dir)
    expect(cachePages.page('a', 'INBOX', 0, 50).map((m) => [m.uid, m.origin])).toEqual([[3, undefined], [2, { name: 'Anna Becker', address: 'anna@example.org' }], [1, undefined]])
  })

  it('gives the people in a copy from before their names as a person writes them', () => {
    const weber = { name: 'Weber, Clara', address: 'clara@example.org' }
    cache.put('a', 'INBOX', [record({ uid: 1, from: weber, to: [{ name: "An: 'Mila Krause'", address: 'mila@example.org' }], cc: [{ name: 'Haas-Lindner, Ida', address: 'ida@example.org' }, { name: 'Roth, Eva', address: 'eva@example.org' }] })])
    cache.close()
    const db = new DatabaseSync(join(dir, 'mail.db'))
    db.exec('ALTER TABLE messages DROP COLUMN headers; PRAGMA user_version = 23')
    db.close()
    cache.open(dir)
    const m = cache.kept('a', 'INBOX', 1)!
    expect([m.from, m.to, m.cc]).toEqual([
      { name: 'Clara Weber', address: 'clara@example.org' },
      [{ name: 'Mila Krause', address: 'mila@example.org' }],
      [{ name: 'Ida Haas-Lindner', address: 'ida@example.org' }, { name: 'Eva Roth', address: 'eva@example.org' }],
    ])
    expect(search('from:"clara weber"')).toEqual(['Hello'])
  })

  it('names people as they are saved now, not as they were when their mail was kept', () => {
    cache.put('a', 'INBOX', [record({ uid: 1, from: { name: 'tom@example.org', address: 'tom@example.org' }, cc: [{ name: 'Tom', address: 'tom@example.org' }] })])
    keepSavedNames(new Map([['tom@example.org', { name: 'Tom Berger' }]]))
    expect(cachePages.page('a', 'INBOX', 0, 50)[0].from).toEqual({ name: 'Tom Berger', address: 'tom@example.org' })
    expect(cache.kept('a', 'INBOX', 1)!.cc).toEqual([{ name: 'Tom Berger', address: 'tom@example.org' }])
    keepSavedNames(new Map())
    expect(cachePages.page('a', 'INBOX', 0, 50)[0].from).toEqual({ name: '', address: 'tom@example.org' })
  })

  it('keeps whether mail is about a meeting, and finds what a copy from before kept without it, newest first', () => {
    cache.put('a', 'INBOX', [record({ uid: 1, meeting: true }), record({ uid: 2, date: '2026-10-02T10:00:00.000Z', meeting: false })])
    cache.close()
    const db = new DatabaseSync(join(dir, 'mail.db'))
    db.exec('ALTER TABLE messages DROP COLUMN headers; ALTER TABLE messages DROP COLUMN meeting; ALTER TABLE messages DROP COLUMN list; PRAGMA user_version = 19')
    db.close()
    cache.open(dir)
    cache.put('a', 'INBOX', [record({ uid: 3, date: '2026-10-03T10:00:00.000Z', meeting: false })])
    expect(cache.wantingMeetings('a', 'INBOX', 10)).toEqual([2, 1])
    cache.putMeetings('a', 'INBOX', new Map([[1, true], [2, false]]))
    // A sync that fetches the message again without its structure keeps what was found before.
    cache.put('a', 'INBOX', [record({ uid: 1 })])
    expect(cache.wantingMeetings('a', 'INBOX', 10)).toEqual([])
    expect(cachePages.withAddress('a', 'anna@example.com').map((m) => [m.uid, m.meeting])).toEqual([[3, false], [2, false], [1, true]])
  })

  it('keeps a copy made by the version before Gmail’s IDs, adding them to what it has', () => {
    cache.put('a', 'INBOX', [record({ uid: 1, subject: 'Kept' })])
    cache.close()
    const db = new DatabaseSync(join(dir, 'mail.db'))
    db.exec('DROP INDEX messages_by_email; ALTER TABLE messages DROP COLUMN headers; ALTER TABLE messages DROP COLUMN email_id; ALTER TABLE messages DROP COLUMN origin; ALTER TABLE messages DROP COLUMN meeting; ALTER TABLE messages DROP COLUMN list; PRAGMA user_version = 15')
    db.close()
    cache.open(dir)
    expect(search('kept')).toEqual(['Kept'])
    expect(cacheGmail.wantingEmailIds('a', 'INBOX', 10)).toEqual([1])
    cacheGmail.putEmailIds('a', 'INBOX', new Map([[1, '17']]))
    expect(cacheGmail.wantingEmailIds('a', 'INBOX', 10)).toEqual([])
  })
})

describe('a message in two folders, as on Gmail', () => {
  /** Text, HTML, files, images and the message as it came, kept for the message at `uid` in the inbox. */
  function fetched(uid) {
    cache.putBodies('a', 'INBOX', new Map([[uid, 'See you at eight']]))
    cache.putHeaders('a', 'INBOX', new Map([[uid, 'Subject: Hello']]))
    cache.putHtml('a', 'INBOX', new Map([[uid, '<p>See you at <b>eight</b></p>']]))
    cache.putFiles('a', 'INBOX', new Map([[uid, [{ name: 'menu.pdf', size: 10, type: 'application/pdf' }]]]))
    cache.putImages('a', 'INBOX', new Map([[uid, [{ cid: 'logo', type: 'image/png', data: Buffer.from('png') }]]]))
    cache.putSources('a', 'INBOX', new Map([[uid, Buffer.from('Subject: Hello\r\n\r\nSee you at eight\r\n')]]))
  }

  /** Whether the message at `uid` in All Mail, titled `subject`, has all that `fetched` kept of its copy in the inbox. */
  function hasAll(uid, subject = 'Hello') {
    const kept = cache.kept('a', 'All', uid)
    expect([kept.body, kept.headers, kept.html]).toEqual([cache.kept('a', 'INBOX', 1).body, 'Subject: Hello', cache.kept('a', 'INBOX', 1).html])
    expect(cache.wantingFiles('a', 'All', 10)).not.toContain(uid)
    expect(cache.keptSource('a', 'All', uid).toString()).toContain('See you at eight')
    expect(cache.wantingImages('a', 'All', '2000-01-01', 10)).toEqual([])
    expect(search('eight', [{ path: 'All' }])).toContain(subject)
  }

  it('gives its copy in another folder what is fetched of it, and nothing to another message', () => {
    cache.put('a', 'INBOX', [record({ uid: 1, emailId: '17', attachment: true }), record({ uid: 2, emailId: '18' })])
    cache.put('a', 'All', [record({ uid: 11, emailId: '17', attachment: true }), record({ uid: 12, emailId: '19' }), record({ uid: 13, emailId: '' })])
    fetched(1)
    cache.putBodies('a', 'INBOX', new Map([[2, 'Other']]))
    hasAll(11)
    // Another message, and one without an ID, take nothing.
    expect(cache.wantingBodies('a', 'All', '2000-01-01', 10).sort()).toEqual([12, 13])
  })

  it('takes what its copy in another folder has as it comes, or as Gmail’s ID for it does', () => {
    cache.put('a', 'INBOX', [record({ uid: 1, emailId: '17', attachment: true })])
    fetched(1)
    cache.put('a', 'All', [record({ uid: 11, emailId: '17', attachment: true })])
    hasAll(11)
    cache.put('a', 'All', [record({ uid: 12, subject: 'Later', emailId: undefined, attachment: true })])
    expect(cache.kept('a', 'All', 12).body).toBeNull()
    cacheGmail.putEmailIds('a', 'All', new Map([[12, '17']]))
    hasAll(12, 'Later')
  })

  it('finds the other copies by their ID, not among every message of the account', () => {
    // Searched by the account alone, each message of a Gmail All Mail of thousands held the app up for seconds. The plan
    // says how SQLite looks, which a test's few messages are too quick to show.
    const db = database()
    const prepare = db.prepare
    const asked = []
    db.prepare = (sql) => (asked.push(sql), prepare(sql))
    try {
      cache.putBodies('a', 'INBOX', new Map([[1, 'See you at eight']]))
    } finally {
      db.prepare = prepare
    }
    const steps = asked
      .filter((sql) => sql.includes('messages o'))
      .flatMap((sql) => db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all('a', 'a', 'INBOX', '[1]'))
      .filter((step) => /^SEARCH (o|messages) /.test(step.detail))
    expect(steps.length).toBeGreaterThan(0)
    expect(steps.map((step) => step.detail)).toEqual(steps.map(() => expect.stringContaining('USING INDEX messages_by_email (account=? AND email_id=?)')))
  })

  it('finds the copies of messages by their IDs, not among every message of the account', () => {
    const db = database()
    const prepare = db.prepare
    let asked
    db.prepare = (sql) => ((asked = sql), prepare(sql))
    try {
      cacheGmail.gmailCopies('a', ['17', '18'])
    } finally {
      db.prepare = prepare
    }
    expect(db.prepare(`EXPLAIN QUERY PLAN ${asked}`).all('a', '17', '18').map((step) => step.detail)).toEqual([expect.stringContaining('USING INDEX messages_by_email (account=? AND email_id=?)')])
  })
})

describe('folders renamed', () => {
  it('moves the messages and the sync state of a folder and those in it, and no other', () => {
    cache.put('a', 'Clients', [record({ uid: 1, subject: 'One' })])
    cache.put('a', 'Clients/Acme', [record({ uid: 1, subject: 'Two' })])
    cache.put('a', 'Clientele', [record({ uid: 1, subject: 'Three' })])
    cache.put('b', 'Clients', [record({ uid: 1, subject: 'Other account' })])
    cache.saveFolder('a', 'Clients/Acme', { uidvalidity: '7', complete: true })
    cache.renameFolder('a', 'Clients', 'Customers', '/')
    expect(subjects(cachePages.page('a', 'Customers', 0, 50))).toEqual(['One'])
    expect(subjects(cachePages.page('a', 'Customers/Acme', 0, 50))).toEqual(['Two'])
    expect(cachePages.page('a', 'Clients', 0, 50)).toEqual([])
    expect(subjects(cachePages.page('a', 'Clientele', 0, 50))).toEqual(['Three'])
    expect(subjects(cachePages.page('b', 'Clients', 0, 50))).toEqual(['Other account'])
    expect(cached.folder('a', 'Customers/Acme')).toMatchObject({ uidvalidity: '7', complete: true })
    expect(cached.folder('a', 'Clients/Acme')).toBeNull()
    expect(search('Two', [{ path: 'Customers/Acme' }])).toEqual(['Two'])
  })
})

describe('a mailing list’s mail in the copy', () => {
  it('is all of it once the folder is complete and each message’s list is known', () => {
    cache.put('a', 'INBOX', [record({ subject: 'Digest', list: 'news.example.com' }), record({ subject: 'Anna' }), record({ subject: 'Other list', list: 'other.example.com' })])
    expect(cached.inList('a', 'INBOX', 'news.example.com')).toMatchObject({ messages: [{ subject: 'Digest' }], whole: false })
    cache.saveFolder('a', 'INBOX', { uidvalidity: '7', complete: true })
    expect(cached.inList('a', 'INBOX', 'news.example.com').whole).toBe(true)
    // Mail kept before its list was has none to tell.
    database().prepare("UPDATE messages SET list = NULL WHERE subject = 'Anna'").run()
    expect(cached.inList('a', 'INBOX', 'news.example.com').whole).toBe(false)
  })
})

describe('conversations in the copy', () => {
  beforeEach(() => {
    cache.put('a', 'INBOX', [
      record({ uid: 1, subject: 'Plan', messageId: '<1@x>', date: '2026-10-01T10:00:00.000Z' }),
      // A reply to a reply, which names only the message it answers.
      record({ uid: 3, subject: 'Re: Plan', messageId: '<3@x>', parents: ['<2@x>'], date: '2026-10-03T10:00:00.000Z' }),
      record({ uid: 4, subject: 'Other', messageId: '<4@x>' }),
    ])
    cache.put('a', 'Sent', [
      record({ uid: 7, subject: 'Re: Plan', messageId: '<2@x>', parents: ['<1@x>'], date: '2026-10-02T10:00:00.000Z' }),
      // The same message in two folders shows once, from the first.
      record({ uid: 8, subject: 'Plan', messageId: '<1@x>', date: '2026-10-01T10:00:00.000Z' }),
    ])
  })

  it('follows replies to replies, oldest first', () => {
    expect(cachePages.conversation('a', ['INBOX', 'Sent'], { ids: ['<1@x>'] }).map((m) => m.id)).toEqual(['a:INBOX:1', 'a:Sent:7', 'a:INBOX:3'])
    expect(cachePages.conversation('a', ['INBOX', 'Sent'], { ids: ['<3@x>', '<2@x>'] })).toHaveLength(3)
  })

  it('looks only in the folders it is given', () => {
    expect(cachePages.conversation('a', ['INBOX'], { ids: ['<1@x>'] }).map((m) => m.uid)).toEqual([1])
  })

  it('goes by the host’s thread ID where there is one', () => {
    cache.put('a', 'All', [record({ uid: 20, threadId: 'T1', subject: 'One' }), record({ uid: 21, threadId: 'T1', subject: 'Two' }), record({ uid: 22, threadId: 'T2' })])
    expect(subjects(cachePages.conversation('a', ['All'], { threadId: 'T1' }))).toEqual(['One', 'Two'])
  })

  it('joins the threads Gmail split where a reply changed the subject, from either end', () => {
    cache.put('a', 'All', [
      record({ uid: 30, threadId: 'T1', messageId: '<q@x>', subject: 'Fragen', date: '2026-11-06T13:09:00.000Z' }),
      record({ uid: 31, threadId: 'T2', messageId: '<a@x>', parents: ['<q@x>'], subject: 'AW: Fragen / PID65121', date: '2026-11-06T13:25:00.000Z' }),
      record({ uid: 32, threadId: 'T2', messageId: '<b@x>', subject: 'AW: Fragen / PID65121', date: '2026-11-06T14:00:00.000Z' }),
    ])
    const uids = (of: { threadId: string; ids: string[] }) => cachePages.conversation('a', ['All'], of).map((m) => m.uid)
    expect(uids({ threadId: 'T1', ids: ['<q@x>'] })).toEqual([30, 31, 32])
    expect(uids({ threadId: 'T2', ids: ['<a@x>', '<b@x>'] })).toEqual([30, 31, 32])
  })
})

describe('search in the copy', () => {
  beforeEach(() => {
    cache.put('a', 'INBOX', [
      record({ subject: 'Budget for Q3', date: '2026-10-10T09:00:00.000Z', seen: false, body: 'Numbers attached for the café.' }),
      record({ subject: 'Lunch?', from: { name: 'Ben Okafor', address: 'ben@example.com' }, date: '2026-10-12T09:00:00.000Z', starred: true }),
      record({ subject: 'The contract', from: { name: 'Carla', address: 'carla@example.com' }, attachment: true, cc: [{ name: 'Dana', address: 'dana@example.com' }] }),
    ])
    cache.put('a', 'Archive', [record({ subject: 'Budget for Q2', date: '2026-07-01T09:00:00.000Z' })])
    cache.put('a', 'Sent', [record({ subject: 'Re: Budget for Q3', from: { name: 'Me', address: 'me@example.com' }, to: [{ name: 'Ben Okafor', address: 'ben@example.com' }], date: '2026-10-11T09:00:00.000Z' })])
    cache.put('a', 'Trash', [record({ subject: 'Old budget', date: '2026-01-01T09:00:00.000Z' })])
    cache.put('b', 'INBOX', [record({ subject: 'Budget elsewhere' })])
  })

  it('leaves a message without a Message-ID in when a query rules out some Message-IDs, as -has:task does', () => {
    cache.put('a', 'INBOX', [record({ subject: 'No ID', messageId: null, date: '2026-10-13T09:00:00.000Z' })])
    expect(search('-rfc822msgid:m1@example.com in:inbox', [{ path: 'INBOX' }])).toContain('No ID')
    expect(search('rfc822msgid:m1@example.com in:inbox', [{ path: 'INBOX' }])).not.toContain('No ID')
  })

  it('needs every word, each also as the start of a longer one', () => {
    expect(search('budget')).toEqual(['Budget for Q2', 'Budget for Q3', 'Re: Budget for Q3'])
    expect(search('budget q2')).toEqual(['Budget for Q2'])
    expect(search('budg')).toEqual(['Budget for Q2', 'Budget for Q3', 'Re: Budget for Q3'])
    // Words such as "for" count, where Dovecot's index leaves them out.
    expect(search('budget for q3')).toEqual(['Budget for Q3', 'Re: Budget for Q3'])
  })

  it('finds phrases as written, in the plain text too, without accents', () => {
    expect(search('"for Q3"')).toEqual(['Budget for Q3', 'Re: Budget for Q3'])
    expect(search('"Q3 for"')).toEqual([])
    expect(search('cafe')).toEqual(['Budget for Q3'])
  })

  it('reads terms', () => {
    expect(search('from:anna')).toEqual(['Budget for Q2', 'Budget for Q3'])
    expect(search('from:okafor')).toEqual(['Lunch?'])
    expect(search('to:ben')).toEqual(['Re: Budget for Q3'])
    expect(search('to:dana')).toEqual(['The contract'])
    expect(search('cc:dana')).toEqual(['The contract'])
    expect(search('subject:lunch')).toEqual(['Lunch?'])
    expect(search('is:unread')).toEqual(['Budget for Q3'])
    expect(search('is:starred')).toEqual(['Lunch?'])
    expect(search('has:attachment')).toEqual(['The contract'])
    expect(search('budget before:2026-10-01')).toEqual(['Budget for Q2'])
    expect(search('budget after:1.10.2026')).toEqual(['Budget for Q3', 'Re: Budget for Q3'])
    expect(search('budget older_than:1m')).toEqual(['Budget for Q2'])
    expect(search('newer_than:10d -subject:budget')).toEqual(['Lunch?'])
  })

  it('finds either of the terms OR joins', () => {
    expect(search('from:okafor OR to:dana')).toEqual(['Lunch?', 'The contract'])
    expect(search('budget q2 OR -is:read')).toEqual(['Budget for Q2', 'Budget for Q3'])
  })

  it('turns terms and words around with -', () => {
    expect(search('budget -from:anna')).toEqual(['Re: Budget for Q3'])
    expect(search('budget -q2')).toEqual(['Budget for Q3', 'Re: Budget for Q3'])
    expect(search('-is:read')).toEqual(['Budget for Q3'])
  })

  it('searches for an unknown term as words, and takes FTS syntax as words', () => {
    cache.put('a', 'INBOX', [record({ subject: 'Ticket ref:urgent NEAR AND OR the end' })])
    expect(search('ref:urgent')).toEqual(['Ticket ref:urgent NEAR AND OR the end'])
    expect(search('NEAR AND "the')).toEqual(['Ticket ref:urgent NEAR AND OR the end'])
    expect(search('100%_')).toEqual([])
  })

  it('looks in the folders it is given, and in All Mail only at what is not in the inbox when told', () => {
    expect(search('budget', [{ path: 'Trash' }])).toEqual(['Old budget'])
    cache.put('a', 'All', [record({ uid: 100, subject: 'Budget for Q3', messageId: '<inbox@x>' }), record({ uid: 101, subject: 'Archived budget' })])
    cache.put('a', 'INBOX', [record({ uid: 102, subject: 'Budget for Q3', messageId: '<inbox@x>' })])
    expect(search('budget', [{ path: 'All', outOf: 'INBOX' }])).toEqual(['Archived budget'])
  })

  it('shows a message in two folders once, from the first', () => {
    cache.put('a', 'Archive', [record({ uid: 200, subject: 'Twice', messageId: '<twice@x>' })])
    cache.put('a', 'INBOX', [record({ uid: 201, subject: 'Twice', messageId: '<twice@x>' })])
    expect(cachePages.search('a', [{ path: 'INBOX' }, { path: 'Archive' }], 'twice').map((m) => m.id)).toEqual(['a:INBOX:201'])
  })

  it('finds mail with someone: from, to or copied to them', () => {
    expect(search('with:ben')).toEqual(['Lunch?', 'Re: Budget for Q3'])
    expect(search('with:dana@example.com')).toEqual(['The contract'])
    expect(search('budget -with:ben')).toEqual(['Budget for Q2', 'Budget for Q3'])
  })

  it('reads me as the account’s own addresses, not as the letters “me” in someone else’s', () => {
    cache.put('a', 'INBOX', [
      record({ subject: 'From James', from: { name: 'James Hale', address: 'james@example.com' } }),
      record({ subject: 'From the members', from: { name: 'Club', address: 'members@club.org' }, to: [{ name: 'Me', address: 'alias@example.com' }] }),
    ])
    const own = ['me@example.com', 'alias@example.com']
    const mine = (query) => subjects(cachePages.search('a', [{ path: 'INBOX' }, { path: 'Sent' }], query, new Date('2026-10-21T12:00:00Z'), own))
    expect(mine('from:me')).toEqual(['Re: Budget for Q3'])
    expect(mine('-from:me subject:from')).toEqual(['From James', 'From the members'])
    expect(mine('to:me subject:from')).toEqual(['From James', 'From the members'])
    expect(mine('to:me -to:me@example.com')).toEqual(['From the members'])
  })

  it('finds Gmail’s labels, as Gmail names them', () => {
    cache.put('a', 'INBOX', [record({ subject: 'Labelled', labels: ['Work', 'Projects/Big Plan'] }), record({ subject: 'Mentions the label work' })])
    expect(search('label:work')).toEqual(['Labelled'])
    expect(search('label:projects-big-plan')).toEqual(['Labelled'])
    expect(search('label:"Projects/Big Plan"')).toEqual(['Labelled'])
    expect(search('label:wor')).toEqual([])
  })

  it('lists a message with the files it holds, once their names are in', () => {
    cache.put('a', 'INBOX', [record({ uid: 300, subject: 'With a PDF', attachment: true }), record({ uid: 301, subject: 'Without' })])
    expect(cachePages.page('a', 'INBOX', 0, 50).find((m) => m.uid === 300)?.files).toBeUndefined()
    cache.putFiles('a', 'INBOX', new Map([[300, [{ name: 'Plan.pdf', size: 1200, type: 'application/pdf' }]]]))
    expect(cachePages.page('a', 'INBOX', 0, 50).find((m) => m.uid === 300)?.files).toEqual([{ name: 'Plan.pdf', size: 1200, type: 'application/pdf' }])
    expect(cachePages.page('a', 'INBOX', 0, 50).find((m) => m.uid === 301)?.files).toBeUndefined()
  })

  it('finds attachments by their names', () => {
    cache.put('a', 'INBOX', [record({ uid: 300, subject: 'With a PDF', attachment: true }), record({ uid: 301, subject: 'About a pdf' })])
    cache.putFiles('a', 'INBOX', new Map([[300, [{ name: 'Plan.pdf', size: 1200, type: 'application/pdf' }]]]))
    expect(search('filename:pdf')).toEqual(['With a PDF'])
    expect(search('filename:plan.pdf')).toEqual(['With a PDF'])
    expect(search('filename:doc')).toEqual([])
  })

  it('answers a page at a time past the first 200, and says how many more there are', () => {
    const many = Array.from({ length: 250 }, (_, i) => record({ uid: 1000 + i, subject: `Report ${i}`, date: new Date(Date.UTC(2026, 0, 1) + i * 3600_000).toISOString() }))
    cache.put('a', 'INBOX', many)
    // The same messages in All Mail, as on Gmail, count once.
    cache.put('a', 'All', many.map((m) => ({ ...m, uid: m.uid + 5000 })))
    const places = [{ path: 'INBOX' }, { path: 'All' }]
    const first = cachePages.searchPage('a', places, 'report')
    expect(first.messages).toHaveLength(200)
    expect(first.left).toBe(50)
    const last = first.messages.at(-1)
    const second = cachePages.searchPage('a', places, 'report', { after: { date: last.date, uid: last.uid, id: last.messageId } })
    expect(second).toMatchObject({ left: 0 })
    expect(second.messages).toHaveLength(50)
    expect(new Set([...first.messages, ...second.messages].map((m) => m.subject)).size).toBe(250)
    expect([...first.messages, ...second.messages].every((m) => m.folder === 'INBOX')).toBe(true)
  })

  const pages = (places) => {
    const first = cachePages.searchPage('a', places, 'report')
    const last = first.messages.at(-1)
    const second = cachePages.searchPage('a', places, 'report', { after: { date: last.date, uid: last.uid, folder: last.folder, id: last.messageId } })
    return { first, second, all: [...first.messages, ...second.messages] }
  }

  it('pages on past a message in another folder with the same time and UID as the last one shown', () => {
    cache.put('a', 'INBOX', Array.from({ length: 200 }, (_, i) => record({ uid: i + 2, subject: 'Report' })))
    cache.put('a', 'Archive', [record({ uid: 2, subject: 'Report', messageId: '<archived@example.com>' })])
    const { first, all } = pages([{ path: 'INBOX' }, { path: 'Archive' }])
    expect(first.left).toBe(1)
    expect(all).toHaveLength(201)
  })

  it('pages on past messages without a Message-ID', () => {
    cache.put('a', 'INBOX', Array.from({ length: 201 }, (_, i) => record({ uid: i + 1, subject: 'Report', messageId: null })))
    const { first, all } = pages([{ path: 'INBOX' }])
    expect(first.left).toBe(1)
    expect(all).toHaveLength(201)
  })

  it('folds letters as it folds accents: ß is ss, ø is o, ae and ue stand for ä and ü', () => {
    cache.put('a', 'INBOX', [
      record({ subject: 'Die Größe der Straße', from: { name: 'Jürgen Müller', address: 'jm@example.de' }, body: 'Łódź und Ærø, ﬁnanzen', date: '2026-10-14T09:00:00.000Z' }),
      record({ uid: 901, subject: 'Fjord', from: { name: 'Søren Mueller', address: 'sm@example.dk' }, attachment: true, date: '2026-10-15T09:00:00.000Z' }),
    ])
    cache.putFiles('a', 'INBOX', new Map([[901, [{ name: 'Übersicht.pdf', size: 1, type: 'application/pdf' }]]]))
    expect(search('grosse')).toEqual(['Die Größe der Straße'])
    expect(search('"der STRASSE"')).toEqual(['Die Größe der Straße'])
    expect(search('subject:strasse')).toEqual(['Die Größe der Straße'])
    expect(search('größe')).toEqual(['Die Größe der Straße'])
    expect(search('lodz aero')).toEqual(['Die Größe der Straße'])
    expect(search('finanzen')).toEqual(['Die Größe der Straße'])
    expect(search('from:soren')).toEqual(['Fjord'])
    expect(search('from:søren')).toEqual(['Fjord'])
    // Typed as German is spelled without umlauts, it finds the letters with them and the words that spell them out.
    expect(search('from:juergen')).toEqual(['Die Größe der Straße'])
    expect(search('mueller')).toEqual(['Die Größe der Straße', 'Fjord'])
    expect(search('filename:uebersicht')).toEqual(['Fjord'])
  })

  it('finds everything with no terms, newest first', () => {
    expect(cachePages.search('a', [{ path: 'Sent' }, { path: 'Archive' }], '').map((m) => m.subject)).toEqual(['Re: Budget for Q3', 'Budget for Q2'])
  })
})

describe('attachments in the copy', () => {
  it('keeps the names of a message’s files, asked for newest first once it is known to have some', () => {
    cache.put('a', 'INBOX', [
      record({ uid: 1, attachment: true, date: '2026-10-01T10:00:00.000Z' }),
      record({ uid: 2, attachment: true, date: '2026-10-02T10:00:00.000Z' }),
      record({ uid: 3 }),
    ])
    expect(cache.wantingFiles('a', 'INBOX', 10)).toEqual([2, 1])
    cache.putFiles('a', 'INBOX', new Map([[2, [{ name: 'plan.pdf', size: 1200, type: 'application/pdf' }]], [1, []]]))
    expect(cache.wantingFiles('a', 'INBOX', 10)).toEqual([])
    // Kept as the message changes, and copied with it.
    cache.put('a', 'INBOX', [record({ uid: 2, attachment: true, seen: false })])
    cache.copy('a', 'INBOX', 'Archive', [{ from: 2, to: 7 }])
    expect(cachePages.withAddress('a', 'anna@example.com').map((m) => [m.id, m.files])).toEqual([
      ['a:Archive:7', [{ name: 'plan.pdf', size: 1200, type: 'application/pdf' }]],
      ['a:INBOX:3', []],
      ['a:INBOX:1', []],
    ])
  })

  it('keeps recent mail as it came, carried with it when it moves, and lets go of it once old or gone', () => {
    cache.put('a', 'INBOX', [
      record({ uid: 1, attachment: true, date: '2026-10-01T10:00:00.000Z' }),
      record({ uid: 2, attachment: true, date: '2026-10-02T10:00:00.000Z' }),
      record({ uid: 3, attachment: true, date: '2026-01-01T10:00:00.000Z' }),
      record({ uid: 4, date: '2026-10-03T10:00:00.000Z' }),
    ])
    expect(cache.wantingSources('a', 'INBOX', '2026-09-01T00:00:00.000Z', 10)).toEqual([4, 2, 1])
    const plan = Buffer.from('Subject: Plan\r\nContent-Type: multipart/mixed; boundary=b\r\n\r\n--b\r\n\r\nSee attached.\r\n--b--\r\n')
    // One too large to keep isn't asked for again.
    cache.putSources('a', 'INBOX', new Map([[2, plan], [1, null]]))
    expect(cache.wantingSources('a', 'INBOX', '2026-09-01T00:00:00.000Z', 10)).toEqual([4])
    expect([cache.keptSource('a', 'INBOX', 2)?.equals(plan), cache.hasSource('a', 'INBOX', 1), cache.keptSource('a', 'INBOX', 4)]).toEqual([true, false, null])
    expect(cache.sourceBytes()).toBeGreaterThan(0)
    // Moved, the file goes with it, and counts once while both name it.
    const bytes = cache.sourceBytes()
    cache.copy('a', 'INBOX', 'Archive', [{ from: 2, to: 8 }], { keep: true })
    expect([cache.keptSource('a', 'Archive', 8)?.equals(plan), cache.sourceBytes()]).toEqual([true, bytes])
    cache.remove('a', 'INBOX', [2])
    expect(cache.sweep()).toBe(0)
    cache.remove('a', 'Archive', [8])
    expect([cache.sweep(), readdirSync(join(dir, 'sources'))]).toEqual([1, []])
    // Older than kept, it goes.
    cache.put('a', 'INBOX', [record({ uid: 5, attachment: true, date: '2026-10-05T10:00:00.000Z' })])
    cache.putSources('a', 'INBOX', new Map([[5, plan]]))
    cache.dropOldSources('2026-10-06T00:00:00.000Z')
    expect([cache.keptSource('a', 'INBOX', 5), readdirSync(join(dir, 'sources')), cache.sourceBytes()]).toEqual([null, [], 0])
  })
})

describe('senders’ offsets from UTC', () => {
  it('keeps each message’s, finds those without, and gives the panel the ones there are', () => {
    cache.put('a', 'INBOX', [record({ uid: 1, zone: '+0200' }), record({ uid: 2, date: '2026-10-02T10:00:00.000Z', zone: '' }), record({ uid: 3, date: '2026-10-03T10:00:00.000Z' })])
    expect(cache.wantingZones('a', 'INBOX', '2026-01-01', 10)).toEqual([3])
    expect(cache.wantingZones('a', 'INBOX', '2026-10-03T12:00:00.000Z', 10)).toEqual([])
    cache.putZones('a', 'INBOX', new Map([[3, '-0500']]))
    // A sync that fetches the message again without one keeps what was fetched before.
    cache.put('a', 'INBOX', [record({ uid: 1 })])
    expect(cachePages.withAddress('a', 'anna@example.com').map((m) => [m.uid, m.zone])).toEqual([
      [3, '-0500'],
      [2, null],
      [1, '+0200'],
    ])
  })
})

describe('summaries', () => {
  it('keeps what AI said a conversation is about, by account, until the account goes', () => {
    expect(cache.summaryOf('a', 'k1')).toBeNull()
    cache.saveSummary('a', 'k1', 'About lunch.')
    cache.saveSummary('a', 'k1', 'About lunch on Friday.')
    cache.saveSummary('b', 'k1', 'Another.')
    expect(cache.summaryOf('a', 'k1')).toBe('About lunch on Friday.')
    cache.forget('a')
    expect(cache.summaryOf('a', 'k1')).toBeNull()
    expect(cache.summaryOf('b', 'k1')).toBe('Another.')
  })
})

describe('translations', () => {
  it('keeps a translation of texts, by account, until the account goes', () => {
    expect(cache.translationOf('a', 'k1')).toBeNull()
    cache.saveTranslation('a', 'k1', ['Hello', ''])
    cache.saveTranslation('b', 'k1', ['Hi'])
    expect(cache.translationOf('a', 'k1')).toEqual(['Hello', ''])
    cache.forget('a')
    expect(cache.translationOf('a', 'k1')).toBeNull()
    expect(cache.translationOf('b', 'k1')).toEqual(['Hi'])
  })
})

describe('Gmail labels in the copy', () => {
  beforeEach(() => {
    cache.put('a', 'INBOX', [record({ uid: 1, threadId: 't1', labels: ['Work'] })])
    cache.put('a', '[Gmail]/All Mail', [record({ uid: 11, messageId: '<m1@example.com>', threadId: 't1', labels: ['Work'] }), record({ uid: 12, threadId: 't1', labels: [] })])
    cache.put('a', 'Work', [record({ uid: 21, messageId: '<m1@example.com>', threadId: 't1', labels: ['Work'] })])
    cache.put('a', 'Sent', [record({ uid: 31 })])
  })
  const labels = (path) => cachePages.page('a', path, 0, 50).map((m) => m.labels)

  it('keeps each message’s labels, and none where the host has no labels', () => {
    expect(labels('INBOX')).toEqual([['Work']])
    expect(cachePages.page('a', 'Sent', 0, 50)[0]).not.toHaveProperty('labels')
  })

  it('puts labels on every message of a conversation in every folder, and takes one off with its folder', () => {
    cache.label('a', [{ threadId: 't1', ids: [] }], { add: ['Travel', 'Family'], remove: [] })
    expect(labels('INBOX')).toEqual([['Family', 'Travel', 'Work']])
    expect(labels('[Gmail]/All Mail')).toEqual([['Family', 'Travel'], ['Family', 'Travel', 'Work']])
    cache.label('a', [{ threadId: 't1', ids: [] }], { add: [], remove: ['Work'] })
    expect(labels('INBOX')).toEqual([['Family', 'Travel']])
    expect(cachePages.page('a', 'Work', 0, 50)).toEqual([])
  })

  it('finds a conversation without a thread ID by its messages’ IDs', () => {
    cache.label('a', [{ threadId: null, ids: ['<m31@example.com>'] }], { add: ['Travel'], remove: [] })
    expect(labels('Sent')).toEqual([['Travel']])
  })

  it('brings labels up to date from the server, and counts what changed', () => {
    expect(cache.putLabels('a', 'INBOX', new Map([[1, ['Work']]]))).toBe(0)
    expect(cache.putLabels('a', 'INBOX', new Map([[1, ['Travel']]]))).toBe(1)
    expect(labels('INBOX')).toEqual([['Travel']])
  })

  it('keeps the labels of a message moved or copied', () => {
    cache.copy('a', 'INBOX', 'Archive', [{ from: 1, to: 5 }])
    expect(labels('Archive')).toEqual([['Work']])
  })
})

describe('where a message is', () => {
  beforeEach(() => {
    cache.saveFolderList('a', [
      { path: 'INBOX', role: 'inbox' },
      { path: '[Gmail]/All Mail', role: 'all' },
      { path: 'Work' },
      { path: '[Gmail]/Trash', role: 'trash' },
    ])
    cache.put('a', 'INBOX', [record({ uid: 1, messageId: '<in@x>', date: '2026-10-05T10:00:00.000Z' })])
    cache.put('a', '[Gmail]/All Mail', [record({ uid: 2, messageId: '<in@x>' }), record({ uid: 3, messageId: '<out@x>', date: '2026-09-01T08:00:00.000Z' })])
    cache.put('a', 'Work', [record({ uid: 4, messageId: '<out@x>' }), record({ uid: 5, messageId: '<work@x>' })])
    cache.put('a', '[Gmail]/Trash', [record({ uid: 6, messageId: '<work@x>' }), record({ uid: 7, messageId: '<gone@x>' })])
  })

  it('is its inbox while it is there, else All Mail, else a folder of the user’s before the trash', () => {
    expect(cached.whereIs('a', '<in@x>')).toMatchObject({ folder: 'INBOX', inbox: true, message: { folder: 'INBOX', uid: 1, date: '2026-10-05T10:00:00.000Z' } })
    expect(cached.whereIs('a', '<out@x>')).toMatchObject({ folder: '[Gmail]/All Mail', inbox: false, message: { folder: '[Gmail]/All Mail', uid: 3, date: '2026-09-01T08:00:00.000Z' } })
    expect(cached.whereIs('a', '<work@x>')?.folder).toBe('Work')
    expect(cached.whereIs('a', '<gone@x>')?.folder).toBe('[Gmail]/Trash')
  })

  it('is nowhere for what the copy hasn’t', () => {
    expect(cached.whereIs('a', '<never@x>')).toBeNull()
    expect(cached.whereIs('b', '<in@x>')).toBeNull()
  })
})

describe('mail with someone', () => {
  beforeEach(() => {
    cache.put('a', 'INBOX', [
      record({ uid: 1, subject: 'From Anna', from: { name: 'Anna', address: 'Anna.Weber@acme.de' }, date: '2026-10-03T10:00:00.000Z' }),
      record({ uid: 2, subject: 'Copied', cc: [{ address: 'anna.weber@acme.de' }], date: '2026-10-02T10:00:00.000Z' }),
      record({ uid: 3, subject: 'Her colleague', from: { name: 'Ben', address: 'ben.weber@acme.de' } }),
      record({ uid: 4, subject: 'Mentions her', body: 'write to anna.weber@acme.de' }),
    ])
    cache.put('a', 'Sent', [record({ uid: 5, subject: 'To Anna', from: { address: 'me@example.com' }, to: [{ address: 'anna.weber@acme.de' }], date: '2026-10-04T10:00:00.000Z' })])
    cache.put('a', 'All', [record({ uid: 6, subject: 'To Anna', messageId: '<m5@example.com>', from: { address: 'me@example.com' }, to: [{ address: 'anna.weber@acme.de' }] })])
    cache.put('a', 'Trash', [record({ uid: 7, subject: 'Thrown away', from: { address: 'anna.weber@acme.de' } })])
    cache.put('b', 'INBOX', [record({ uid: 8, subject: 'Other account', from: { address: 'anna.weber@acme.de' } })])
  })

  it('finds what is from, to or copied to the address, newest first, each message once', () => {
    expect(cachePages.withAddress('a', 'anna.weber@acme.de', ['Trash']).map((m) => m.subject)).toEqual(['To Anna', 'From Anna', 'Copied'])
    expect(cachePages.withAddress('a', 'anna.weber@acme.de').map((m) => m.subject)).toContain('Thrown away')
    expect(cachePages.withAddress('b', 'anna.weber@acme.de').map((m) => m.subject)).toEqual(['Other account'])
  })

  it('finds nothing for what is no address', () => {
    expect(cachePages.withAddress('a', '@')).toEqual([])
  })
})

describe('a split inbox in the copy', () => {
  beforeEach(() => {
    cache.put('a', 'INBOX', [
      record({ subject: 'Lunch?', from: { name: 'Anna', address: 'anna@team.example' }, date: '2026-10-12T09:00:00.000Z', seen: false }),
      record({ subject: 'Issue 112', from: { name: 'The Weekly', address: 'hi@weekly.example' }, bulk: true, date: '2026-10-11T09:00:00.000Z', seen: false }),
      record({ subject: 'Team digest', from: { name: 'Team bot', address: 'bot@team.example' }, bulk: true, date: '2026-10-10T09:00:00.000Z' }),
      record({ subject: 'Contract', from: { name: 'Carla', address: 'carla@example.com' }, date: '2026-10-09T09:00:00.000Z', seen: false }),
    ])
  })
  const queries = ['from:team.example', 'is:bulk']
  const listed = (homes) => cachePages.page('a', 'INBOX', 0, 50, { queries, homes }).map((m) => m.subject)

  it('puts a message in the first split that finds it, and the rest in the inbox’s own list', () => {
    expect(listed([0])).toEqual(['Lunch?', 'Team digest'])
    expect(listed([1])).toEqual(['Issue 112'])
    expect(listed([-1])).toEqual(['Contract'])
    expect(listed([-1, 1])).toEqual(['Issue 112', 'Contract'])
    expect(listed([])).toEqual([])
  })

  it('counts the unread of each', () => {
    expect(cachePages.unseen('a', 'INBOX', { queries, homes: [0] })).toBe(1)
    expect(cachePages.unseen('a', 'INBOX', { queries, homes: [1] })).toBe(1)
    expect(cachePages.unseen('a', 'INBOX', { queries, homes: [-1] })).toBe(1)
    expect(cachePages.unseen('a', 'INBOX')).toBe(3)
  })

  it('reads me in a split as the account’s own addresses, as search does', () => {
    cache.put('a', 'INBOX', [
      record({ subject: 'To James', to: [{ name: 'James', address: 'james@example.com' }], date: '2026-10-08T09:00:00.000Z' }),
      record({ subject: 'To me', to: [{ name: 'Fynn', address: 'fynn@example.com' }], date: '2026-10-07T09:00:00.000Z' }),
    ])
    const toMe = (homes) => cachePages.page('a', 'INBOX', 0, 50, { queries: ['to:me'], homes, own: ['fynn@example.com'] }).map((m) => m.subject)
    expect(toMe([0])).toEqual(['To me'])
    expect(toMe([-1])).not.toContain('To me')
    expect(toMe([-1])).toContain('To James')
  })
})

describe('mail for Spotlight', () => {
  it('leaves out mail kept of an account Dispatch no longer has', () => {
    const kept = saveAccount({ kind: 'password', name: 'Me', email: 'me@example.com', username: '', imap: {}, smtp: {} })
    cache.put(kept.id, 'INBOX', [record({ uid: 1, subject: 'Mine' })])
    cache.put('removed', 'INBOX', [record({ uid: 1, subject: 'Left behind' })])
    expect(cached.forSpotlight('2026-01-01T00:00:00.000Z', [], 50).map((m) => m.subject)).toEqual(['Mine'])
  })
})

describe('pages of a search', () => {
  it('go on past a message that came twice to one folder, as from a list and directly', () => {
    const date = (day) => `2026-10-0${day}T10:00:00.000Z`
    cache.put('a', 'INBOX', [
      record({ uid: 1, subject: 'report c', date: date(1) }),
      record({ uid: 2, subject: 'report d', date: date(2) }),
      record({ uid: 3, subject: 'report b', date: date(3), messageId: '<twice@example.com>' }),
      record({ uid: 4, subject: 'report b', date: date(4), messageId: '<twice@example.com>' }),
    ])
    const uids = []
    let after = null
    for (let i = 0; i < 5; i++) {
      const page = cachePages.searchPage('a', [{ path: 'INBOX' }], 'report', { after, most: 2 })
      uids.push(...page.messages.map((m) => m.uid))
      if (!page.left) break
      const last = page.messages.at(-1)
      after = { date: last.date, uid: last.uid, folder: last.folder, id: last.messageId }
    }
    expect(uids).toEqual([4, 2, 1])
  })
})

describe('search of non-ASCII text', () => {
  beforeEach(() =>
    cache.put('a', 'INBOX', [
      record({ uid: 1, subject: 'Re: Über uns', from: { name: 'Jörg Müller', address: 'joerg@example.de' }, labels: ['Ärzte'], files: [{ name: 'Übersicht.pdf', size: 1, type: 'application/pdf' }] }),
      record({ uid: 2, subject: 'Lunch', from: { name: 'Bob', address: 'bob@example.com' } }),
    ]),
  )
  const found = (query) => cachePages.search('a', [{ path: 'INBOX' }], query).map((m) => m.uid).sort()

  it('finds by an operator whatever the case or accents of letters beyond ASCII', () => {
    for (const query of ['subject:über', 'subject:UBER', 'from:jörg', 'from:MÜLLER', 'from:muller', 'label:ärzte', 'filename:übersicht']) expect(found(query), query).toEqual([1])
  })

  it('finds a word typed in decomposed form, as macOS pastes names', () => {
    expect(found('Müller')).toEqual([1])
    expect(found('from:Müller')).toEqual([1])
  })

  it('finds nothing for a query of punctuation alone', () => {
    expect(found('+++')).toEqual([])
    expect(found('-+++')).toEqual([1, 2])
  })
})

describe('correspondence', () => {
  it('keeps the names of those written to whole, a comma in one too, and their addresses lowercase', () => {
    cache.put('a', 'Sent', [
      record({ uid: 1, from: { name: 'Me', address: 'me@example.com' }, to: [{ name: 'Müller, Hans', address: 'Hans@Example.com' }, { name: 'Anna', address: 'anna@example.com' }], cc: [{ name: '', address: 'bo@example.com' }] }),
    ])
    const [message] = cached.correspondence('a')
    expect(message.to).toEqual([
      { name: 'Müller, Hans', address: 'hans@example.com' },
      { name: 'Anna', address: 'anna@example.com' },
      { name: '', address: 'bo@example.com' },
    ])
  })
})
