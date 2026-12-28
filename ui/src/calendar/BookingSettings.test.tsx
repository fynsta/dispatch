import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BookingSettings } from './BookingSettings'
import type { CalendarInfo } from '../../../server/api/calendar.ts'

const HOURS = { 1: [['09:00', '17:00']] }
const CALENDARS = [
  { id: 'work', name: 'Work', source: 'a', hidden: false },
  { id: 'side', name: 'Side project', source: 'a', hidden: false },
  { id: 'holidays', name: 'Holidays', source: 'a', hidden: true },
] as CalendarInfo[]
let saved: unknown[]
beforeEach(() => {
  saved = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = String(url).replace(/^\/api\//, '')
      const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
      if (path === 'booking' && init?.method === 'PUT') return (saved.push(JSON.parse(String(init.body))), json({}))
      if (path === 'booking')
        return json({
          available: true,
          settings: { hours: HOURS, daysOff: [], notice: 240, ahead: 21, perDay: null, lengths: [30], gap: 0, busy: {}, bookedIn: 'work', title: '{name}', place: '', notes: '', name: 'Fynn', line: '' },
          personal: { id: 'fynn-abc234', open: true },
          url: 'https://book.example.com/book/fynn-abc234',
          main: {},
        })
      if (path === 'calendars/writable') return json(CALENDARS)
      return new Response('{}', { status: 404 })
    }),
  )
})
afterEach(() => vi.unstubAllGlobals())

const settle = () => act(async () => {})

describe('Busy in', () => {
  it('counts the calendars shown, and keeps only what differs', async () => {
    render(<BookingSettings calendars={CALENDARS} accounts={[]} onCopy={() => {}} />)
    await settle()
    await settle()
    const box = (name: string) => screen.getByRole('switch', { name }) as HTMLInputElement
    expect([box('Work').checked, box('Side project').checked, box('Holidays').checked]).toEqual([true, true, false])
    fireEvent.click(box('Side project'))
    await settle()
    expect(saved.at(-1)).toEqual({ busy: { side: false } })
    fireEvent.click(box('Holidays'))
    await settle()
    expect(saved.at(-1)).toEqual({ busy: { side: false, holidays: true } })
    fireEvent.click(box('Side project'))
    await settle()
    expect(saved.at(-1)).toEqual({ busy: { holidays: true } })
  })
})

describe('When', () => {
  it('saves a time picked for the hours, and today as a day off that comes back every year', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 10, 20, 12) })
    render(<BookingSettings calendars={CALENDARS} accounts={[]} onCopy={() => {}} />)
    await settle()
    await settle()
    const from = screen.getByRole('combobox', { name: 'From' })
    fireEvent.focus(from)
    fireEvent.change(from, { target: { value: '10:00' } })
    fireEvent.keyDown(from, { key: 'Enter' })
    await settle()
    expect(saved.at(-1)).toEqual({ hours: { ...HOURS, 1: [['10:00', '17:00']] } })
    expect(screen.getByRole('button', { name: 'Add hours on Monday' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Add days off/ }))
    await settle()
    expect(saved.at(-1)).toEqual({ daysOff: [{ from: '2026-11-20', to: '2026-11-20' }] })
    expect(screen.getByRole('button', { name: 'First day off' })).toHaveTextContent('Today')
    fireEvent.click(screen.getByRole('checkbox', { name: 'Every year' }))
    await settle()
    expect(saved.at(-1)).toEqual({ daysOff: [{ from: '2026-11-20', to: '2026-11-20', yearly: true }] })
    vi.useRealTimers()
  })
})
