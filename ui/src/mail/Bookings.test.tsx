import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { account, FakeServer, mail } from '../../../test/fake-backend'
import { setLanguage } from '../i18n'
import { BookingsCard } from './Bookings'
import type { Appointment, Journey, Message, Restaurant, Ticket } from '../../../server/api/mail.js'

afterEach(() => (setLanguage('en'), vi.unstubAllGlobals()))

const out: Journey = { line: 'ICE 571', from: { name: 'Frankfurt(Main)Hbf', platform: '9' }, to: { name: 'Mannheim Hbf', platform: '3' }, departs: '2026-11-20T10:58', arrives: '2026-11-20T11:36', coach: '21', seat: '72', reference: '842163957201' }
const on: Journey = { line: 'IC 2013', from: { name: 'Mannheim Hbf', platform: '4' }, to: { name: 'Stuttgart Hbf' }, departs: '2026-11-20T11:46', arrives: '2026-11-20T12:44' }
const chiaia: Restaurant = { name: 'Bellavista', start: '2026-11-14T19:30', party: 4, address: 'Lindenstraße 16, 60322 Frankfurt am Main', phone: '+49 69 5550142', reference: 'TF9953204' }
const game: Ticket = { name: 'Seattle Hawks vs. Denver Peaks', start: '2026-11-15T13:25', venue: 'Meridian Stadium', section: '112', row: '10', seats: '5, 6', reference: '41-59324/LB7' }
const bike: Appointment = { name: 'Swapfiets', start: '2026-11-12T17:30', address: 'Jan Evertsenstraat 112, 1056 EK Amsterdam' }
const event = { id: 'ev1', start: '2026-11-20T09:58:00.000Z', end: '2026-11-20T10:36:00.000Z', summary: 'Train to Mannheim Hbf' }

const message = (booked: Partial<Message>) =>
  ({ subject: 'Booked', from: { name: 'Trips', address: 'noreply@trips.test' }, replyTo: [], to: [], cc: [], date: '2026-10-14T10:00:00.000Z', references: [], html: null, text: 'Booked', attachments: [], unsubscribe: false, ...booked }) as Message
const card = (booked: Partial<Message>, props: { version?: number; onShowEvent?: (start: string, id: string) => void; onAddEvents?: (drafts: object[]) => void } = {}) => (
  <BookingsCard message={message(booked)} summary={mail({ accountId: 'a1', folder: 'INBOX' })} version={props.version ?? 0} onShowEvent={props.onShowEvent} onAddEvents={props.onAddEvents} />
)

