import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/platform.ts'
import { FakeHost, FakeImapFlow, GMAIL_FOLDERS, IMAP_FOLDERS } from '../../test/fake-imap.ts'
import { standInImapFlow } from '../../test/fake-imapflow.ts'
import { saveAccount } from '../accounts/accounts.ts'
import { setSecret } from '../secrets.ts'
import { updateSettings } from '../settings.ts'
import * as cache from './cache.ts'
import * as cacheSources from './cacheSources.ts'
import * as cacheImages from './cacheImages.ts'
import * as cached from './cacheReading.ts'
import * as outbox from './outbox.ts'
import * as sync from './sync.ts'
import { downloadingAccounts, onDownloading } from './downloading.ts'
import * as cachePages from './cachePages.ts'
import * as cacheSearch from './cacheSearch.ts'
import { database } from './cacheDb.ts'
import * as mailConnections from './connections.ts'
import * as mailFolders from './folders.ts'
import * as imap from './imap.ts'
import * as finding from './finding.ts'
import * as mailMessages from './messages.ts'
import * as reach from '../net/reach.ts'
import { keptSince, trimMail } from './mailKeptSince.ts'
import { pauses } from './syncFailSafeFetch.ts'
import { onOriginals } from './syncBeyondHeaders.ts'
import { invitesBesides } from './cacheBookings.ts'
import * as mailWatch from './watch.ts'

vi.mock('imapflow', { spy: true })
vi.mock('./watch.ts', { spy: true })

const DAY = 24 * 3600_000
let host
let account

beforeEach(() => {
  standInImapFlow()
  resetData()
  cache.open(mkdtempSync(join(tmpdir(), 'dispatch-sync-')))
  host = new FakeHost('outlook.example.com')
  account = saveAccount({ kind: 'password', name: 'Me', email: 'me@example.com', username: '', imap: { host: 'outlook.example.com', port: 993 }, smtp: {} })
  setSecret(account.id, 'secret')
  sync.start(() => {})
})

afterEach(async () => {
  vi.useRealTimers()
  await sync.stopAll()
  await mailConnections.forget(account.id)
  cache.close()
})

const seen = (uid) => cached.kept(account.id, 'INBOX', uid).seen
const flagFetches = () => host.called('fetchAll').filter((c) => c.args[1].flags && !c.args[1].envelope)

describe('flags on a host without CONDSTORE', () => {
  beforeEach(() => {
    host.add('INBOX', Array.from({ length: 2005 }, (_, i) => ({ subject: `Message ${i + 1}`, date: new Date(Date.UTC(2024, 0, 1, 0, i)) })))
  })

  it('checks the newest messages each sync and all once a day', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() })
    await sync.soon(account, 'INBOX')
    expect(cached.count(account.id, 'INBOX')).toBe(2005)
    host.messages('INBOX')[0].flags.add('\\Seen')
    host.messages('INBOX')[2004].flags.add('\\Seen')
    vi.advanceTimersByTime(61 * 60_000)
    await sync.soon(account, 'INBOX')
    expect([seen(1), seen(2005)]).toEqual([false, true])
    expect(flagFetches().map((c) => c.args[0])).toEqual([expect.stringMatching(/^6:2005$/)])
    vi.advanceTimersByTime(DAY)
    await sync.soon(account, 'INBOX')
    expect(seen(1)).toBe(true)
    expect(flagFetches().at(-1).args.slice(0, 2)).toEqual(['1:*', { uid: true, flags: true, labels: false }])
    host.messages('INBOX')[1].flags.add('\\Seen')
    vi.advanceTimersByTime(61 * 60_000)
    await sync.soon(account, 'INBOX')
    expect(seen(2)).toBe(false)
  })

  it('remembers when they were all checked, across restarts', async () => {
    await sync.soon(account, 'INBOX')
    expect(Date.parse(cached.folder(account.id, 'INBOX').flagsChecked)).toBeGreaterThan(Date.now() - 60_000)
    expect(cached.folder(account.id, 'INBOX').uidnext).toBe(2006)
  })
})

describe('drafts', () => {
  it('keeps what is in Drafts as a draft though the host gives no \\Draft flag', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() })
    host.add('Drafts', { subject: 'Re: Your flat', flags: ['\\Seen'] })
    await mailFolders.listFolders(account)
    await sync.soon(account, 'Drafts')
    expect(cached.kept(account.id, 'Drafts', 1).draft).toBe(true)
    vi.advanceTimersByTime(61 * 60_000)
    await sync.soon(account, 'Drafts')
    expect(flagFetches()).not.toHaveLength(0)
    expect(cached.kept(account.id, 'Drafts', 1).draft).toBe(true)
  })

  it('brings back one taken out of the copy alone', async () => {
    host.add('Drafts', { subject: 'Re: Your flat', flags: ['\\Draft'] })
    await mailFolders.listFolders(account)
    await sync.soon(account, 'Drafts')
    cache.remove(account.id, 'Drafts', [1])
    await sync.soon(account, 'Drafts')
    expect(cached.count(account.id, 'Drafts')).toBe(0)
    await sync.soon(account, 'Drafts', { heard: true })
    expect(cached.kept(account.id, 'Drafts', 1).subject).toBe('Re: Your flat')
  })
})

