import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { flightsOf } from './flights.js'

/*
 * Real travel mail, one of each layout airlines, agencies and travel desks send, with what it books as flightsOf reads it
 * (test/flights/<name>.json). Each is a real mail with its people, addresses, codes, numbers, links and flights swapped
 * for others, the same airline's, and its HTML cut down to what the parser reads; its days, times and layout are as they
 * came. Those that must read as no flight are mail about flights that books none: notices, a cancellation, a list of
 * flights to choose from, trains. A few are what the parser misses yet, which a change that reads them updates:
 * opodo-booked (more times than flights), booking-details-two-on-a-line ("QR124, QR 306"), klm-check-in-open (no airports)
 * and the second and third flights of cathay-confirmed-de ("Tokio", German for Tokyo).
 */

const dir = new URL('../../test/flights/', import.meta.url)
const mails = readdirSync(dir)
  .filter((file) => file.endsWith('.json'))
  .map((file) => file.slice(0, -'.json'.length))

describe('flightsOf, on real mail', () => {
  it.each(mails)('%s', (name) => {
    const { sent, flights } = JSON.parse(readFileSync(new URL(`${name}.json`, dir), 'utf8'))
    expect(flightsOf({ html: readFileSync(new URL(`${name}.html`, dir), 'utf8'), date: sent })).toEqual(flights)
  })
})
