import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect, useState } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { commandRan, focusBack } from './focusBack'

// A field and a button, and an overlay on its scrim that takes focus as the palette does; `ran` closes it as a command
// picked in it would.
function Screen() {
  const [open, setOpen] = useState(false)
  useEffect(() => focusBack(), [])
  return (
    <>
      <input aria-label="Search" />
      <button onClick={() => setOpen(true)}>Open</button>
      <button>Elsewhere</button>
      {open && (
        <div className="scrim">
          <input
            aria-label="Command"
            autoFocus
            onKeyDown={(e) => {
              if (e.key === 'Escape') setOpen(false)
              if (e.key === 'Enter') commandRan(e.currentTarget), setOpen(false)
            }}
          />
          <button onClick={() => (screen.getByRole('button', { name: 'Elsewhere' }).focus(), setOpen(false))}>Go elsewhere</button>
        </div>
      )}
    </>
  )
}

const open = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole('button', { name: 'Open' }))
  expect(screen.getByRole('textbox', { name: 'Command' })).toHaveFocus()
}

describe('focusBack', () => {
  afterEach(() => document.body.focus())

  it('gives focus back to what an overlay was opened from when it closes', async () => {
    const user = userEvent.setup()
    render(<Screen />)
    await open(user)
    await user.keyboard('{Escape}')
    await act(async () => {})
    expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus()
  })

  it('leaves focus where what was picked put it', async () => {
    const user = userEvent.setup()
    render(<Screen />)
    await open(user)
    await user.click(screen.getByRole('button', { name: 'Go elsewhere' }))
    await act(async () => {})
    expect(screen.getByRole('button', { name: 'Elsewhere' })).toHaveFocus()
  })

  it('gives a field focus back when the overlay is dismissed, but not when a command was run in it', async () => {
    const user = userEvent.setup()
    render(<Screen />)
    const search = screen.getByRole('textbox', { name: 'Search' })
    // Opened from the search field, as ⌘K can be.
    search.focus()
    act(() => screen.getByRole('button', { name: 'Open' }).click())
    screen.getByRole('textbox', { name: 'Command' }).focus()
    await user.keyboard('{Escape}')
    await act(async () => {})
    expect(search).toHaveFocus()

    act(() => screen.getByRole('button', { name: 'Open' }).click())
    search.focus()
    screen.getByRole('textbox', { name: 'Command' }).focus()
    await user.keyboard('{Enter}')
    await act(async () => {})
    expect(search).not.toHaveFocus()
  })
})