describe('an account’s first download', () => {
  const told = vi.fn()
  beforeEach(async () => {
    await sync.stopAll()
    onDownloading(() => told(downloadingAccounts()))
    told.mockClear()
    sync.start(() => {})
  })
  afterEach(() => onDownloading(() => {}))

  it('is told as it begins and once every folder is in, and not again', async () => {
    await sync.everyFolder(account)
    expect(told.mock.calls).toEqual([[[account.id]], [[]]])
    await sync.everyFolder(account)
    expect(told).toHaveBeenCalledTimes(2)
  })

  it('ends where the server can’t be reached', async () => {
    host.down = true
    await sync.soon(account, 'INBOX')
    expect(downloadingAccounts()).toEqual([])
  })

  it('ends as the account goes', async () => {
    void sync.soon(account, 'INBOX')
    expect(downloadingAccounts()).toEqual([account.id])
    await sync.stop(account.id)
    expect(told.mock.lastCall).toEqual([[]])
  })

  it('is told again where the server renumbers a folder', async () => {
    host.add('INBOX', { subject: 'Lunch' })
    await sync.soon(account, 'INBOX')
    told.mockClear()
    host.box('INBOX').uidValidity = 2n
    await sync.soon(account, 'INBOX', { heard: true })
    expect(told.mock.calls).toEqual([[[account.id]], [[]]])
  })
})

describe('new mail in the inbox', () => {
  it('has the watcher look for it, as the server may announce it late', async () => {
    await sync.soon(account, 'INBOX')
    host.add('INBOX', [{ subject: 'A', date: new Date() }])
    await sync.soon(account, 'Drafts', { heard: true })
    expect(mailWatch.lookForNew).not.toHaveBeenCalled()
    await sync.soon(account, 'INBOX', { heard: true })
    expect(mailWatch.lookForNew).toHaveBeenCalledWith(account.id)
  })
})

describe('a change the server announces, on a host without CONDSTORE', () => {
  it('syncs the folder though STATUS shows nothing', async () => {
    host.add('INBOX', [{ subject: 'A', date: new Date() }])
    await sync.soon(account, 'INBOX')
    host.messages('INBOX')[0].flags.add('\\Seen')
    await sync.soon(account, 'INBOX')
    expect(seen(1)).toBe(false)
    await sync.soon(account, 'INBOX', { heard: true })
    expect(seen(1)).toBe(true)
  })
})

describe('a folder STATUS shows unchanged', () => {
  it('counts as synced then', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() })
    host.add('INBOX', [{ subject: 'A', date: new Date() }])
    await sync.soon(account, 'INBOX')
    vi.advanceTimersByTime(60_000)
    await sync.soon(account, 'INBOX')
    expect(cached.folder(account.id, 'INBOX').synced).toBe(new Date().toISOString())
  })
})

describe('a folder whose messages are the same as the last sync saw', () => {
  const searches = () => host.called('search').filter((c) => c.args[0].all)

  it('is not searched for which messages it holds', async () => {
    host.add('INBOX', [{ subject: 'A', date: new Date() }, { subject: 'B', date: new Date() }])
    await sync.soon(account, 'INBOX')
    const before = searches().length
    host.messages('INBOX')[0].flags.add('\\Seen')
    await sync.soon(account, 'INBOX', { heard: true })
    expect(searches()).toHaveLength(before)
    expect(seen(1)).toBe(true)
  })

  it('is searched only for the mail that came since, when none went', async () => {
    host.add('INBOX', [{ subject: 'A', date: new Date() }, { subject: 'B', date: new Date() }])
    await sync.soon(account, 'INBOX')
    const before = searches().length
    host.add('INBOX', [{ subject: 'C', date: new Date() }])
    await sync.soon(account, 'INBOX', { heard: true })
    expect(searches()).toHaveLength(before)
    expect(cached.uids(account.id, 'INBOX').toSorted()).toEqual([1, 2, 3])
  })

  it('is not searched after Dispatch starts again', async () => {
    host.add('INBOX', [{ subject: 'A', date: new Date() }, { subject: 'B', date: new Date() }])
    await sync.soon(account, 'INBOX')
    await sync.stopAll()
    sync.start(() => {})
    const before = searches().length
    await sync.soon(account, 'INBOX')
    expect(searches()).toHaveLength(before)
  })

  it('is searched when mail came and other mail went', async () => {
    host.add('INBOX', [{ subject: 'A', date: new Date() }, { subject: 'B', date: new Date() }])
    await sync.soon(account, 'INBOX')
    host.messages('INBOX').shift()
    host.add('INBOX', [{ subject: 'C', date: new Date() }])
    await sync.soon(account, 'INBOX', { heard: true })
    expect(cached.uids(account.id, 'INBOX').toSorted()).toEqual([2, 3])
  })

  it('is searched once a message went, and drops it', async () => {
    host.add('INBOX', [{ subject: 'A', date: new Date() }, { subject: 'B', date: new Date() }])
    await sync.soon(account, 'INBOX')
    host.messages('INBOX').shift()
    await sync.soon(account, 'INBOX', { heard: true })
    expect(cached.uids(account.id, 'INBOX')).toEqual([2])
  })
})

