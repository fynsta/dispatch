import { describe, expect, it } from 'vitest'
import { ownBy } from '../../../server/text/addresses.ts'
import { eventEntry, mailEntry, personEntry, taskEntry, titleOf, type Entry } from '../list/entries'
import { ranked } from './ranked'
import type { Correspondent } from '../../../server/api/people.ts'
import type { Summary } from '../../../server/api/mail.ts'
import { Thread } from '../mail/threads'
import type { Occurrence } from '../../../server/api/calendar.ts'
import type { Task } from '../../../server/api/tasks.ts'

const NOW = new Date('2026-11-24T12:00:00Z')
const event = (summary: string, start: string) => eventEntry({ id: summary, summary, start, end: start, allDay: false } as Occurrence)
const task = (title: string, due: string | null, created = '2026-11-01T00:00:00Z') => taskEntry({ id: title, title, due, created } as Task)
const ME = 'me@home.example'
const isOwn = ownBy([ME])
const message = (date: string, from: string, to: string, starred = false) => ({ date, from: { name: '', address: from }, to: [{ name: '', address: to }], starred }) as Summary
const conversation = (subject: string, messages: Summary[]) => mailEntry(new Thread([{ ...messages[0], subject }, ...messages.slice(1)], subject))
const mail = (subject: string, date: string) => conversation(subject, [message(date, 'someone@example.com', ME)])
const person = (name: string, last: string, fromYou: number, saved = false) => personEntry({ name, address: `${name}@example.com`, last, fromYou, saved } as Correspondent)
const titles = (entries: Entry[]) => entries.map(titleOf)

describe('ranked', () => {
  it('puts title matches first, then the newest, with what is still to come counting as now', () => {
    const entries = [event('Lunch', '2026-11-20T12:00:00Z'), task('Notes on the offsite budget', null, '2026-11-02T00:00:00Z'), event('Offsite planning', '2026-11-10T09:00:00Z'), event('Dinner', '2026-12-01T19:00:00Z')]
    expect(titles(ranked(entries, 'offsite', 'best', NOW, isOwn))).toEqual(['Offsite planning', 'Notes on the offsite budget', 'Dinner', 'Lunch'])
    expect(titles(ranked(entries, 'offsite', 'newest', NOW, isOwn))).toEqual(['Dinner', 'Lunch', 'Offsite planning', 'Notes on the offsite budget'])
    expect(titles(ranked(entries, 'offsite', 'oldest', NOW, isOwn))).toEqual(['Notes on the offsite budget', 'Offsite planning', 'Lunch', 'Dinner'])
  })

  it('ranks conversations among the rest by the same rule', () => {
    const entries = [mail('Hello', '2026-11-01T10:00:00Z'), mail('Re: lunch', '2026-11-21T10:00:00Z'), mail('Offsite in May', '2026-11-23T10:00:00Z'), event('Offsite planning', '2026-11-22T09:00:00Z'), task('Call the bank', '2026-11-30')]
    expect(titles(ranked(entries, 'offsite', 'best', NOW, isOwn))).toEqual(['Offsite in May', 'Offsite planning', 'Call the bank', 'Re: lunch', 'Hello'])
  })

  it('puts the newest first of the conversations with someone, whoever wrote last, and a starred one over them', () => {
    const LANDLORD = 'rent@northwind.example'
    const entries = [
      conversation('Heating', [message('2026-01-05T10:00:00Z', LANDLORD, ME)]),
      conversation('Notice', [message('2026-10-26T10:00:00Z', LANDLORD, ME), message('2026-11-23T10:00:00Z', ME, LANDLORD)]),
      conversation('Rent', [message('2026-11-10T10:00:00Z', ME, LANDLORD, true)]),
      conversation('Feedback for Northwind', [message('2025-03-01T10:00:00Z', LANDLORD, ME)]),
    ]
    expect(titles(ranked(entries, 'northwind', 'best', NOW, isOwn))).toEqual(['Rent', 'Notice', 'Heating', 'Feedback for Northwind'])
  })

  it('puts the conversations with the largest attachments first', () => {
    const withFiles = (date: string, ...sizes: number[]) => ({ ...message(date, 'someone@example.com', ME), files: sizes.map((size, i) => ({ name: `${i}.pdf`, size, type: 'application/pdf' })) })
    const entries = [
      event('Offsite', '2026-11-22T09:00:00Z'),
      conversation('One file', [withFiles('2026-11-20T10:00:00Z', 5_000)]),
      conversation('Two messages', [withFiles('2026-01-01T10:00:00Z', 3_000), withFiles('2026-01-02T10:00:00Z', 1_000, 2_000)]),
    ]
    expect(titles(ranked(entries, 'has:attachment', 'largest', NOW, isOwn))).toEqual(['Two messages', 'One file', 'Offsite'])
  })

  it('puts those who only wrote to you after the people you wrote to', () => {
    const entries = [person('Tap News', '2026-11-23T10:00:00Z', 0), event('Tap dance', '2026-11-22T09:00:00Z'), person('Tap Friend', '2026-11-01T10:00:00Z', 2), person('Tap Saved', '2026-10-01T10:00:00Z', 0, true)]
    expect(titles(ranked(entries, 'tap', 'best', NOW, isOwn)).at(-1)).toBe('Tap News')
  })

  it('puts someone whose name matches the whole word over someone you wrote to whose name only starts with it', () => {
    const entries = [person('Brandtner', '2026-03-11T10:00:00Z', 4), mail('Your viewing request', '2026-11-23T10:00:00Z'), person('Brandt', '2026-11-24T09:00:00Z', 0)]
    expect(titles(ranked(entries, 'brandt', 'best', NOW, isOwn))).toEqual(['Brandt', 'Brandtner', 'Your viewing request'])
  })

  it('puts the person searched for first', () => {
    const entries = [mail('Newer', '2026-11-23T10:00:00Z'), person('anna', '2026-11-20T10:00:00Z', 3), mail('Older', '2026-11-01T10:00:00Z')]
    expect(titles(ranked(entries, 'with:other@example.com OR with:Anna@example.com', 'best', NOW, isOwn))[0]).toBe('anna')
    expect(titles(ranked(entries, 'with:anna@example.com', 'oldest', NOW, isOwn))[0]).toBe('anna')
  })
})
