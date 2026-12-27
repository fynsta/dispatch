import { api, account, settled } from '../test/backend.ts'
import { mocks } from '../test/backend-mocks.ts'
import { describe, expect, it } from 'vitest'
import * as calendars from './calendar/calendars.ts'
import * as sources from './calendar/sources.ts'
import * as writing from './calendar/writing.ts'

const { mail, smtp } = mocks
const lunch = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'METHOD:REQUEST', 'BEGIN:VEVENT', 'UID:lunch', 'DTSTART:20991001T120000Z', 'DTEND:20991001T130000Z', 'SUMMARY:Lunch', 'ORGANIZER:mailto:anna@example.com', 'ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:one@example.com', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n')

describe('answering an invitation by mail', () => {
  it('mails the organizer only when the answer changes, and not when asked not to tell them', async () => {
    const one = account('one@example.com')
    mail.message.mockResolvedValue({ subject: 'Lunch', messageId: '<1@x>', attachments: [{ contentType: 'text/calendar', content: Buffer.from(lunch) }] })
    const rsvp = (answer, tell) => api('rsvp', { accountId: one.id, folder: 'INBOX', uid: 1, answer, tell })

    expect(await rsvp('accepted', false)).toMatchObject({ status: 200, body: { answer: 'accepted' } })
    expect(smtp.send).not.toHaveBeenCalled()
    expect(await rsvp('accepted')).toMatchObject({ status: 200, body: { answer: 'accepted' } })
    expect(smtp.send).not.toHaveBeenCalled()

    await rsvp('declined')
    await rsvp('declined')
    expect(smtp.send).toHaveBeenCalledTimes(1)
    expect(smtp.send.mock.calls[0][1]).toMatchObject({ subject: 'Declined: Lunch', icalEvent: { method: 'REPLY' } })
  })

  it('answers in the calendar the occurrence a mail is about', async () => {
    const one = account('one@example.com')
    const at = (days) => new Date(Date.parse(`${new Date().toISOString().slice(0, 10)}T12:00:00Z`) + days * 86_400_000)
    const stamp = (date) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
    const weekly = lunch.replace('METHOD:REQUEST\r\n', '').replace('DTSTART:20991001T120000Z\r\nDTEND:20991001T130000Z', `DTSTART:${stamp(at(1))}\r\nDTEND:${stamp(at(1.04))}\r\nRRULE:FREQ=WEEKLY;COUNT=4`)
    const answered = []
    sources.addSource('home', (a) => a?.email === 'one@example.com', {
      calendars: async () => [{ remote: '/home/', name: 'Home', writable: true }],
      changes: async () => ({ cursor: null, all: [{ href: '/home/lunch.ics', ics: weekly }] }),
      create: async () => ({}),
      update: async () => ({}),
      remove: async () => ({}),
      respond: async (account, calendar, resource, answer, { which }) => (answered.push([resource.key, answer, which]), {}),
    })
    await calendars.refreshNow()
    const second = lunch.replace('DTSTART:20991001T120000Z\r\nDTEND:20991001T130000Z', `RECURRENCE-ID:${stamp(at(8))}\r\nDTSTART:${stamp(at(9))}\r\nDTEND:${stamp(at(9.04))}`)
    mail.message.mockResolvedValue({ subject: 'Lunch', messageId: '<2@x>', attachments: [{ contentType: 'text/calendar', content: Buffer.from(second) }] })
    await api('rsvp', { accountId: one.id, folder: 'INBOX', uid: 2, answer: 'declined' })
    mail.message.mockResolvedValue({ subject: 'Lunch', messageId: '<1@x>', attachments: [{ contentType: 'text/calendar', content: Buffer.from(weekly.replace('BEGIN:VEVENT', 'METHOD:REQUEST\r\nBEGIN:VEVENT')) }] })
    await api('rsvp', { accountId: one.id, folder: 'INBOX', uid: 1, answer: 'accepted' })
    await writing.settled()
    expect(answered).toEqual([
      [at(8).toISOString(), 'declined', 'one'],
      [at(1).toISOString(), 'accepted', 'all'],
    ])
  })
})

describe('deleting a meeting called off', () => {
  const day = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10).replace(/-/g, '')
  const called = lunch
    .replace('METHOD:REQUEST', 'METHOD:CANCEL')
    .replace('SUMMARY:Lunch', 'SUMMARY:Lunch\r\nSTATUS:CANCELLED')
    .replace(/20991001/g, day)
  async function withCancelled() {
    const one = account('one@example.com')
    sources.addSource('home', (a) => a?.email === 'one@example.com', {
      calendars: async () => [{ remote: '/home/', name: 'Home', writable: true }],
      changes: async () => ({ cursor: null, all: [{ href: '/home/lunch.ics', ics: called.replace('METHOD:CANCEL\r\n', '') }] }),
      create: async () => ({}),
      update: async () => ({}),
      remove: async () => ({}),
      respond: async () => ({}),
    })
    await calendars.refreshNow()
    mail.folderFor.mockImplementation(async (account, role) => ({ archive: 'Archive', trash: 'Trash' })[role] ?? null)
    mail.search.mockResolvedValue([{ folder: 'INBOX', uid: 3, messageId: '<3@x>', subject: 'Cancelled: Lunch', from: { address: 'anna@example.com' }, date: '2099-09-30T10:00:00Z' }])
    mail.message.mockResolvedValue({ subject: 'Cancelled: Lunch', messageId: '<3@x>', from: { value: [{ address: 'anna@example.com', name: 'Anna' }] }, headers: new Map(), attachments: [{ contentType: 'text/calendar', content: Buffer.from(called) }] })
    return { one, id: calendars.occurrenceOf(sources.writableCalendars()[0].id, 'lunch').id }
  }

  it('marks the mail that called it off done', async () => {
    const { one, id } = await withCancelled()
    expect(await api('event', { id, which: 'all', done: true }, 'DELETE')).toMatchObject({ status: 200, body: {} })
    await settled()
    expect(mail.move).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), 'INBOX', [{ uid: 3, messageId: '<3@x>' }], { path: 'Archive' })
  })

  it('leaves the mail where it is without a Done folder', async () => {
    const { id } = await withCancelled()
    mail.hasDoneFolder.mockResolvedValue(false)
    mail.destinationFor.mockRejectedValue(new Error('one@example.com has no Done folder.'))
    expect(await api('event', { id, which: 'all', done: true }, 'DELETE')).toMatchObject({ status: 200, body: {} })
    await settled()
    expect(mail.move).not.toHaveBeenCalled()
  })

  it('leaves the mail where it is when not asked to', async () => {
    const { id } = await withCancelled()
    expect(await api('event', { id, which: 'all' }, 'DELETE')).toMatchObject({ status: 200, body: {} })
    await settled()
    expect(mail.move).not.toHaveBeenCalled()
  })
})
