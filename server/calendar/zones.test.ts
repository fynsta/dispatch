import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { close, data, open } from './copy.ts'
import { organizersZones } from './zones.ts'

const event = (uid: string, organizer: string, start: string) =>
  ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', `UID:${uid}`, `ORGANIZER;CN=Someone:mailto:${organizer}`, start, 'ATTENDEE:mailto:me@example.com', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n')
const keep = (href: string, ics: string) => data().prepare('INSERT INTO resources (calendar, href, etag, ics) VALUES (?, ?, NULL, ?)').run('a:main', href, ics)

beforeEach(() => open(mkdtempSync(join(tmpdir(), 'dispatch-zones-'))))
afterEach(() => close())

describe('organizersZones', () => {
  it('takes the zone of the latest event each guest organizes, with when it starts', () => {
    keep('1', event('old', 'Anna@Example.com', 'DTSTART;TZID=America/New_York:20260301T090000'))
    keep('2', event('new', 'anna@example.com', 'DTSTART;TZID=Asia/Tokyo:20261101T090000'))
    keep('3', event('ben', 'ben@example.com', 'DTSTART;TZID=Europe/Lisbon:20261101T090000'))
    keep('4', event('outlook', 'cleo@example.com', 'DTSTART;TZID=Tokyo Standard Time:20261101T090000'))
    const found = organizersZones(['anna@example.com', 'Ben@example.com', 'cleo@example.com'])
    expect(found).toMatchObject({
      'anna@example.com': { zone: 'Asia/Tokyo', at: Date.parse('2026-11-01T00:00:00Z') },
      'ben@example.com': { zone: 'Europe/Lisbon', at: Date.parse('2026-11-01T09:00:00Z') },
    })
    // Outlook names zones its own way.
    expect(found['cleo@example.com'].zone).toBe('Asia/Tokyo')
  })

  it('leaves out those only invited, and times in UTC or a zone the system doesn’t know', () => {
    keep('1', event('invited', 'me@example.com', 'DTSTART;TZID=Asia/Tokyo:20261101T090000').replace('ATTENDEE:mailto:me@example.com', 'ATTENDEE:mailto:anna@example.com'))
    keep('2', event('utc', 'ben@example.com', 'DTSTART:20261101T090000Z'))
    keep('3', event('etc', 'ben@example.com', 'DTSTART;TZID=Etc/GMT-2:20261101T090000'))
    keep('4', event('odd', 'ben@example.com', 'DTSTART;TZID=Custom Zone:20261101T090000'))
    expect(organizersZones(['anna@example.com', 'ben@example.com'])).toEqual({})
  })
})
