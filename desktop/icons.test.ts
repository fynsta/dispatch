import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ nativeImage: {}, WebContentsView: class {} }))
const { dayTile } = await import('./icons.ts')

describe('an event’s day tile', () => {
  const zone = process.env.TZ
  afterEach(() => void (process.env.TZ = zone))

  it('shows an all-day event’s own day west of UTC', () => {
    process.env.TZ = 'America/New_York'
    expect(dayTile({ start: '2026-11-21' })).toEqual({ weekday: 'SAT', day: '21' })
  })

  it('shows a timed event’s day where it starts here', () => {
    expect(dayTile({ start: new Date(2026, 10, 20, 23, 30).toISOString() })).toEqual({ weekday: 'FRI', day: '20' })
  })
})
