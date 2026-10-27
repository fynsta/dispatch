import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { hotelsOf } from './hotels.js'

/*
 * Real hotel mail, one of each layout booking sites and hotels send, with the stays it books as hotelsOf reads them
 * (test/hotels/<name>.json). Each is a real mail with its people, addresses, codes, numbers and links swapped for others,
 * and its HTML cut down to what the parser reads, markup kept; its hotel, days, times and layout are as they came. Those
 * that must read as no stay book none: a cancellation from Booking.com and from Airbnb, a check-in done, a message's
 * notice. So must the flights' mail (test/flights/).
 */

const dir = new URL('../../test/hotels/', import.meta.url)
const mails = readdirSync(dir)
  .filter((file) => file.endsWith('.json'))
  .map((file) => file.slice(0, -'.json'.length))

describe('hotelsOf, on real mail', () => {
  it.each(mails)('%s', (name) => {
    const { subject, sent, hotels } = JSON.parse(readFileSync(new URL(`${name}.json`, dir), 'utf8'))
    expect(hotelsOf({ html: readFileSync(new URL(`${name}.html`, dir), 'utf8'), subject, date: sent })).toEqual(hotels)
  })

  const flights = new URL('../../test/flights/', import.meta.url)
  it.each(readdirSync(flights).filter((file) => file.endsWith('.html')))('%s books no stay', (file) => {
    const { subject, sent } = JSON.parse(readFileSync(new URL(file.replace(/\.html$/, '.json'), flights), 'utf8'))
    expect(hotelsOf({ html: readFileSync(new URL(file, flights), 'utf8'), subject, date: sent })).toEqual([])
  })
})
