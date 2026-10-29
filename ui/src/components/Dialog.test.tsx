import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect, useState } from 'react'
import { describe, expect, it } from 'vitest'
import { focusBack } from '../focusBack'
import { Dialog } from './Dialog'

// A button behind, and a dialog it opens with nothing in it that takes focus by itself.
function Screen() {
  const [open, setOpen] = useState(false)
  useEffect(() => focusBack(), [])
  return (
    <>
      <button onClick={() => setOpen(true)}>Open</button>
      <button>Behind</button>
      {open && (
        <Dialog className="sheet" label="Keyboard shortcuts" onClose={() => setOpen(false)} onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}>
          <button>First</button>
          <button disabled>Off</button>
          <button>Last</button>
        </Dialog>
      )}
    </>
  )
}

describe('Dialog', () => {
  it('is a modal dialog by its name, takes focus, keeps Tab inside, and gives focus back as it closes', async () => {
    const user = userEvent.setup()
    render(<Screen />)
    await user.click(screen.getByRole('button', { name: 'Open' }))
    const dialog = screen.getByRole('dialog', { name: 'Keyboard shortcuts' })
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(dialog).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('button', { name: 'First' })).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('button', { name: 'Last' })).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('button', { name: 'First' })).toHaveFocus()
    await user.tab({ shift: true })
    expect(screen.getByRole('button', { name: 'Last' })).toHaveFocus()
    await user.keyboard('{Escape}')
    await act(async () => {})
    expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus()
  })

  it('asks as an alert dialog', () => {
    render(
      <Dialog alert className="sheet confirm" label="Delete forever?" onClose={() => {}}>
        <button>Delete</button>
      </Dialog>,
    )
    expect(screen.getByRole('alertdialog', { name: 'Delete forever?' })).toHaveFocus()
  })
})
