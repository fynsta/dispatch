import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { standIn } from '../../test/stand-in.ts'
import * as oauth from '../accounts/oauth.ts'
import { forget, meetingOf } from './meetingmail.ts'

vi.mock('../accounts/oauth.ts', { spy: true })

const account = { id: 'm1', kind: 'microsoft', email: 'mila@northwind.test' }
const cancelling = {
  '@odata.type': '#microsoft.graph.eventMessage',
  id: 'AAMk-message',
  subject: 'Abgesagt: Mentoring | Mila x Tomas',
  meetingMessageType: 'meetingCancelled',
  isAllDay: false,
  startDateTime: { dateTime: '2026-10-23T09:30:00.0000000', timeZone: 'UTC' },
  endDateTime: { dateTime: '2026-10-23T10:30:00.0000000', timeZone: 'UTC' },
  location: { displayName: 'Microsoft Teams-Besprechung' },
}

let messages
let asked
let refuse
let refuseExpansion
beforeEach(() => {
  standIn(oauth, { accessToken: async () => 'token', hasScope: async () => true })
  forget()
  messages = { '<AM0PR00MB0001@outlook.com>': cancelling }
  asked = []
  refuse = false
  refuseExpansion = false
  vi.stubGlobal('fetch', async (url, init) => {
    const { pathname, searchParams } = new URL(url)
    asked.push({ path: pathname, filter: searchParams.get('$filter'), expand: searchParams.get('$expand'), prefer: init.headers.prefer, auth: init.headers.authorization })
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
    if (refuse) return json({ error: { code: 'ErrorAccessDenied', message: 'Access is denied.' } }, 403)
    if (refuseExpansion && searchParams.has('$expand')) return json({ error: { code: 'ErrorAccessDenied', message: 'Access is denied.' } }, 403)
    if (pathname === '/v1.0/me/messages') {
      const id = searchParams.get('$filter').match(/^internetMessageId eq '(.*)'$/)[1].replace(/''/g, "'")
      return json({ value: messages[id] ? [{ id: messages[id].id }] : [] })
    }
    const found = Object.values(messages).find((m) => pathname === `/v1.0/me/messages/${m.id}`)
    return found ? json(found) : json({ error: { message: 'Not found' } }, 404)
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('meetingOf', () => {
  it('asks Exchange for a message by its Message-ID', async () => {
    expect(await meetingOf(account, '<AM0PR00MB0001@outlook.com>')).toEqual({
      type: 'meetingCancelled',
      subject: 'Abgesagt: Mentoring | Mila x Tomas',
      start: '2026-10-23T09:30:00.000Z',
      end: '2026-10-23T10:30:00.000Z',
      allDay: false,
      location: 'Microsoft Teams-Besprechung',
      sent: null,
    })
    expect(asked[0]).toMatchObject({ path: '/v1.0/me/messages', filter: "internetMessageId eq '<AM0PR00MB0001@outlook.com>'", auth: 'Bearer token' })
    expect(asked[1]).toMatchObject({ path: '/v1.0/me/messages/AAMk-message', prefer: 'outlook.timezone="UTC"' })
    await meetingOf(account, '<AM0PR00MB0001@outlook.com>')
    expect(asked).toHaveLength(2)
  })

  it('says a message that is no meeting message is about none', async () => {
    messages['<plain@outlook.com>'] = { '@odata.type': '#microsoft.graph.message', id: 'AAMk-plain', subject: 'Hello' }
    expect(await meetingOf(account, '<plain@outlook.com>')).toMatchObject({ type: 'none' })
    expect(await meetingOf(account, "<o'neill@outlook.com>")).toEqual({ type: 'none' })
    expect(asked.at(-1).filter).toBe("internetMessageId eq '<o''neill@outlook.com>'")
  })

  it('answers null while Microsoft refuses, and asks again only after a while', async () => {
    refuse = true
    expect(await meetingOf(account, '<AM0PR00MB0001@outlook.com>')).toBeNull()
    refuse = false
    expect(await meetingOf(account, '<AM0PR00MB0001@outlook.com>')).toBeNull()
    expect(asked).toHaveLength(1)
    vi.useFakeTimers({ now: Date.now() + 11 * 60_000, toFake: ['Date'] })
    expect(await meetingOf(account, '<AM0PR00MB0001@outlook.com>')).toMatchObject({ type: 'meetingCancelled' })
    vi.useRealTimers()
  })

  it('reads the event Exchange associates with an invitation', async () => {
    messages['<invite@outlook.com>'] = { ...cancelling, id: 'invite', meetingMessageType: 'meetingRequest', event: { id: 'calendar-event', iCalUId: 'event-uid' } }
    expect(await meetingOf(account, '<invite@outlook.com>')).toMatchObject({ type: 'meetingRequest', eventId: 'calendar-event' })
    expect(asked.at(-1).expand).toBe('microsoft.graph.eventMessage/event')
    forget()
    messages['<invite@outlook.com>'].event = {}
    expect(await meetingOf(account, '<invite@outlook.com>')).toMatchObject({ type: 'meetingRequest', eventId: null })
  })

  it('names one occurrence’s invitation by its series’ UID', async () => {
    messages['<moved@outlook.com>'] = { ...cancelling, id: 'moved', meetingMessageType: 'meetingRequest', event: { id: 'standup-1', type: 'exception', iCalUId: 'standup-1-uid', uid: 'standup-uid' } }
    expect(await meetingOf(account, '<moved@outlook.com>')).toMatchObject({ uid: 'standup-uid', alone: true })
  })

  it('reads how an invitation said the meeting repeats, and when it was sent', async () => {
    const pattern = { type: 'weekly', interval: 4, month: 0, dayOfMonth: 0, daysOfWeek: ['saturday'], firstDayOfWeek: 'monday', index: 'first' }
    const recurrence = { pattern, range: { type: 'endDate', startDate: '2026-10-09', endDate: '2027-03-02', recurrenceTimeZone: 'tzone://Microsoft/Utc', numberOfOccurrences: 0 } }
    const event = { id: 'calendar-event', iCalUId: 'townhall-uid', recurrence: { pattern, range: { type: 'endDate', startDate: '2026-10-10', endDate: '2026-10-10', recurrenceTimeZone: 'W. Europe Standard Time' } } }
    messages['<townhall@outlook.com>'] = { ...cancelling, id: 'townhall', meetingMessageType: 'meetingRequest', sentDateTime: '2026-10-10T02:45:31Z', recurrence, event }
    expect(await meetingOf(account, '<townhall@outlook.com>')).toMatchObject({
      uid: 'townhall-uid',
      sent: '2026-10-10T02:45:31Z',
      repeat: 'FREQ=WEEKLY;INTERVAL=4;WKST=MO;UNTIL=20270303',
      zone: 'Europe/Berlin',
    })
    messages['<once@outlook.com>'] = { ...cancelling, id: 'once', meetingMessageType: 'meetingRequest', event: { id: 'once-event', iCalUId: 'once-uid' } }
    expect(await meetingOf(account, '<once@outlook.com>')).toMatchObject({ uid: 'once-uid', repeat: null })
  })

  it('does not mistake a failed event lookup for a missing event', async () => {
    messages['<invite@outlook.com>'] = { ...cancelling, id: 'invite', meetingMessageType: 'meetingRequest', event: { id: 'calendar-event' } }
    refuseExpansion = true
    expect(await meetingOf(account, '<invite@outlook.com>')).toBeNull()
    refuseExpansion = false
    expect(await meetingOf(account, '<invite@outlook.com>')).toBeNull()
    vi.useFakeTimers({ now: Date.now() + 11 * 60_000, toFake: ['Date'] })
    expect(await meetingOf(account, '<invite@outlook.com>')).toMatchObject({ eventId: 'calendar-event' })
    vi.useRealTimers()
  })

  it('gives an all-day meeting’s days', async () => {
    messages['<day@outlook.com>'] = { ...cancelling, id: 'AAMk-day', isAllDay: true, startDateTime: { dateTime: '2026-10-23T00:00:00.0000000' }, endDateTime: { dateTime: '2026-10-24T00:00:00.0000000' } }
    expect(await meetingOf(account, '<day@outlook.com>')).toMatchObject({ allDay: true, start: '2026-10-23', end: '2026-10-24' })
  })
})
