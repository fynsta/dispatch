import { describe, expect, it } from 'vitest'
import { markdownToHtml } from '../mail/markdown.ts'
import { notesToMarkdown } from '../text/htmlToMarkdown.ts'
import { batchMinutes, batchStart, batchTitle, checklist, firstFree, isAppointment, isDone, joinsBatch, marked, streak, unmarked, whatLineMakes, withLines } from './plan.ts'
import { parseEvent } from '../text/typedTimes.ts'

const at = (hour, minute = 0) => Date.UTC(2026, 11, 14, hour, minute)
const MINUTE = 60_000

describe('what joins the day’s batch', () => {
  it('is up to five minutes long and does not repeat', () => {
    expect([{ minutes: 5 }, { minutes: 6 }, { minutes: 2, repeat: 'FREQ=DAILY' }, { minutes: 2, repeat: null }].map(joinsBatch)).toEqual([true, false, false, true])
  })
})

describe('what a line makes', () => {
  const now = new Date(2026, 11, 14, 10, 15)
  const on = (days, hour = 0, minute = 0) => new Date(2026, 11, 14 + days, hour, minute)
  const conventions = { language: 'en', morning: 8, weekStart: 1, monthFirst: false }
  const made = (text, where = {}) => whatLineMakes(parseEvent(text, conventions, now), { plan: 'plan', other: 'home', flipped: false, ...where }, now)

  it('joins the quick tasks of its day when it is short and names no time', () => {
    expect(made('Call grandma tomorrow')).toEqual({ todo: true, calendar: 'plan', placed: { day: on(1), from: null, minutes: 5, repeat: null, joinsBatch: true }, needs: null })
    expect(made('Vitamin D 2m').placed).toEqual({ day: now, from: null, minutes: 2, repeat: null, joinsBatch: true })
  })

  it('takes a free time when it is longer or repeats', () => {
    expect(made('Study 2h tomorrow').placed).toEqual({ day: on(1), from: null, minutes: 120, repeat: null, joinsBatch: false })
    expect(made('Stretch every day')).toEqual({ todo: true, calendar: 'plan', placed: { day: now, from: null, minutes: 5, repeat: 'FREQ=DAILY', joinsBatch: false }, needs: null })
  })

  it('looks for the time of one that repeats from the part of the day it names', () => {
    expect(made('Vitamin D every 3 days morning').placed).toMatchObject({ day: now, from: on(1, 8), repeat: 'FREQ=DAILY;INTERVAL=3' })
  })

  it('is a to-do made as typed', () => {
    const asTyped = { todo: true, calendar: 'plan', placed: null, needs: null }
    expect(made('Study tomorrow 9:00')).toEqual(asTyped)
    expect(made('Dinner with Anna tomorrow evening')).toEqual(asTyped)
    expect(made('Hike 13h tomorrow')).toEqual(asTyped)
    expect(made('Yoga every week tomorrow morning at Studio Nord', { flipped: true })).toEqual(asTyped)
  })

  it('is an event in the other calendar when it repeats at a time or names a place', () => {
    const event = { todo: false, calendar: 'home', placed: null, needs: null }
    expect(made('Football every tue 18:00')).toEqual(event)
    expect(made('Lunch tomorrow 12:30 at Café Rosa')).toEqual(event)
    expect(made('Lunch tomorrow 12:30 at Café Rosa', { other: undefined })).toEqual({ ...event, calendar: 'plan' })
  })

  it('turns into the other kind when flipped', () => {
    expect(made('Call grandma tomorrow', { flipped: true })).toEqual({ todo: false, calendar: 'home', placed: null, needs: null })
    expect(made('Football every tue 18:00', { flipped: true })).toEqual({ todo: true, calendar: 'plan', placed: null, needs: null })
  })

  it('is always an event without a plan calendar', () => {
    expect(made('Call grandma tomorrow', { plan: undefined })).toEqual({ todo: false, calendar: 'home', placed: null, needs: null })
    expect(made('Football every tue 18:00', { plan: undefined, flipped: true })).toEqual({ todo: false, calendar: 'home', placed: null, needs: null })
  })

  it('needs a name first, then a time where it is an event', () => {
    const needs = (text, where = {}) => made(text, where).needs
    expect(needs('')).toBe('name')
    expect(needs('tomorrow 9:00')).toBe('name')
    expect(needs('Call grandma', { flipped: true })).toBe('time')
    expect(needs('Yoga at Studio Nord')).toBe('time')
    expect(needs('Call grandma')).toBeNull()
  })
})

describe('a streak', () => {
  const days = (ticks, today) => [...ticks].map((tick, at) => ({ summary: tick === '✓' ? '✓ Stretch' : 'Stretch', over: !(today && at === ticks.length - 1) }))

  it('counts the days ticked in a row up to the last one', () => {
    expect(streak(days('·✓✓✓'))).toBe(3)
    expect(streak(days('✓✓·✓'))).toBe(1)
    expect(streak(days('✓✓✓'))).toBe(3)
    expect(streak(days(''))).toBe(0)
  })

  it('ends with a day missed', () => {
    expect(streak(days('✓✓·'))).toBe(0)
  })

  it('lasts through a day not over yet, and counts it once ticked', () => {
    expect(streak(days('✓✓·', true))).toBe(2)
    expect(streak(days('✓✓✓', true))).toBe(3)
  })
})

