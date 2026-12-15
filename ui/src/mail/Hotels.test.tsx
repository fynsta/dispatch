import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { account, FakeServer, booked, mail } from '../../../test/fake-backend'
import { setLanguage } from '../i18n'
import { HotelsCard } from './Hotels'
import type { BookedEvent, Hotel } from '../../../server/api/bookings.ts'
import type { Message } from '../../../server/api/mail.ts'

beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-14T10:00:00.000Z') }))
afterEach(() => (setLanguage('en'), vi.useRealTimers(), vi.unstubAllGlobals()))

const losAngeles: Hotel = { name: 'Pinecrest Inn', checkIn: '2026-12-10T16:00', checkOut: '2026-12-11T11:00', address: '9250 Cedar Ridge Way, Seattle, WA 98188', phone: '+1 310-555-0142', reference: '3846190527' }
const zermatt: Hotel = { name: 'Pension Bergsicht', checkIn: '2027-01-08', checkOut: '2027-01-15' }
const event = { id: 'ev1', start: '2026-12-10', end: '2026-12-12', summary: 'Stay at Pinecrest Inn' }

const message = (hotels: Hotel[]) =>
  ({ subject: 'Booked', from: { name: 'Stays', address: 'noreply@stays.test' }, replyTo: [], to: [], cc: [], date: '2026-10-14T10:00:00.000Z', references: [], html: null, text: 'Booked', attachments: [], unsubscribe: 'none', hotels }) as Message
const card = (hotels: Hotel[], props: { version?: number; onShowEvent?: (event: BookedEvent) => void; onAddEvents?: (drafts: object[]) => void } = {}) => (
  <HotelsCard message={message(hotels)} summary={mail({ accountId: 'a1', folder: 'INBOX' })} version={props.version ?? 0} onShowEvent={props.onShowEvent} onAddEvents={props.onAddEvents} />
)

