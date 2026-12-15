import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { account, FakeServer, booked, mail } from '../../../test/fake-backend'
import { setLanguage } from '../i18n'
import { FlightsCard } from './Flights'
import type { Flight } from '../../../server/api/bookings.ts'
import type { Message } from '../../../server/api/mail.ts'

beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-14T10:00:00.000Z') }))
afterEach(() => (setLanguage('en'), vi.useRealTimers(), vi.unstubAllGlobals()))

const doha: Flight = { airline: 'QR', number: '124', name: 'Qatar Airways', from: { code: 'ZRH', city: 'Zurich' }, to: { code: 'DOH', city: 'Doha' }, departs: '2026-11-11T15:10', arrives: '2026-11-11T22:50', minutes: 340, reference: 'HBRWDK' }
const hongKong: Flight = { airline: 'QR', number: '306', name: 'Qatar Airways', from: { code: 'DOH', city: 'Doha' }, to: { code: 'HKG', city: 'Hong Kong' }, departs: '2026-11-12T01:55', arrives: '2026-11-12T14:50', minutes: 475, reference: 'HBRWDK', seat: '31A' }
const lisbon: Flight = { airline: 'TP', number: '350', from: { code: 'SFO', city: 'San Francisco' }, to: { name: 'Lisbon' }, departs: '2026-12-09T16:35', arrives: '2026-12-10T11:30' }
const event = { id: 'ev1', start: '2026-11-11T14:10:00.000Z', end: '2026-11-11T19:50:00.000Z', summary: 'Flight to Doha (QR 124)' }

const message = (flights: Flight[]) =>
  ({ subject: 'Booked', from: { name: 'Trips', address: 'noreply@trips.test' }, replyTo: [], to: [], cc: [], date: '2026-10-14T10:00:00.000Z', references: [], html: null, text: 'Booked', attachments: [], unsubscribe: 'none', flights }) as Message

