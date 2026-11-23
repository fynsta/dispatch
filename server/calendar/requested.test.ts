import { describe, expect, it } from 'vitest'
import { draftOf, ruleOf } from './requested.ts'

describe('drafts', () => {
  it('takes what a draft has', () => {
    expect(draftOf({ summary: 'Lunch', start: '2026-10-23T12:30:00+02:00', end: '2026-10-23T13:30:00+02:00', timeZone: 'Europe/Berlin', guests: [{ address: ' Anna@Example.com ' }, { address: 'nobody' }], reminders: [10], extra: 1 })).toEqual({
      summary: 'Lunch',
      allDay: false,
      start: '2026-10-23T10:30:00.000Z',
      end: '2026-10-23T11:30:00.000Z',
      timeZone: 'Europe/Berlin',
      guests: [{ name: '', address: 'anna@example.com' }],
      reminders: [10],
    })
    expect(draftOf({ start: '2026-11-03', end: '2026-11-04', allDay: true, reminders: [] })).toEqual({ allDay: true, start: '2026-11-03', end: '2026-11-04', reminders: [] })
    expect(draftOf({ start: '2026-11-11T22:55:00Z', end: '2026-11-12T06:50:00Z', timeZone: 'Asia/Qatar', endTimeZone: 'Asia/Hong_Kong' }).endTimeZone).toBe('Asia/Hong_Kong')
    expect(draftOf({ start: '2026-11-11T22:55:00Z', endTimeZone: 'Mars/Olympus' }).endTimeZone).toBeUndefined()
    expect(draftOf({ start: '2026-11-03', allDay: true, endTimeZone: 'Asia/Hong_Kong' }).endTimeZone).toBeUndefined()
    // Five at most, each once, from a day after it starts to four weeks before.
    expect(draftOf({ reminders: [10, 10, 5, 'x', -2000, 50000, 0, 60, 1440, -540, 30] }).reminders).toEqual([-540, 0, 5, 10, 30])
    // Files linked to on the web alone.
    expect(draftOf({ files: [{ name: ' Agenda.pdf ', url: 'https://drive.google.com/file/d/a/view', type: 'application/pdf' }, { name: 'x', url: 'javascript:alert(1)' }, { url: 'https://1drv.ms/x', type: 'bad type' }] }).files).toEqual([
      { name: 'Agenda.pdf', url: 'https://drive.google.com/file/d/a/view', type: 'application/pdf' },
      { name: '', url: 'https://1drv.ms/x', type: null },
    ])
    expect(() => draftOf({ start: 'soon' })).toThrow('That is not a time')
    expect(() => draftOf({ start: '2026-02-30', allDay: true })).toThrow('That is not a time')
    expect(() => draftOf({ start: '2026-11-03T10:00:00Z', end: '2026-11-03T09:00:00Z' })).toThrow('cannot end before')
  })

  it('reads a rule from a draft, and refuses what is not one', () => {
    expect(draftOf({ repeat: 'rrule:count=10;freq=weekly;byday=MO,WE' })).toEqual({ repeat: 'FREQ=WEEKLY;BYDAY=MO,WE;COUNT=10' })
    expect(draftOf({ repeat: null })).toEqual({ repeat: null })
    expect(ruleOf('')).toBeNull()
    for (const bad of ['FREQ=HOURLY', 'FREQ=DAILY;COUNT=2;UNTIL=20261231', 'FREQ=DAILY;X-NAME=1', 'FREQ=DAILY;INTERVAL=0', 'FREQ=DAILY;UNTIL=soon', 'FREQ=DAILY\r\nSUMMARY:x']) {
      expect(() => ruleOf(bad)).toThrow('That is not a way to repeat.')
    }
  })
})
