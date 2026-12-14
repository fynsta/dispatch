import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Availability } from './Availability'

const NOW = new Date('2026-10-21T08:00:00Z')
const free = ['2026-10-22', '2026-10-23', '2026-10-26', '2026-10-27'].flatMap((day) => [
  { start: `${day}T08:00:00.000Z`, end: `${day}T08:30:00.000Z` },
  { start: `${day}T12:00:00.000Z`, end: `${day}T12:30:00.000Z` },
])
const settings = { hours: { 1: [['09:00', '17:00']] }, daysOff: [], notice: 0, ahead: 21, perDay: null, lengths: [30, 60], gap: 0, busy: {}, bookedIn: null, title: '{name}', place: '', notes: '', name: 'Fynn', line: '' }

let posted: unknown[]
beforeEach(() => {
  vi.setSystemTime(NOW)
  posted = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = String(url).replace(/^\/api\//, '')
      const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
      if (path === 'booking') return json({ available: true, settings: { ...settings, bookedIn: 'cal-home' }, personal: { id: 'fynn-abc234', open: true }, url: 'https://book.example.com/book/fynn-abc234', main: { work: 'cal-work' } })
      if (path === 'calendars/writable') return json([{ id: 'cal-home', name: 'Home', source: 'home', color: null, writable: true, hidden: false, error: null, checked: null }, { id: 'cal-work', name: 'Work', source: 'work', color: null, writable: true, hidden: false, error: null, checked: null }])
      if (path.startsWith('booking/free')) return json({ free, busy: [{ start: '2026-10-22T09:00:00.000Z', end: '2026-10-22T10:00:00.000Z', allDay: false }], hours: { 1: [['09:00', '17:00']] }, zone: 'Europe/Berlin' })
      if (path === 'booking/links') {
        posted.push(JSON.parse(String(init?.body)))
        return json({ id: 'o-7hq2mw', url: 'https://book.example.com/book/o-7hq2mw', made: '', until: '', length: 30, days: [], to: [], calendar: null, booked: null })
      }
      return new Response('{}', { status: 404 })
    }),
  )
})
afterEach(() => vi.unstubAllGlobals())

const settle = () => act(async () => {})

describe('Share availability', () => {
  it('shows two weeks and offers the days with free times', async () => {
    const onInsert = vi.fn()
    render(<Availability accounts={[]} to={['anna@example.com']} accountId="work" onInsert={onInsert} onClose={() => {}} />)
    await settle()
    await settle()
    const days = [...document.querySelectorAll<HTMLButtonElement>('.availability-day')]
    expect(days.map((d) => d.querySelector('.availability-date')!.textContent).slice(0, 7)).toEqual(['Today', 'Tomorrow', 'Friday', 'Saturday', 'Sunday', 'Monday', 'Tuesday'])
    expect(days).toHaveLength(14)
    expect(days.filter((d) => !d.disabled)).toHaveLength(4)
    fireEvent.click(screen.getByRole('button', { name: /Friday/ }))
    expect(screen.getByRole('button', { name: /Friday/ }).getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(screen.getByRole('switch', { name: 'Also as text' }))
    expect(screen.getByRole('button', { name: /Cancel/ }).querySelector('kbd')).toHaveTextContent('Esc')
    expect(screen.getByRole('button', { name: /Put in/ }).querySelector('kbd')).toHaveTextContent('↵')
    fireEvent.click(screen.getByRole('button', { name: /Put in/ }))
    await settle()
    expect(posted).toEqual([{ length: 30, days: ['2026-10-22', '2026-10-26', '2026-10-27'], to: ['anna@example.com'], calendar: 'cal-work' }])
    const [text] = onInsert.mock.calls[0]
    expect(text.split('\n')).toEqual(['Pick a time that suits you: https://book.example.com/book/o-7hq2mw', '', expect.stringMatching(/^- Thu.*22.*10:00.* – 10:30/), expect.stringMatching(/^- Mon.*26.*9:00.* – 9:30/), expect.stringMatching(/^- Tue.*27/)])
  })

  it('from the calendar, makes a link for anyone to copy, and offers one’s own', async () => {
    const onInsert = vi.fn()
    const onCopyOwn = vi.fn()
    render(<Availability copying accounts={[]} to={[]} accountId="work" ownLink="https://book.example.com/book/fynn-abc234" onInsert={onInsert} onCopyOwn={onCopyOwn} onClose={() => {}} />)
    await settle()
    await settle()
    expect(screen.getByRole('dialog', { name: 'Get a booking link' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Copy your own link/ }))
    expect(onCopyOwn).toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /Copy link/ }))
    await settle()
    expect(posted).toEqual([{ length: 30, days: ['2026-10-22', '2026-10-23', '2026-10-26', '2026-10-27'], to: [], calendar: 'cal-work' }])
    expect(onInsert.mock.calls[0][0]).toBe('https://book.example.com/book/o-7hq2mw')
  })

  it('asks the server again for another length or calendar, beginning with the default calendar', async () => {
    render(<Availability accounts={[]} to={[]} accountId="other" onInsert={() => {}} onClose={() => {}} />)
    await settle()
    await settle()
    const asked = () => vi.mocked(fetch).mock.calls.map(([url]) => String(url))
    expect(asked()).toContain('/api/booking/free?length=30&calendar=cal-home')
    fireEvent.click(screen.getByRole('radio', { name: '1 h' }))
    await settle()
    expect(asked()).toContain('/api/booking/free?length=60&calendar=cal-home')
    fireEvent.change(screen.getByRole('combobox', { name: 'Booked in' }), { target: { value: 'cal-work' } })
    await settle()
    expect(asked()).toContain('/api/booking/free?length=60&calendar=cal-work')
  })
})
