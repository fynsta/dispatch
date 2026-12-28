import { beforeEach, describe, expect, it, vi } from 'vitest'
import { standIn } from '../../test/stand-in.ts'
import * as caldav from './caldav.ts'
import { davUpdate } from './davWriting.ts'

vi.mock('./caldav.ts', { spy: true })

const account = { id: 'dav', kind: 'password', email: 'me@example.com', name: 'Me', imap: {}, smtp: {} }
const calendar = { id: 'home', remote: 'https://dav.example.com/home/', cursor: 'etags' }
const standup = 'https://dav.example.com/home/standup.ics'
const continuation = caldav.hrefFor(calendar.remote, 'later@dispatch')
const weekly = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:standup', 'DTSTART:20270105T090000Z', 'DTEND:20270105T091500Z', 'SUMMARY:Standup', 'RRULE:FREQ=WEEKLY', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n')
const whole = { [standup]: { ics: weekly, etag: '"1"' } }
const fromFebruary = { href: standup, uid: 'standup', key: '2027-02-02T09:00:00.000Z', was: { start: '2027-02-02T09:00:00.000Z', end: '2027-02-02T09:15:00.000Z' }, repeats: true, ics: weekly, etag: '"1"' }

const refused = (status) => Object.assign(new Error(`Refused with ${status}`), { status })
const dropped = () => Object.assign(new Error('fetch failed'), { code: 'ECONNRESET' })
const named = (href) => (href === standup ? 'series' : 'continuation')

let stored
let asked
let failing

const rename = () => davUpdate(account, calendar, fromFebruary, { summary: 'Check-in' }, { which: 'following', uid: 'later@dispatch' })

beforeEach(() => {
  stored = { ...whole }
  asked = []
  failing = {}
  standIn(caldav, {
    schedules: async () => true,
    put: async (owner, href, ics, { etag, create = !etag } = {}) => {
      asked.push(`PUT ${named(href)}`)
      const failure = failing[named(href)]
      if (failure && !failure.afterwards) throw failure.error
      if (etag ? stored[href]?.etag !== etag : create && stored[href]) throw refused(412)
      stored[href] = { ics, etag: `"${asked.length + 1}"` }
      if (failure) throw failure.error
      return { etag: stored[href].etag }
    },
    remove: async (owner, href) => {
      asked.push(`DELETE ${named(href)}`)
      delete stored[href]
    },
    changes: async () => ({ cursor: 'etags', changed: Object.entries(stored).map(([href, resource]) => ({ href, ...resource })), removed: [] }),
  })
})

describe('changing an occurrence and those after it', () => {
  it('makes the continuation, then ends the series before it', async () => {
    const { made, etag } = await rename()
    expect(asked).toEqual(['PUT continuation', 'PUT series'])
    expect(made).toEqual({ uid: 'later@dispatch', href: continuation })
    expect(etag).toBe(stored[standup].etag)
    expect(stored[standup].ics).toContain('UNTIL=')
    expect(stored[continuation].ics).toContain('SUMMARY:Check-in')
  })

  it('leaves the series whole when the continuation is refused', async () => {
    failing = { continuation: { error: refused(507) } }
    await expect(rename()).rejects.toThrow('Refused with 507')
    expect(stored).toEqual(whole)
  })

  it('takes the continuation back when the series is refused', async () => {
    failing = { series: { error: refused(403) } }
    await expect(rename()).rejects.toThrow('Refused with 403')
    expect(asked).toEqual(['PUT continuation', 'PUT series', 'DELETE continuation'])
    expect(stored).toEqual(whole)
  })

  it('leaves one continuation when tried again', async () => {
    failing = { continuation: { error: dropped(), afterwards: true } }
    await expect(rename()).rejects.toThrow('fetch failed')
    failing = { series: { error: dropped() } }
    await expect(rename()).rejects.toThrow('fetch failed')
    failing = {}
    await rename()
    expect(Object.keys(stored)).toEqual([standup, continuation])
    expect(stored[standup].ics).toContain('UNTIL=')
  })

  it('keeps the continuation when the series had ended without an answer', async () => {
    failing = { series: { error: dropped(), afterwards: true } }
    await expect(rename()).rejects.toThrow('fetch failed')
    failing = {}
    expect(await rename()).toMatchObject({ made: { href: continuation }, etag: stored[standup].etag })
    expect(Object.keys(stored)).toEqual([standup, continuation])
  })
})
