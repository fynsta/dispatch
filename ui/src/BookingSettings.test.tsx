import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BookingSettings } from './BookingSettings'

const HOURS = { 1: [['09:00', '17:00']] }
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
      if (path === 'calendars' || path === 'calendars/writable')
        return json([
          { id: 'work', name: 'Work', source: 'a', hidden: false },
          { id: 'side', name: 'Side project', source: 'a', hidden: false },
          { id: 'holidays', name: 'Holidays', source: 'a', hidden: true },
        ])
      return new Response('{}', { status: 404 })
    }),
  )
})
afterEach(() => vi.unstubAllGlobals())

const settle = () => act(async () => {})

describe('Busy in', () => {
  it('counts the calendars shown, and keeps only what differs, so one added later follows the default', async () => {
    render(<BookingSettings onCopy={() => {}} />)
    await settle()
    await settle()
    const box = (name: string) => screen.getByRole('checkbox', { name }) as HTMLInputElement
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
