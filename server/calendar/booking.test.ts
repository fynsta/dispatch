import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as dns from 'node:dns/promises'
import { resetData } from '../../test/platform.ts'
import { standIn } from '../../test/stand-in.ts'
import * as booking from './booking.ts'
import { languageOf, linkPage } from './bookpage.ts'
import { locale, setLanguage } from '../text/words.ts'
import { clock, clockSpan } from '../text/days.ts'

const zone = { answers: {} }
vi.mock('node:dns/promises', { spy: true })
const ask = (type) => async (domain) => {
  const a = zone.answers[`${type} ${domain}`] ?? 'ENODATA'
  if (typeof a === 'string') throw Object.assign(new Error(a), { code: a })
  return a
}

const NOW = Date.parse('2026-10-21T08:00:00Z')
const THURSDAY_9 = '2026-10-22T07:00:00.000Z'
const THURSDAY_10 = '2026-10-22T08:00:00.000Z'
const nine = () => clock(new Date(THURSDAY_9), { locale })
const nineToTen = () => clockSpan(new Date(THURSDAY_9), new Date(THURSDAY_10), { locale })
const SETTINGS = {
  zone: 'Europe/Zurich',
  notice: 240,
  ahead: 21,
  lengths: [30, 60],
  bookedIn: 'cal-work',
  busy: { 'cal-home': false },
  title: '{name} and Fynn',
  place: 'meeting',
  notes: 'Looking forward to it.',
  name: 'Fynn Klein',
  line: 'Pick a time for a call.',
}

let made
let events
let deps
beforeEach(() => {
  setLanguage('en')
  standIn(dns, { Resolver: class { resolveMx = ask('mx'); resolve4 = ask('a'); resolve6 = ask('aaaa') } })
  resetData()
  booking.resetLimits()
  made = []
  events = new Map()
  deps = {
    counting: vi.fn((busy) => ['cal-work', 'cal-home'].filter((id) => busy[id] ?? true)),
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
    writable: vi.fn((calendar) => calendar !== 'cal-birthdays'),
  }
  booking.start(deps)
  booking.configure({ settings: SETTINGS, personal: { id: 'fynn-abc234', open: true }, address: 'https://book.example.com/' })
})

const form = (fields = {}) => ({ start: THURSDAY_9, length: '60', name: 'Anna Keller', address: 'Anna@Example.com', ...fields })

describe('links', () => {
  it('makes names of random letters that can’t be mistaken', () => {
    expect(booking.linkId('Fynn Klein')).toMatch(/^fynn-[2-9a-hjkmnp-z]{6}$/)
    expect(booking.linkId('Ölçer')).toMatch(/^olcer-/)
    expect(booking.linkId('Größe Ørsted')).toMatch(/^grosse-/)
    expect(booking.linkId('')).toMatch(/^book-/)
    expect(booking.randomLetters(20)).toMatch(/^[2-9a-hjkmnp-z]{20}$/)
  })

  it('shows an open link and nothing of one closed', () => {
    expect(booking.about('fynn-abc234', NOW)).toMatchObject({ kind: 'personal', name: 'Fynn Klein', lengths: [30, 60], zone: 'Europe/Zurich' })
    expect(booking.about('fynn-zzzzzz', NOW)).toBeNull()
    booking.configure({ settings: SETTINGS, personal: { id: 'fynn-abc234', open: false }, address: 'https://book.example.com' })
    expect(booking.about('fynn-abc234', NOW)).toBeNull()
    booking.configure({ settings: null })
    expect(booking.about('fynn-abc234', NOW)).toBeNull()
  })

  it('makes a link for one message', () => {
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
    expect(times[0]).toBe('2026-10-21T12:00:00.000Z')
    expect(booking.times('fynn-abc234', 45, NOW)).toEqual([])
  })
})

