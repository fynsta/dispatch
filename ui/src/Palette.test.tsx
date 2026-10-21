import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { Palette, type Command } from './Palette'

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
  it('lists every command with its group and keys', () => {
    const { items } = setup()
    expect(items()).toEqual(['ComposeActionsC', 'Inboxa@example.com', 'Inboxb@example.com', 'Sentb@example.com'])
    expect(screen.getByPlaceholderText('Type a command or folder…')).toHaveFocus()
  })

  it('finds commands by every word typed, in their label or group', async () => {
    const { items, user } = setup()
    await user.keyboard('inbox b@')
    expect(items()).toEqual(['Inboxb@example.com'])
    await user.clear(screen.getByRole('textbox'))
    await user.keyboard('B@EXAMPLE')
    expect(items()).toEqual(['Inboxb@example.com', 'Sentb@example.com'])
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
    const input = screen.getByRole('textbox') as HTMLInputElement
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
})
