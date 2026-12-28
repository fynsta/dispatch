import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ExtensionDialog } from './ExtensionDialogs'

const press = (key: string, more = {}) => fireEvent.keyDown(screen.getByRole('dialog'), { key, ...more })

describe('what extensions show', () => {
  it('asks with a form and answers its values on ⌘↵', () => {
    const resolve = vi.fn()
    const onClose = vi.fn()
    const form = {
      title: 'Clean up mail',
      action: 'Check',
      note: async () => '',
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
          required: true,
        },
        { id: 'days', kind: 'days' as const, label: 'Days', value: ['2026-11-01', '2026-11-10'] as [string, string] },
        { id: 'what', kind: 'text' as const, label: 'What can go?', value: 'Old newsletters', required: true },
      ],
    }
    render(<ExtensionDialog asked={{ kind: 'form', form, resolve }} onClose={onClose} />)
    expect(screen.getByRole('checkbox', { name: /^Work/ })).toHaveAttribute('aria-checked', 'mixed')
    fireEvent.click(screen.getByRole('checkbox', { name: 'Inbox', checked: true }))
    expect(screen.getByRole('button', { name: /Check/ })).toBeDisabled()
    press('Enter', { metaKey: true })
    expect(resolve).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('checkbox', { name: /^Work/ }))
    expect(screen.getByRole('checkbox', { name: /^Work/ })).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(screen.getByRole('checkbox', { name: /^Home/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'News' }))
    expect(screen.getByRole('textbox')).toHaveValue('Old newsletters')
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'old newsletters and receipts' } })
    press('Enter', { metaKey: true })
    expect(onClose).toHaveBeenCalled()
    expect(resolve).toHaveBeenCalledWith({ folders: ['a/INBOX', 'b/INBOX'], days: ['2026-11-01', '2026-11-10'], what: 'old newsletters and receipts' })
  })

  it('lists rows to tick and answers what is still ticked', () => {
    const resolve = vi.fn()
    const rows = [
      { id: '1', title: 'Sale', group: 'Newsletters' },
      { id: '2', title: 'Poll closed', group: 'Old notices' },
      { id: '3', title: 'Last week', group: 'Newsletters' },
    ]
    render(<ExtensionDialog asked={{ kind: 'review', review: { title: '3 to delete', rows, action: (n) => `Move ${n} to Trash`, empty: 'Nothing', read: async () => ({ html: null, text: '' }) }, resolve }} onClose={() => {}} />)
    expect(screen.getByRole('button', { name: /Move 3 to Trash/ })).toBeEnabled()
    press('ArrowDown')
    press('ArrowDown')
    press(' ')
    expect(screen.getByRole('option', { name: /Last week/ })).toHaveAttribute('aria-selected', 'false')
    press('ArrowDown')
    press(' ')
    expect(screen.getByRole('checkbox', { name: /Old notices/ })).toHaveAttribute('aria-checked', 'false')
    press('Enter', { metaKey: true })
    expect(resolve).toHaveBeenCalledWith(['1'])
  })

  it('selects the only row of a group', () => {
    const rows = [
      { id: '1', title: 'Sale', group: 'Newsletters' },
      { id: '2', title: 'Poll closed', group: 'Old notices' },
    ]
    render(<ExtensionDialog asked={{ kind: 'review', review: { title: '2 to delete', rows, action: (n) => `Move ${n}`, empty: '', read: async () => ({ html: null, text: '' }) }, resolve: vi.fn() }} onClose={() => {}} />)
    press('ArrowDown')
    expect(screen.getByRole('option', { name: /Sale/ })).toHaveAttribute('data-selected')
    press('ArrowDown')
    expect(screen.getByRole('checkbox', { name: /Old notices/ })).toHaveAttribute('data-selected')
    fireEvent.mouseMove(screen.getByRole('option', { name: /Poll closed/ }))
    expect(screen.getByRole('option', { name: /Poll closed/ })).toHaveAttribute('data-selected')
  })

  it('shows the message at hand beside the list', async () => {
    const read = vi.fn(async (id: string) => ({ html: id === '3' ? '<p>Rendered</p>' : null, text: `Text of ${id}` }))
    const rows = [
      { id: '1', title: 'Sale' },
      { id: '2', title: 'Poll closed' },
      { id: '3', title: 'Digest' },
    ]
    render(<ExtensionDialog asked={{ kind: 'review', review: { title: '3 to delete', rows, action: (n) => `Move ${n}`, empty: '', read }, resolve: vi.fn() }} onClose={() => {}} />)
    expect(await screen.findByText('Text of 1')).toBeInTheDocument()
    press('ArrowDown')
    expect(await screen.findByText('Text of 2')).toBeInTheDocument()
    press('ArrowUp')
    expect(await screen.findByText('Text of 1')).toBeInTheDocument()
    expect(read).toHaveBeenCalledTimes(2)
    press('ArrowDown')
    press('ArrowDown')
    await vi.waitFor(() => expect(document.querySelector<HTMLIFrameElement>('.extension-review-preview iframe')?.contentDocument?.body.textContent).toContain('Rendered'))
  })

  it('answers null when closed', () => {
    const resolve = vi.fn()
    render(<ExtensionDialog asked={{ kind: 'review', review: { title: 'None', rows: [], action: () => 'Go', empty: 'Nothing there fits.', read: async () => ({ html: null, text: '' }) }, resolve }} onClose={() => {}} />)
    expect(screen.getByText('Nothing there fits.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(resolve).toHaveBeenCalledWith(null)
  })
})
