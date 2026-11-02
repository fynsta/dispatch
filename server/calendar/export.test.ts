import { describe, expect, it } from 'vitest'
import { calendarOf } from './ical.ts'
import { icsOf } from './export.ts'

const zone = ['BEGIN:VTIMEZONE', 'TZID:Europe/Berlin', 'BEGIN:STANDARD', 'DTSTART:19701025T030000', 'TZOFFSETFROM:+0200', 'TZOFFSETTO:+0100', 'END:STANDARD', 'END:VTIMEZONE']
const resource = (uid: string, summary: string, withZone = true) =>
  ['BEGIN:VCALENDAR', 'VERSION:2.0', ...(withZone ? zone : []), 'BEGIN:VEVENT', `UID:${uid}`, 'DTSTART;TZID=Europe/Berlin:20261103T100000', `SUMMARY:${summary}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n')

describe('a calendar as one .ics file', () => {
  it('holds every event of its resources, with the time zone they share once', () => {
    const ics = icsOf([resource('a', 'Standup'), resource('b', 'Lunch'), resource('c', 'Review', false)])
    expect(ics.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:')).toBe(true)
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true)
    const read = calendarOf(ics)!
    expect(read.zones).toHaveLength(1)
    expect(read.events.map((e) => e.lines.find((l) => l.name === 'SUMMARY')?.value)).toEqual(['Standup', 'Lunch', 'Review'])
    expect(ics.match(/BEGIN:VCALENDAR/g)).toHaveLength(1)
  })

  it('keeps tasks as well as events, and takes nothing from a text that is no calendar', () => {
    const todo = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VTODO', 'UID:t', 'SUMMARY:Pay rent', 'END:VTODO', 'END:VCALENDAR'].join('\r\n')
    const read = calendarOf(icsOf([todo, 'not a calendar']))!
    expect(read.todos).toHaveLength(1)
    expect(read.events).toHaveLength(0)
  })
})
