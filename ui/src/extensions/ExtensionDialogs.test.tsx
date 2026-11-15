import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ExtensionDialog } from './ExtensionDialogs'

// fireEvent sends `key` alone, where a keyboard sends keyCode too; the dialogs read only `key`.
const press = (key: string, more = {}) => fireEvent.keyDown(screen.getByRole('dialog'), { key, ...more })

describe('what extensions show', () => {
  it('asks with a form whose choices tick one by one or a whole group, and answers its values on ⌘↵', () => {
    const resolve = vi.fn()
    const onClose = vi.fn()
    const form = {
      title: 'Clean up mail',
      action: 'Check',
      fields: [
        {
          id: 'folders',
          kind: 'choices' as const,
          label: 'Folders',
          value: ['a/INBOX'],
          options: [
            { value: 'a/INBOX', label: 'Inbox', group: 'Work' },
            { value: 'a/News', label: 'News', group: 'Work' },
            { value: 'b/INBOX', label: 'Inbox', group: 'Home' },
          ],
        },
        { id: 'what', kind: 'text' as const, label: 'What can go?', value: 'Old newsletters' },
      ],
    }
    render(<ExtensionDialog asked={{ kind: 'form', form, resolve }} onClose={onClose} />)
    expect(screen.getByRole('checkbox', { name: /^Work/ })).toHaveAttribute('aria-checked', 'mixed')
    fireEvent.click(screen.getByRole('checkbox', { name: /^Work/ }))
    expect(screen.getByRole('checkbox', { name: /^Work/ })).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(screen.getByRole('checkbox', { name: /^Home/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'News' }))
    expect(screen.getByRole('textbox')).toHaveValue('Old newsletters')
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'old newsletters and receipts' } })
    press('Enter', { metaKey: true })
    expect(onClose).toHaveBeenCalled()
    expect(resolve).toHaveBeenCalledWith({ folders: ['a/INBOX', 'b/INBOX'], what: 'old newsletters and receipts' })
  })

  it('lists rows ticked, unticks one with Space or a whole group, and answers what is still ticked', () => {
    const resolve = vi.fn()
    const rows = [
      { id: '1', title: 'Sale', group: 'Newsletters' },
      { id: '2', title: 'Poll closed', group: 'Old notices' },
      { id: '3', title: 'Last week', group: 'Newsletters' },
    ]
    render(<ExtensionDialog asked={{ kind: 'review', review: { title: '3 to delete', rows, action: (n) => `Move ${n} to Trash`, empty: 'Nothing' }, resolve }} onClose={() => {}} />)
    expect(screen.getByRole('button', { name: /Move 3 to Trash/ })).toBeEnabled()
    // ↓ goes to the row below as shown, grouped, not to the next one the extension gave.
    press('ArrowDown')
    press(' ')
    expect(screen.getByRole('option', { name: /Last week/ })).toHaveAttribute('aria-selected', 'false')
    fireEvent.click(screen.getByRole('checkbox', { name: /Old notices/ }))
    press('Enter', { metaKey: true })
    expect(resolve).toHaveBeenCalledWith(['1'])
  })

  it('shows the message at hand beside the list, as the row moves', async () => {
    const read = vi.fn(async (id: string) => `Text of ${id}`)
    const rows = [
      { id: '1', title: 'Sale' },
      { id: '2', title: 'Poll closed' },
    ]
    render(<ExtensionDialog asked={{ kind: 'review', review: { title: '2 to delete', rows, action: (n) => `Move ${n}`, empty: '', read }, resolve: vi.fn() }} onClose={() => {}} />)
    expect(await screen.findByText('Text of 1')).toBeInTheDocument()
    press('ArrowDown')
    expect(await screen.findByText('Text of 2')).toBeInTheDocument()
    press('ArrowUp')
    expect(await screen.findByText('Text of 1')).toBeInTheDocument()
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('answers null when closed', () => {
    const resolve = vi.fn()
    render(<ExtensionDialog asked={{ kind: 'review', review: { title: 'None', rows: [], action: () => 'Go', empty: 'Nothing there fits.' }, resolve }} onClose={() => {}} />)
    expect(screen.getByText('Nothing there fits.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(resolve).toHaveBeenCalledWith(null)
  })
})