describe('mail another app woke from Snoozed', () => {
  it('comes to the top of the inbox by when it came back', async () => {
    host = new FakeHost('outlook.example.com', { folders: [...IMAP_FOLDERS, { path: 'Scheduled' }] })
    host.add('INBOX', [{ subject: 'Newer', date: new Date() }])
    await sync.soon(account, 'INBOX')
    cache.saveFolderList(account.id, [{ path: 'INBOX', name: 'Inbox', role: 'inbox' }, { path: 'Scheduled', name: 'Scheduled', role: 'snoozed' }])
    host.add('Scheduled', [{ subject: 'Updates', messageId: '<updates@notion.so>', date: new Date(Date.now() - 40 * DAY) }])
    await sync.soon(account, 'Scheduled')
    host.add('INBOX', [{ subject: 'Updates', messageId: '<updates@notion.so>', date: new Date(Date.now() - 40 * DAY) }])
    await sync.soon(account, 'INBOX', { heard: true })
    expect(cachePages.pageAfter(account.id, 'INBOX', null, 50).messages.map((m) => m.subject)).toEqual(['Updates', 'Newer'])
  })
})

describe('HTML', () => {
  it('keeps that of recent mail, so that it reads offline as online', async () => {
    const recent = new Date(Date.now() - DAY)
    host.add('INBOX', [
      { subject: 'Newsletter', date: recent, contentType: 'text/html; charset=utf-8', body: '<h1>October</h1><p>All the news.</p>' },
      { subject: 'Plain', date: recent, body: 'Just text.' },
      { subject: 'Old', date: new Date(Date.now() - 400 * DAY), contentType: 'text/html; charset=utf-8', body: '<p>Long ago.</p>' },
    ])
    await sync.soon(account, 'INBOX')
    expect(cached.kept(account.id, 'INBOX', 1).html).toContain('<h1>October</h1>')
    expect(cached.kept(account.id, 'INBOX', 2).html).toBeNull()
    expect(cached.kept(account.id, 'INBOX', 3).html).toBeNull()
    expect(cache.wantingHtml(account.id, 'INBOX', new Date(Date.now() - 90 * DAY).toISOString(), 10)).toEqual([])
  })
})

