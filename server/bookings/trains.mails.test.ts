import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { flightsOf } from './flights.ts'
import { hotelsOf } from './hotels.ts'
import { cancelledTrainsIn, trainsOf } from './trains.ts'

/*
 * Train mail as Deutsche Bahn, ÖBB, SBB, Trenitalia, Trainline and Trip.com lay it out, with the journeys trainsOf reads
 * from it (test/trains/<name>.json), and those it cancels as cancelledTrainsIn does (`cancelled`, none where it leaves
 * it out): their tables, labels and markup as they send them, with made-up people, numbers and trips. A cancellation
 * books none. Nor do the flights' and hotels' mail, and train mail books no flight or stay.
 */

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

describe('trainsOf, on train mail', () => {
  it.each(trains.map((m) => [m.name, m]))('%s', (_, { html, subject, sent, trains, cancelled = [] }) => {
    expect(trainsOf({ html, subject, date: sent })).toEqual(trains)
    expect(cancelledTrainsIn({ html, subject, date: sent })).toEqual(cancelled)
  })

  it.each([...read('flights'), ...read('hotels')].map((m) => [m.name, m]))('%s books no train', (_, { html, subject, sent }) => {
    expect(trainsOf({ html, subject, date: sent })).toEqual([])
  })

  it.each(trains.map((m) => [m.name, m]))('%s books no flight or stay', (_, { html, subject, sent }) => {
    expect(flightsOf({ html, date: sent })).toEqual([])
    expect(hotelsOf({ html, subject, date: sent })).toEqual([])
  })
})
