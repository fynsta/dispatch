import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { cancelledStaysIn, hotelsOf } from './hotels.ts'

/*
 * Real hotel mail, one of each layout booking sites and hotels send, with the stays it books as hotelsOf reads them
 * (test/hotels/<name>.json), and those it cancels as cancelledStaysIn does (`cancelled`, none where it leaves it out).
 * Each is a real mail with its people, addresses, codes, numbers and links swapped for others, and its HTML cut down to
 * what the parser reads, markup kept; its layout is as it came. A new one swaps its hotel, days and times as well, as
 * booking-cancelled-2026 does. Those that must read as no stay book none: a check-in done, a message's notice, and
 * cancellations, which call off a stay. So must the flights' mail (test/flights/).
 */

const dir = new URL('../../test/hotels/', import.meta.url)
const mails = readdirSync(dir)
  .filter((file) => file.endsWith('.json'))
  .map((file) => file.slice(0, -'.json'.length))

describe('hotelsOf, on real mail', () => {
  it.each(mails)('%s', (name) => {
    const { subject, sent, hotels, cancelled = [] } = JSON.parse(readFileSync(new URL(`${name}.json`, dir), 'utf8'))
    const html = readFileSync(new URL(`${name}.html`, dir), 'utf8')
    expect(hotelsOf({ html, subject, date: sent })).toEqual(hotels)
    expect(cancelledStaysIn({ html, subject, date: sent })).toEqual(cancelled)
  })

  const flights = new URL('../../test/flights/', import.meta.url)
  it.each(readdirSync(flights).filter((file) => file.endsWith('.html')))('%s books no stay', (file) => {
    const { subject, sent } = JSON.parse(readFileSync(new URL(file.replace(/\.html$/, '.json'), flights), 'utf8'))
    expect(hotelsOf({ html: readFileSync(new URL(file, flights), 'utf8'), subject, date: sent })).toEqual([])
  })
})
