import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { findSettings, SettingsWindow } from './Settings'

describe('Settings search', () => {
  it('finds a setting by the words it shows, or the ones people look for it by', () => {
    expect(findSettings('undo')[0]).toMatchObject({ label: 'Undo send', section: 'general' })
    expect(findSettings('dark').map((e) => e.section)).toContain('appearance')
    expect(findSettings('pgp')[0].section).toBe('advanced')
    expect(findSettings('  ')).toEqual([])
    expect(findSettings('zzzz')).toEqual([])
  })

  it('needs every word, and ranks what a setting is called above what it is also known by', () => {
    expect(findSettings('mail read')[0].label).toBe('Mark mail read')
    expect(findSettings('mail zzzz')).toEqual([])
    expect(findSettings('spell')[0].label).toBe('Check spelling as you type')
    expect(findSettings('vacation')[0].label).toBe('Days off')
    expect(findSettings('rules')[0].label).toBe('Saved searches')
    expect(findSettings('apperance')[0].section).toBe('appearance')
  })

  it('lists the results in place of the sections, and opens the one picked in its section', () => {
    const onSection = vi.fn()
    render(<SettingsWindow section="general" onSection={onSection} onClose={() => {}}>{null}</SettingsWindow>)
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search settings' }), { target: { value: 'sound' } })
    expect(screen.queryByRole('tab')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Play a sound/ }))
    expect(onSection).toHaveBeenCalledWith('notifications')
    expect(screen.getAllByRole('tab').length).toBeGreaterThan(5)
  })

  it('opens the first result with ↵ and says when there is none', () => {
    const onSection = vi.fn()
    render(<SettingsWindow section="general" onSection={onSection} onClose={() => {}}>{null}</SettingsWindow>)
    const field = screen.getByRole('searchbox')
    fireEvent.change(field, { target: { value: 'zzzz' } })
    expect(screen.getByText('No setting found.')).toBeTruthy()
    fireEvent.change(field, { target: { value: 'theme' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(onSection).toHaveBeenCalledWith('appearance')
  })

  it('leaves out a section hidden, as Booking is without a server people reach, and what it holds from the results', () => {
    const { rerender } = render(<SettingsWindow section="general" hidden={['booking']} onSection={() => {}} onClose={() => {}}>{null}</SettingsWindow>)
    expect(screen.queryByRole('tab', { name: 'Booking' })).toBeNull()
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'booking link' } })
    expect(screen.getByText('No setting found.')).toBeTruthy()
    rerender(<SettingsWindow section="general" onSection={() => {}} onClose={() => {}}>{null}</SettingsWindow>)
    expect(screen.getByRole('button', { name: /Your booking link/ })).toBeTruthy()
  })
})
