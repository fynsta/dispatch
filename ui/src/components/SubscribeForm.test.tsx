import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { SubscribeForm } from './SubscribeForm'

describe('SubscribeForm', () => {
  it('is a modal dialog that keeps Tab inside', async () => {
    const user = userEvent.setup()
    render(
      <>
        <button>Behind</button>
        <SubscribeForm icon={null} label="Calendar address" placeholder="Its address" fetching="Fetching…" hint="Press Enter." subscribe={vi.fn()} onClose={vi.fn()} />
      </>,
    )
    const dialog = screen.getByRole('dialog', { name: 'Calendar address' })
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(screen.getByRole('textbox', { name: 'Calendar address' })).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('button', { name: 'Behind' })).not.toHaveFocus()
  })
})
