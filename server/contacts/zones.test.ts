import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { resetData } from '../../test/platform.ts'
import { saveAccount } from '../accounts/accounts.ts'
import * as copy from '../calendar/copy.ts'
import * as cache from '../mail/cache.ts'
import { learnZone } from './learnt-zones.ts'
import { offsetIn, whereabouts } from './zones.ts'

// This Mac is in Berlin (vitest.config.ts). Now is the 2nd of November 2026.
const now = Date.parse('2026-11-02T12:00:00Z')
const day = (n: number) => new Date(now - n * 86_400_000).toISOString()
let made = 0
let account: { id: string }

// A message from `from` as mail.summaries gives it, sent at an offset from UTC.
const sent = (from: string, date: string, zone: string, rest = {}) => ({ uid: ++made, messageId: `<z${made}@example.com>`, parents: [], threadId: null, from: { name: '', address: from }, to: [{ name: 'Me', address: 'me@work.example' }], cc: [], bcc: [], subject: 'Hello', date, seen: true, starred: false, draft: false, bulk: false, attachment: false, snippet: '', zone, ...rest })
// An event `organizer` organizes, starting at a wall time in `tzid`.
const organized = (href: string, organizer: string, tzid: string, wall: string) =>
  copy.data().prepare('INSERT INTO resources (calendar, href, etag, ics) VALUES (?, ?, NULL, ?)').run('a:main', href,
    ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', `UID:${href}`, `ORGANIZER:mailto:${organizer}`, `DTSTART;TZID=${tzid}:${wall}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n'))

beforeEach(() => {
  cache.open(mkdtempSync(join(tmpdir(), 'dispatch-zones-mail-')))
  copy.open(mkdtempSync(join(tmpdir(), 'dispatch-zones-calendar-')))
  account = saveAccount({ kind: 'password', name: 'Me', email: 'me@work.example', username: 'me@work.example', imap: { host: 'localhost', port: 143 }, smtp: { host: 'localhost', port: 25 } })
  cache.saveFolderList(account.id, [{ path: 'INBOX', role: 'inbox' }])
})
afterEach(() => {
  cache.close()
  copy.close()
  resetData()
})

describe('offsetIn', () => {
  it('gives a zone’s offset as a Date header does', () => {
    expect(offsetIn('Asia/Kolkata', now)).toBe('+0530')
    expect(offsetIn('America/New_York', now)).toBe('-0500')
    expect(offsetIn('Europe/London', now)).toBe('+0000')
  })
})

describe('where someone seems to be', () => {
  it('takes the zone of the latest meeting they organize, from the calendars or an invitation they sent, with Outlook’s working hours over both', () => {
    organized('old', 'anna@example.com', 'America/New_York', '20260301T090000')
    learnZone('anna@example.com', 'meetings', 'Asia/Tokyo', Date.parse('2026-10-01T00:00:00Z'))
    // Outlook names zones its own way.
    organized('ben', 'ben@example.com', 'W. Europe Standard Time', '20261101T090000')
    expect(whereabouts(['anna@example.com', 'Ben@example.com', 'cleo@example.com'], now)).toEqual({
      'anna@example.com': { zone: 'Asia/Tokyo', by: 'meetings' },
      'ben@example.com': { zone: 'Europe/Berlin', by: 'meetings' },
    })
    learnZone('anna@example.com', 'outlook', 'Australia/Sydney')
    expect(whereabouts(['anna@example.com'], now)['anna@example.com']).toEqual({ zone: 'Australia/Sydney', by: 'outlook' })
  })

  it('goes by their mail where it is all there is, a zone whose clock changed as their offsets did', () => {
    // -0400 in October and -0500 since: New York's, not Bogotá's, which keeps -0500.
    cache.put(account.id, 'INBOX', [sent('ana@example.com', '2026-10-20T10:00:00.000Z', '-0400'), sent('ana@example.com', day(1), '-0500')])
    // Offsets this Mac's clock had: they are where it is.
    cache.put(account.id, 'INBOX', [sent('jo@example.com', '2026-09-20T10:00:00.000Z', '+0200'), sent('jo@example.com', day(2), '+0100')])
    // Mail from a list says nothing of where anyone is, nor mail sent at +0000, as Exchange sends all of it.
    cache.put(account.id, 'INBOX', [sent('news@example.com', day(1), '+0900', { bulk: true }), sent('ux@example.com', day(1), '+0000')])
    expect(whereabouts(['ana@example.com', 'jo@example.com', 'news@example.com', 'ux@example.com'], now)).toEqual({
      'ana@example.com': { zone: 'America/New_York', by: 'mail' },
      'jo@example.com': { zone: 'Europe/Berlin', by: 'mail' },
    })
  })

  it('goes by their newest mail where this month’s comes from elsewhere than their meetings say, and by the meetings where it agrees', () => {
    learnZone('kai@example.com', 'meetings', 'Europe/Berlin', Date.parse('2026-06-01T00:00:00Z'))
    cache.put(account.id, 'INBOX', [sent('kai@example.com', day(3), '+0900'), sent('kai@example.com', day(1), '+0900')])
    learnZone('lou@example.com', 'meetings', 'Europe/Paris', Date.parse('2026-06-01T00:00:00Z'))
    cache.put(account.id, 'INBOX', [sent('lou@example.com', day(3), '+0100'), sent('lou@example.com', day(1), '+0100')])
    // One message from elsewhere is a trip, not a move.
    learnZone('max@example.com', 'meetings', 'Europe/Paris', Date.parse('2026-06-01T00:00:00Z'))
    cache.put(account.id, 'INBOX', [sent('max@example.com', day(1), '-0500')])
    expect(whereabouts(['kai@example.com', 'lou@example.com', 'max@example.com'], now)).toEqual({
      'kai@example.com': { zone: 'Asia/Tokyo', by: 'mail' },
      'lou@example.com': { zone: 'Europe/Paris', by: 'meetings' },
      'max@example.com': { zone: 'Europe/Paris', by: 'meetings' },
    })
  })

  it('keeps an invitation’s zone only where it is newer than the one kept', () => {
    learnZone('anna@example.com', 'meetings', 'Asia/Tokyo', Date.parse('2026-10-01T00:00:00Z'))
    learnZone('anna@example.com', 'meetings', 'America/New_York', Date.parse('2026-01-01T00:00:00Z'))
    expect(whereabouts(['anna@example.com'], now)['anna@example.com']).toEqual({ zone: 'Asia/Tokyo', by: 'meetings' })
  })
})
