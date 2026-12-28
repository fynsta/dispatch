import { readFileSync } from 'node:fs'
import { createContext, runInContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { BUNDLE } from '../tools/ios-line.mjs'

const context = createContext({})
runInContext('delete globalThis.Intl', context)
runInContext(readFileSync(BUNDLE, 'utf8'), context)

const at = (days, hour = 0, minute = 0) => new Date(2026, 11, 14 + days, hour, minute).toISOString()

function read(language, text, now = `new Date('${at(0, 10, 15)}')`) {
  const asked = { text, by: { language, morning: 8, weekStart: 1, monthFirst: false }, where: { plan: 'plan', other: 'home', flipped: false } }
  return JSON.parse(runInContext(`{ const { text, by, where } = ${JSON.stringify(asked)}; JSON.stringify(dispatchLine.readLine(text, by, where, ${now})) }`, context))
}

const ROWS = [
  ['joins the quick tasks', 'Call grandma tomorrow', 'Oma anrufen morgen', { todo: true, calendar: 'plan', placed: { day: at(1), minutes: 5, joinsBatch: true } }],
  ['takes a free time', 'Study 2h tomorrow', 'Lernen 2h morgen', { todo: true, calendar: 'plan', placed: { day: at(1), minutes: 120, joinsBatch: false } }],
  ['takes a free time when it repeats', 'Stretch every day', 'Dehnen jeden Tag', { todo: true, calendar: 'plan', placed: { repeat: 'FREQ=DAILY', from: null, joinsBatch: false } }],
  ['is a to-do at a time', 'Study tomorrow 9:00', 'Lernen morgen 9:00', { todo: true, calendar: 'plan', placed: null, start: at(1, 9), end: at(1, 10) }],
  ['is an appointment when it repeats at a time', 'Football every tue 18:00', 'Fußball jeden Dienstag 18:00', { todo: false, calendar: 'home', placed: null, start: at(1, 18), repeat: 'FREQ=WEEKLY' }],
  ['is an appointment at a place', 'Lunch 12:30 at Café Rosa', 'Mittagessen 12:30 bei Café Rosa', { todo: false, calendar: 'home', placed: null, start: at(0, 12, 30), location: 'Café Rosa' }],
] as const

describe('the bundled line, without a window or Node', () => {
  it.each(ROWS)('%s', (_, english, german, made) => {
    expect(read('en', english)).toMatchObject(made)
    expect(read('de', german)).toMatchObject(made)
  })

  it('knows the names of weekdays and months by itself', () => {
    expect(read('en', 'Study tue 18:00')).toMatchObject({ summary: 'Study', start: at(1, 18) })
    expect(read('en', 'Study Dec 24 18:00')).toMatchObject({ summary: 'Study', start: at(10, 18) })
    expect(read('de', 'Lernen Di. 18:00')).toMatchObject({ summary: 'Lernen', start: at(1, 18) })
    for (const march of ['5. Mär', '5. März', '5. Mrz']) expect(read('de', `Lernen ${march} 18:00`)).toMatchObject({ summary: 'Lernen', start: new Date(2027, 2, 5, 18).toISOString() })
  })

  it('reads English where it does not know the language', () => {
    expect(read('fr', 'Study tomorrow 9:00')).toEqual(read('en', 'Study tomorrow 9:00'))
    expect(read('de-AT', 'Lernen morgen 9:00')).toEqual(read('de', 'Lernen morgen 9:00'))
  })

  it('takes no time given as now', () => {
    for (const now of ['null', 'undefined']) expect(Math.abs(Date.parse(read('en', 'Call grandma', now).placed.day) - Date.now())).toBeLessThan(60_000)
  })
})