describe('booking', () => {
  it('makes the event with the booker as a guest', async () => {
    const result = await booking.book('fynn-abc234', form({ guests: ['bo@example.com'], note: 'About the deck' }), NOW)
    expect(result).toEqual({ start: THURSDAY_9, end: THURSDAY_10, address: 'anna@example.com' })
    expect(deps.counting).toHaveBeenCalledWith({ 'cal-home': false })
    expect(deps.refresh).toHaveBeenCalledWith(['cal-work'])
    const [{ calendar, draft }] = made
    expect(calendar).toBe('cal-work')
    expect(draft).toMatchObject({ summary: 'Anna Keller and Fynn', start: THURSDAY_9, end: THURSDAY_10, meeting: true, timeZone: 'Europe/Zurich' })
    expect(draft.guests).toEqual([{ name: 'Anna Keller', address: 'anna@example.com' }, { name: '', address: 'bo@example.com' }])
    expect(draft.description).toMatch(/^Looking forward to it\.\n\nTo cancel: https:\/\/book\.example\.com\/book\/cancel\/[2-9a-z]{20}$/)
    expect(JSON.stringify(draft)).not.toContain('About the deck')
    expect(deps.notice).toHaveBeenCalledWith(`Anna Keller booked tomorrow, ${nine()}: “About the deck”`)
  })

  it('mails its owner what was booked', async () => {
    await booking.book('fynn-abc234', form({ guests: ['bo@example.com'], note: 'About the deck' }), NOW)
    const [[calendar, mail]] = deps.mailOwner.mock.calls
    expect(calendar).toBe('cal-work')
    expect(mail).toMatchObject({ subject: `Booked: Anna Keller and Fynn, Thu, Oct 22, ${nine()}`, replyTo: 'anna@example.com' })
    expect(mail.text).toContain(`Anna Keller (anna@example.com) booked Thu, Oct 22, ${nineToTen()} (Europe/Zurich).`)
    expect(mail.text).toContain('Guests: bo@example.com')
    expect(mail.text).toContain('Note: “About the deck”')
    expect(mail.text).toMatch(/To cancel it: https:\/\/book\.example\.com\/book\/cancel\/[2-9a-z]{20}/)
  })

  it('mails its owner in the language Dispatch shows', async () => {
    setLanguage('de')
    try {
      await booking.book('fynn-abc234', form({ guests: ['bo@example.com'], note: 'About the deck' }), NOW)
      const [[, mail]] = deps.mailOwner.mock.calls
      expect(mail.subject).toBe(`Gebucht: Anna Keller and Fynn, Do., 22. Okt., ${nine()}`)
      expect(mail.text.split('\n\n')).toEqual([
        `Anna Keller (anna@example.com) hat Do., 22. Okt., ${nineToTen()} (Europe/Zurich) gebucht.`,
        'Gäste: bo@example.com',
        'Notiz: „About the deck“',
        'Der Termin ist in deinem Kalender, und die Einladung ging an sie. Antworten auf diese Nachricht gehen an Anna Keller.',
        expect.stringMatching(/^Zum Absagen: https:\/\/book\.example\.com\/book\/cancel\/[2-9a-z]{20}$/),
      ])
      await booking.cancel(made.at(-1).draft.description.match(/cancel\/(\w+)/)[1], NOW)
      expect(deps.mailOwner).toHaveBeenLastCalledWith('cal-work', {
        subject: `Abgesagt: Anna Keller and Fynn, Do., 22. Okt., ${nine()}`,
        replyTo: 'anna@example.com',
        text: `Anna Keller (anna@example.com) hat Do., 22. Okt., ${nineToTen()} (Europe/Zurich) abgesagt. Der Termin ist aus deinem Kalender entfernt.`,
      })
    } finally {
      setLanguage('en')
    }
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
    expect(await refusedFor({ start: '2026-10-22T05:00:00Z' })).toBe('taken')
    expect(await refusedFor({ start: '2026-10-24T08:00:00Z' })).toBe('taken')
    expect(await refusedFor({ start: '2026-10-21T09:00:00Z' })).toBe('taken')
    expect(await refusedFor({ start: '2026-12-22T08:00:00Z' })).toBe('taken')
    expect(await refusedFor({ length: '45' })).toBe('taken')
    expect(await refusedFor({ start: '2026-10-22T09:00:00Z' })).toBe('taken')
    expect(await refusedFor({}, { ...SETTINGS, daysOff: [{ from: '2026-10-22' }] })).toBe('taken')
    expect(await refusedFor({ start: 'whenever' })).toBe('taken')
    expect(made).toEqual([])
  })

  it('refuses a form without a name or address', async () => {
    for (const fields of [{ name: '' }, { address: 'nobody' }, { guests: ['a@x.org', 'b@x.org', 'c@x.org'] }, { guests: ['not one'] }])
      await expect(booking.book('fynn-abc234', form(fields), NOW)).rejects.toMatchObject({ refused: 'form' })
  })

  it('refuses an address no mail reaches', async () => {
    deps.takesMail = vi.fn(async (domain) => domain !== 'test.com')
    booking.start(deps)
    await expect(booking.book('fynn-abc234', form({ address: 'test@test.com' }), NOW)).rejects.toMatchObject({ refused: 'address', address: 'test@test.com' })
    await expect(booking.book('fynn-abc234', form({ guests: ['bo@example.com', 'Bo@Test.com'] }), NOW)).rejects.toMatchObject({ refused: 'address', address: 'bo@test.com' })
    expect(made).toEqual([])
    expect(deps.takesMail.mock.calls.filter(([d]) => d === 'example.com')).toHaveLength(1)
  })

  it('says on the page which address no mail reaches', () => {
    const page = (lang) =>
      linkPage({ lang, id: 'fynn-abc234', about: { name: 'Fynn', lengths: [60] }, tz: 'UTC', length: 60, start: THURSDAY_9, times: [{ start: THURSDAY_9, end: THURSDAY_10 }], error: 'address', unreached: 'test@test.com', form: { name: 'Anna', address: 'test@test.com' } })
    expect(page('en')).toContain('No mail reaches test@test.com. Is it spelt right?')
    expect(page('de')).toContain('An test@test.com kommt keine Nachricht an. Ist sie richtig geschrieben?')
    expect(page('en')).toContain('value="Anna"')
    expect(page('en')).toContain('aria-invalid="true"')
  })

  it('shows a month with the days that have free times, and steps only to months with some', () => {
    const times = ['2026-10-22T07:00:00.000Z', '2026-10-27T07:00:00.000Z', '2026-11-03T08:00:00.000Z'].map((start) => ({ start, end: start.replace('T07', 'T08').replace('T08:', 'T09:') }))
    const page = (fields) => linkPage({ lang: 'en', id: 'fynn-abc234', about: { name: 'Fynn', lengths: [60] }, tz: 'Europe/Zurich', length: 60, times, ...fields })
    const first = page({})
    expect(first).toContain('<h2>October 2026</h2>')
    expect(first.match(/class="day chip"/g)).toHaveLength(2)
    expect(first).toContain('href="/book/fynn-abc234?tz=Europe%2FZurich&amp;length=60&amp;day=2026-10-27#times"')
    expect(first).toContain('href="/book/fynn-abc234?tz=Europe%2FZurich&amp;length=60&amp;month=2026-11" aria-label="Later month"')
    expect(first).not.toContain('aria-label="Earlier month"')
    expect(first).toContain('Pick a day.')

    const picked = page({ day: '2026-11-03' })
    expect(picked).toContain('<h2>November 2026</h2>')
    expect(picked).toContain('class="day chip on"')
    expect(picked).toContain('aria-label="Earlier month"')
    expect(picked).toContain('>09:00</a>')
    expect(page({ month: '2026-12' })).toContain('<h2>October 2026</h2>')
    expect(page({ lang: 'de', month: '2026-11' })).toContain('<h2>November 2026</h2>')
  })

  it('tells times the way the guest’s browser does', () => {
    const page = (accept) => linkPage({ lang: languageOf(accept), id: 'fynn-abc234', about: { name: 'Fynn', lengths: [60] }, tz: 'UTC', length: 60, day: '2026-10-22', times: [{ start: THURSDAY_9, end: THURSDAY_10 }] })
    expect(page('en-US,en;q=0.9')).toMatch(/>7:00\sAM</)
    expect(page('en-GB')).toContain('>07:00<')
    expect(page('fr-FR,de-CH;q=0.8')).toContain('lang="de-CH"')
    expect(page('x"><script>')).toContain('lang="en"')
  })

  it('offers the guest’s zone even under a name the list leaves out', () => {
    const page = linkPage({ lang: 'en', id: 'fynn-abc234', about: { name: 'Fynn', lengths: [60] }, tz: 'Asia/Kolkata', length: 60, times: [] })
    expect(page).toContain('<option value="Asia/Kolkata" selected>')
  })

  it('takes links out of the name', async () => {
    expect(booking.cleanName('Win big at https://spam.example now')).toBe('Win big at now')
    expect(booking.cleanName('Visit cheap-pills.com <b>today</b>')).toBe('Visit b today /b')
    expect(booking.cleanName('A'.repeat(80))).toHaveLength(60)
    const start = performance.now()
    booking.cleanName('.'.repeat(19_000))
    expect(performance.now() - start).toBeLessThan(100)
    await booking.book('fynn-abc234', form({ name: 'Anna www.spam.example Keller' }), NOW)
    expect(made[0].draft.summary).toBe('Anna Keller and Fynn')
  })

  it('books nothing when a calendar that counts can’t be fetched', async () => {
    deps.refresh.mockResolvedValue(false)
    await expect(booking.book('fynn-abc234', form(), NOW)).rejects.toMatchObject({ refused: 'later' })
    expect(made).toEqual([])
  })

  it('takes at most five bookings an hour on the user’s own link', async () => {
    const thursday = (hour) => `2026-10-22T${String(hour - 2).padStart(2, '0')}:00:00.000Z`
    for (const hour of [9, 12, 13, 14, 15]) await booking.book('fynn-abc234', form({ start: thursday(hour) }), NOW)
    await expect(booking.book('fynn-abc234', form({ start: '2026-10-23T07:00:00Z' }), NOW)).rejects.toMatchObject({ refused: 'later' })
    booking.configure({ settings: { ...SETTINGS, perDay: 1 }, personal: { id: 'fynn-abc234', open: true }, address: 'https://book.example.com' })
    await booking.book('fynn-abc234', form({ start: '2026-10-23T07:00:00Z' }), NOW + 3600_000)
    await expect(booking.book('fynn-abc234', form({ start: '2026-10-23T09:00:00Z' }), NOW + 3600_000)).rejects.toMatchObject({ refused: 'taken' })
  })

  it('counts canceled bookings toward the five an hour', async () => {
    for (let i = 0; i < 5; i++) {
      await booking.book('fynn-abc234', form(), NOW)
      await booking.cancel(/cancel\/(\w+)/.exec(made[i].draft.description)[1], NOW)
    }
    await expect(booking.book('fynn-abc234', form(), NOW)).rejects.toMatchObject({ refused: 'later' })
    await expect(booking.book('fynn-abc234', form(), NOW + 3600_000)).resolves.toMatchObject({ start: THURSDAY_9 })
  })

  it('takes at most five bookings an hour on a link sent in a message', async () => {
    const { id } = booking.makeLink({ length: 60, days: [], to: [] }, NOW)
    for (let i = 0; i < 5; i++) {
      await booking.book(id, form(), NOW)
      await booking.cancel(/cancel\/(\w+)/.exec(made[i].draft.description)[1], NOW)
    }
    await expect(booking.book(id, form(), NOW)).rejects.toMatchObject({ refused: 'later' })
    await expect(booking.book('fynn-abc234', form(), NOW)).resolves.toMatchObject({ start: THURSDAY_9 })
  })

  it('counts a booking against the day’s limit after its meeting', async () => {
    booking.configure({ settings: { ...SETTINGS, perDay: 1 }, personal: { id: 'fynn-abc234', open: true }, address: 'https://book.example.com' })
    await booking.book('fynn-abc234', form({ start: THURSDAY_9 }), NOW)
    const over = Date.parse('2026-10-22T09:00:00Z')
    await expect(booking.book('fynn-abc234', form({ start: '2026-10-22T13:00:00.000Z' }), over)).rejects.toMatchObject({ refused: 'taken' })
    expect(booking.times('fynn-abc234', 60, over).map((t) => t.start.slice(0, 10))).not.toContain('2026-10-22')
    const token = /cancel\/(\w+)/.exec(made[0].draft.description)[1]
    expect(booking.cancelling(token, over)).toBeNull()
  })

  it('offers the time again of a booking deleted in the calendar', async () => {
    await booking.book('fynn-abc234', form({ start: THURSDAY_9 }), NOW)
    expect(booking.times('fynn-abc234', 60, NOW).map((t) => t.start)).not.toContain(THURSDAY_9)
    events.set('uid-0', { start: '2026-10-23T07:00:00.000Z' })
    expect(booking.times('fynn-abc234', 60, NOW).map((t) => t.start)).toContain(THURSDAY_9)
    events.delete('uid-0')
    expect(booking.times('fynn-abc234', 60, NOW).map((t) => t.start)).toContain(THURSDAY_9)
    await expect(booking.book('fynn-abc234', form({ start: THURSDAY_9 }), NOW)).resolves.toMatchObject({ start: THURSDAY_9 })
  })

  it('keeps requests within the limits', () => {
    for (let i = 0; i < 60; i++) expect(booking.allowed('1.2.3.4', NOW)).toBe(true)
    expect(booking.allowed('1.2.3.4', NOW)).toBe(false)
    expect(booking.allowed('5.6.7.8', NOW)).toBe(true)
    expect(booking.allowed('1.2.3.4', NOW + 61_000)).toBe(true)
  })
})

