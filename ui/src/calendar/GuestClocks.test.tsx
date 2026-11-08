import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { FakeServer } from '../../../test/fake-backend'
import { Hours } from './CalendarView'
import { useGuestClocks } from './GuestClocks'
import { useZoneHours, ZonesProvider } from './zones'
import type { Person } from '../../../server/api/mail.js'
import type { Settings } from '../../../server/api/settings.js'
import type { Whereabouts } from '../../../server/api/people.js'

// The hours down the side of today's grid, as the calendar draws them.
const TodaysHours = () => <Hours second={useZoneHours([new Date()])} />

// The guests' chips, as the editor's field shows them.
function Chips({ guests, at, zone }: { guests: (Person & { address: string })[]; at: Date; zone: string }) {
  const { clock } = useGuestClocks(guests, at, zone)
  return guests.map((g) => (
    <span key={g.address} className="recipient">
      <span className="recipient-name">{g.name}</span>
      {clock(g.address)}
    </span>
  ))
}

const anna = { name: 'Anna', address: 'anna@example.com' }
const ben = { name: 'Ben', address: 'ben@example.com' }
// 14:30 UTC in November: 15:30 in Berlin, 23:30 in Tokyo, 6:30 in Los Angeles.
const at = new Date('2026-11-03T14:30:00Z')

function show(settings: Settings, onSave = vi.fn(), found: Record<string, Whereabouts> = {}) {
  const server = new FakeServer({ accounts: [] }).install()
  server.on('GET people/zones', () => found)
  render(
    <ZonesProvider settings={settings} onSave={onSave}>
      <Chips guests={[anna, ben]} at={at} zone="Europe/Berlin" />
      <TodaysHours />
    </ZonesProvider>,
  )
  return onSave
}

// What each chip shows after the name: a time (muted, in brackets) with its tooltip, or a globe.
const chips = () =>
  [...document.querySelectorAll('.recipient')].map((r) => {
    const clock = r.querySelector('.guest-clock')!
    if (clock.classList.contains('guest-clock-none')) return `${r.querySelector('.recipient-name')!.textContent} 🌐`
    const time = clock.querySelector('.event-zone-name')!.textContent
    return `${r.querySelector('.recipient-name')!.textContent} ${clock.classList.contains('guest-clock-late') ? `(${time})` : time}: ${clock.getAttribute('title')!.replace('\n', ', ')}`
  })

describe('guests’ clocks', () => {
  it('give each guest in another zone their time there on their chip, muted when it is outside the hours people are up', () => {
    show({ peopleZones: { [anna.address]: 'Asia/Tokyo', [ben.address]: 'America/New_York' } })
    expect(chips()).toEqual(['Anna (11:30 PM): 11:30 PM in Tokyo, Picked by you', 'Ben 9:30 AM: 9:30 AM in New York, Picked by you'])
  })

  it('give a guest in the event’s own zone, or with none, a globe to pick theirs', () => {
    show({ peopleZones: { [anna.address]: 'Europe/Paris' } })
    expect(chips()).toEqual(['Anna 🌐', 'Ben 🌐'])
  })

  it('take where Dispatch guesses a guest is until one is picked for them, and say what says so', async () => {
    const onSave = show({}, vi.fn(), { [anna.address]: { zone: 'Asia/Tokyo', by: 'meetings' }, [ben.address]: { zone: 'America/New_York', by: 'mail' } })
    // Ben's mail gives his clock, not where it is.
    await waitFor(() => expect(chips()).toEqual(['Anna (11:30 PM): 11:30 PM in Tokyo, By the meetings they organize', 'Ben 9:30 AM: 9:30 AM in UTC−5, By when their mail was sent']))
    // Berlin, the event's zone, is chosen for her: kept, as it isn't the one found.
    fireEvent.change(screen.getByLabelText('Time zone of Anna'), { target: { value: 'Europe/Berlin' } })
    expect(onSave).toHaveBeenLastCalledWith({ peopleZones: { [anna.address]: 'Europe/Berlin' } })
  })

  it('keep a zone chosen for a guest by address, and drop it when the event’s zone is chosen again', () => {
    const onSave = show({ peopleZones: { [ben.address]: 'Asia/Tokyo' } })
    fireEvent.change(screen.getByLabelText('Time zone of Ben'), { target: { value: 'America/New_York' } })
    expect(onSave).toHaveBeenLastCalledWith({ peopleZones: { [ben.address]: 'America/New_York' } })
    fireEvent.change(screen.getByLabelText('Time zone of Anna'), { target: { value: 'America/Chicago' } })
    expect(onSave).toHaveBeenLastCalledWith({ peopleZones: { [ben.address]: 'Asia/Tokyo', [anna.address]: 'America/Chicago' } })
    fireEvent.change(screen.getByLabelText('Time zone of Ben'), { target: { value: 'Europe/Berlin' } })
    expect(onSave).toHaveBeenLastCalledWith({ peopleZones: {} })
  })
})

describe('the week’s second zone', () => {
  it('labels each hour with the other zone’s', () => {
    show({ calendarZone: 'Asia/Tokyo' })
    expect(document.querySelectorAll('.hours small')).toHaveLength(23)
    expect(document.querySelector('.hours small')?.getAttribute('title')).toBe('Tokyo')
  })

  it('gives the minutes of a zone that is half an hour off', () => {
    show({ calendarZone: 'Asia/Kathmandu' })
    expect(document.querySelector('.hours small')?.textContent).toMatch(/:\d\d/)
  })

  it('shows none where it is unset or this Mac’s own', () => {
    show({})
    expect(document.querySelectorAll('.hours small')).toHaveLength(0)
  })
})
