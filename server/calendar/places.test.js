import { describe, expect, it, vi } from 'vitest'
import { lineOf, places } from './places.js'

const feature = (properties) => ({ properties })
const answer = (features, ok = true) => vi.fn(async () => ({ ok, status: ok ? 200 : 503, json: async () => ({ features }) }))

describe('places', () => {
  it('writes a place as one line, without a part twice', () => {
    expect(lineOf(feature({ name: 'Café Rosa', street: 'Hauptstraße', housenumber: '5', city: 'Frankfurt am Main', country: 'Deutschland' }))).toBe('Café Rosa, Hauptstraße 5, Frankfurt am Main, Deutschland')
    expect(lineOf(feature({ name: 'Berlin', city: 'Berlin', country: 'Deutschland' }))).toBe('Berlin, Deutschland')
  })

  it('asks Photon, and gives the lines of what it finds, each once', async () => {
    const fetcher = answer([feature({ name: 'Café Rosa', city: 'Mainz' }), feature({ name: 'Café Rosa', city: 'Mainz' }), feature({ name: 'Rosa', city: 'Bonn' })])
    expect(await places('  café ro ', 6, fetcher)).toEqual(['Café Rosa, Mainz', 'Rosa, Bonn'])
    const url = new URL(fetcher.mock.calls[0][0])
    expect(url.origin).toBe('https://photon.komoot.io')
    expect(url.searchParams.get('q')).toBe('café ro')
  })

  it('asks for nothing under three letters, and gives no more than the limit', async () => {
    const fetcher = answer([feature({ name: 'A1' }), feature({ name: 'A2' }), feature({ name: 'A3' })])
    expect(await places('ab', 6, fetcher)).toEqual([])
    expect(fetcher).not.toHaveBeenCalled()
    expect(await places('abc', 2, fetcher)).toEqual(['A1', 'A2'])
  })

  it('gives none when Photon says no', async () => {
    expect(await places('abc', 6, answer([feature({ name: 'A1' })], false))).toEqual([])
  })
})