describe('how long mail is kept', () => {
  const mails = () => [
    { subject: 'Last week', date: new Date(Date.now() - 7 * DAY), contentType: 'text/html; charset=utf-8', body: '<p>Recent.</p>' },
    { subject: 'Last spring', date: new Date(Date.now() - 200 * DAY), contentType: 'text/html; charset=utf-8', body: '<p>Spring.</p>' },
    { subject: 'Years ago', date: new Date(Date.now() - 800 * DAY), contentType: 'text/html; charset=utf-8', body: '<p>Ancient.</p>' },
  ]
  const kept = (uid) => cached.kept(account.id, 'INBOX', uid)

  it('keeps the text and the HTML for 12 months to begin with', async () => {
    host.add('INBOX', mails())
    await sync.soon(account, 'INBOX')
    expect(kept(2).html).toContain('Spring.')
    expect(kept(2).body).toContain('Spring.')
    expect(kept(3).html).toBeNull()
    expect(kept(3).body).toBeNull()
    updateSettings({ keepMail: 0 })
    await sync.soon(account, 'INBOX')
    expect(kept(3).html).toContain('Ancient.')
    expect(kept(3).body).toContain('Ancient.')
  })

  it('lets go of what is older once it is made shorter', async () => {
    updateSettings({ keepOriginals: 365 })
    host.add('INBOX', mails())
    await sync.soon(account, 'INBOX')
    const original = (uid) => cacheSources.keptSource(account.id, 'INBOX', uid)
    expect(original(2)).not.toBeNull()
    updateSettings({ keepMail: 90 })
    trimMail()
    expect(kept(1).html).toContain('Recent.')
    expect(kept(1).body).toContain('Recent.')
    expect(original(1)).not.toBeNull()
    expect(kept(2).html).toBeNull()
    expect(kept(2).body).toBeNull()
    expect(original(2)).toBeNull()
    await sync.soon(account, 'INBOX')
    expect(kept(2).html).toBeNull()
  })

  describe('as mail grows older', () => {
    const piecesKept = () => ({ text: Boolean(kept(1).body), html: Boolean(kept(1).html), original: Boolean(cacheSources.keptSource(account.id, 'INBOX', 1)) })
    const ALL = { text: true, html: true, original: true }
    const NONE = { text: false, html: false, original: false }

    beforeEach(async () => {
      vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
      updateSettings({ keepMail: 90, keepOriginals: 90 })
      host.add('INBOX', { subject: 'Last quarter', date: new Date(Date.now() - 89.5 * DAY), contentType: 'text/html; charset=utf-8', body: '<p>Report.</p>' })
      sync.start(() => {})
      await sync.soon(account, 'INBOX')
      expect(piecesKept()).toEqual(ALL)
    })

    it('lets go of it within a day', () => {
      vi.advanceTimersByTime(DAY)
      expect(piecesKept()).toEqual(NONE)
    })

    it('lets go of it at start', () => {
      vi.setSystemTime(Date.now() + DAY)
      expect(piecesKept()).toEqual(ALL)
      sync.start(() => {})
      expect(piecesKept()).toEqual(NONE)
    })
  })

  it('keeps all of it for a number of days too large for a date', () => {
    updateSettings({ keepMail: 1e9 })
    expect(keptSince()).toBe(new Date(0).toISOString())
  })
})

describe('senders’ offsets from UTC', () => {
  it('fetches the Date headers of mail kept without them', async () => {
    const recent = new Date(Date.now() - DAY)
    host.add('INBOX', [{ subject: 'From Berlin', date: recent }, { subject: 'Old', date: new Date(Date.now() - 400 * DAY) }])
    await sync.soon(account, 'INBOX')
    cache.putZones(account.id, 'INBOX', new Map([[1, null]]))
    host.add('INBOX', { subject: 'Later', date: recent })
    await sync.soon(account, 'INBOX')
    expect(cache.wantingZones(account.id, 'INBOX', new Date(Date.now() - 365 * DAY).toISOString(), 10)).toEqual([])
    expect(host.called('fetchAll').some((c) => c.args[1].headers?.join() === 'date' && c.args[0] === '1')).toBe(true)
    expect(cache.wantingZones(account.id, 'INBOX', '2000-01-01', 10)).toEqual([])
  })
})

