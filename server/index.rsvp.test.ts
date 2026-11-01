// Answering an invitation in a message, where the account's calendar doesn't have it: by mail to its organizer.
import { mail, smtp, api, account } from '../test/backend.ts'
import { describe, expect, it } from 'vitest'

const lunch = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'METHOD:REQUEST', 'BEGIN:VEVENT', 'UID:lunch', 'DTSTART:20991001T120000Z', 'DTEND:20991001T130000Z', 'SUMMARY:Lunch', 'ORGANIZER:mailto:anna@example.com', 'ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:one@example.com', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n')

describe('answering an invitation by mail', () => {
  it('mails the organizer only when the answer changes, and not at all when asked not to tell them', async () => {
    const one = account('one@example.com')
    mail.message.mockResolvedValue({ subject: 'Lunch', messageId: '<1@x>', attachments: [{ contentType: 'text/calendar', content: Buffer.from(lunch) }] })
    smtp.send.mockResolvedValue(null)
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
})
