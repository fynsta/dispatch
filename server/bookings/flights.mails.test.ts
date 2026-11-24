import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { cancelledFlightsIn, flightsOf } from './flights.ts'

const dir = new URL('../../test/flights/', import.meta.url)
const mails = readdirSync(dir)
  .filter((file) => file.endsWith('.json'))
  .map((file) => file.slice(0, -'.json'.length))

describe('flightsOf, on real mail', () => {
  it.each(mails)('%s', (name) => {
    const { subject, sent, sender, flights, cancelled = [] } = JSON.parse(readFileSync(new URL(`${name}.json`, dir), 'utf8'))
    const html = readFileSync(new URL(`${name}.html`, dir), 'utf8')
    expect(flightsOf({ html, subject, sender, date: sent })).toEqual(flights)
    expect(cancelledFlightsIn({ html, subject, sender, date: sent })).toEqual(cancelled)
  })
})
