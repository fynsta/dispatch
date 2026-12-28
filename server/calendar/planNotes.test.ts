import { describe, expect, it } from 'vitest'
import { formattedHtml } from '../mail/markdown.ts'
import { calendarOf } from './ical.ts'
import { notesOf, travellingEvent, travellingIn } from './planNotes.ts'
import { escapeText } from '../text/contentlines.ts'

const travelling = { version: 1, fields: { plan: 'f3b1c0de-1234-4abc-9def-0123456789ab', changed: '2026-12-27T10:00:00.000Z', batches: '09:00,13:30' } }
const notes = notesOf(travelling)
const eventsWith = (description, ...lines) =>
  calendarOf(['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:one', 'DTSTART;VALUE=DATE:20271222', `DESCRIPTION:${escapeText(description)}`, ...lines, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n')).events

describe('the plan’s settings in an event’s notes', () => {
  it('read as they were written', () => {
    expect(travellingIn(notes)).toEqual(travelling)
  })

  it('go to Google and Outlook as plain text', () => {
    expect(formattedHtml(notes)).toBe(null)
  })

  it('read from the HTML Google and Outlook keep', () => {
    for (const html of [`<span>${notes}</span><br>`, `<html><head><meta charset="utf-8"></head><body><div class="PlainText">${notes}</div>\r\n</body></html>`, `<p>${notes.replaceAll(' ', '&nbsp;')}</p>`])
      expect(travellingEvent(eventsWith(html))).toEqual(travelling)
  })

  it('keep what a newer app added', () => {
    const newer = { version: 2, fields: { ...travelling.fields, hours: '08:00-22:00' } }
    expect(travellingIn(notesOf(newer))).toEqual(newer)
  })

  it('are none among other words, or without their plan or time', () => {
    for (const written of [`${notes} and mine`, `Mine: ${notes}`, `${notes}\n\nMine`, 'dispatch-plan-settings v1', 'dispatch-plan-settings v1 plan=a changed=soon', 'dispatch-plan-settings v1 changed=2026-12-27T10:00:00.000Z'])
      expect(travellingIn(written)).toBe(null)
  })

  it('are none in an event that repeats or has guests', () => {
    expect(travellingEvent(eventsWith(notes, 'RRULE:FREQ=DAILY'))).toBe(null)
    expect(travellingEvent(eventsWith(notes, 'ATTENDEE:mailto:anna@example.com'))).toBe(null)
  })
})
