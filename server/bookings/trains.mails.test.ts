import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { flightsOf } from './flights.ts'
import { staysIn } from './hotels.ts'
import { journeysIn } from './trains.ts'

const read = (folder) => {
  const dir = new URL(`../../test/${folder}/`, import.meta.url)
  return readdirSync(dir)
    .filter((file) => file.endsWith('.json'))
    .map((file) => {
      const name = file.slice(0, -'.json'.length)
      return { name, html: readFileSync(new URL(`${name}.html`, dir), 'utf8'), ...JSON.parse(readFileSync(new URL(file, dir), 'utf8')) }
    })
}
const trains = read('trains')

describe('journeysIn, on train mail', () => {
  it.each(trains.map((m) => [m.name, m]))('%s', (_, { html, subject, sent, trains, cancelled = [] }) => {
    const journeys = journeysIn({ html, subject, date: sent })
    expect([journeys.booked, journeys.cancelled]).toEqual([trains, cancelled])
  })

  it.each([...read('flights'), ...read('hotels')].map((m) => [m.name, m]))('%s books no train', (_, { html, subject, sent }) => {
    expect(journeysIn({ html, subject, date: sent }).booked).toEqual([])
  })

  it.each(trains.map((m) => [m.name, m]))('%s books no flight or stay', (_, { html, subject, sent }) => {
    expect(flightsOf({ html, date: sent })).toEqual([])
    expect(staysIn({ html, subject, date: sent }).booked).toEqual([])
  })
})
