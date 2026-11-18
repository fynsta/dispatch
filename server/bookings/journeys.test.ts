import { describe, expect, it } from 'vitest'
import { clean, connected } from './journeys.ts'

describe('clean', () => {
  it('gives a stop whose name holds no known city the clock of the other end, as a train seldom crosses a time zone', () => {
    const journey = clean({ line: 'G2929', from: { name: 'Ashby Halt' }, to: { name: 'Shenzhenbei(Shenzhen North)' }, departs: '2026-11-17T11:02', arrives: '2026-11-17T14:04' }, true)
    expect(journey?.from).toEqual({ name: 'Ashby Halt', timeZone: 'Asia/Shanghai' })
    expect(journey?.to).toEqual({ name: 'Shenzhenbei(Shenzhen North)', city: 'Shenzhen', country: 'CN', timeZone: 'Asia/Shanghai' })
  })
})

describe('clean, across a border', () => {
  it('keeps an arrival earlier by the clock than the departure, when the clocks differ', () => {
    const journey = clean({ line: 'L1', from: { name: 'Ayamonte' }, to: { name: 'Faro' }, departs: '2026-11-17T10:00', arrives: '2026-11-17T09:50' }, true)
    expect([journey?.from.timeZone, journey?.to.timeZone, journey?.arrives]).toEqual(['Europe/Madrid', 'Europe/Lisbon', '2026-11-17T09:50'])
  })
})

describe('connected', () => {
  it('gives legs that found no clock the clock of the legs they connect to, however far along the trip', () => {
    const leg = (from: string, to: string, timeZone?: string) => ({ from: { name: from, ...(timeZone && { timeZone }) }, to: { name: to, ...(timeZone && { timeZone }) }, departs: '2026-11-17T09:00' })
    const away = leg('Port Ellery', 'Kinwick', 'Asia/Shanghai')
    const { booked, cancelled } = connected({ booked: [leg('Ashby Halt', 'Bramford'), leg('Bramford', 'Port Ellery'), away], cancelled: [leg('Dunmere', 'Elmstead')] })
    expect(booked.map((l) => [l.from.timeZone, l.to.timeZone])).toEqual([['Asia/Shanghai', 'Asia/Shanghai'], ['Asia/Shanghai', 'Asia/Shanghai'], ['Asia/Shanghai', 'Asia/Shanghai']])
    expect(cancelled[0].from.timeZone).toBeUndefined()
  })
})
