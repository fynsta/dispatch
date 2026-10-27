import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { account, FakeServer, mail } from '../../../test/fake-backend'
import type { Hotel, Message } from '../api'
import { setLanguage } from '../i18n'
import { HotelsCard } from './Hotels'

afterEach(() => (setLanguage('en'), vi.unstubAllGlobals()))

const losAngeles: Hotel = { name: 'Maple Inn LAX', checkIn: '2026-12-03T16:00', checkOut: '2026-12-04T11:00', address: '480 North Alder Street Boulevard, Los Angeles, CA 90301', phone: '+1 206-555-0173', reference: '3846190527' }
const zermatt: Hotel = { name: 'Pension Bergsicht', checkIn: '2027-01-08', checkOut: '2027-01-15' }
const event = { id: 'ev1', start: '2026-12-03', end: '2026-12-05', summary: 'Stay at Maple Inn LAX' }

const message = (hotels: Hotel[]) =>
  ({ subject: 'Booked', from: { name: 'Stays', address: 'noreply@stays.test' }, replyTo: [], to: [], cc: [], date: '2026-10-14T10:00:00.000Z', references: [], html: null, text: 'Booked', attachments: [], unsubscribe: false, hotels }) as Message
const card = (hotels: Hotel[], props: { version?: number; onShowEvent?: (start: string, id: string) => void } = {}) => (
  <HotelsCard message={message(hotels)} summary={mail({ accountId: 'a1', folder: 'INBOX' })} version={props.version ?? 0} onShowEvent={props.onShowEvent} />
)

describe('the hotel stays a message books', () => {
  it('shows the hotel, its days in and out by its clock with the nights between, the booking, the way there, and opens its event', async () => {
    const server = new FakeServer({ accounts: [account('a1', 'me@example.com', 'Me')] }).install()
    server.on('POST maps', () => ({}))
    const shown = vi.fn()
    render(card([{ ...losAngeles, event }], { onShowEvent: shown }))
    expect(screen.getByRole('region')).toHaveAccessibleName('Hotel')
    const stay = screen.getByLabelText('Stay at Maple Inn LAX')
    expect(stay).toHaveTextContent('Maple Inn LAX480 North Alder Street Boulevard, Los Angeles, CA 90301')
    // Whatever this Mac's time zone.
    expect(stay).toHaveTextContent('Check-inThu, Dec 3from 4:00 PM1 nightCheck-outFri, Dec 4by 11:00 AM')
    expect(stay).toHaveTextContent('Booking 3846190527 · +1 206-555-0173')
    // Maps opens as an event's place opens it, by the server's rule for which.
    fireEvent.click(screen.getByRole('button', { name: 'Directions' }))
    await waitFor(() => expect(server.requests('POST maps')[0]?.body).toEqual({ place: '480 North Alder Street Boulevard, Los Angeles, CA 90301' }))
    fireEvent.click(screen.getByRole('button', { name: 'Show in calendar' }))
    expect(shown).toHaveBeenCalledWith('2026-12-03', 'ev1')
  })

  it('shows days without times, and nothing where the mail gives no booking, phone or address, nor the calendar no event', () => {
    render(card([zermatt], { onShowEvent: () => {} }))
    const stay = screen.getByLabelText('Stay at Pension Bergsicht')
    expect(stay).toHaveTextContent('Check-inFri, Jan 87 nightsCheck-outFri, Jan 15')
    expect(screen.queryByRole('button', { name: 'Directions' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Show in calendar' })).toBeNull()
    expect(stay).not.toHaveTextContent('Booking')
  })

  it('asks again as the calendars change, while a stay has no event, for the one Gmail put there since', async () => {
    const server = new FakeServer({ accounts: [account('a1', 'me@example.com', 'Me')] }).install()
    server.on('GET hotels', () => [{ ...losAngeles, event }])
    const { rerender } = render(card([losAngeles], { onShowEvent: () => {} }))
    expect(screen.queryByRole('button', { name: 'Show in calendar' })).toBeNull()
    rerender(card([losAngeles], { version: 1, onShowEvent: () => {} }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Show in calendar' })).toBeInTheDocument())
    expect(server.requests('GET hotels')).toHaveLength(1)
  })

  it('says it in German', () => {
    setLanguage('de')
    render(card([zermatt]))
    expect(screen.getByLabelText('Aufenthalt: Pension Bergsicht')).toHaveTextContent('7 Nächte')
  })
})
