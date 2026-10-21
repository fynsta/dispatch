import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { Account, Settings } from './api'
import { WritingSettings } from './Writing'

const accounts: Account[] = [
  { id: 'a', kind: 'password', name: 'Anna', email: 'anna@example.com' },
  { id: 'b', kind: 'google', name: '', email: 'b@gmail.com' },
]

/** The sheet as the app shows it: open until it asks to close. */
function setup(settings: Settings = {}) {
  const onSave = vi.fn()
  function Host() {
    const [open, setOpen] = useState(true)
    return open ? <WritingSettings accounts={accounts} settings={settings} onSave={onSave} onClose={() => setOpen(false)} /> : null
  }
  const view = render(<Host />)
  const isOpen = () => view.container.querySelector('.writing') !== null
  return { onSave, view, isOpen, user: userEvent.setup() }
}

describe('WritingSettings', () => {
  it('shows each account’s signature and the snippets', () => {
    setup({ signatures: { a: 'Best, Anna' }, snippets: [{ name: 'thanks', text: 'Thanks, {first_name}!' }] })
    expect(screen.getByLabelText('anna@example.com')).toHaveValue('Best, Anna')
    expect(screen.getByLabelText('b@gmail.com')).toHaveValue('')
    expect(screen.getByLabelText('anna@example.com')).toHaveAttribute('placeholder', 'Anna')
    expect(screen.getByLabelText('b@gmail.com')).toHaveAttribute('placeholder', 'No signature')
    expect(screen.getByPlaceholderText('name')).toHaveValue('thanks')
    expect(screen.getByDisplayValue('Thanks, {first_name}!')).toBeInTheDocument()
  })

  it('saves the changes once as it closes, with snippet names cleaned and empty snippets left out', async () => {
    const { onSave, isOpen, view, user } = setup({ snippets: [{ name: 'thanks', text: 'Thanks!' }] })
    await user.type(screen.getByLabelText('anna@example.com'), 'Best, Anna')
    await user.click(screen.getByRole('button', { name: /Add snippet/ }))
    await user.click(screen.getByRole('button', { name: /Add snippet/ }))
    const names = screen.getAllByPlaceholderText('name')
    const texts = view.container.querySelectorAll('.snippet-edit textarea')
    await user.type(names[1], ';;see you')
    await user.type(texts[1], 'See you soon')
    await user.type(names[2], 'blank')
    expect(onSave).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Done' }))
    expect(isOpen()).toBe(false)
    expect(onSave).toHaveBeenCalledOnce()
    expect(onSave).toHaveBeenCalledWith({
      signatures: { a: 'Best, Anna' },
      snippets: [
        { name: 'thanks', text: 'Thanks!' },
        { name: 'see-you', text: 'See you soon' },
      ],
    })
  })

  it('saves nothing when nothing changed', async () => {
    const { onSave, isOpen, user } = setup({ signatures: { a: 'Best' }, snippets: [{ name: 'hi', text: 'Hello' }] })
    await user.click(screen.getByRole('button', { name: 'Done' }))
    expect(isOpen()).toBe(false)
    expect(onSave).not.toHaveBeenCalled()
  })

  it('saves nothing for an empty snippet added and left', async () => {
    const { onSave, user } = setup()
    await user.click(screen.getByRole('button', { name: /Add snippet/ }))
    await user.click(screen.getByRole('button', { name: 'Done' }))
    expect(onSave).not.toHaveBeenCalled()
  })

  it('removes a snippet', async () => {
    const { onSave, user } = setup({ snippets: [{ name: 'hi', text: 'Hello' }, { name: 'bye', text: 'Bye' }] })
    await user.click(screen.getAllByRole('button', { name: 'Remove snippet' })[0])
    expect(screen.getAllByPlaceholderText('name').map((input) => (input as HTMLInputElement).value)).toEqual(['bye'])
    await user.click(screen.getByRole('button', { name: 'Done' }))
    expect(onSave).toHaveBeenCalledWith({ signatures: {}, snippets: [{ name: 'bye', text: 'Bye' }] })
  })

  it('saves when closed with its close button too', async () => {
    const { onSave, isOpen, user } = setup()
    await user.type(screen.getByLabelText('b@gmail.com'), 'B')
    await user.click(screen.getByTitle('Close Esc'))
    expect(isOpen()).toBe(false)
    expect(onSave).toHaveBeenCalledWith({ signatures: { b: 'B' }, snippets: [] })
  })

  it('closes on a click beside it, not in it, and saves then', async () => {
    const { onSave, isOpen, view, user } = setup()
    await user.type(screen.getByLabelText('b@gmail.com'), 'B')
    fireEvent.mouseDown(view.container.querySelector('.writing')!)
    expect(isOpen()).toBe(true)
    fireEvent.mouseDown(view.container.querySelector('.scrim')!)
    expect(isOpen()).toBe(false)
    expect(onSave).toHaveBeenCalledOnce()
  })
})
