import { describe, expect, it } from 'vitest'
import { instantOf, offsetIn, wallIn, zoneOr } from './zones.ts'

describe('zoneOr', () => {
  it('keeps any zone the runtime knows, under its new name or an old one', () => {
    expect(['Asia/Kolkata', 'Asia/Calcutta', 'Europe/Kyiv', 'US/Eastern', 'UTC'].map((zone) => zoneOr(zone, 'Europe/Berlin'))).toEqual(['Asia/Kolkata', 'Asia/Calcutta', 'Europe/Kyiv', 'US/Eastern', 'UTC'])
    expect(['Nowhere/Atlantis', ''].map((zone) => zoneOr(zone, 'Europe/Berlin'))).toEqual(['Europe/Berlin', 'Europe/Berlin'])
  })
})

describe('offsetIn', () => {
  it('gives a zone’s offset as a Date header does', () => {
    const now = Date.parse('2026-11-02T12:00:00Z')
    expect(offsetIn('Asia/Kolkata', now)).toBe('+0530')
    expect(offsetIn('America/New_York', now)).toBe('-0500')
    expect(offsetIn('Europe/London', now)).toBe('+0000')
  })
})

const iso = (ms: number) => new Date(ms).toISOString()

describe('instantOf', () => {
  it('takes the first time of a wall time the clocks show twice, in zones ahead of UTC and behind it', () => {
    const wall = (at: string) => Date.parse(`${at}Z`)
    expect(iso(instantOf(wall('2026-10-25T02:30:00'), 'Europe/Berlin'))).toBe('2026-10-25T00:30:00.000Z')
    expect(iso(instantOf(wall('2026-11-01T01:30:00'), 'America/New_York'))).toBe('2026-11-01T05:30:00.000Z')
    expect(iso(instantOf(wall('2026-10-26T09:00:00'), 'Europe/Berlin'))).toBe('2026-10-26T08:00:00.000Z')
  })

  it('takes a wall time skipped as the clocks go forward to the hour after', () => {
    expect(iso(instantOf('2026-03-29T02:30', 'Europe/Berlin'))).toBe('2026-03-29T01:30:00.000Z')
  })

  it('reads a time as written in a booking, and as UTC in a zone the runtime doesn’t know', () => {
    expect(iso(instantOf('2026-11-17T11:02', 'Asia/Shanghai'))).toBe('2026-11-17T03:02:00.000Z')
    expect(iso(instantOf('2026-11-17T11:02', 'Nowhere/Atlantis'))).toBe('2026-11-17T11:02:00.000Z')
  })
})

describe('wallIn', () => {
  it('shows an instant on a zone’s clock, and nothing for a zone the runtime doesn’t know', () => {
    expect(wallIn('2026-11-17T03:02:00Z', 'Asia/Shanghai')).toBe('20261117T110200')
    expect(wallIn(0, 'Nowhere/Atlantis')).toBeNull()
  })
})
