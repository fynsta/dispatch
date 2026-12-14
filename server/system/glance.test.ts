import { describe, expect, it } from 'vitest'
import * as v from 'valibot'
import { glanceOf } from './glance.ts'
import { Notifications } from '../api/settings.ts'

const now = new Date(2026, 10, 24, 9)
const nothing = { invite: null, bounce: null, receipt: null, code: false as const, flights: [], hotels: [], others: {} }
const shown = v.parse(Notifications, {})
const hidden = { ...shown, preview: false }
const invite = { method: 'REQUEST', start: '2026-11-25', allDay: true, location: 'Room 4', cancelled: false, attendees: [] }

describe('glanceOf', () => {
  it('shows the start of the text on one line, unless hidden', () => {
    expect(glanceOf(shown, { snippet: '  Shall we\n\ntry   it? ' })).toEqual({ preview: 'Shall we try it?' })
    expect(glanceOf(shown, { snippet: 'word '.repeat(60) }).preview).toMatch(/^(word ){27}word…$/)
    expect(glanceOf(shown, {})).toEqual({ preview: '' })
    expect(glanceOf(hidden, { snippet: 'Secret' })).toEqual({ preview: '' })
  })

  it('says when and where an invitation is instead of its text', () => {
    const snippet = '-------- Invitation --------'
    expect(glanceOf(shown, { snippet }, { ...nothing, invite }, now).preview).toBe('Tomorrow · Room 4')
    expect(glanceOf(shown, {}, { ...nothing, invite: { ...invite, location: '', comment: 'Running late' } }, now).preview).toBe('Running late · Tomorrow')
    expect(glanceOf(hidden, {}, { ...nothing, invite }, now).preview).toBe('')
  })

  it('says where an invitation moves the meeting from', () => {
    const moved = { ...invite, was: { start: '2026-11-24', end: null, location: 'Room 3' } }
    expect(glanceOf(shown, {}, { ...nothing, invite: moved }, now).preview).toBe('Today → Tomorrow · Room 3 → Room 4')
    expect(glanceOf(shown, {}, { ...nothing, invite: { ...moved, was: { ...moved.was, location: 'Room 4' } } }, now).preview).toBe('Today → Tomorrow · Room 4')
    expect(glanceOf(shown, {}, { ...nothing, invite: { ...moved, was: { ...moved.was, start: moved.start } } }, now).preview).toBe('Tomorrow · Room 3 → Room 4')
  })

  it('says an invitation is cancelled', () => {
    expect(glanceOf(shown, {}, { ...nothing, invite: { ...invite, method: 'CANCEL', cancelled: true } }, now).preview).toBe('Canceled · Tomorrow · Room 4')
  })

  it('says what a guest answered and how many are coming', () => {
    const anna = { name: 'Anna', address: 'anna@example.com', status: 'accepted' }
    const reply = { ...invite, method: 'REPLY', attendees: [anna], guests: [anna, { name: 'Ben', address: 'ben@example.com', status: 'needs-action' }] }
    expect(glanceOf(shown, {}, { ...nothing, invite: reply }, now).preview).toBe('Anna said yes · 1 going · 1 not answered')
    expect(glanceOf(shown, {}, { ...nothing, invite: { ...reply, guests: undefined, comment: 'See you' } }, now).preview).toBe('Anna said yes · See you')
  })

  it('shows a code to copy, unless previews are hidden', () => {
    expect(glanceOf(shown, {}, { ...nothing, code: '482913' })).toEqual({ preview: '482913', code: '482913' })
    expect(glanceOf(hidden, {}, { ...nothing, code: '482913' })).toEqual({ preview: '' })
  })

  it('says whom mail could not be delivered to and why, with the message it was', () => {
    const bounce = { delayed: false, recipients: [{ address: 'anna@example.com', action: 'failed' as const, status: '5.2.2', reason: 'full' as const }], original: { messageId: '<m1@example.com>', subject: 'Plans', date: null, to: [], uid: null } }
    expect(glanceOf(shown, {}, { ...nothing, bounce })).toEqual({ preview: 'Not delivered to anna@example.com · The mailbox is full.', original: '<m1@example.com>' })
  })

  it('says who opened a message', () => {
    const receipt = { by: 'anna@example.com', disposition: 'displayed', original: { messageId: '<m1@example.com>', subject: 'Plans', date: null } }
    expect(glanceOf(shown, {}, { ...nothing, receipt })).toEqual({ preview: 'Opened by anna@example.com', original: '<m1@example.com>' })
  })

  it('says what mail books, and when it cancels it', () => {
    const flight = { airline: 'LH', number: '400', from: { code: 'FRA' }, to: { code: 'JFK' }, departs: '2026-11-27T10:05' }
    expect(glanceOf(shown, {}, { ...nothing, flights: [flight] }, now).preview).toMatch(/^LH 400 · Friday, 10:05( AM)? · FRA → JFK$/)
    expect(glanceOf(shown, {}, { ...nothing, flights: [{ ...flight, cancelled: true }] }, now).preview).toMatch(/^Canceled · LH 400 · Friday, 10:05( AM)? · FRA → JFK$/)
    const stay = { name: 'Hotel Adler', checkIn: '2026-11-26', checkOut: '2026-11-28' }
    expect(glanceOf(shown, {}, { ...nothing, hotels: [stay] }, now).preview).toBe('Hotel Adler · Thursday → Saturday')
    const table = { name: 'Trattoria', start: '2026-11-25T19:30' }
    expect(glanceOf(shown, {}, { ...nothing, others: { restaurants: [table] } }, now).preview).toMatch(/^Trattoria · Tomorrow, (19:30|7:30 PM)$/)
  })
})
