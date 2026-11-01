import { describe, expect, it } from 'vitest'
import { mapsLink } from './maps.ts'

describe('mapsLink', () => {
  it('opens Maps on a Mac, with the place as written', () => {
    expect(mapsLink(' Café Rosa, Hauptstraße 5, Mainz ', 'darwin')).toBe('maps://?q=Caf%C3%A9%20Rosa%2C%20Hauptstra%C3%9Fe%205%2C%20Mainz')
  })

  it('opens Google Maps elsewhere', () => {
    for (const platform of ['win32', 'linux']) expect(mapsLink('Café Rosa & Co', platform)).toBe('https://www.google.com/maps/search/?api=1&query=Caf%C3%A9%20Rosa%20%26%20Co')
  })
})
