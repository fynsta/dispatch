import { describe, expect, it } from 'vitest'
import { eventWords, inOneBody, mailWords, manyMailWords, reminderWhen, tasksDueWords, taskWords } from './notificationWords.ts'

describe('when an event reminder says it is', () => {
  const now = new Date(2026, 10, 16, 21, 0)

  it('names an all-day event’s day', () => {
    expect(reminderWhen({ start: '2026-11-16', allDay: true }, now)).toBe('Today')
    expect(reminderWhen({ start: '2026-11-17', allDay: true }, now)).toBe('Tomorrow')
    expect(reminderWhen({ start: '2026-11-19', allDay: true }, now)).toBe('Thursday')
  })

  it('counts minutes for the next hour', () => {
    expect(reminderWhen({ start: new Date(2026, 10, 16, 21, 10).toISOString(), allDay: false }, now)).toMatch(/^In 10 minutes, /)
    expect(reminderWhen({ start: new Date(2026, 10, 17, 15, 0).toISOString(), allDay: false }, now)).toMatch(/^Tomorrow, /)
  })
})

describe('what a notification says', () => {
  const account = { id: 'a', email: 'me@example.com', label: 'Work' }
  const message = { id: 'a:INBOX:1', accountId: 'a', uid: 1, messageId: '<1@test>', from: { name: 'Anna', address: 'anna@example.com' }, subject: 'Lunch?', preview: 'Shall we try the new place?' }

  it('is the sender, the subject and the preview of new mail, which a click opens', () => {
    expect(mailWords(account, { ...message, split: 's1' }, 1)).toEqual({
      id: 'a/1',
      title: 'Anna',
      subtitle: 'Lunch?',
      body: 'Shall we try the new place?',
      opens: { type: 'open', id: 'a:INBOX:1', accountId: 'a', messageId: '<1@test>', split: 's1' },
    })
    expect(mailWords(account, { ...message, from: {}, subject: '', vip: true }, 2)).toMatchObject({ group: 'Work', title: '★ me@example.com', subtitle: 'Work · (no subject)' })
  })

  it('counts mail that came at once, naming who it is from', () => {
    const many = [1, 2, 3, 4, 5].map((n) => ({ ...message, uid: n, from: { name: n === 5 ? 'P1' : `P${n}` } }))
    expect(manyMailWords(account, many, 1)).toEqual({ title: '5 new messages', body: 'P1, P2, P3 and 1 more' })
  })

  it('is an event’s title, when it starts and where', () => {
    const start = new Date(Date.now() + 10 * 60_000 + 20_000).toISOString()
    const words = eventWords({ id: 'o1', summary: '', location: 'Room 2', start, allDay: false })
    expect(words).toMatchObject({ id: 'event/o1', title: 'Untitled event', body: expect.stringMatching(/^In 10 minutes, .+ · Room 2$/), opens: { type: 'event', id: 'o1', start } })
  })

  it('is a task’s title, when it is due and the mail it is about', () => {
    expect(taskWords({ id: 't1', title: 'Send Anna the contract', due: '2026-10-23T08:00:00.000Z', mail: { subject: 'Contract renewal' } })).toMatchObject({
      id: 'task/t1',
      title: 'Send Anna the contract',
      body: expect.stringMatching(/^Due .+ · Contract renewal$/),
      opens: { type: 'task', id: 't1' },
    })
    expect(taskWords({ id: 't2', title: '', due: '2026-10-23' })).toMatchObject({ title: 'Untitled task', body: 'Reminder' })
    expect(tasksDueWords([{ title: 'Water the plants' }])).toEqual({ title: '1 task due today', body: 'Water the plants', opens: { type: 'task' } })
  })

  it('goes in one body where there are no subtitles', () => {
    expect(inOneBody({ subtitle: 'Lunch?', body: 'Shall we try the new place?' })).toBe('Lunch?\nShall we try the new place?')
    expect(inOneBody({ subtitle: 'Lunch?', body: '' })).toBe('Lunch?')
    expect(inOneBody({ body: 'In 10 minutes' })).toBe('In 10 minutes')
  })
})