describe('whether mail reaches a domain', () => {
  beforeEach(() => vi.stubEnv('DISPATCH_MAIL_DNS', ''))
  afterEach(() => vi.unstubAllEnvs())
  const takes = (answers) => {
    zone.answers = answers
    return booking.takesMail('d.example')
  }

  it('takes a domain with mail servers', async () => {
    expect(await takes({ 'mx d.example': [{ exchange: 'mx.d.example', priority: 10 }] })).toBe(true)
    expect(await takes({ 'aaaa d.example': ['2001:db8::1'] })).toBe(true)
  })

  it('refuses a domain that takes no mail', async () => {
    expect(await takes({ 'mx d.example': 'ENOTFOUND', 'a d.example': 'ENOTFOUND', 'aaaa d.example': 'ENOTFOUND' })).toBe(false)
    expect(await takes({})).toBe(false)
    expect(await takes({ 'mx d.example': [{ exchange: '', priority: 0 }], 'a d.example': ['192.0.2.1'] })).toBe(false)
  })

  it('takes it when DNS doesn’t answer', async () => {
    expect(await takes({ 'mx d.example': 'ETIMEOUT' })).toBe(true)
    expect(await takes({ 'a d.example': 'ESERVFAIL' })).toBe(true)
  })

  it('takes every domain with DISPATCH_MAIL_DNS=none', async () => {
    vi.stubEnv('DISPATCH_MAIL_DNS', 'none')
    expect(await takes({})).toBe(true)
  })
})

