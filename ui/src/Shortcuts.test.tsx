import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Keys, keymapOf } from './keys'
import { Shortcuts } from './Shortcuts'

describe('Shortcuts', () => {
  it('lists the keys by what they are for', () => {
    render(<Shortcuts onClose={() => {}} />)
    expect(screen.getByRole('heading', { name: 'Keyboard shortcuts' })).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Move around', 'Act', 'Write', 'Calendar', 'Tasks', 'Go to', 'Search for'])
    const row = (key: string) => screen.getAllByText(key, { selector: 'kbd' })[0].parentElement?.textContent
    expect(row('J / K')).toBe('J / KNext / previous')
    expect(row('# or ⌘⌫')).toBe('# or ⌘⌫Delete')
    expect(row('⌘U')).toBe('⌘UUnsubscribe')
    expect(row('⌘⇧↵')).toBe('⌘⇧↵Send later')
    expect(row('G then #')).toBe('G then #Trash')
    expect(row('Tab / ⇧Tab')).toBe('Tab / ⇧TabNext / previous inbox')
    expect(row('⇧M')).toBe('⇧MMute / unmute')
    expect(row('⌘⇧9')).toBe('⌘⇧9Quote')
    expect(row('has:attachment')).toBe('has:attachmentWith files')
  })

  it('shows the keys as they are now, and leaves out a line whose shortcuts have none', () => {
    render(
      <Keys.Provider value={keymapOf({ done: ['Y'], star: [] })}>
        <Shortcuts onClose={() => {}} />
      </Keys.Provider>,
    )
    expect(screen.getByText('Y', { selector: 'kbd' }).parentElement?.textContent).toBe('YDone (archive)')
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