describe('mail about a meeting', () => {
  it('is known from its structure as it comes', async () => {
    host.add('INBOX', [{ subject: 'Hi' }, { subject: 'Invitation: Offsite', contentType: 'text/calendar; method=REQUEST', body: 'BEGIN:VCALENDAR\r\nEND:VCALENDAR' }])
    await sync.soon(account, 'INBOX')
    expect(cacheSearch.withAddress(account.id, 'anna@example.com').map((m) => [m.subject, m.meeting]).sort()).toEqual([['Hi', false], ['Invitation: Offsite', true]])
    expect(cache.wantingMeetings(account.id, 'INBOX', 10)).toEqual([])
  })

  it('keeps what an invitation says of its meeting as it comes', async () => {
    const ics = ['BEGIN:VCALENDAR', 'METHOD:REQUEST', 'BEGIN:VEVENT', 'UID:offsite@example.com', 'SEQUENCE:1', 'DTSTART:20261010T110000Z', 'DTEND:20261010T120000Z', 'RRULE:FREQ=WEEKLY;COUNT=2', 'SUMMARY:Offsite', 'LOCATION:Room 2', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n')
    host.add('INBOX', [{ subject: 'Hi' }, { subject: 'Invitation: Offsite', contentType: 'text/calendar; method=REQUEST', body: ics }])
    await sync.soon(account, 'INBOX')
    expect(invitesBesides(account.id, null, 'offsite@example.com ')).toMatchObject([{ sequence: 1, location: 'Room 2', repeat: 'FREQ=WEEKLY;COUNT=2', lastEnds: '2026-10-17T12:00:00.000Z' }])
    expect(cache.wantingInvites(account.id, 'INBOX', 10)).toEqual([])
  })

  it('is looked for in more of the mail kept before than one sync takes', async () => {
    host.add('INBOX', Array.from({ length: 2001 }, (_, i) => ({ subject: `Message ${i + 1}`, date: new Date(Date.UTC(2024, 0, 1, 0, i)) })))
    await sync.soon(account, 'INBOX')
    database().exec('UPDATE messages SET meeting = NULL')
    const first = sync.soon(account, 'INBOX', { heard: true })
    await sync.soon(account, 'Sent', { heard: true })
    await first
    await sync.soon(account, 'INBOX')
    expect(cache.wantingMeetings(account.id, 'INBOX', 10)).toEqual([])
  })
})

describe('unread counts', () => {
  it('come from the copy once the inbox is all there', async () => {
    host.add('INBOX', [{ subject: 'One' }, { subject: 'Two', flags: ['\\Seen'] }, { subject: 'Three' }])
    await sync.soon(account, 'INBOX')
    host.messages('INBOX')[0].flags.add('\\Seen')
    const asked = host.called('status').length
    expect(await finding.unread(account)).toBe(2)
    expect(host.called('status')).toHaveLength(asked)
  })
})

describe('a search that fails', () => {
  it('stops the folder’s sync without taking anything out of the copy', async () => {
    host.add('INBOX', [{ subject: 'One' }, { subject: 'Two' }])
    await sync.soon(account, 'INBOX')
    expect(cached.count(account.id, 'INBOX')).toBe(2)
    host.add('INBOX', { subject: 'Three' })
    const search = vi.spyOn(FakeImapFlow.prototype, 'search').mockResolvedValue(false)
    await sync.soon(account, 'INBOX')
    expect(search).toHaveBeenCalled()
    expect(cached.count(account.id, 'INBOX')).toBe(2)
    search.mockRestore()
    await sync.soon(account, 'INBOX')
    expect(cached.count(account.id, 'INBOX')).toBe(3)
  })
})

describe('a message the server fails on', () => {
  const recent = (i) => new Date(Date.now() - DAY + i * 60_000)
  beforeEach(() => (pauses.afterHangUp = 0))
  afterEach(() => (pauses.afterHangUp = 2000))

  it('leaves the rest of the folder syncing', async () => {
    host.add('INBOX', Array.from({ length: 300 }, (_, i) => ({ subject: `Message ${i + 1}`, date: recent(i), body: `Text ${i + 1}`, unreadable: i === 250 ? 'text' : null })))
    for (let i = 0; i < 4; i++) await sync.soon(account, 'INBOX')
    expect(cached.count(account.id, 'INBOX')).toBe(300)
    expect(cached.folder(account.id, 'INBOX').complete).toBe(true)
    expect(cached.kept(account.id, 'INBOX', 251).subject).toBe('Message 251')
    expect(cache.wantingBodies(account.id, 'INBOX', keptSince(), 500)).toEqual([])
  })

  it('leaves out one it fails on and asks for it no more', async () => {
    host.add('INBOX', Array.from({ length: 20 }, (_, i) => ({ subject: `Message ${i + 1}`, date: recent(i), unreadable: i === 4 ? 'all' : null })))
    await sync.soon(account, 'INBOX')
    expect(cached.count(account.id, 'INBOX')).toBe(19)
    expect(cached.kept(account.id, 'INBOX', 5)).toBeFalsy()
    host.calls.length = 0
    host.add('INBOX', { subject: 'Message 21', date: recent(21) })
    await sync.soon(account, 'INBOX')
    expect(cached.count(account.id, 'INBOX')).toBe(20)
    expect(host.called('fetchAll').filter((c) => c.args[1].envelope).map((c) => c.args[0])).toEqual(['21'])
  })

  it('does not leave out a message of a folder made anew', async () => {
    host.add('INBOX', Array.from({ length: 6 }, (_, i) => ({ subject: `Old ${i + 1}`, date: recent(i), unreadable: i === 4 ? 'all' : null })))
    await sync.soon(account, 'INBOX')
    expect(cached.count(account.id, 'INBOX')).toBe(5)
    host.mailboxes.delete('INBOX')
    host.addFolder({ path: 'INBOX', specialUse: '\\Inbox' })
    host.box('INBOX').uidValidity = 2n
    host.add('INBOX', Array.from({ length: 6 }, (_, i) => ({ subject: `New ${i + 1}`, date: recent(10 + i) })))
    await sync.soon(account, 'INBOX')
    expect(cachePages.page(account.id, 'INBOX', 0, 50).map((m) => m.subject).sort()).toEqual(['New 1', 'New 2', 'New 3', 'New 4', 'New 5', 'New 6'])
  })

  it('keeps nothing of an account removed while its folder syncs', async () => {
    host.add('INBOX', Array.from({ length: 450 }, (_, i) => ({ subject: `Message ${i + 1}`, date: recent(i) })))
    const put = cache.put
    let removed = null
    vi.spyOn(cache, 'put').mockImplementation((...args) => {
      put(...args)
      removed ??= sync.stop(account.id).then(() => cache.forget(account.id))
    })
    await sync.soon(account, 'INBOX')
    await removed
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(cached.count(account.id, 'INBOX')).toBe(0)
  })

  it('stops after a few hang-ups and goes on from where it failed', async () => {
    host.add('INBOX', Array.from({ length: 400 }, (_, i) => ({ subject: `Message ${i + 1}`, date: recent(i), unreadable: i === 10 || i === 300 ? 'all' : null })))
    await sync.soon(account, 'INBOX')
    const first = cached.count(account.id, 'INBOX')
    expect(first).toBeGreaterThan(0)
    expect(first).toBeLessThan(398)
    expect(cached.folder(account.id, 'INBOX').complete).toBeFalsy()
    for (let i = 0; i < 5 && !cached.folder(account.id, 'INBOX').complete; i++) await sync.soon(account, 'INBOX')
    expect(cached.count(account.id, 'INBOX')).toBe(398)
    expect(cached.folder(account.id, 'INBOX').complete).toBe(true)
  })

  it('keeps the images of the rest when the server hangs up on one', async () => {
    host.add('INBOX', Array.from({ length: 6 }, (_, i) => ({ subject: `Message ${i + 1}`, date: recent(i), contentType: 'text/html; charset=utf-8', body: `<p>${i + 1}</p>` })))
    const real = mailMessages.imagesOf
    vi.spyOn(mailMessages, 'imagesOf').mockImplementation(async (client, wanting) => {
      if (wanting.some((w) => w.uid === 3)) {
        client.drop()
        throw Object.assign(new Error('Connection not available'), { code: 'NoConnection' })
      }
      return real(client, wanting)
    })
    await sync.soon(account, 'INBOX')
    expect(cacheImages.wantingImages(account.id, 'INBOX', keptSince(), 50)).toEqual([])
    expect(cached.folder(account.id, 'INBOX').complete).toBe(true)
  })

  it('lets go of its connection once nothing waits to sync', async () => {
    sync.timing.idle = 20
    try {
      host.add('INBOX', [{ subject: 'Hi', date: recent(0) }])
      await sync.soon(account, 'INBOX')
      const syncing = () => host.connections.filter((c) => host.calls.some((call) => call.client === c && call.name === 'fetchAll'))
      const [first] = syncing()
      expect(first.loggedOut).toBe(false)
      await vi.waitFor(() => expect(first.loggedOut).toBe(true))
      host.add('INBOX', [{ subject: 'Again', date: recent(1) }])
      await sync.soon(account, 'INBOX')
      expect(cached.count(account.id, 'INBOX')).toBe(2)
    } finally {
      sync.timing.idle = 60_000
    }
  })

  it('connects for no folder when none changed', async () => {
    host.listStatus = true
    await imap.disconnect(account.id)
    sync.timing.idle = 20
    try {
      host.add('INBOX', [{ subject: 'Hi', date: recent(0) }])
      await sync.everyFolder(account)
      await vi.waitFor(() => expect(host.connections.filter((c) => !c.loggedOut).length).toBe(1))
      const connections = host.connections.length
      const statuses = host.called('status').length
      await sync.everyFolder(account)
      expect(host.connections.length).toBe(connections)
      expect(host.called('status')).toHaveLength(statuses)
      host.add('INBOX', [{ subject: 'Again', date: recent(1) }])
      await sync.everyFolder(account)
      expect(cached.count(account.id, 'INBOX')).toBe(2)
      host.add('INBOX', [{ subject: 'Once more', date: recent(2) }])
      await sync.soon(account, 'INBOX')
      expect(cached.count(account.id, 'INBOX')).toBe(3)
    } finally {
      sync.timing.idle = 60_000
    }
  })

  it('closes the connection of a sync that failed', async () => {
    host.add('INBOX', [{ subject: 'Hi', date: recent(0) }])
    vi.spyOn(cache, 'put').mockImplementationOnce(() => {
      throw new Error('Disk full')
    })
    await sync.soon(account, 'INBOX')
    await new Promise((resolve) => setTimeout(resolve, 10))
    const syncing = host.connections.find((c) => host.calls.some((call) => call.client === c && call.name === 'fetchAll'))
    expect(syncing.loggedOut).toBe(true)
  })
})

describe('a server reachable again', () => {
  it('syncs every folder, not only the inbox', async () => {
    host = new FakeHost('outlook.example.com', { folders: IMAP_FOLDERS })
    await sync.everyFolder(account)
    reach.wentDown(account.id)
    host.add('Sent', { subject: 'Sent from my phone' })
    reach.cameBack(account.id)
    await vi.waitFor(() => expect(cached.count(account.id, 'Sent')).toBe(1))
  })
})

describe('stopping', () => {
  afterEach(() => vi.restoreAllMocks())

  it('connects no more for an account stopped as its sync ends', async () => {
    host.add('INBOX', Array.from({ length: 201 }, (_, i) => ({ subject: `Message ${i + 1}`, date: new Date(Date.now() - DAY) })))
    const sweep = cacheSources.sweepSources
    let stopped = null
    let connected
    vi.spyOn(cacheSources, 'sweepSources').mockImplementation(() => {
      connected ??= host.connections.length
      stopped ??= sync.stop(account.id)
      return sweep()
    })
    await sync.soon(account, 'INBOX')
    await stopped
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(host.connections).toHaveLength(connected)
  })

  it('logs out a connection made while the one before was logging out', async () => {
    host.add('INBOX', [{ subject: 'Hi', date: new Date() }])
    vi.spyOn(cache, 'put').mockImplementationOnce(() => {
      throw new Error('Disk full')
    })
    let loggedOut
    const logout = FakeImapFlow.prototype.logout
    vi.spyOn(FakeImapFlow.prototype, 'logout').mockImplementationOnce(async function () {
      await new Promise((resolve) => (loggedOut = resolve))
      return logout.call(this)
    })
    await sync.soon(account, 'INBOX')
    host.add('INBOX', { subject: 'Again', date: new Date() })
    await sync.soon(account, 'INBOX')
    const [first, second] = host.connections.filter((c) => host.calls.some((call) => call.client === c && call.name === 'fetchAll'))
    loggedOut()
    await vi.waitFor(() => expect(first.loggedOut).toBe(true))
    await sync.stop(account.id)
    expect(second.loggedOut).toBe(true)
  })
})

describe('what the user does while a folder syncs', () => {
  function held(name, { answered = false, when = () => true } = {}) {
    const original = FakeImapFlow.prototype[name]
    let release
    let reach
    const gate = new Promise((resolve) => (release = resolve))
    const reached = new Promise((resolve) => (reach = resolve))
    gates.push(release)
    const spy = vi.spyOn(FakeImapFlow.prototype, name).mockImplementation(async function (...args) {
      if (!when(...args)) return original.apply(this, args)
      spy.mockRestore()
      const answer = answered ? await original.apply(this, args) : null
      reach()
      await gate
      return answered ? answer : original.apply(this, args)
    })
    return { reached, release }
  }
  let gates
  const uids = (path) => cached.uids(account.id, path).toSorted()
  const message = (path, uid) => ({ uid, messageId: cached.described(account.id, path, [uid])[0].messageId })

  beforeEach(async () => {
    gates = []
    await mailFolders.listFolders(account)
    host.add('INBOX', [{ subject: 'Hi' }, { subject: 'Again' }])
    host.add('Archive', { subject: 'Filed' })
    await Promise.all(['INBOX', 'Archive', 'Trash'].map((path) => sync.soon(account, path)))
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    gates.forEach((release) => release())
    await outbox.flush(account.id).catch(() => {})
    outbox.forget(account.id)
  })

  it('leaves a message archived meanwhile out of the inbox', async () => {
    const opening = held('mailboxOpen', { answered: true })
    const moving = held('messageMove')
    const syncing = sync.soon(account, 'INBOX', { heard: true })
    await opening.reached
    await outbox.move(account, 'INBOX', [message('INBOX', 1)], { role: 'archive' })
    opening.release()
    await syncing
    expect(uids('INBOX')).toEqual([2])
    moving.release()
    await outbox.flush(account.id)
    expect(uids('INBOX')).toEqual([2])
    expect(uids('Archive')).toEqual([1, 2])
  })

  it('keeps a message moved into the folder meanwhile', async () => {
    for (const first of ['sync', 'move']) {
      const opening = held('mailboxOpen', { answered: true })
      const moving = held('messageMove')
      const syncing = sync.soon(account, 'Archive', { heard: true })
      await opening.reached
      await outbox.move(account, 'INBOX', [message('INBOX', uids('INBOX')[0])], { role: 'archive' })
      if (first === 'move') (moving.release(), await outbox.flush(account.id))
      opening.release()
      await syncing
      expect(cached.count(account.id, 'Archive')).toBe(first === 'sync' ? 2 : 3)
      moving.release()
      await outbox.flush(account.id)
    }
    expect(uids('Archive')).toEqual([1, 2, 3])
    expect(uids('INBOX')).toEqual([])
  })

  it('keeps a message marked read meanwhile read', async () => {
    const flags = held('fetchAll', { answered: true, when: (range, query) => query.flags && !query.envelope })
    const marking = held('messageFlagsAdd')
    const syncing = sync.soon(account, 'INBOX', { heard: true })
    await flags.reached
    await outbox.flag(account, 'INBOX', [1], '\\Seen', true)
    flags.release()
    await syncing
    expect(seen(1)).toBe(true)
    marking.release()
    await outbox.flush(account.id)
    expect(seen(1)).toBe(true)
  })

  it('leaves out what is cleared from Trash meanwhile, and keeps what came since', async () => {
    host.add('Trash', [{ subject: 'Old' }, { subject: 'Older' }])
    await sync.soon(account, 'Trash')
    expect(cached.count(account.id, 'Trash')).toBe(2)
    const since = host.add('Trash', { subject: 'Deleted on the phone' })
    const search = held('search', { answered: true })
    const clearing = held('messageDelete')
    const syncing = sync.soon(account, 'Trash')
    await search.reached
    outbox.empty(account, 'Trash')
    search.release()
    await syncing
    expect(uids('Trash')).toEqual([since.uid])
    clearing.release()
    await outbox.flush(account.id)
    expect(host.messages('Trash')).toEqual([since])
  })
})

describe('a host with too many connections open', () => {
  const TOO_MANY = '[ALERT] Too many simultaneous connections. (Failure)'

  it('is not signed in to for each folder while let be', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() })
    host.add('INBOX', [{ subject: 'Hi', date: new Date(Date.now() - DAY) }])
    await sync.stopAll()
    await mailConnections.forget(account.id)
    host.refuseLogin = TOO_MANY
    const before = host.connections.length
    sync.start(() => {})
    await Promise.all(['INBOX', 'Sent', 'Drafts', 'Trash'].map((path) => sync.soon(account, path)))
    const tried = host.connections.length
    expect(tried - before).toBeLessThanOrEqual(2)
    await expect(mailMessages.source(account, 'INBOX', 1)).rejects.toMatchObject({ responseText: TOO_MANY })
    expect(host.connections).toHaveLength(tried)
    host.refuseLogin = null
    vi.advanceTimersByTime(3 * 60_000)
    await sync.soon(account, 'INBOX')
    expect(cached.count(account.id, 'INBOX')).toBe(1)
  })
})

