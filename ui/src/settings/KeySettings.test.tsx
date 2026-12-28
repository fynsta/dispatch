import { act, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ShortcutSettings } from './KeySettings'
import type { Keymap } from '../../../server/keys.ts'

function setup(keys?: Keymap, closed = false, extensions: { id: string; label: string; group: string }[] = []) {
  const onSave = vi.fn()
  function Host() {
    const [saved, setSaved] = useState(keys)
    return <ShortcutSettings keys={saved} extensions={extensions} onSave={(k) => (onSave(k), setSaved(k))} />
  }
  render(<Host />)
  if (!closed) screen.getAllByRole('button', { expanded: false }).forEach((group) => fireEvent.click(group))
  return onSave
}

const button = (name: string) => screen.getByRole('button', { name })
const press = (key: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(document.activeElement!, { key, ...init })
const said = () => screen.getByRole('status').textContent
const keysOf = (label: string) =>
  [...screen.getByText(label, { selector: '.key-row > span' }).parentElement!.querySelectorAll('button.key kbd')].map((k) => k.textContent)

afterEach(() => vi.useRealTimers())

describe('Settings → Shortcuts', () => {
  it('lists every shortcut with its keys, in groups', () => {
    setup(undefined, true)
    expect(screen.getAllByRole('button', { expanded: false }).map((b) => b.textContent!.replace(/\d+$/, ''))).toEqual(['Move around', 'Act', 'Go to', 'Calendar', 'Tasks', 'People', 'More'])
    expect(document.querySelectorAll('.key-row')).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: /^Act/ }))
    expect(screen.getByRole('button', { name: /^Act/ })).toHaveAttribute('aria-expanded', 'true')
    expect(keysOf('Delete')).toEqual(['#', '⌘⌫'])
    fireEvent.click(screen.getByRole('button', { name: /^Go to/ }))
    fireEvent.click(screen.getByRole('button', { name: /^More/ }))
    expect(keysOf('Inbox')).toEqual(['G I'])
    expect(keysOf('Save as PDF')).toEqual([])
  })

  it('lists extensions’ commands under their extension', () => {
    const onSave = setup(undefined, false, [{ id: 'extension cleanup clean-up', label: 'Clean up mail…', group: 'Clean up mail' }])
    expect(screen.getByRole('button', { name: /^Clean up mail/ })).toHaveAttribute('aria-expanded', 'true')
    expect(keysOf('Clean up mail…')).toEqual([])
    fireEvent.click(button('Add a key to Clean up mail…'))
    press('s', { metaKey: true, shiftKey: true })
    expect(onSave).toHaveBeenLastCalledWith({ 'extension cleanup clean-up': ['⇧⌘S'], 'save-attachments': [] })
    expect(keysOf('Clean up mail…')).toEqual(['⇧⌘S'])
    expect(said()).toMatch(/^⇧⌘S is Clean up mail…’s now, no longer /)
  })

  it('puts a key pressed in place of the one clicked', () => {
    const onSave = setup()
    fireEvent.click(button('Change ⇧U for Mark read / unread'))
    expect(keysOf('Mark read / unread')).toEqual(['Press keys'])
    press('u', { metaKey: true, shiftKey: true })
    expect(onSave).toHaveBeenLastCalledWith({ read: ['⇧⌘U'] })
    expect(keysOf('Mark read / unread')).toEqual(['⇧⌘U'])
  })

  it('moves a key another shortcut had, and says so', () => {
    const onSave = setup()
    fireEvent.click(button('Add a key to Done (archive)'))
    vi.useFakeTimers()
    press('s')
    act(() => void vi.advanceTimersByTime(1000))
    expect(onSave).toHaveBeenLastCalledWith({ done: ['E', 'S'], star: [] })
    expect(said()).toBe('S is Done (archive)’s now, no longer Star’s')
  })

  it('gives a key back when the shortcut that took it lets go', () => {
    const onSave = setup()
    fireEvent.click(button('Add a key to Done (archive)'))
    vi.useFakeTimers()
    press('s')
    act(() => void vi.advanceTimersByTime(1000))
    expect(keysOf('Star')).toEqual([])
    fireEvent.click(button('Change S for Done (archive)'))
    press('y', { metaKey: true })
    expect(keysOf('Star')).toEqual(['S'])
    expect(said()).toBe('Star’s key is back')
    expect(onSave).toHaveBeenLastCalledWith({ done: ['E', '⌘Y'] })
  })

  it('gives it back when the one that took it is reset or has it removed', () => {
    const onSave = setup()
    fireEvent.click(button('Add a key to Done (archive)'))
    vi.useFakeTimers()
    press('s')
    act(() => void vi.advanceTimersByTime(1000))
    fireEvent.click(button('Remove S from Done (archive)'))
    expect(onSave).toHaveBeenLastCalledWith({})
    expect(keysOf('Star')).toEqual(['S'])
    fireEvent.click(button('Remove S from Star'))
    fireEvent.click(button('Add a key to Done (archive)'))
    press('s')
    act(() => void vi.advanceTimersByTime(1000))
    fireEvent.click(button('Reset Done (archive)'))
    expect(keysOf('Star')).toEqual([])
  })

  it('gives it back when the shortcut that took it is reset', () => {
    setup()
    fireEvent.click(button('Add a key to Done (archive)'))
    vi.useFakeTimers()
    press('s')
    act(() => void vi.advanceTimersByTime(1000))
    expect(keysOf('Star')).toEqual([])
    fireEvent.click(button('Reset Done (archive)'))
    expect(keysOf('Done (archive)')).toEqual(['E'])
    expect(keysOf('Star')).toEqual(['S'])
  })

  it('makes a sequence of two keys pressed one after the other', () => {
    const onSave = setup()
    fireEvent.click(button('Add a key to Show original'))
    press('g')
    expect(keysOf('Show original')).toEqual(['⌥⌘U', 'G …'])
    press('o')
    expect(onSave).toHaveBeenLastCalledWith({ source: ['⌥⌘U', 'G O'] })
  })

  it('refuses a sequence that starts with a key of the same shortcut', () => {
    const onSave = setup()
    fireEvent.click(button('Add a key to Done (archive)'))
    press('e')
    press('x')
    expect(onSave).not.toHaveBeenCalled()
    expect(keysOf('Done (archive)')).toEqual(['E'])
    expect(said()).toBe('Done (archive) can’t have both E and E then X')
  })

  it('waits for the second key after one that starts sequences', () => {
    const onSave = setup()
    fireEvent.click(button('Add a key to Filters'))
    vi.useFakeTimers()
    press('g')
    act(() => void vi.advanceTimersByTime(5000))
    expect(onSave).not.toHaveBeenCalled()
    press('z')
    expect(onSave).toHaveBeenLastCalledWith({ filters: ['G Z'] })
    expect(keysOf('Inbox')).toEqual(['G I'])
  })

  it('refuses the keys that always do what they do, and stops with Esc', () => {
    const onSave = setup()
    fireEvent.click(button('Add a key to Snooze'))
    press('Tab')
    expect(said()).toBe('Tab always does what it does')
    fireEvent.click(button('Add a key to Snooze'))
    press('Escape')
    expect(keysOf('Snooze')).toEqual(['H'])
    expect(onSave).not.toHaveBeenCalled()
  })

  it('refuses a key without two of ⌘, ⌃ and ⌥ for the shortcut that works from any app, and gives it to another', () => {
    const onSave = setup()
    fireEvent.click(button('Change ⌃⌥B for New event, from any app'))
    press('y')
    expect(said()).toBe('Y needs two of ⌘, ⌃ and ⌥ to work from any app')
    fireEvent.click(button('Add a key to New event, from any app'))
    press('z', { metaKey: true })
    expect(said()).toBe('⌘Z needs two of ⌘, ⌃ and ⌥ to work from any app')
    fireEvent.click(button('Add a key to New event, from any app'))
    press('ü', { metaKey: true, altKey: true, code: 'BracketLeft' })
    expect(said()).toBe('⌥⌘ü can’t work from any app')
    expect(keysOf('New event, from any app')).toEqual(['⌃⌥B'])
    expect(onSave).not.toHaveBeenCalled()
    vi.useFakeTimers()
    fireEvent.click(button('Add a key to Star'))
    press('y')
    act(() => void vi.advanceTimersByTime(1000))
    expect(onSave).toHaveBeenLastCalledWith({ star: ['S', 'Y'] })
    fireEvent.click(button('Change ⌃⌥B for New event, from any app'))
    press('n', { ctrlKey: true, altKey: true, code: 'KeyN' })
    expect(onSave).toHaveBeenLastCalledWith({ star: ['S', 'Y'], capture: ['⌃⌥N'] })
  })

  it('saves nothing when a click comes between the keys', () => {
    const onSave = setup()
    fireEvent.click(button('Add a key to Show original'))
    vi.useFakeTimers()
    press('q')
    act(() => (document.activeElement as HTMLElement).blur())
    act(() => void vi.advanceTimersByTime(5000))
    expect(onSave).not.toHaveBeenCalled()
    expect(keysOf('Show original')).toEqual(['⌥⌘U'])
  })

  it('stops with Esc after the first key, saving nothing', () => {
    const onSave = setup()
    fireEvent.click(button('Add a key to Show original'))
    press('q')
    press('Escape')
    expect(keysOf('Show original')).toEqual(['⌥⌘U'])
    expect(onSave).not.toHaveBeenCalled()
  })

  it('refuses a key that always does something as a second key', () => {
    const onSave = setup()
    for (const [second, init, said_] of [
      ['Enter', {}, '↵ always does what it does'],
      ['Tab', {}, 'Tab always does what it does'],
      ['q', { metaKey: true }, '⌘Q is the Mac’s'],
    ] as const) {
      fireEvent.click(button('Add a key to Show original'))
      press('q')
      press(second, init)
      expect(said()).toBe(said_)
    }
    expect(onSave).not.toHaveBeenCalled()
  })

  it('removes a key, resets a shortcut, and resets them all', () => {
    const onSave = setup({ done: ['Y'], star: [] })
    fireEvent.click(button('Remove ⌘⌫ from Delete'))
    expect(onSave).toHaveBeenLastCalledWith({ done: ['Y'], star: [], delete: ['#'] })
    fireEvent.click(button('Reset Star'))
    expect(keysOf('Star')).toEqual(['S'])
    fireEvent.click(button('Reset all'))
    expect(onSave).toHaveBeenLastCalledWith({})
    expect(keysOf('Done (archive)')).toEqual(['E'])
  })

  it('finds a shortcut by what it does or by its key', () => {
    setup(undefined, true)
    expect(document.querySelectorAll('.key-row')).toHaveLength(0)
    fireEvent.change(screen.getByRole('searchbox', { name: 'Find a shortcut or a key' }), { target: { value: 'reply' } })
    expect([...document.querySelectorAll('.key-row > span')].map((s) => s.textContent)).toEqual(['Reply', 'Reply all', 'Reply to list', 'Reply by voice', 'Auto-reply'])
    fireEvent.change(screen.getByRole('searchbox', { name: 'Find a shortcut or a key' }), { target: { value: '⌘u' } })
    expect([...document.querySelectorAll('.key-row > span')].map((s) => s.textContent)).toEqual(['Unsubscribe'])
  })

  it('clears the search with Esc before Settings closes', () => {
    setup(undefined, true)
    const closes = vi.fn()
    document.addEventListener('keydown', closes)
    const search = screen.getByRole('searchbox', { name: 'Find a shortcut or a key' })
    fireEvent.change(search, { target: { value: 'reply' } })
    fireEvent.keyDown(search, { key: 'Escape' })
    expect(search).toHaveValue('')
    expect(closes).not.toHaveBeenCalled()
    document.removeEventListener('keydown', closes)
  })
})
