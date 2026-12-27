import { describe, expect, it } from 'vitest'
import { markdownToHtml } from '../mail/markdown.ts'
import { notesToMarkdown } from '../text/htmlToMarkdown.ts'
import { batchMinutes, batchStart, batchTitle, checklist, firstFree, hoursFrom, hoursUntil, isAppointment, isDone, joinsBatch, marked, streak, unmarked, withLines } from './plan.ts'

const at = (hour, minute = 0) => Date.UTC(2026, 11, 14, hour, minute)
const MINUTE = 60_000

describe('what joins the day’s batch', () => {
  it('is up to five minutes long and does not repeat', () => {
    expect([{ minutes: 5 }, { minutes: 6 }, { minutes: 2, repeat: 'FREQ=DAILY' }, { minutes: 2, repeat: null }].map(joinsBatch)).toEqual([true, false, false, true])
  })
})

describe('the hours to-dos may move to', () => {
  it('keep their end when the start picked lies before it', () => {
    expect(hoursFrom('09:30', ['08:00', '22:00'])).toEqual(['09:30', '22:00'])
    expect(hoursUntil('20:30', ['08:00', '22:00'])).toEqual(['08:00', '20:30'])
  })

  it('go on to the end of the day when the start picked lies at or after their end', () => {
    expect(hoursFrom('22:00', ['08:00', '22:00'])).toEqual(['22:00', '23:45'])
    expect(hoursFrom('22:30', ['08:00', '22:00'])).toEqual(['22:30', '23:45'])
  })

  it('begin with the day when the end picked lies at or before their start', () => {
    expect(hoursUntil('08:00', ['08:00', '22:00'])).toEqual(['00:00', '08:00'])
    expect(hoursUntil('07:00', ['08:00', '22:00'])).toEqual(['00:00', '07:00'])
  })

  it('always leave some time, whatever is picked', () => {
    expect(hoursFrom('23:45', ['08:00', '22:00'])).toEqual(['23:30', '23:45'])
    expect(hoursFrom('23:50', ['08:00', '22:00'])).toEqual(['23:30', '23:45'])
    expect(hoursUntil('00:00', ['08:00', '22:00'])).toEqual(['00:00', '00:15'])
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
