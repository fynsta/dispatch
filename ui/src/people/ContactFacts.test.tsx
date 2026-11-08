import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { standIn } from '../../../test/stand-in'
import * as api from '../api'
import { ContactFacts } from './ContactFacts'

vi.mock('../api', { spy: true })

beforeEach(() => standIn(api, { call: async () => ({}) }))
afterEach(() => {
  vi.useRealTimers()
  vi.mocked(api.call).mockClear()
})

const details = {
  phones: [
    { kind: 'mobile' as const, value: '+49 170 1' },
    { kind: 'work' as const, value: '+49 30 2' },
  ],
  places: [{ kind: 'home' as const, street: 'Torstraße 1', city: 'Berlin', region: '', postalCode: '10119', country: 'Germany' }],
  birthday: '1990-05-17',
  websites: ['https://www.anna.example/'],
  notes: 'Tea, no coffee',
}
const shown = (onCopy = vi.fn()) => render(<dl className="person-facts"><ContactFacts details={details} onCopy={onCopy} /></dl>)

describe('what a saved contact holds besides, in the person panel', () => {
  it('copies a number, shows a postal address in Maps, and opens a website', () => {
    const onCopy = vi.fn()
    shown(onCopy)
    fireEvent.click(screen.getByRole('button', { name: /^\+49 170 1/ }))
    expect(onCopy).toHaveBeenCalledWith('+49 170 1')
    expect(screen.getByRole('button', { name: /^\+49 30 2/ }).textContent).toBe('+49 30 2Work')
    fireEvent.click(screen.getByRole('button', { name: /Torstraße/ }))
    expect(api.call).toHaveBeenCalledWith('POST /api/maps', { place: 'Torstraße 1, 10119 Berlin, Germany' })
    expect(screen.getByRole('link', { name: 'anna.example' })).toHaveAttribute('href', 'https://www.anna.example/')
    expect(screen.getByText('Tea, no coffee')).toBeTruthy()
  })

  it('says how soon their birthday is while it is a month away, and else how old they are', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 4, 14, 9))
    const { unmount } = shown()
    expect(screen.getByText('Turns 36 in 3 days')).toBeTruthy()
    unmount()
    vi.setSystemTime(new Date(2026, 4, 17, 9))
    const today = shown()
    expect(screen.getByText('Turns 36 today')).toBeTruthy()
    today.unmount()
    vi.setSystemTime(new Date(2026, 8, 1, 9))
    shown()
    expect(screen.getByText('36 years old')).toBeTruthy()
  })
})