describe('the trains, tables, tickets and appointments a message books', () => {
  it('shows each train by its stations’ clock', () => {
    const shown = vi.fn()
    render(card({ trains: [{ ...out, event }, on] }, { onShowEvent: shown, onAddEvents: () => {} }))
    expect(screen.getByRole('region')).toHaveAccessibleName('2 trains')
    const first = screen.getByLabelText('Train to Mannheim Hbf')
    expect(first).toHaveTextContent('ICE 571Fri, Nov 20')
    // Whatever this Mac's time zone.
    expect(first).toHaveTextContent('Frankfurt(Main)Hbf10:58 AMPlatform 938 minMannheim Hbf11:36 AMPlatform 3')
    expect(first).toHaveTextContent('Coach 21 · Seat 72 · Booking 842163957201')
    expect(screen.getByRole('region')).toHaveTextContent('Change in Mannheim Hbf · 10 min')
    fireEvent.click(screen.getByRole('button', { name: 'Show in calendar' }))
    expect(shown).toHaveBeenCalledWith('2026-11-20T09:58:00.000Z', 'ev1')
    // The second, which Gmail hasn't put in the calendar, is added as it would title it.
    expect(screen.getAllByRole('button', { name: 'Add to calendar' })).toHaveLength(1)
  })

  it('shows each bus and adds it titled as Gmail does', () => {
    const add = vi.fn()
    const ride: Journey = { line: 'N42', operator: 'Flix', from: { name: 'Berlin Südkreuz' }, to: { name: 'Hamburg ZOB' }, departs: '2026-12-04T07:30', arrives: '2026-12-04T11:05' }
    render(card({ buses: [ride, { ...ride, from: ride.to, to: ride.from, departs: '2026-12-06T18:15', arrives: '2026-12-06T21:50' }] }, { onAddEvents: add }))
    expect(screen.getByRole('region')).toHaveAccessibleName('2 buses')
    expect(screen.getByLabelText('Bus to Hamburg ZOB').querySelector('.booked-icon')).toHaveAccessibleName('Bus')
    fireEvent.click(screen.getAllByRole('button', { name: 'Add to calendar' })[0])
    expect(add).toHaveBeenCalledWith([expect.objectContaining({ summary: 'Bus to Hamburg ZOB' })])
  })

  it('adds a train by the clock at its stations, not this Mac’s, where a map finds the station', () => {
    const add = vi.fn()
    const china: Journey = { line: 'G2929', from: { name: 'Hangzhoudong(Hangzhou East)', city: 'Hangzhou', country: 'CN', timeZone: 'Asia/Shanghai' }, to: { name: 'Shenzhenbei(Shenzhen North)', city: 'Shenzhen', country: 'CN', timeZone: 'Asia/Shanghai' }, departs: '2026-11-17T11:02', arrives: '2026-11-17T14:04' }
    render(card({ trains: [china] }, { onAddEvents: add }))
    fireEvent.click(screen.getByRole('button', { name: 'Add to calendar' }))
    expect(add).toHaveBeenCalledWith([expect.objectContaining({ location: 'Hangzhoudong(Hangzhou East), China', start: '2026-11-17T03:02:00.000Z', end: '2026-11-17T06:04:00.000Z', timeZone: 'Asia/Shanghai' })])
  })

  it('says how long a train takes across a time zone, from the clock at each end', () => {
    const eurostar: Journey = { line: 'Eurostar 9014', from: { name: 'London St Pancras International', timeZone: 'Europe/London' }, to: { name: 'Paris Gare du Nord', timeZone: 'Europe/Paris' }, departs: '2026-12-18T08:01', arrives: '2026-12-18T11:20' }
    render(card({ trains: [eurostar] }))
    expect(screen.getByLabelText('Train to Paris Gare du Nord')).toHaveTextContent('8:01 AM2 h 19Paris Gare du Nord11:20 AM')
  })

  it('names the station’s city in the event’s location where its name doesn’t', () => {
    const add = vi.fn()
    render(card({ trains: [{ ...on, from: { name: 'Ashby Halt', city: 'Mannheim', country: 'DE' } }] }, { onAddEvents: add }))
    fireEvent.click(screen.getByRole('button', { name: 'Add to calendar' }))
    expect(add).toHaveBeenCalledWith([expect.objectContaining({ location: 'Ashby Halt, Mannheim, Germany' })])
  })

  it('adds a table the calendar hasn’t', () => {
    const add = vi.fn()
    render(card({ restaurants: [chiaia] }, { onAddEvents: add }))
    const table = screen.getByLabelText('Reservation at Bellavista')
    expect(table).toHaveTextContent('BellavistaLindenstraße 16, 60322 Frankfurt am Main')
    expect(table).toHaveTextContent('TableSat, Nov 147:30 PM4 people')
    expect(table).toHaveTextContent('+49 69 5550142 · Booking TF9953204')
    fireEvent.click(screen.getByRole('button', { name: 'Add to calendar' }))
    expect(add).toHaveBeenCalledWith([
      {
        summary: 'Reservation at Bellavista',
        location: 'Lindenstraße 16, 60322 Frankfurt am Main',
        description: 'Bellavista\nLindenstraße 16, 60322 Frankfurt am Main\n+49 69 5550142\n\nSat, Nov 14, 2026 7:30 PM\n4 people\nBooking TF9953204',
        start: new Date('2026-11-14T19:30').toISOString(),
        end: new Date('2026-11-14T21:30').toISOString(),
        allDay: false,
      },
    ])
  })

  it('asks before adding only what Gmail may still add', () => {
    const add = vi.fn()
    const soon = new Date(Date.now() + 5 * 60_000).toISOString()
    const { unmount } = render(card({ restaurants: [chiaia], gmailAdds: soon }, { onAddEvents: add }))
    fireEvent.click(screen.getByRole('button', { name: 'Add to calendar' }))
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Gmail usually adds this itself')
    expect(add).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /Add anyway/ }))
    expect(add).toHaveBeenCalledTimes(1)
    unmount()
    render(card({ restaurants: [chiaia], gmailAdds: new Date(Date.now() - 1000).toISOString() }, { onAddEvents: add }))
    fireEvent.click(screen.getByRole('button', { name: 'Add to calendar' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(add).toHaveBeenCalledTimes(2)
  })

  it('shows where a ticket sits, and the way to an appointment', async () => {
    const server = new FakeServer({ accounts: [account('a1', 'me@example.com', 'Me')] }).install()
    server.on('POST maps', () => ({}))
    render(card({ tickets: [game], appointments: [bike] }))
    expect(screen.getByLabelText(game.name)).toHaveTextContent('Section 112 · Row 10 · Seats 5, 6 · Booking 41-59324/LB7')
    // Each card's kind before its name, as its event in the calendar has it.
    expect([...document.querySelectorAll('.booked-head svg')].map((s) => s.getAttribute('aria-label'))).toEqual(['Ticket', 'Appointment'])
    fireEvent.click(screen.getAllByRole('button', { name: 'Directions' })[1])
    await waitFor(() => expect(server.requests('POST maps')[0]?.body).toEqual({ place: bike.address }))
  })

  it('says it in German', () => {
    setLanguage('de')
    render(card({ tickets: [game], appointments: [bike] }))
    expect(screen.getByLabelText('Termin bei Swapfiets')).toHaveTextContent('TerminDo., 12. Nov.')
    expect(screen.getByLabelText(game.name)).toHaveTextContent('Block 112 · Reihe 10 · Plätze 5, 6')
  })

  it('asks again as the calendars change', async () => {
    const server = new FakeServer({ accounts: [account('a1', 'me@example.com', 'Me')] }).install()
    server.on('GET bookings', () => ({ appointments: [{ ...bike, event: { ...event, summary: 'Appointment with Swapfiets' } }] }))
    const { rerender } = render(card({ appointments: [bike] }, { onShowEvent: () => {} }))
    expect(screen.queryByRole('button', { name: 'Show in calendar' })).toBeNull()
    rerender(card({ appointments: [bike] }, { version: 1, onShowEvent: () => {} }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Show in calendar' })).toBeInTheDocument())
  })
})