describe('where a new batch goes', () => {
  const slots = [at(9), at(13, 30)]
  const midnight = at(24)

  it('is the first batch time still ahead', () => {
    expect(batchStart(slots, at(7), midnight)).toBe(at(9))
    expect(batchStart(slots, at(9, 1), midnight)).toBe(at(13, 30))
  })

  it('is the next quarter hour once the day’s batch times have passed', () => {
    expect(batchStart(slots, at(16, 4), midnight)).toBe(at(16, 15))
  })

  it('is the first batch time on a day already over', () => {
    expect(batchStart(slots, at(30), midnight)).toBe(at(9))
  })
})

describe('where a to-do with a length goes', () => {
  const busy = [
    { start: at(9), end: at(10) },
    { start: at(10, 30), end: at(11) },
  ]

  it('is the first time that long that nothing else takes', () => {
    expect(firstFree(busy, at(9), at(22), 30 * MINUTE)).toBe(at(10))
    expect(firstFree(busy, at(9), at(22), 60 * MINUTE)).toBe(at(11))
  })

  it('is where the search began when the day has no room', () => {
    expect(firstFree([{ start: at(9), end: at(22) }], at(9), at(22), 60 * MINUTE)).toBe(at(9))
  })
})

describe('what a typed line makes', () => {
  it('is an appointment when it repeats at a time of day or names a place', () => {
    expect(isAppointment({ repeat: 'FREQ=WEEKLY', timed: true, location: '' })).toBe(true)
    expect(isAppointment({ repeat: null, timed: true, location: 'Café Rosa' })).toBe(true)
  })

  it('is a to-do otherwise', () => {
    expect(isAppointment({ repeat: null, timed: true, location: '' })).toBe(false)
    expect(isAppointment({ repeat: 'FREQ=DAILY;INTERVAL=3', timed: false, location: '' })).toBe(false)
  })
})

describe('a batch’s checklist', () => {
  const notes = '- ☐ Call grandma\n- ☑ Vitamin D · 2m\n- ☐ Pay rent · 3m'
  const lines = [
    { title: 'Call grandma', minutes: 5, done: false },
    { title: 'Vitamin D', minutes: 2, done: true },
    { title: 'Pay rent', minutes: 3, done: false },
  ]

  it('is read from the list in the notes, five minutes a line unless it says', () => {
    expect(checklist(notes)).toEqual({ lines, rest: '' })
  })

  it('is written back as it was read', () => {
    expect(withLines(lines, '')).toBe(notes)
  })

  it('keeps what else the notes say below it', () => {
    const { lines: read, rest } = checklist(`${notes}\n\nBring the folder.`)
    expect(read).toEqual(lines)
    expect(rest).toBe('Bring the folder.')
    expect(withLines(read, rest)).toBe(`${notes}\n\nBring the folder.`)
  })

  it('keeps a line’s minutes within what a to-do may take', () => {
    expect(checklist('- ☐ Nap · 99999m').lines).toEqual([{ title: 'Nap', minutes: 720, done: false }])
    expect(checklist('- ☐ Blink · 0m').lines).toEqual([{ title: 'Blink', minutes: 1, done: false }])
  })

  it('reads a dot that gives no minutes as part of the title', () => {
    expect(checklist('- ☐ Rent · water').lines).toEqual([{ title: 'Rent · water', minutes: 5, done: false }])
    expect(checklist('- ☐ Rent·2m').lines).toEqual([{ title: 'Rent·2m', minutes: 5, done: false }])
  })

  it('takes no line longer than a title may be', () => {
    expect(checklist(`- ☐ ${'a'.repeat(600)}`).lines).toEqual([])
  })

  it('reads a long run of spaces at once', () => {
    const spaced = `- ☐ a${' '.repeat(400)}b`
    const began = performance.now()
    for (let i = 0; i < 200; i++) checklist(spaced)
    expect(performance.now() - began).toBeLessThan(200)
    expect(checklist(spaced).lines).toHaveLength(1)
  })

  it('finds none in notes that are no checklist', () => {
    expect(checklist('- milk\n- eggs').lines).toEqual([])
    expect(checklist('').lines).toEqual([])
  })

  it('comes back the same from the HTML Google and Outlook keep notes in', () => {
    expect(checklist(notesToMarkdown(markdownToHtml(notes))).lines).toEqual(lines)
  })

  it('takes as long as its open lines, in steps of five minutes', () => {
    expect(batchMinutes(lines)).toBe(10)
    expect(batchMinutes([{ title: 'One', minutes: 1, done: false }])).toBe(5)
    expect(batchMinutes(lines.map((line) => ({ ...line, done: true })))).toBe(5)
  })

  it('is titled with how many lines are open, and ticked once none is', () => {
    expect(batchTitle('Quick tasks', lines)).toBe('Quick tasks · 2')
    expect(batchTitle('Quick tasks · 7', lines)).toBe('Quick tasks · 2')
    expect(batchTitle('Quick tasks · 2', lines.map((line) => ({ ...line, done: true })))).toBe('✓ Quick tasks')
    expect(batchTitle('✓ Quick tasks', lines)).toBe('Quick tasks · 2')
  })
})

describe('the done mark', () => {
  it('is a tick at the start of the title', () => {
    expect(isDone('✓ Study signals')).toBe(true)
    expect(isDone('Study signals')).toBe(false)
    expect(isDone('Check ✓ marks')).toBe(false)
  })

  it('goes on and comes off without touching the rest of the title', () => {
    expect(marked('Study signals', true)).toBe('✓ Study signals')
    expect(marked('✓ Study signals', true)).toBe('✓ Study signals')
    expect(marked('✓ Study signals', false)).toBe('Study signals')
    expect(marked('✓Study signals', false)).toBe('Study signals')
  })

  it('is left out of the title shown', () => {
    expect(unmarked('✓ Study signals')).toBe('Study signals')
    expect(unmarked('Study signals')).toBe('Study signals')
  })
})
