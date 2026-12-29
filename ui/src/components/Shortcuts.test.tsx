import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SHORTCUTS } from '../../../server/keys.ts'
import { setLanguage } from '../i18n'
import { Keys, keymapOf } from '../keys'
import { GROUPS, Shortcuts } from './Shortcuts'

const EVERY_SECTION = ['mail', 'calendar', 'tasks', 'people', 'feeds']

afterEach(() => setLanguage('en'))

const keys = (label: string) => screen.getAllByText(label)[0].closest('.shortcuts-line')!.querySelector('.shortcuts-caps, code')

describe('Shortcuts', () => {
  it('lists the keys by what they are for', () => {
    render(<Shortcuts on={EVERY_SECTION} onClose={() => {}} />)
    expect(screen.getByRole('heading', { name: 'Keyboard shortcuts' })).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Move around', 'Act', 'Write', 'Calendar', 'Tasks', 'People', 'Go to', 'Search for'])
    const caps = (label: string) => [...keys(label)!.querySelectorAll('kbd')].map((k) => k.textContent)
    expect(keys('Next / previous inbox')?.textContent).toBe('Tab / ⇧Tab')
    expect(caps('Select all')).toEqual(['⌘A'])
    expect(keys('Delete')?.textContent).toBe('# or ⌘⌫')
    expect(keys('Unsubscribe')?.textContent).toBe('⌘U')
    expect(keys('Send later')?.textContent).toBe('⇧⌘↵')
    expect(keys('Trash')?.textContent).toBe('G then #')
    expect(caps('Trash')).toEqual(['G', '#'])
    expect(keys('Mute / unmute')?.textContent).toBe('⇧M')
    expect(keys('Quote')?.textContent).toBe('⇧⌘9')
    expect(keys('With files')).toEqual(screen.getByText('has:attachment', { selector: 'code' }))
  })

  it('lists the composer’s keys as the reference does', () => {
    render(<Shortcuts on={EVERY_SECTION} onClose={() => {}} />)
    const text = (label: string) => keys(label)?.textContent
    expect(text('Send, and mark the conversation done')).toBe('⌥⌘↵')
    expect(text('Strikethrough / code')).toBe('⇧⌘X / ⌘E')
    expect(text('Text color / alignment')).toBe('⌥⌘C / ⌥⌘A')
    expect(text('Heading')).toBe('⌥⌘1')
    expect(text('Add a table / change the one you’re in')).toBe('⇧⌘T')
    expect(text('Attach files')).toBe('⇧⌘A')
    expect(text('Write with AI, once on; just after dictating, tidy up')).toBe('⌘J')
    expect(text('Dictate: tap to start and stop, or hold; ⇧ for the other language')).toBe('⌘D / ⇧⌘D')
    expect(text('In To, Cc or Bcc with nothing typed, select the last recipient')).toBe('← / ⌫')
    expect(text('On a recipient: move it to the field above / below')).toBe('⌥↑ / ⌥↓')
  })

  it('names the space bar in German', () => {
    setLanguage('de')
    render(<Shortcuts on={EVERY_SECTION} onClose={() => {}} />)
    expect(keys('Seite nach unten / oben')?.textContent).toBe('Leertaste / ⇧Leertaste')
  })

  it('shows the other keys that do the same as key caps', () => {
    render(<Shortcuts on={EVERY_SECTION} onClose={() => {}} />)
    expect(keys('Next / previous')?.textContent).toBe('J / K or ↓ / ↑')
    expect(keys('Open')?.textContent).toBe('O or ↵')
    expect(keys('Back to the list')?.textContent).toBe('U or Esc')
    expect(screen.queryByText(/also (↵|Esc|↓)/)).toBeNull()
  })

  it('shows where a shortcut works apart from what it does', () => {
    render(<Shortcuts on={EVERY_SECTION} onClose={() => {}} />)
    const line = screen.getByText('Page down / up').closest('.shortcuts-line')!
    expect(line.querySelector('.shortcuts-where')?.textContent).toBe('reading')
    expect(keys('Link')?.textContent).toBe('⌘K')
    expect(screen.getByText('Link').closest('.shortcuts-line')!.querySelector('.shortcuts-where')?.textContent).toBe('in a message')
    expect(screen.queryByText(/, reading$/)).toBeNull()
  })

  it('narrows to the lines whose words match what is typed, and clears on Esc', () => {
    const onClose = vi.fn()
    render(<Shortcuts on={EVERY_SECTION} onClose={onClose} />)
    const find = screen.getByRole('searchbox', { name: 'Find a shortcut' })
    expect(find).toHaveFocus()
    fireEvent.change(find, { target: { value: 'attach' } })
    expect(screen.getByText('Save all attachments')).toBeInTheDocument()
    expect(screen.queryByText('Delete')).toBeNull()
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Move around', 'Act', 'Write', 'Search for'])
    fireEvent.change(find, { target: { value: 'calendar today' } })
    expect(screen.getByText('Today')).toBeInTheDocument()
    fireEvent.change(find, { target: { value: '' } })
    for (let i = 1; i <= 'calendar new'.length; i++) fireEvent.change(find, { target: { value: 'calendar new'.slice(0, i) } })
    expect(screen.getAllByText('New event')).toHaveLength(2)
    fireEvent.change(find, { target: { value: '⇧M' } })
    expect(screen.getByText('Mute / unmute')).toBeInTheDocument()
    expect(screen.queryByText('Delete')).toBeNull()
    fireEvent.change(find, { target: { value: 'xylophone' } })
    expect(screen.getByText('No shortcut matches.')).toBeInTheDocument()
    fireEvent.keyDown(find, { key: 'Escape' })
    expect(find).toHaveValue('')
    expect(screen.getByText('Delete')).toBeInTheDocument()
  })

  it('lists every shortcut', () => {
    const listed = new Set(GROUPS.flatMap(([, lines]) => lines.flatMap(([ids]) => (typeof ids === 'string' ? [] : ids))))
    const missing = SHORTCUTS.filter((s) => !listed.has(s.id) && !/^split-\d$/.test(s.id))
    expect(missing.map((s) => s.id)).toEqual([])
  })

  it('shows a key given to a shortcut that had none', () => {
    render(
      <Keys.Provider value={keymapOf({ filters: ['G Z'], 'person-into': ['⇧Y'] })}>
        <Shortcuts on={EVERY_SECTION} onClose={() => {}} />
      </Keys.Provider>,
    )
    expect(keys('Filters')?.textContent).toBe('G then Z')
    expect(keys('What to do with the person shown')?.textContent).toBe('⇧Y then .')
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
        <Shortcuts on={EVERY_SECTION} onClose={() => {}} />
      </Keys.Provider>,
    )
    expect(keys('Done (archive)')?.textContent).toBe('Y')
    expect(screen.queryByText('Star')).toBeNull()
  })

  it('closes on a click beside it, not in it', () => {
    const onClose = vi.fn()
    const { container } = render(<Shortcuts on={EVERY_SECTION} onClose={onClose} />)
    fireEvent.mouseDown(screen.getByRole('heading', { name: 'Keyboard shortcuts' }))
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.mouseDown(container.querySelector('.scrim')!)
    expect(onClose).toHaveBeenCalledOnce()
  })
})
