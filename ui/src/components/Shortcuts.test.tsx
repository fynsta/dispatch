import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { SHORTCUTS } from '../../../server/keys.ts'
import { Keys, keymapOf } from '../keys'
import { GROUPS, Shortcuts } from './Shortcuts'

describe('Shortcuts', () => {
  it('lists the keys by what they are for', () => {
    render(<Shortcuts onClose={() => {}} />)
    expect(screen.getByRole('heading', { name: 'Keyboard shortcuts' })).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Move around', 'Act', 'Write', 'Calendar', 'Tasks', 'People', 'Go to', 'Search for'])
    // The keys a line shows, each a key cap of its own.
    const keys = (label: string) => screen.getAllByText(label)[0].nextElementSibling
    const caps = (label: string) => [...keys(label)!.querySelectorAll('kbd')].map((k) => k.textContent)
    expect(keys('Next / previous')?.textContent).toBe('J / K')
    expect(caps('Next / previous')).toEqual(['J', 'K'])
    expect(keys('Delete')?.textContent).toBe('# or ⌘⌫')
    expect(keys('Unsubscribe')?.textContent).toBe('⌘U')
    expect(keys('Send later')?.textContent).toBe('⇧⌘↵')
    expect(keys('Trash')?.textContent).toBe('G then #')
    expect(caps('Trash')).toEqual(['G', '#'])
    expect(keys('Next / previous inbox')?.textContent).toBe('Tab / ⇧Tab')
    expect(keys('Mute / unmute')?.textContent).toBe('⇧M')
    expect(keys('Quote')?.textContent).toBe('⇧⌘9')
    expect(keys('Link, in a message')?.textContent).toBe('⌘K')
    // What search takes is written as it is typed, not as keys.
    expect(keys('With files')).toEqual(screen.getByText('has:attachment', { selector: 'code' }))
  })

  it('lists the composer’s keys as the reference does', () => {
    render(<Shortcuts onClose={() => {}} />)
    const keys = (label: string) => screen.getAllByText(label)[0].nextElementSibling?.textContent
    expect(keys('Send, and mark the conversation Done')).toBe('⌥⌘↵')
    expect(keys('Strikethrough / code')).toBe('⇧⌘X / ⌘E')
    expect(keys('Write with AI, once on; just after dictating, tidy up')).toBe('⌘J')
    expect(keys('Dictate: tap to start and stop, or hold; ⇧ for the other language')).toBe('⌘D / ⇧⌘D')
    expect(keys('In To, Cc or Bcc with nothing typed, select the last recipient')).toBe('← / ⌫')
    expect(keys('On a recipient: move it to the field above / below')).toBe('⌥↑ / ⌥↓')
  })

  it('lists every shortcut, those without a key for when one is given', () => {
    const listed = new Set(GROUPS.flatMap(([, lines]) => lines.flatMap(([ids]) => (typeof ids === 'string' ? [] : ids))))
    // The split inbox's line shows its first three tabs' keys for all of them.
    const missing = SHORTCUTS.filter((s) => !listed.has(s.id) && !/^split-\d$/.test(s.id))
    expect(missing.map((s) => s.id)).toEqual([])
  })

  it('shows a key given to a shortcut that had none, and the person’s menu by the keys set for it', () => {
    render(
      <Keys.Provider value={keymapOf({ filters: ['G Z'], 'person-into': ['⇧Y'] })}>
        <Shortcuts onClose={() => {}} />
      </Keys.Provider>,
    )
    expect(screen.getByText('Filters').nextElementSibling?.textContent).toBe('G then Z')
    expect(screen.getByText('What to do with the person shown, reading').nextElementSibling?.textContent).toBe('⇧Y then .')
  })

  it('leaves out the sections turned off', () => {
    render(<Shortcuts on={['mail', 'people', 'feeds']} onClose={() => {}} />)
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Move around', 'Act', 'Write', 'People', 'Go to', 'Search for'])
    expect(screen.queryByText('Show / hide the day')).toBeNull()
    expect(screen.queryByText('Calendar')).toBeNull()
    expect(screen.getByText('Inbox')).toBeInTheDocument()
  })

  it('shows the keys as they are now, and leaves out a line whose shortcuts have none', () => {
    render(
      <Keys.Provider value={keymapOf({ done: ['Y'], star: [] })}>
        <Shortcuts onClose={() => {}} />
      </Keys.Provider>,
    )
    expect(screen.getByText('Done (archive)').nextElementSibling?.textContent).toBe('Y')
    expect(screen.queryByText('Star')).toBeNull()
  })

  it('closes on a click beside it, not in it', () => {
    const onClose = vi.fn()
    const { container } = render(<Shortcuts onClose={onClose} />)
    fireEvent.mouseDown(screen.getByText('Keyboard shortcuts'))
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.mouseDown(container.querySelector('.scrim')!)
    expect(onClose).toHaveBeenCalledOnce()
  })
})
