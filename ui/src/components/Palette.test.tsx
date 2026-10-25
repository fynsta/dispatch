import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setLanguage } from '../i18n'
import { named, Palette, type Command } from './Palette'

function setup(props: { initial?: string; placeholder?: string } = {}) {
  const log: string[] = []
  const command = (id: string, label: string, group: string, keys?: string): Command => ({ id, label, group, keys, run: vi.fn(() => log.push(`run ${id}`)) })
  const commands = [
    command('compose', 'Compose', 'Actions', 'C'),
    command('inbox-a', 'Inbox', 'a@example.com'),
    command('inbox-b', 'Inbox', 'b@example.com'),
    command('sent-b', 'Sent', 'b@example.com'),
  ]
  const onClose = vi.fn(() => log.push('close'))
  const view = render(<Palette commands={commands} onClose={onClose} {...props} />)
  const items = () => [...view.container.querySelectorAll('.palette-item')].map((item) => item.textContent)
  const selected = () => view.container.querySelector('[data-selected]')?.textContent
  return { commands, onClose, log, items, selected, view, user: userEvent.setup() }
}

describe('Palette', () => {
  afterEach(() => localStorage.clear())

  it('runs the command that shows as picked when the commands shrink under the pick', () => {
    const run = vi.fn()
    const make = (ids: string[]): Command[] => ids.map((id) => ({ id, label: id, group: 'g', run: () => run(id) }))
    const { rerender } = render(<Palette commands={make(['one', 'two', 'three'])} onClose={() => {}} />)
    const field = screen.getByPlaceholderText('Type a command or folder…')
    fireEvent.keyDown(field, { key: 'ArrowDown' })
    fireEvent.keyDown(field, { key: 'ArrowDown' })
    rerender(<Palette commands={make(['one'])} onClose={() => {}} />)
    expect(document.querySelector('[data-selected]')?.textContent).toContain('one')
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(run).toHaveBeenCalledWith('one')
  })

  it('lists every command with its group and keys', () => {
    const { items } = setup()
    expect(items()).toEqual(['ComposeActionsC', 'Inboxa@example.com', 'Inboxb@example.com', 'Sentb@example.com'])
    expect(screen.getByPlaceholderText('Type a command or folder…')).toHaveFocus()
  })

  it('is a combobox over a listbox, its option the one ↑ and ↓ are on, for VoiceOver', async () => {
    const { user } = setup()
    expect(screen.getByRole('dialog', { name: 'Type a command or folder…' })).toBeInTheDocument()
    const field = screen.getByRole('combobox', { name: 'Type a command or folder…' })
    expect(field).toHaveAttribute('aria-expanded', 'true')
    const list = screen.getByRole('listbox')
    expect(field).toHaveAttribute('aria-controls', list.id)
    const options = screen.getAllByRole('option')
    expect(options.map((o) => o.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false', 'false'])
    expect(field).toHaveAttribute('aria-activedescendant', options[0].id)
    await user.keyboard('{ArrowDown}')
    expect(screen.getByRole('option', { selected: true })).toHaveTextContent('Inboxa@example.com')
    expect(field).toHaveAttribute('aria-activedescendant', screen.getByRole('option', { selected: true }).id)
    await user.keyboard('zzzz')
    expect(field).not.toHaveAttribute('aria-activedescendant')
    expect(screen.getByRole('option')).toHaveAttribute('aria-disabled', 'true')
  })

  it('says whether what a command names is on', () => {
    const run = vi.fn()
    const commands = [
      { id: 'a', label: 'Work', group: 'Labels', checked: true, run },
      { id: 'b', label: 'Home', group: 'Labels', checked: 'some' as const, run },
      { id: 'c', label: 'Travel', group: 'Labels', checked: false, run },
      { id: 'd', label: 'Archive', group: 'Actions', run },
    ]
    render(<Palette commands={commands} onClose={vi.fn()} />)
    expect(screen.getAllByRole('option').map((o) => o.getAttribute('aria-checked'))).toEqual(['true', 'mixed', 'false', null])
  })

  it('finds commands by every word typed, in their label or group', async () => {
    const { items, user } = setup()
    await user.keyboard('inbox b@')
    expect(items()).toEqual(['Inboxb@example.com'])
    await user.clear(screen.getByRole('combobox'))
    await user.keyboard('B@EXAMPLE')
    expect(items()).toEqual(['Inboxb@example.com', 'Sentb@example.com'])
  })

  it('draws the names a command holds in italics, and finds it by its words as plain text', async () => {
    const run = vi.fn()
    const commands = [
      { id: 'mute-list', ...named('Mute the list {list}', { list: 'Rust users' }), group: 'Actions', run },
      { id: 'link', ...named('Close the link to {who}, open until {until}', { who: 'Anna' }, { until: 'Friday' }), group: 'Booking links', run },
    ]
    const view = render(<Palette commands={commands} onClose={vi.fn()} />)
    expect([...view.container.querySelectorAll('.palette-item em')].map((em) => em.textContent)).toEqual(['Rust users', 'Anna'])
    await userEvent.setup().keyboard('rust')
    expect([...view.container.querySelectorAll('.palette-item > span:first-child')].map((s) => s.textContent)).toEqual(['Mute the list Rust users'])
  })

  it('puts a command whose name starts with what is typed first', async () => {
    const run = vi.fn()
    const commands = [
      { id: 'move', label: 'Move to folder', group: 'Actions', run },
      { id: 'move-folder', label: 'Move folder', group: 'Folders', run },
    ]
    const view = render(<Palette commands={commands} onClose={vi.fn()} />)
    await userEvent.setup().keyboard('move folder')
    expect([...view.container.querySelectorAll('.palette-item > span:first-child')].map((s) => s.textContent)).toEqual(['Move folder', 'Move to folder'])
  })

  it('offers what is typed as a command of its own, after those it matches, with the name it starts with picked', async () => {
    const typed = (text: string) => ({ id: 'new', label: `New folder “${text}”`, group: 'Folder', run: vi.fn() })
    const view = render(<Palette commands={[]} initial="Legal" typed={typed} onClose={vi.fn()} />)
    const input = screen.getByRole('combobox') as HTMLInputElement
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 5])
    await userEvent.setup().keyboard('Contracts')
    expect(view.container.querySelector('.palette-item')?.textContent).toBe('New folder “Contracts”Folder')
    fireEvent.change(input, { target: { value: '' } })
    expect(view.container.querySelector('.palette-item')?.textContent).toBe('Type a name')
  })

  it('says when nothing matches', async () => {
    const { items, user } = setup()
    await user.keyboard('zzz')
    expect(items()).toEqual(['No match'])
  })

  it('moves the selection with the arrows, within the list', async () => {
    const { selected, user } = setup()
    expect(selected()).toBe('ComposeActionsC')
    await user.keyboard('{ArrowUp}')
    expect(selected()).toBe('ComposeActionsC')
    await user.keyboard('{ArrowDown}{ArrowDown}')
    expect(selected()).toBe('Inboxb@example.com')
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}')
    expect(selected()).toBe('Sentb@example.com')
    await user.keyboard('{ArrowUp}')
    expect(selected()).toBe('Inboxb@example.com')
  })

  it('starts at the top again as you type', async () => {
    const { selected, user } = setup()
    await user.keyboard('{ArrowDown}{ArrowDown}')
    await user.keyboard('inbox')
    expect(selected()).toBe('Inboxa@example.com')
  })

  it('closes and then runs the selected command on Enter', async () => {
    const { log, user } = setup()
    await user.keyboard('{ArrowDown}{Enter}')
    expect(log).toEqual(['close', 'run inbox-a'])
  })

  it('leaves the keys of an input method’s composition to it, as ↵ taking a candidate', () => {
    const { log } = setup()
    const field = screen.getByPlaceholderText('Type a command or folder…')
    // As Chromium sends them with an input method: isComposing, and keyCode 229 whatever the key (fireEvent sends neither unless told).
    for (const key of ['Enter', 'Escape', 'ArrowDown']) fireEvent.keyDown(field, { key, isComposing: true, keyCode: 229 })
    expect(log).toEqual([])
    fireEvent.keyDown(field, { key: 'Enter', keyCode: 13 })
    expect(log).toEqual(['close', 'run compose'])
  })

  it('does nothing on Enter when nothing matches', async () => {
    const { log, user } = setup()
    await user.keyboard('zzz{Enter}')
    expect(log).toEqual([])
  })

  it('runs a command clicked, and selects the one under the pointer', async () => {
    const { log, selected, user } = setup()
    await user.hover(screen.getByText('Sent'))
    expect(selected()).toBe('Sentb@example.com')
    await user.click(screen.getByText('Sent'))
    expect(log).toEqual(['close', 'run sent-b'])
  })

  it('closes on Escape without running anything', async () => {
    const { log, user } = setup()
    await user.keyboard('{Escape}')
    expect(log).toEqual(['close'])
  })

  it('closes on a click beside it, not in it', () => {
    const { onClose, view } = setup()
    fireEvent.mouseDown(view.container.querySelector('.palette')!)
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.mouseDown(view.container.querySelector('.scrim')!)
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('starts with the text and placeholder it is given', () => {
    const { items } = setup({ initial: 'sent', placeholder: 'Move to folder…' })
    expect(screen.getByPlaceholderText('Move to folder…')).toHaveValue('sent')
    expect(items()).toEqual(['Sentb@example.com'])
  })
  it('finds a command by what it does, saying the hidden word it was found by', async () => {
    const run = vi.fn()
    const commands = [
      { id: 'export-folder', label: 'Export Inbox as mbox', group: 'Folders', run },
      { id: 'save-eml', label: 'Save as .eml', group: 'Actions', also: 'download file', run },
      { id: 'delete-folder', label: 'Delete folder', group: 'Folders', run },
    ]
    const view = render(<Palette commands={commands} onClose={vi.fn()} />)
    const items = () => [...view.container.querySelectorAll('.palette-item')].map((item) => item.textContent)
    const user = userEvent.setup()
    await user.keyboard('export')
    expect(items()).toEqual(['Export Inbox as mboxFolders', 'Save as .emlActions'])
    await user.clear(screen.getByRole('combobox'))
    await user.keyboard('download')
    expect(items()).toEqual(['Export Inbox as mboxFolders', 'Save as .emlActions · download'])
    await user.clear(screen.getByRole('combobox'))
    await user.keyboard('trash')
    expect(items()).toEqual(['Delete folderFolders'])
  })

  it('puts first what was run after the same words, or after words they start, the next time', async () => {
    const run = vi.fn()
    const commands = [
      { id: 'export-folder', label: 'Export Inbox as mbox', group: 'Folders', run },
      { id: 'save-eml', label: 'Save as .eml', group: 'Actions', run },
    ]
    const first = render(<Palette commands={commands} onClose={vi.fn()} />)
    const user = userEvent.setup()
    await user.keyboard('export{ArrowDown}{Enter}')
    expect(run).toHaveBeenCalledOnce()
    first.unmount()
    for (const typed of ['Export', 'exp']) {
      const view = render(<Palette commands={commands} onClose={vi.fn()} />)
      await user.keyboard(typed)
      expect(view.container.querySelector('[data-selected]')?.textContent).toBe('Save as .emlActions')
      view.unmount()
    }
    const other = render(<Palette commands={commands} placeholder="Move to folder…" onClose={vi.fn()} />)
    await user.keyboard('export')
    expect(other.container.querySelector('[data-selected]')?.textContent).toBe('Export Inbox as mboxFolders')
  })

  it('keeps what it learned when the language changes', async () => {
    const run = vi.fn()
    const commands = [
      { id: 'export-folder', label: 'Export Inbox as mbox', group: 'Folders', run },
      { id: 'save-eml', label: 'Save as .eml', group: 'Actions', run },
    ]
    const user = userEvent.setup()
    // Learned in German, where the palette's placeholder is another text.
    setLanguage('de')
    try {
      const first = render(<Palette commands={commands} onClose={vi.fn()} />)
      await user.keyboard('export{ArrowDown}{Enter}')
      first.unmount()
    } finally {
      setLanguage('en')
    }
    const view = render(<Palette commands={commands} onClose={vi.fn()} />)
    await user.keyboard('export')
    expect(view.container.querySelector('[data-selected]')?.textContent).toBe('Save as .emlActions')
  })
})