describe('the hotel stays a message books', () => {
  it('shows the hotel with its days by its clock', async () => {
    const server = new FakeServer({ accounts: [account('a1', 'me@example.com', 'Me')] }).install()
    server.on('POST maps', () => ({}))
    const shown = vi.fn()
    render(card([{ ...losAngeles, event }], { onShowEvent: shown }))
    expect(screen.getByRole('region')).toHaveAccessibleName('Hotel')
    const stay = screen.getByLabelText('Stay at Pinecrest Inn')
    expect(stay).toHaveTextContent('Pinecrest Inn9250 Cedar Ridge Way, Seattle, WA 98188')
    expect(stay).toHaveTextContent('Check-inThu, Dec 10from 4:00 PM1 nightCheck-outFri, Dec 11by 11:00 AM')
    expect(stay).toHaveTextContent('Booking 3846190527 · +1 310-555-0142')
    fireEvent.click(screen.getByRole('button', { name: 'Directions' }))
    await waitFor(() => expect(server.requests('POST maps')[0]?.body).toEqual({ place: '9250 Cedar Ridge Way, Seattle, WA 98188' }))
    fireEvent.click(screen.getByRole('button', { name: 'Show in calendar' }))
    expect(shown).toHaveBeenCalledWith(event)
  })

  it('shows days without times', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2027, 0, 1) })
    render(card([zermatt], { onShowEvent: () => {} }))
    const stay = screen.getByLabelText('Stay at Pension Bergsicht')
    expect(stay).toHaveTextContent('Check-inFri, Jan 87 nightsCheck-outFri, Jan 15')
    vi.useRealTimers()
    expect(screen.queryByRole('button', { name: 'Directions' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Show in calendar' })).toBeNull()
    expect(stay).not.toHaveTextContent('Booking')
  })

  it('asks again as the calendars change', async () => {
    const server = new FakeServer({ accounts: [account('a1', 'me@example.com', 'Me')] }).install()
    server.on('GET bookings', () => booked({ hotels: [{ ...losAngeles, event }] }))
    const { rerender } = render(card([losAngeles], { onShowEvent: () => {} }))
    expect(screen.queryByRole('button', { name: 'Show in calendar' })).toBeNull()
    rerender(card([losAngeles], { version: 1, onShowEvent: () => {} }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Show in calendar' })).toBeInTheDocument())
    expect(server.requests('GET bookings')).toHaveLength(1)
  })

  it('shows the event by the id the server gave it', async () => {
    const server = new FakeServer({ accounts: [account('a1', 'me@example.com', 'Me')] }).install()
    server.on('GET bookings', () => booked({ hotels: [{ ...losAngeles, event: { ...event, id: 'synced' } }] }))
    const shown = vi.fn()
    const { rerender } = render(card([{ ...losAngeles, event }], { version: 1, onShowEvent: shown }))
    rerender(card([{ ...losAngeles, event }], { version: 2, onShowEvent: shown }))
    await waitFor(() => expect(server.requests('GET bookings')).toHaveLength(1))
    fireEvent.click(await screen.findByRole('button', { name: 'Show in calendar' }))
    expect(shown).toHaveBeenCalledWith({ ...event, id: 'synced' })
  })

  it('adds a stay the calendar hasn’t', () => {
    const add = vi.fn()
    render(card([losAngeles, { ...zermatt, event: { ...event, start: '2027-01-08', end: '2027-01-15' } }], { onShowEvent: () => {}, onAddEvents: add }))
    expect(screen.getAllByRole('button', { name: 'Add to calendar' })).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Add to calendar' }))
    expect(add).toHaveBeenCalledWith([
      {
        summary: 'Stay at Pinecrest Inn',
        location: '9250 Cedar Ridge Way, Seattle, WA 98188',
        description: 'Pinecrest Inn\n9250 Cedar Ridge Way, Seattle, WA 98188\n+1 310-555-0142\n\nCheck-in: Thu, Dec 10, 2026 4:00 PM\nCheck-out: Fri, Dec 11, 2026 11:00 AM\nBooking 3846190527',
        start: '2026-12-10',
        end: '2026-12-12',
        allDay: true,
      },
    ])
  })

  it('offers no way there and no adding once the stay is over', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 12) })
    render(card([losAngeles, { ...losAngeles, name: 'Harbor Lodge', event }], { onShowEvent: () => {}, onAddEvents: () => {} }))
    vi.useRealTimers()
    expect(screen.queryByRole('button', { name: 'Directions' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Add to calendar' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Show in calendar' })).toBeInTheDocument()
  })

  it('says a stay its mail calls off is cancelled', () => {
    render(card([{ ...losAngeles, cancelled: true }], { onAddEvents: () => {} }))
    expect(screen.getByLabelText('Stay at Pinecrest Inn, Booking canceled')).toHaveTextContent('Pinecrest InnBooking canceled9250 Cedar Ridge Way')
    expect(screen.queryByRole('button', { name: 'Add to calendar' })).toBeNull()
  })

  it('says a stay later mail calls off is cancelled', () => {
    const open = vi.fn()
    const cancelled = { messageId: '<cancelled@stays.test>', accountId: 'a1', subject: 'Booking cancelled for Pinecrest Inn', from: 'Stays', date: '2026-10-20T09:00:00.000Z' }
    render(<HotelsCard message={message([{ ...losAngeles, change: { mail: cancelled, cancelled: true } }])} summary={mail({ accountId: 'a1', folder: 'INBOX' })} version={0} onAddEvents={() => {}} onOpenMail={open} />)
    expect(screen.getByLabelText('Stay at Pinecrest Inn, Booking canceled')).toHaveTextContent('Canceled since')
    fireEvent.click(screen.getByRole('button', { name: 'later mail ›' }))
    expect(open).toHaveBeenCalledWith('<cancelled@stays.test>')
    expect(screen.queryByRole('button', { name: 'Add to calendar' })).toBeNull()
  })

  it('shows the hotel’s number and a later one in its place', () => {
    const open = vi.fn()
    const numbered = { messageId: '<numbered@stays.test>', accountId: 'a1', subject: 'The confirmation number for your booking at Pinecrest Inn has been provided', from: 'Stays', date: '2026-10-20T09:00:00.000Z' }
    render(<HotelsCard message={message([{ ...losAngeles, hotelReference: '1688901', change: { mail: numbered, hotelReference: 'J7CT45' } }])} summary={mail({ accountId: 'a1', folder: 'INBOX' })} version={0} onOpenMail={open} />)
    const stay = screen.getByLabelText('Stay at Pinecrest Inn')
    expect(stay).toHaveTextContent('Booking 3846190527 · Hotel confirmation 1688901 J7CT45 · +1 310-555-0142')
    expect(stay.querySelector('s')).toHaveTextContent('1688901')
    expect(stay).toHaveTextContent('Changed since')
    expect(stay).not.toHaveTextContent('Booking canceled')
    fireEvent.click(screen.getByRole('button', { name: 'later mail ›' }))
    expect(open).toHaveBeenCalledWith('<numbered@stays.test>')
  })

  it('shows, on a new number, the mail that gave the old one', () => {
    const confirmed = { messageId: '<confirmed@stays.test>', accountId: 'a1', subject: 'Your booking at Pinecrest Inn has been confirmed', from: 'Stays', date: '2026-10-14T09:00:00.000Z' }
    render(<HotelsCard message={message([{ ...losAngeles, hotelReference: 'J7CT45', was: { mail: confirmed, hotelReference: '1688901' } }])} summary={mail({ accountId: 'a1', folder: 'INBOX' })} version={0} onOpenMail={() => {}} />)
    const stay = screen.getByLabelText('Stay at Pinecrest Inn')
    expect(stay).toHaveTextContent('Hotel confirmation 1688901 J7CT45')
    expect(stay).toHaveTextContent('Changed from')
  })

  it('says it in German', () => {
    setLanguage('de')
    const add = vi.fn()
    render(card([zermatt], { onAddEvents: add }))
    expect(screen.getByLabelText('Aufenthalt in Pension Bergsicht')).toHaveTextContent('7 Nächte')
    fireEvent.click(screen.getByRole('button', { name: 'Zum Kalender hinzufügen' }))
    expect(add.mock.calls[0][0][0].summary).toBe('Aufenthalt in Pension Bergsicht')
  })
})
