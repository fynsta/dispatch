import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { airportNamed } from './itineraries.ts'
import { flightsOf } from './flights.ts'

// Electron's ICU names the region HK "Hong Kong", where Node's says "Hong Kong SAR China"; the app reads mail in Electron.
const regionName = Intl.DisplayNames.prototype.of
vi.spyOn(Intl.DisplayNames.prototype, 'of').mockImplementation(function (this: Intl.DisplayNames, code: string) {
  return code === 'HK' ? 'Hong Kong' : regionName.call(this, code)
})

describe('airportNamed', () => {
  it('takes an airport named after its country, which a country alone is not', () => {
    expect(airportNamed('Hong Kong International Airport')).toBe('HKG')
    expect(airportNamed('Singapore')).toBeNull()
  })
})

describe('flightsOf, as the app reads it', () => {
  it('reads HK Express’s only flight from its own card, not from the airports its payment table seems to name', () => {
    const dir = new URL('../../test/flights/', import.meta.url)
    const { subject, sent, sender, flights } = JSON.parse(readFileSync(new URL('hkexpress-booked.json', dir), 'utf8'))
    const html = readFileSync(new URL('hkexpress-booked.html', dir), 'utf8')
    expect(flightsOf({ html, subject, sender, date: sent })).toEqual(flights)
  })
})
