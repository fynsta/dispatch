import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { FakeServer } from '../../../test/fake-backend'
import type { Settings } from '../api'
import { Hours } from './CalendarView'
import { GuestClocks } from './GuestClocks'
import { ZonesProvider } from './zones'

const anna = { name: 'Anna', address: 'anna@example.com' }
const ben = { name: 'Ben', address: 'ben@example.com' }
// 14:30 UTC in November: 15:30 in Berlin, 23:30 in Tokyo, 6:30 in Los Angeles.
const at = new Date('2026-11-03T14:30:00Z')

function show(settings: Settings, onSave = vi.fn(), found: Record<string, string> = {}) {
  const server = new FakeServer({ accounts: [] }).install()
  server.on('GET guest-zones', () => found)
  render(
    <ZonesProvider settings={settings} onSave={onSave}>
      <GuestClocks guests={[anna, ben]} at={at} zone="Europe/Berlin" />
      <Hours />
    </ZonesProvider>,
  )
  return onSave
}

describe('GuestClocks', () => {
  it('shows a guest’s time in their zone, muted when it is outside the hours people are up', () => {
    show({ guestZones: { [anna.address]: 'Asia/Tokyo', [ben.address]: 'America/New_York' } })
    const tokyo = screen.getByText(/Anna/)
    expect(tokyo).toHaveTextContent('Anna 11:30 PM Tokyo')
    expect(tokyo).toHaveClass('guest-clocks-late')
    const newYork = screen.getByText(/Ben/)
    expect(newYork).toHaveTextContent('Ben 9:30 AM New York')
    expect(newYork).not.toHaveClass('guest-clocks-late')
  })

  it('leaves out guests in the event’s own zone and those with none', () => {
    show({ guestZones: { [anna.address]: 'Europe/Paris' } })
    expect(screen.queryByText(/Anna/, { selector: '.guest-clocks-time' })).toBeNull()
    expect(screen.queryByText(/Ben/, { selector: '.guest-clocks-time' })).toBeNull()
  })

  it('takes the zone of the events a guest organizes until one is chosen for them', async () => {
    const onSave = show({}, vi.fn(), { [anna.address]: 'Asia/Tokyo' })
    expect(await screen.findByText(/Anna/, { selector: '.guest-clocks-time' })).toHaveTextContent('Anna 11:30 PM Tokyo')
    fireEvent.click(screen.getByRole('button', { name: 'Guests’ time zones' }))
    // Berlin, the event's zone, is chosen for her: kept, as it isn't the one found.
    fireEvent.change(screen.getByLabelText('Time zone of Anna'), { target: { value: 'Europe/Berlin' } })
    expect(onSave).toHaveBeenLastCalledWith({ guestZones: { [anna.address]: 'Europe/Berlin' } })
  })

  it('keeps a zone chosen for a guest by address, and drops it when the event’s zone is chosen again', () => {
    const onSave = show({ guestZones: { [ben.address]: 'Asia/Tokyo' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guests’ time zones' }))
    fireEvent.change(screen.getByLabelText('Time zone of Anna'), { target: { value: 'America/Chicago' } })
    expect(onSave).toHaveBeenLastCalledWith({ guestZones: { [ben.address]: 'Asia/Tokyo', [anna.address]: 'America/Chicago' } })
    fireEvent.change(screen.getByLabelText('Time zone of Ben'), { target: { value: 'Europe/Berlin' } })
    expect(onSave).toHaveBeenLastCalledWith({ guestZones: {} })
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
