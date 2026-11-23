import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setLanguage } from '../i18n'
import { DatePicker } from './DatePicker'

afterEach(() => setLanguage('en'))

describe('DatePicker', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 9, 1) }))
  afterEach(() => vi.useRealTimers())

  it('shows its day in words, and picks another from the month with a click', () => {
    const picked = vi.fn()
    render(<DatePicker label="Start date" value="2026-11-08" onChange={picked} />)
    const value = screen.getByRole('button', { name: 'Start date' })
    expect(value).toHaveTextContent('Sun, Nov 8')
    fireEvent.click(value)
    expect(screen.getByRole('dialog', { name: 'Start date' })).toHaveTextContent('November 2026')
    expect(screen.getByRole('gridcell', { name: 'Sunday, November 8, 2026' })).toHaveAttribute('aria-selected', 'true')
    fireEvent.click(screen.getByRole('gridcell', { name: 'Thursday, November 12, 2026' }))
    expect(picked).toHaveBeenCalledWith('2026-11-12')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('moves by days, weeks and months with the keys, and Esc doesn’t reach the editor', () => {
    const picked = vi.fn()
    const outside = vi.fn()
    render(
      <div onKeyDown={outside}>
        <DatePicker label="Start date" value="2026-01-31" onChange={picked} />
      </div>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Start date' }))
    const month = screen.getByRole('dialog')
    expect(document.activeElement).toHaveAccessibleName('Saturday, January 31, 2026')
    fireEvent.keyDown(month, { key: 'PageDown' })
    expect(document.activeElement).toHaveAccessibleName('Saturday, February 28, 2026')
    fireEvent.keyDown(month, { key: 'ArrowDown' })
    fireEvent.keyDown(month, { key: 'ArrowLeft' })
    expect(document.activeElement).toHaveAccessibleName('Friday, March 6, 2026')
    fireEvent.keyDown(month, { key: 'Enter' })
    expect(picked).toHaveBeenCalledWith('2026-03-06')
    fireEvent.click(screen.getByRole('button', { name: 'Start date' }))
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(outside).not.toHaveBeenCalled()
  })

  it('offers no day before its first', () => {
    render(<DatePicker label="End date" value="2026-11-10" min="2026-11-08" onChange={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'End date' }))
    expect(screen.getByRole('gridcell', { name: 'Saturday, November 7, 2026' })).toBeDisabled()
    expect(screen.getByRole('gridcell', { name: 'Sunday, November 8, 2026' })).toBeEnabled()
  })

  it('says its day and month in German', () => {
    setLanguage('de')
    render(<DatePicker label="Beginn" value="2026-11-08" onChange={() => {}} />)
    expect(screen.getByRole('button', { name: 'Beginn' })).toHaveTextContent('So., 8. Nov.')
    fireEvent.click(screen.getByRole('button', { name: 'Beginn' }))
    expect(screen.getByRole('button', { name: 'Monat danach' })).toBeInTheDocument()
  })
})