describe('the flights a message books', () => {
  it('shows a stub for each flight', () => {
    const shown = vi.fn()
    render(<FlightsCard message={message([{ ...doha, event }, hongKong])} summary={mail({ accountId: 'a1' })} version={0} onShowEvent={shown} />)
    expect(screen.getByRole('region')).toHaveAccessibleName('2 flights')
    const first = screen.getByLabelText('Flight QR 124, Zurich to Doha')
    expect(first).toHaveTextContent(/^ZRHZurich3:10 PM5 h 40DOHDoha10:50 PM/)
    expect(first).toHaveTextContent('QR 124Qatar Airways')
    expect(screen.getByLabelText('Flight QR 306, Doha to Hong Kong')).toHaveTextContent('QR 306Qatar Airways · Seat 31A')
    expect(screen.getByRole('region')).toHaveTextContent('Change in Doha · 3 h 05')
    expect(screen.getByRole('region')).toHaveTextContent('Booking HBRWDK')
    fireEvent.click(screen.getByRole('button', { name: 'Flight QR 124, Zurich to Doha' }))
    expect(shown).toHaveBeenCalledWith(event)
  })

  it('sums up a trip whose flights connect', () => {
    const flights = [
      { ...doha, span: { start: '2026-11-11T14:10:00.000Z', end: '2026-11-11T19:50:00.000Z', timeZone: 'Europe/Zurich', endTimeZone: 'Asia/Qatar' } },
      { ...hongKong, span: { start: '2026-11-11T22:55:00.000Z', end: '2026-11-12T06:50:00.000Z', timeZone: 'Asia/Qatar', endTimeZone: 'Asia/Hong_Kong' } },
    ]
    const { rerender } = render(<FlightsCard message={message(flights)} summary={mail({ accountId: 'a1' })} version={0} />)
    expect(screen.getByRole('region')).toHaveTextContent(/^Zurich → Hong Kong1 stop · 16 h 40/)
    rerender(<FlightsCard message={message([doha, lisbon])} summary={mail({ accountId: 'a1' })} version={0} />)
    expect(screen.getByRole('region')).not.toHaveTextContent('stop')
  })

  it('shows a day once for the flights on it', () => {
    vi.setSystemTime(new Date('2026-10-14T10:00'))
    render(<FlightsCard message={message([doha, { ...hongKong, departs: '2026-11-11T23:55' }, lisbon])} summary={mail({ accountId: 'a1' })} version={0} onShowEvent={() => {}} />)
    expect(screen.getAllByText(/Nov|Dec/).map((day) => day.textContent)).toEqual(['Wed, Nov 11', 'Wed, Dec 9'])
    vi.useRealTimers()
  })

  it('shows in the calendar only the flights it holds', () => {
    const shown = vi.fn()
    render(<FlightsCard message={message([{ ...doha, event }, hongKong])} summary={mail({ accountId: 'a1' })} version={0} onShowEvent={shown} />)
    fireEvent.click(screen.getByRole('button', { name: 'Flight QR 124, Zurich to Doha' }))
    expect(shown).toHaveBeenCalledWith(event)
    fireEvent.click(screen.getByLabelText('Flight QR 306, Doha to Hong Kong'))
    expect(shown).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: 'Flight QR 306, Doha to Hong Kong' })).toBeNull()
  })

  it('says a landing on a later day', () => {
    render(<FlightsCard message={message([lisbon])} summary={mail({ accountId: 'a1' })} version={0} onShowEvent={() => {}} />)
    expect(screen.getByRole('region')).toHaveAccessibleName('Flight')
    expect(screen.getByLabelText('Flight TP 350, San Francisco to Lisbon')).toHaveTextContent('SFOSan Francisco4:35 PMLisbon11:30 AM +1')
    expect(screen.queryByRole('button', { name: /^Flight/ })).toBeNull()
    expect(screen.getByRole('region')).not.toHaveTextContent('Booking')
  })

  it('asks again as the calendars change', async () => {
    const server = new FakeServer({ accounts: [account('a1', 'me@example.com', 'Me')] }).install()
    server.on('GET bookings', () => booked({ flights: [{ ...doha, event }] }))
    const summary = mail({ accountId: 'a1', folder: 'INBOX' })
    const { rerender } = render(<FlightsCard message={message([doha])} summary={summary} version={0} onShowEvent={() => {}} />)
    expect(screen.queryByRole('button', { name: 'Flight QR 124, Zurich to Doha' })).toBeNull()
    rerender(<FlightsCard message={message([doha])} summary={summary} version={1} onShowEvent={() => {}} />)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Flight QR 124, Zurich to Doha' })).toBeInTheDocument())
    expect(server.requests('GET bookings')).toHaveLength(1)
  })

  it('adds no flight that has landed', () => {
    vi.setSystemTime(new Date('2026-11-13T00:00:00.000Z'))
    const flights = [{ ...hongKong, span: { start: '2026-11-11T22:55:00.000Z', end: '2026-11-12T06:50:00.000Z', timeZone: 'Asia/Qatar', endTimeZone: 'Asia/Hong_Kong' } }]
    render(<FlightsCard message={message(flights)} summary={mail({ accountId: 'a1' })} version={0} onAddEvents={() => {}} />)
    expect(screen.queryByRole('button', { name: 'Add to calendar' })).toBeNull()
  })

  it('adds the first flight the calendar hasn’t', () => {
    const add = vi.fn()
    const span = (start: string, end: string) => ({ start, end })
    const flights = [
      { ...doha, event },
      { ...hongKong, span: { ...span('2026-11-11T22:55:00.000Z', '2026-11-12T06:50:00.000Z'), timeZone: 'Asia/Qatar', endTimeZone: 'Asia/Hong_Kong' } },
    ]
    const { rerender } = render(<FlightsCard message={message(flights)} summary={mail({ accountId: 'a1' })} version={0} onShowEvent={() => {}} onAddEvents={add} />)
    fireEvent.click(screen.getByRole('button', { name: 'Add to calendar' }))
    expect(add).toHaveBeenCalledWith([
      {
        summary: 'Flight to Hong Kong (QR 306)',
        location: 'Doha DOH',
        description: 'Qatar Airways QR 306\nDoha (DOH) → Hong Kong (HKG)\n\nDeparts: Thu, Nov 12, 2026 1:55 AM\nArrives: Thu, Nov 12, 2026 2:50 PM\nBooking HBRWDK\nSeat 31A',
        start: '2026-11-11T22:55:00.000Z',
        end: '2026-11-12T06:50:00.000Z',
        allDay: false,
        timeZone: 'Asia/Qatar',
        endTimeZone: 'Asia/Hong_Kong',
      },
    ])
    rerender(<FlightsCard message={message([lisbon])} summary={mail({ accountId: 'a1' })} version={0} onAddEvents={add} />)
    expect(screen.queryByRole('button', { name: /^Add/ })).toBeNull()
  })

  it('adds every flight without an event with one button', () => {
    const add = vi.fn()
    const flights = [
      { ...doha, span: { start: '2026-11-11T14:10:00.000Z', end: '2026-11-11T19:50:00.000Z', timeZone: 'Europe/Zurich', endTimeZone: 'Asia/Qatar' } },
      { ...hongKong, span: { start: '2026-11-11T22:55:00.000Z', end: '2026-11-12T06:50:00.000Z', timeZone: 'Asia/Qatar', endTimeZone: 'Asia/Hong_Kong' } },
    ]
    render(<FlightsCard message={message(flights)} summary={mail({ accountId: 'a1' })} version={0} onAddEvents={add} />)
    fireEvent.click(screen.getByRole('button', { name: 'Add to calendar' }))
    expect(add.mock.calls[0][0].map((d: { summary: string }) => d.summary)).toEqual(['Flight to Doha (QR 124)', 'Flight to Hong Kong (QR 306)'])
  })

  it('shows what later mail changed, with no Add to calendar', () => {
    const open = vi.fn()
    const add = vi.fn()
    const moved = { messageId: '<moved@gotogate.test>', accountId: 'a1', subject: 'Your Flight Schedule Has Changed', from: 'Gotogate', date: '2026-10-15T07:39:12.000Z' }
    const span = { start: '2026-11-11T14:10:00.000Z', end: '2026-11-11T19:50:00.000Z', timeZone: 'Europe/Zurich', endTimeZone: 'Asia/Qatar' }
    render(<FlightsCard message={message([{ ...doha, span, change: { mail: moved, number: '98', arrives: '2026-11-11T23:30' } }, hongKong])} summary={mail({ accountId: 'a1' })} version={0} onAddEvents={add} onOpenMail={open} />)
    const first = screen.getByLabelText('Flight QR 98, Zurich to Doha')
    expect(first.querySelectorAll('s')).toHaveLength(2)
    expect(first.querySelector('.flight-stub-moved')).toHaveTextContent('10:50 PM 11:30 PM')
    expect(first).toHaveTextContent('ZRHZurich3:10 PM6 h 20DOHDoha10:50 PM 11:30 PM')
    expect(first).toHaveTextContent('QR 124 QR 98')
    expect(screen.getByRole('region')).toHaveTextContent('Changed since')
    fireEvent.click(screen.getByRole('button', { name: 'later mail ›' }))
    expect(open).toHaveBeenCalledWith('<moved@gotogate.test>')
    expect(screen.queryByRole('button', { name: /^Add/ })).toBeNull()
  })

  it('marks a later day beside each time a flight moved between', () => {
    const moved = { messageId: '<moved@gotogate.test>', accountId: 'a1', subject: 'Your Flight Schedule Has Changed', from: 'Gotogate', date: '2026-10-15T07:39:12.000Z' }
    render(<FlightsCard message={message([{ ...lisbon, change: { mail: moved, departs: '2026-12-09T17:20', arrives: '2026-12-10T12:10' } }])} summary={mail({ accountId: 'a1' })} version={0} />)
    const arrival = screen.getByLabelText('Flight TP 350, San Francisco to Lisbon').querySelector('.flight-stub-to .flight-stub-moved')
    expect([...arrival!.children].map((time) => time.textContent)).toEqual(['11:30 AM +1', '12:10 PM +1'])
  })

  it('strikes the day a flight moved from', () => {
    vi.setSystemTime(new Date('2026-10-14T10:00'))
    const moved = { messageId: '<moved@gotogate.test>', accountId: 'a1', subject: 'Your Flight Schedule Has Changed', from: 'Gotogate', date: '2026-10-15T07:39:12.000Z' }
    const span = { start: '2026-11-11T14:10:00.000Z', end: '2026-11-11T19:50:00.000Z', timeZone: 'Europe/Zurich', endTimeZone: 'Asia/Qatar' }
    render(<FlightsCard message={message([{ ...doha, span, change: { mail: moved, departs: '2026-11-12T09:00', arrives: '2026-11-12T16:40' } }])} summary={mail({ accountId: 'a1' })} version={0} />)
    expect(screen.getByText('Wed, Nov 11').tagName).toBe('S')
    expect(screen.getByText('Thu, Nov 12')).toBeInTheDocument()
    expect(screen.getByLabelText('Flight QR 124, Zurich to Doha')).toHaveTextContent(/^ZRHZurich3:10 PM 9:00 AM5 h 40DOHDoha10:50 PM 4:40 PMQR 124/)
    vi.useRealTimers()
  })

  it('shows what a changing mail changed a flight from', () => {
    const open = vi.fn()
    const booked = { messageId: '<booked@trips.test>', accountId: 'a1', subject: 'Your flight to Hong Kong is booked', from: 'Trips', date: '2026-10-14T08:49:48.000Z' }
    render(<FlightsCard message={message([{ ...doha, arrives: '2026-11-11T23:30', was: { mail: booked, arrives: '2026-11-11T22:50' } }])} summary={mail({ accountId: 'a1' })} version={0} onOpenMail={open} />)
    expect(screen.getByLabelText('Flight QR 124, Zurich to Doha').querySelector('.flight-stub-moved')).toHaveTextContent('10:50 PM 11:30 PM')
    expect(screen.getByRole('region')).toHaveTextContent('Changed from')
    fireEvent.click(screen.getByRole('button', { name: 'earlier mail ›' }))
    expect(open).toHaveBeenCalledWith('<booked@trips.test>')
  })

  it('strikes the seat a flight moved from', () => {
    const moved = { messageId: '<seat@trips.test>', accountId: 'a1', subject: 'Your seat has changed', from: 'Trips', date: '2026-10-15T07:39:12.000Z' }
    render(<FlightsCard message={message([{ ...hongKong, change: { mail: moved, seat: '12C' } }])} summary={mail({ accountId: 'a1' })} version={0} />)
    expect(screen.getByText('31A').tagName).toBe('S')
    expect(screen.getByLabelText('Flight QR 306, Doha to Hong Kong')).toHaveTextContent('Qatar Airways · Seat 31A 12C')
  })

  it('says a flight later mail cancelled', () => {
    const cancelled = { messageId: '<cancelled@swiss.test>', accountId: 'a1', subject: 'Your flight is cancelled', from: 'SWISS', date: '2026-10-20T08:00:00.000Z' }
    render(<FlightsCard message={message([{ ...doha, change: { mail: cancelled, cancelled: true } }])} summary={mail({ accountId: 'a1' })} version={0} onOpenMail={() => {}} />)
    expect(screen.getByLabelText('Flight QR 124, Zurich to Doha, Flight canceled')).toHaveTextContent('QR 124Flight canceled')
    expect(screen.getByRole('region')).toHaveTextContent('Canceled since')
  })

  it('offers no Add to calendar for a flight its own mail cancels', () => {
    const span = { start: '2026-11-11T14:10:00.000Z', end: '2026-11-11T19:50:00.000Z', timeZone: 'Europe/Zurich', endTimeZone: 'Asia/Qatar' }
    render(<FlightsCard message={message([{ ...doha, span, cancelled: true }])} summary={mail({ accountId: 'a1' })} version={0} onAddEvents={() => {}} />)
    expect(screen.getByLabelText('Flight QR 124, Zurich to Doha, Flight canceled')).toHaveTextContent('QR 124Flight canceled')
    expect(screen.queryByRole('button', { name: 'Add to calendar' })).toBeNull()
  })

  it('says Add to calendar in German', () => {
    setLanguage('de')
    const add = vi.fn()
    render(<FlightsCard message={message([{ ...doha, span: { start: '2026-11-11T14:10:00.000Z', end: '2026-11-11T19:50:00.000Z', timeZone: 'Europe/Zurich', endTimeZone: 'Asia/Qatar' } }])} summary={mail({ accountId: 'a1' })} version={0} onAddEvents={add} />)
    fireEvent.click(screen.getByRole('button', { name: 'Zum Kalender hinzufügen' }))
    expect(add.mock.calls[0][0][0].summary).toBe('Flug nach Doha (QR 124)')
  })
})
