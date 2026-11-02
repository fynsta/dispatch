import { fireEvent, render, screen, waitFor } from '@testing-library/react'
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

// Each guest's row as it reads: name, time (muted, in brackets) and zone.
const rows = () =>
  [...document.querySelectorAll('.guest-clocks-row')].map((r) => {
    const time = r.querySelector('.guest-clocks-time')!
    const shown = time.classList.contains('guest-clocks-late') ? `(${time.textContent})` : time.textContent
    return `${r.querySelector('.guest-clocks-name')!.textContent} ${shown} ${r.querySelector('.event-zone-name')!.textContent}`
  })

describe('GuestClocks', () => {
  it('gives each guest in another zone a row with their time there, muted when it is outside the hours people are up', () => {
    show({ guestZones: { [anna.address]: 'Asia/Tokyo', [ben.address]: 'America/New_York' } })
    expect(rows()).toEqual(['Anna (11:30 PM) Tokyo', 'Ben 9:30 AM New York'])
  })

  it('leaves out guests in the event’s own zone and those with none, until Guests’ time zones gives them a row', () => {
    show({ guestZones: { [anna.address]: 'Europe/Paris' } })
    expect(rows()).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Guests’ time zones' }))
    expect(rows()).toEqual(['Anna 3:30 PM Paris', 'Ben 3:30 PM Berlin'])
    expect(screen.queryByRole('button', { name: 'Guests’ time zones' })).toBeNull()
  })

  it('takes the zone of the events a guest organizes until one is chosen for them', async () => {
    const onSave = show({}, vi.fn(), { [anna.address]: 'Asia/Tokyo' })
    await waitFor(() => expect(rows()).toEqual(['Anna (11:30 PM) Tokyo']))
    fireEvent.click(screen.getByRole('button', { name: 'Guests’ time zones' }))
    // Berlin, the event's zone, is chosen for her: kept, as it isn't the one found.
    fireEvent.change(screen.getByLabelText('Time zone of Anna'), { target: { value: 'Europe/Berlin' } })
    expect(onSave).toHaveBeenLastCalledWith({ guestZones: { [anna.address]: 'Europe/Berlin' } })
  })

  it('keeps a zone chosen for a guest by address, and drops it when the event’s zone is chosen again', () => {
    const onSave = show({ guestZones: { [ben.address]: 'Asia/Tokyo' } })
    // Ben has a row already, where his zone picks another.
    fireEvent.change(screen.getByLabelText('Time zone of Ben'), { target: { value: 'America/New_York' } })
    expect(onSave).toHaveBeenLastCalledWith({ guestZones: { [ben.address]: 'America/New_York' } })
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
