import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setLanguage } from '../i18n'
import { TimePicker } from './TimePicker'

describe('TimePicker', () => {
  afterEach(() => setLanguage('en'))

  it('lists the day every quarter hour from its time', () => {
    const picked = vi.fn()
    render(<TimePicker label="Start time" value="12:45" onChange={picked} />)
    const field = screen.getByRole('combobox', { name: 'Start time' })
    fireEvent.focus(field)
    const list = screen.getByRole('listbox')
    expect(list.children).toHaveLength(96)
    expect(screen.getByRole('option', { selected: true })).toHaveClass('time-picker-at')
    fireEvent.mouseDown(list.children[58])
    expect(picked).toHaveBeenCalledWith('14:30')
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('moves through the list with the arrows, and Esc doesn’t reach the editor', () => {
    const picked = vi.fn()
    const outside = vi.fn()
    render(
      <div onKeyDown={outside}>
        <TimePicker label="Start time" value="09:00" onChange={picked} />
      </div>,
    )
    const field = screen.getByRole('combobox')
    fireEvent.focus(field)
    fireEvent.keyDown(field, { key: 'ArrowDown' })
    fireEvent.keyDown(field, { key: 'ArrowDown' })
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(picked).toHaveBeenCalledWith('09:30')
    fireEvent.focus(field)
    fireEvent.keyDown(field, { key: 'Escape' })
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(outside).not.toHaveBeenCalled()
  })

  it('keeps a time off the quarter hours on ↵ with nothing typed or picked', () => {
    const picked = vi.fn()
    render(<TimePicker label="Start time" value="14:07" onChange={picked} />)
    const field = screen.getByRole('combobox')
    fireEvent.focus(field)
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(picked).not.toHaveBeenCalled()
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('takes a time typed again after ↵', () => {
    const picked = vi.fn()
    render(<TimePicker label="Start time" value="09:00" onChange={picked} />)
    const field = screen.getByRole('combobox')
    fireEvent.focus(field)
    fireEvent.change(field, { target: { value: '10:00' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    fireEvent.change(field, { target: { value: '11:00' } })
    fireEvent.blur(field)
    expect(picked.mock.calls).toEqual([['10:00'], ['11:00']])
  })

  it('takes a time typed as people type them', () => {
    const picked = vi.fn()
    render(<TimePicker label="End time" value="09:00" onChange={picked} />)
    const field = screen.getByRole('combobox')
    fireEvent.focus(field)
    fireEvent.change(field, { target: { value: '2:20pm' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(picked).toHaveBeenLastCalledWith('14:20')
    setLanguage('de')
    fireEvent.focus(field)
    fireEvent.change(field, { target: { value: '17 Uhr' } })
    fireEvent.blur(field)
    expect(picked).toHaveBeenLastCalledWith('17:00')
    fireEvent.focus(field)
    fireEvent.change(field, { target: { value: 'soon' } })
    fireEvent.blur(field)
    expect(picked).toHaveBeenCalledTimes(2)
    expect(field).not.toHaveValue('soon')
  })
})