describe('Gmail, where a message is in All Mail as well as its other folders', () => {
  let gmail
  let me

  beforeEach(() => {
    gmail = new FakeHost('imap.gmail.com', { folders: GMAIL_FOLDERS })
    me = saveAccount({ kind: 'password', name: 'Me', email: 'me@gmail.com', username: '', imap: { host: 'imap.gmail.com', port: 993 }, smtp: {} })
    setSecret(me.id, 'secret')
  })

  afterEach(() => mailConnections.forget(me.id))

  const contents = (path) => gmail.called('fetchAll').filter((c) => c.path === path && (c.args[1].source || (c.args[1].bodyStructure && !c.args[1].envelope) || c.args[1].bodyParts?.[0]?.maxLength === mailMessages.BODY_MOST))

  it('fetches what it holds once, for every folder it is in', async () => {
    const [hi] = gmail.add('INBOX', [{ subject: 'Hi', body: 'See you at eight', date: new Date(Date.now() - DAY) }])
    gmail.put('[Gmail]/All Mail', hi)
    await sync.soon(me, 'INBOX')
    expect(contents('INBOX')).not.toHaveLength(0)
    await sync.soon(me, '[Gmail]/All Mail')
    expect(contents('[Gmail]/All Mail')).toEqual([])
    const kept = cached.kept(me.id, '[Gmail]/All Mail', 1)
    expect(kept.body).toContain('See you at eight')
    expect(cacheSources.keptSource(me.id, '[Gmail]/All Mail', 1)?.toString()).toContain('See you at eight')
  })

  it('tells of each message as it came once it is kept', async () => {
    const told = []
    onOriginals((account, path, uids) => told.push([account.id, path, uids]))
    const [hi] = gmail.add('INBOX', [{ subject: 'Hi', body: 'See you at eight', date: new Date(Date.now() - DAY) }])
    gmail.put('[Gmail]/All Mail', hi)
    await sync.soon(me, 'INBOX')
    await sync.soon(me, '[Gmail]/All Mail')
    expect(told).toEqual([[me.id, 'INBOX', [1]]])
  })

  it('and so where only its text is kept', async () => {
    updateSettings({ keepOriginals: 0 })
    const [hi] = gmail.add('INBOX', [{ subject: 'Hi', body: 'See you at eight', date: new Date(Date.now() - DAY) }])
    gmail.put('[Gmail]/All Mail', hi)
    await sync.soon(me, 'INBOX')
    await sync.soon(me, '[Gmail]/All Mail')
    expect(contents('[Gmail]/All Mail')).toEqual([])
    expect(cached.kept(me.id, '[Gmail]/All Mail', 1).body).toContain('See you at eight')
  })
})
