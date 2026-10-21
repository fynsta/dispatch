import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Shortcuts } from './Shortcuts'

describe('Shortcuts', () => {
  it('lists the keys by what they are for', () => {
    render(<Shortcuts onClose={() => {}} />)
    expect(screen.getByRole('heading', { name: 'Keyboard shortcuts' })).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Move around', 'Act', 'Write', 'Calendar', 'Go to', 'Search for'])
    const row = (key: string) => screen.getByText(key, { selector: 'kbd' }).parentElement?.textContent
    expect(row('J / K')).toBe('J / KNext / previous')
    expect(row('⌘U')).toBe('⌘UUnsubscribe')
    expect(row('⌘⇧↵')).toBe('⌘⇧↵Send later')
    expect(row('G then #')).toBe('G then #Trash')
    expect(row('Tab / ⇧Tab')).toBe('Tab / ⇧TabNext / previous inbox')
    expect(row('is:other')).toBe('is:otherLists and machines; is:important, people')
    expect(row('⇧M')).toBe('⇧MMute / unmute')
    expect(row('⌘⇧9')).toBe('⌘⇧9Quote')
    expect(row('has:attachment')).toBe('has:attachmentWith files')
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
