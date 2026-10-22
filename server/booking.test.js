import { beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../test/electron.js'
import * as booking from './booking.js'

// Wednesday 21 October 2026, 10:00 in Zurich.
const NOW = Date.parse('2026-10-21T08:00:00Z')
const THURSDAY_9 = '2026-10-22T07:00:00.000Z'
const THURSDAY_10 = '2026-10-22T08:00:00.000Z'
const SETTINGS = {
  zone: 'Europe/Zurich',
  notice: 240,
  ahead: 21,
  lengths: [30, 60],
  bookedIn: 'cal-work',
  busyIn: null,
  title: '{name} and Fynn',
  place: 'meeting',
  notes: 'Looking forward to it.',
  name: 'Fynn Starke',
  line: 'Pick a time for a call.',
}

let made
let events
let deps
beforeEach(() => {
  resetData()
  booking.resetLimits()
  made = []
  events = new Map()
  deps = {
    busy: vi.fn(() => [{ start: '2026-10-22T09:00:00Z', end: '2026-10-22T10:00:00Z' }]),
    refresh: vi.fn(async () => true),
    create: vi.fn(async (calendar, draft) => {
      const uid = `uid-${made.length}`
      made.push({ calendar, draft })
      events.set(uid, { start: draft.start })
      return { uid }
    }),
    occurrence: vi.fn((calendar, uid) => events.get(uid) ?? null),
    remove: vi.fn(async (calendar, uid) => events.delete(uid)),
    notice: vi.fn(),
    mailOwner: vi.fn(async () => {}),
  }
  booking.start(deps)
  booking.configure({ settings: SETTINGS, personal: { id: 'fynn-abc234', open: true }, address: 'https://book.example.com/' })
})

const form = (fields = {}) => ({ start: THURSDAY_9, length: '60', name: 'Anna Keller', address: 'Anna@Example.com', ...fields })

describe('links', () => {
  it('makes names of random letters that can’t be mistaken', () => {
    expect(booking.linkId('Fynn Starke')).toMatch(/^fynn-[2-9a-hjkmnp-z]{6}$/)
    expect(booking.linkId('Ölçer')).toMatch(/^olcer-/)
    expect(booking.linkId('')).toMatch(/^book-/)
    expect(booking.randomLetters(20)).toMatch(/^[2-9a-hjkmnp-z]{20}$/)
  })

  it('shows an open link, and nothing of one closed or unknown', () => {
    expect(booking.about('fynn-abc234', NOW)).toMatchObject({ kind: 'personal', name: 'Fynn Starke', lengths: [30, 60], zone: 'Europe/Zurich' })
    expect(booking.about('fynn-zzzzzz', NOW)).toBeNull()
    booking.configure({ settings: SETTINGS, personal: { id: 'fynn-abc234', open: false }, address: 'https://book.example.com' })
    expect(booking.about('fynn-abc234', NOW)).toBeNull()
    booking.configure({ settings: null })
    expect(booking.about('fynn-abc234', NOW)).toBeNull()
  })

  it('makes a link for one message, for its days and length, which runs out in two weeks', () => {
    const link = booking.makeLink({ length: 30, days: ['2026-10-22', 'nonsense'], to: ['Anna@Example.com', 'not an address'] }, NOW)
    expect(link).toMatchObject({ id: expect.stringMatching(/^o-/), url: `https://book.example.com/book/${link.id}`, length: 30, days: ['2026-10-22'], to: ['anna@example.com'] })
    expect(booking.about(link.id, NOW)).toMatchObject({ kind: 'message', lengths: [30], to: 'anna@example.com' })
    expect(new Set(booking.times(link.id, 30, NOW).map((t) => t.start.slice(0, 10)))).toEqual(new Set(['2026-10-22']))
    expect(booking.openLinks(NOW).map((l) => l.id)).toEqual([link.id])
    expect(booking.about(link.id, NOW + 15 * 86_400_000)).toBeNull()
    booking.closeLink(link.id)
    expect(booking.about(link.id, NOW)).toBeNull()
  })

  it('offers the free times, around what is busy', () => {
    const times = booking.times('fynn-abc234', 60, NOW).map((t) => t.start)
    expect(times).toContain(THURSDAY_9)
    expect(times).not.toContain('2026-10-22T09:00:00.000Z')
    expect(times[0]).toBe('2026-10-21T12:00:00.000Z') // four hours' notice
    expect(booking.times('fynn-abc234', 45, NOW)).toEqual([])
  })
})

describe('booking', () => {
  it('makes the event with the booker as a guest, and the cancel link in its notes, and tells the Mac', async () => {
    const result = await booking.book('fynn-abc234', form({ guests: ['bo@example.com'], note: 'About the deck' }), NOW)
    expect(result).toEqual({ start: THURSDAY_9, end: THURSDAY_10, address: 'anna@example.com' })
    expect(deps.refresh).toHaveBeenCalledWith(null)
    const [{ calendar, draft }] = made
    expect(calendar).toBe('cal-work')
    expect(draft).toMatchObject({ summary: 'Anna Keller and Fynn', start: THURSDAY_9, end: THURSDAY_10, meeting: true, timeZone: 'Europe/Zurich' })
    expect(draft.guests).toEqual([{ name: 'Anna Keller', address: 'anna@example.com' }, { name: '', address: 'bo@example.com' }])
    expect(draft.description).toMatch(/^Looking forward to it\.\n\nTo cancel: https:\/\/book\.example\.com\/book\/cancel\/[2-9a-z]{20}$/)
    // The note goes to the Mac alone, never into the event the guests are sent.
    expect(JSON.stringify(draft)).not.toContain('About the deck')
    expect(deps.notice).toHaveBeenCalledWith('Anna Keller booked Thu 22 Oct, 09:00: “About the deck”')
  })

  it('mails its owner what was booked, with the note, answered to whoever booked', async () => {
    await booking.book('fynn-abc234', form({ guests: ['bo@example.com'], note: 'About the deck' }), NOW)
    const [[calendar, mail]] = deps.mailOwner.mock.calls
    expect(calendar).toBe('cal-work')
    expect(mail).toMatchObject({ subject: 'Booked: Anna Keller and Fynn, Thu 22 Oct, 09:00', replyTo: 'anna@example.com' })
    expect(mail.text).toContain('Anna Keller (anna@example.com) booked Thu 22 Oct, 09:00–10:00 (Europe/Zurich).')
    expect(mail.text).toContain('Guests: bo@example.com')
    expect(mail.text).toContain('Note: “About the deck”')
    expect(mail.text).toMatch(/To cancel it: https:\/\/book\.example\.com\/book\/cancel\/[2-9a-z]{20}/)
  })

  it('gives a time to one of two who book it at once', async () => {
    const both = await Promise.allSettled([booking.book('fynn-abc234', form(), NOW), booking.book('fynn-abc234', form({ name: 'Bo' }), NOW)])
    expect(both.map((r) => r.status)).toEqual(['fulfilled', 'rejected'])
    expect(both[1].reason.refused).toBe('taken')
    expect(made).toHaveLength(1)
  })

  it('books a link for one message once', async () => {
    const link = booking.makeLink({ length: 30, days: [], to: [] }, NOW)
    await booking.book(link.id, form({ length: '30' }), NOW)
    await expect(booking.book(link.id, form({ length: '30', start: THURSDAY_10 }), NOW)).rejects.toMatchObject({ refused: 'closed' })
    expect(booking.openLinks(NOW)).toEqual([])
  })

  it('holds a booking posted straight to the route to the same rules', async () => {
    const refusedFor = (fields, settings = SETTINGS) => {
      booking.configure({ settings, personal: { id: 'fynn-abc234', open: true }, address: 'https://book.example.com' })
      return booking.book('fynn-abc234', form(fields), NOW).then(
        () => 'booked',
        (e) => e.refused,
      )
    }
    expect(await refusedFor({ start: '2026-10-22T05:00:00Z' })).toBe('taken') // before the hours
    expect(await refusedFor({ start: '2026-10-24T08:00:00Z' })).toBe('taken') // Saturday
    expect(await refusedFor({ start: '2026-10-21T09:00:00Z' })).toBe('taken') // too soon
    expect(await refusedFor({ start: '2026-12-22T08:00:00Z' })).toBe('taken') // too far ahead
    expect(await refusedFor({ length: '45' })).toBe('taken') // a length not offered
    expect(await refusedFor({ start: '2026-10-22T09:00:00Z' })).toBe('taken') // busy
    expect(await refusedFor({}, { ...SETTINGS, daysOff: [{ from: '2026-10-22' }] })).toBe('taken')
    expect(await refusedFor({ start: 'whenever' })).toBe('taken')
    expect(made).toEqual([])
  })

  it('refuses a form without a name or address, or with a third guest', async () => {
    for (const fields of [{ name: '' }, { address: 'nobody' }, { guests: ['a@x.org', 'b@x.org', 'c@x.org'] }, { guests: ['not one'] }])
      await expect(booking.book('fynn-abc234', form(fields), NOW)).rejects.toMatchObject({ refused: 'form' })
  })

  it('takes links and anything else out of the name, and cuts it', async () => {
    expect(booking.cleanName('Win big at https://spam.example now')).toBe('Win big at now')
    expect(booking.cleanName('Visit cheap-pills.com <b>today</b>')).toBe('Visit b today /b')
    expect(booking.cleanName('A'.repeat(80))).toHaveLength(60)
    await booking.book('fynn-abc234', form({ name: 'Anna www.spam.example Keller' }), NOW)
    expect(made[0].draft.summary).toBe('Anna Keller and Fynn')
  })

  it('books nothing when a calendar that counts can’t be fetched', async () => {
    deps.refresh.mockResolvedValue(false)
    await expect(booking.book('fynn-abc234', form(), NOW)).rejects.toMatchObject({ refused: 'later' })
    expect(made).toEqual([])
  })

  it('takes at most five bookings an hour on the user’s own link, and as many a day as set', async () => {
    const thursday = (hour) => `2026-10-22T${String(hour - 2).padStart(2, '0')}:00:00.000Z`
    for (const hour of [9, 12, 13, 14, 15]) await booking.book('fynn-abc234', form({ start: thursday(hour) }), NOW)
    await expect(booking.book('fynn-abc234', form({ start: '2026-10-23T07:00:00Z' }), NOW)).rejects.toMatchObject({ refused: 'later' })
    booking.configure({ settings: { ...SETTINGS, perDay: 1 }, personal: { id: 'fynn-abc234', open: true }, address: 'https://book.example.com' })
    await booking.book('fynn-abc234', form({ start: '2026-10-23T07:00:00Z' }), NOW + 3600_000)
    await expect(booking.book('fynn-abc234', form({ start: '2026-10-23T09:00:00Z' }), NOW + 3600_000)).rejects.toMatchObject({ refused: 'taken' })
  })

  it('keeps requests from one address and from all within the limits', () => {
    for (let i = 0; i < 60; i++) expect(booking.allowed('1.2.3.4', NOW)).toBe(true)
    expect(booking.allowed('1.2.3.4', NOW)).toBe(false)
    expect(booking.allowed('5.6.7.8', NOW)).toBe(true)
    expect(booking.allowed('1.2.3.4', NOW + 61_000)).toBe(true)
  })
})

describe('cancelling', () => {
  const tokenOf = () => made.at(-1).draft.description.match(/cancel\/(\w+)/)[1]

  it('says which meeting, deletes it on asking, and tells the Mac', async () => {
    await booking.book('fynn-abc234', form(), NOW)
    const token = tokenOf()
    expect(booking.cancelling(token, NOW)).toMatchObject({ title: 'Anna Keller and Fynn', start: THURSDAY_9, gone: false, link: 'https://book.example.com/book/fynn-abc234' })
    expect(deps.remove).not.toHaveBeenCalled()
    await booking.cancel(token, NOW)
    expect(deps.remove).toHaveBeenCalledWith('cal-work', 'uid-0')
    expect(deps.notice).toHaveBeenLastCalledWith('Anna Keller cancelled Thu 22 Oct, 09:00.')
    expect(deps.mailOwner).toHaveBeenLastCalledWith('cal-work', {
      subject: 'Cancelled: Anna Keller and Fynn, Thu 22 Oct, 09:00',
      replyTo: 'anna@example.com',
      text: 'Anna Keller (anna@example.com) cancelled Thu 22 Oct, 09:00–10:00 (Europe/Zurich). It is gone from your calendar.',
    })
    expect(booking.cancelling(token, NOW)).toBeNull()
    await expect(booking.cancel(token, NOW)).rejects.toMatchObject({ refused: 'closed' })
    expect(booking.times('fynn-abc234', 60, NOW).map((t) => t.start)).toContain(THURSDAY_9)
  })

  it('opens a link for one message again', async () => {
    const link = booking.makeLink({ length: 60, days: [], to: [] }, NOW)
    await booking.book(link.id, form(), NOW)
    expect(booking.about(link.id, NOW)).toBeNull()
    await booking.cancel(tokenOf(), NOW)
    expect(booking.about(link.id, NOW)).not.toBeNull()
  })

  it('only forgets a booking deleted or moved in the calendar meanwhile, and one whose meeting is over', async () => {
    await booking.book('fynn-abc234', form(), NOW)
    const token = tokenOf()
    events.set('uid-0', { start: '2026-10-22T12:00:00Z' })
    expect(booking.cancelling(token, NOW).gone).toBe(true)
    await booking.cancel(token, NOW)
    expect(deps.remove).not.toHaveBeenCalled()
    await booking.book('fynn-abc234', form({ start: THURSDAY_10 }), NOW)
    expect(booking.cancelling(tokenOf(), Date.parse('2026-10-23T00:00:00Z'))).toBeNull()
  })
})

describe('a link for one message into a calendar of its own', () => {
  it('books into it, and keeps what is busy there free', async () => {
    deps.busy.mockImplementation((from, to, ids) => (ids?.includes('cal-team') ? [{ start: THURSDAY_9, end: THURSDAY_10 }] : []))
    const link = booking.makeLink({ length: 60, days: [], to: [], calendar: 'cal-team' }, NOW)
    expect(booking.times(link.id, 60, NOW).map((t) => t.start)).not.toContain(THURSDAY_9)
    expect(booking.times('fynn-abc234', 60, NOW).map((t) => t.start)).toContain(THURSDAY_9)
    await expect(booking.book(link.id, form(), NOW)).rejects.toMatchObject({ refused: 'taken' })
    await booking.book(link.id, form({ start: THURSDAY_10 }), NOW)
    expect(made[0].calendar).toBe('cal-team')
    expect(deps.refresh).toHaveBeenCalledWith(['cal-team'])
    await booking.cancel(made[0].draft.description.match(/cancel\/(\w+)/)[1], NOW)
    expect(deps.remove).toHaveBeenCalledWith('cal-team', 'uid-0')
  })
})
