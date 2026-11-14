import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { busesIn } from './buses.ts'
import { trainsOf } from './trains.ts'

/*
 * Bus mail with the markup FlixBus sends, with made-up people, numbers and trips, and the journeys busesIn reads from it
 * (test/buses/<name>.json). Bus mail books no train, and train mail no bus.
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
const buses = read('buses')

describe('busesIn, on bus mail', () => {
  it.each(buses.map((m) => [m.name, m]))('%s', (_, { html, subject, sent, buses }) => {
    expect(busesIn({ html, subject, date: sent })).toEqual(buses)
  })

  it.each(buses.map((m) => [m.name, m]))('%s books no train', (_, { html, subject, sent }) => {
    expect(trainsOf({ html, subject, date: sent })).toEqual([])
  })

  it.each(read('trains').map((m) => [m.name, m]))('%s books no bus', (_, { html, subject, sent }) => {
    expect(busesIn({ html, subject, date: sent })).toEqual([])
  })
})