describe('cancelling', () => {
  const tokenOf = () => made.at(-1).draft.description.match(/cancel\/(\w+)/)[1]

  it('writes a name as it is in the title, a dollar sign too', async () => {
    await booking.book('fynn-abc234', form({ name: 'Bo $& Lee $$' }), NOW)
    expect(made.at(-1).draft.summary).toBe('Bo $& Lee $$ and Fynn')
    expect(booking.cancelling(tokenOf(), NOW).title).toBe('Bo $& Lee $$ and Fynn')
  })

  it('leaves the guests whose invitation came back untold', async () => {
    await booking.book('fynn-abc234', form(), NOW)
    await booking.cancel(tokenOf(), NOW, { untold: ['anna@example.com'] })
    expect(deps.remove).toHaveBeenCalledWith('cal-work', 'uid-0', { untold: ['anna@example.com'] })
  })

  it('neither mails nor tells the owner who cancelled it from the Mac', async () => {
    await booking.book('fynn-abc234', form(), NOW)
    deps.notice.mockClear()
    deps.mailOwner.mockClear()
    await booking.cancel(tokenOf(), NOW, { untold: ['anna@example.com'], owner: true })
    expect(deps.remove).toHaveBeenCalled()
    expect(deps.notice).not.toHaveBeenCalled()
    expect(deps.mailOwner).not.toHaveBeenCalled()
  })

  it('says which meeting and deletes it on asking', async () => {
    await booking.book('fynn-abc234', form(), NOW)
    const token = tokenOf()
    expect(booking.cancelling(token, NOW)).toMatchObject({ title: 'Anna Keller and Fynn', start: THURSDAY_9, gone: false, link: 'https://book.example.com/book/fynn-abc234' })
    expect(deps.remove).not.toHaveBeenCalled()
    await booking.cancel(token, NOW)
    expect(deps.remove).toHaveBeenCalledWith('cal-work', 'uid-0', { untold: [] })
    expect(deps.notice).toHaveBeenLastCalledWith(`Anna Keller canceled tomorrow, ${nine()}.`)
    expect(deps.mailOwner).toHaveBeenLastCalledWith('cal-work', {
      subject: `Canceled: Anna Keller and Fynn, Thu, Oct 22, ${nine()}`,
      replyTo: 'anna@example.com',
      text: `Anna Keller (anna@example.com) canceled Thu, Oct 22, ${nineToTen()} (Europe/Zurich). It is gone from your calendar.`,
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

  it('only forgets a booking deleted or moved meanwhile', async () => {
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
    expect(deps.remove).toHaveBeenCalledWith('cal-team', 'uid-0', { untold: [] })
  })

  it('refuses a calendar that can’t be booked into', () => {
    expect(() => booking.makeLink({ length: 60, days: [], to: [], calendar: 'cal-birthdays' }, NOW)).toThrow('That calendar can’t be booked into from here.')
    expect(booking.openLinks(NOW)).toEqual([])
  })
})
