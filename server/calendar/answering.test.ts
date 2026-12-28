import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/platform.ts'
import { standIn } from '../../test/stand-in.ts'
import { saveAccount } from '../accounts/accounts.ts'
import * as cache from '../mail/cache.ts'
import { CalendarMail } from '../mail/invitations.ts'
import * as messages from '../mail/reading.ts'
import * as smtp from '../mail/send.ts'
import { answerInvitation, proposeTime } from './answering.ts'
import * as copy from './copy.ts'

vi.mock('../mail/reading.ts', { spy: true })
vi.mock('../mail/send.ts', { spy: true })

const account = { id: 'acc', kind: 'password', email: 'me@example.com', name: 'Me', imap: {}, smtp: {} }

const review = ({ day = '20270105', sequence = 0, status = 'NEEDS-ACTION', extra = [] } = {}) => {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'METHOD:REQUEST', 'BEGIN:VEVENT', 'UID:review', `SEQUENCE:${sequence}`, `DTSTART:${day}T100000Z`, `DTEND:${day}T110000Z`, 'SUMMARY:Review', ...extra, 'ORGANIZER:mailto:anna@example.com', `ATTENDEE;PARTSTAT=${status}:mailto:me@example.com`, 'END:VEVENT', 'END:VCALENDAR', '']
  return { messageId: `<review-${day}-${sequence}@example.com>`, subject: 'Review', date: new Date('2027-01-01T08:00:00Z'), attachments: [{ contentType: 'text/calendar', content: Buffer.from(lines.join('\r\n')) }] }
}

let opened
let sent

const shown = (mail) => new CalendarMail(account, mail).invite()
const answer = (mail, said) => {
  opened = mail
  return answerInvitation(account, { folder: 'INBOX', uid: 1 }, said)
}

beforeEach(() => {
  resetData()
  saveAccount(account)
  cache.open(mkdtempSync(join(tmpdir(), 'dispatch-answering-')))
  copy.open(mkdtempSync(join(tmpdir(), 'dispatch-answering-')))
  sent = []
  standIn(messages, { readMessage: async () => opened })
  standIn(smtp, { send: async (from, message) => (sent.push(message.icalEvent), { messageId: '<sent@example.com>' }) })
})
afterEach(() => {
  cache.close()
  copy.close()
})

describe('an invitation answered by mail', () => {
  it('shows its answer, and sends the same one once', async () => {
    await answer(review(), 'accepted')
    expect(shown(review()).answer).toBe('accepted')
    await answer(review(), 'accepted')
    expect(sent.map((s) => s.method)).toEqual(['REPLY'])
  })

  it.each([
    ['moved', { day: '20270106', sequence: 1 }],
    ['sent again at its time', { sequence: 2 }],
    ['moved for one occurrence', { extra: ['RECURRENCE-ID:20270105T100000Z'] }],
  ])('asks again once %s', async (_, changed) => {
    await answer(review(), 'accepted')
    expect(shown(review(changed)).answer).toBeNull()
    await answer(review(changed), 'accepted')
    expect(sent).toHaveLength(2)
    expect(shown(review(changed)).answer).toBe('accepted')
  })

  it('shows the answer its organizer has, once moved', async () => {
    await answer(review(), 'declined')
    expect(shown(review({ sequence: 1, status: 'ACCEPTED' })).answer).toBe('accepted')
  })

  it('shows a proposed time until its organizer moves it', async () => {
    const proposed = { start: '2027-01-06T10:00:00.000Z', end: '2027-01-06T11:00:00.000Z' }
    opened = review()
    await proposeTime(account, { folder: 'INBOX', uid: 1 }, proposed, '')
    expect(shown(review())).toMatchObject({ answer: 'tentative', proposed })
    expect(shown(review({ day: '20270106', sequence: 1 })).proposed).toBeUndefined()
  })
})

describe('an invitation in the calendar', () => {
  const calendarHolds = (ics) => {
    copy.data().prepare("INSERT INTO calendars (id, source, remote, name, writable) VALUES ('home', 'acc', '/home/', 'Home', 1)").run()
    copy.putInCopy('home', { set: [{ href: '/home/review.ics', ics }] })
  }

  it('keeps the answer given by mail before it was there', async () => {
    await answer(review(), 'accepted')
    calendarHolds(review().attachments[0].content.toString())
    expect(shown(review()).answer).toBe('accepted')
  })

  it('shows the answer to the one occurrence it is for', () => {
    const event =(...lines) => ['BEGIN:VEVENT', 'UID:review', 'DTEND:20270105T110000Z', 'SUMMARY:Review', 'ORGANIZER:mailto:anna@example.com', ...lines, 'END:VEVENT']
    const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', ...event('DTSTART:20270105T100000Z', 'RRULE:FREQ=WEEKLY;COUNT=3', 'ATTENDEE;PARTSTAT=ACCEPTED:mailto:me@example.com'), ...event('RECURRENCE-ID:20270112T100000Z', 'DTSTART:20270113T100000Z', 'ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:me@example.com').map((l) => l.replace('DTEND:20270105', 'DTEND:20270113')), 'END:VCALENDAR', ''].join('\r\n')
    calendarHolds(ics)
    expect(shown(review()).answer).toBe('accepted')
    expect(shown(review({ day: '20270113', sequence: 1, extra: ['RECURRENCE-ID:20270112T100000Z'] })).answer).toBeNull()
  })
})
