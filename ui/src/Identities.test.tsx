import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { Account, Identity, Settings } from './api'
import { IdentitySettings } from './Identities'

const accounts: Account[] = [
  { id: 'g', kind: 'google', name: 'Gina', email: 'gina@gmail.com' },
  { id: 'm', kind: 'microsoft', name: 'Max', email: 'max@company.com' },
]
const found: Record<string, Identity[]> = {
  g: [
    { name: 'Gina', email: 'gina@gmail.com', source: 'account' },
    { name: 'Gina at work', email: 'gina@work.com', source: 'google' },
  ],
}

/** The sheet as the app shows it: open until it asks to close. */
function setup(settings: Settings = {}) {
  const onSave = vi.fn()
  function Host() {
    const [open, setOpen] = useState(true)
    return open ? <IdentitySettings accounts={accounts} identities={found} settings={settings} onSave={onSave} onClose={() => setOpen(false)} /> : null
  }
  render(<Host />)
  return { onSave, user: userEvent.setup() }
}

describe('IdentitySettings', () => {
  it('shows Gmail’s addresses, which are not typed in, and says what to add for each kind of account', () => {
    setup()
    expect(screen.getByText(/Gina at work <gina@work.com>/)).toBeInTheDocument()
    expect(screen.getByText(/shared mailbox/)).toBeInTheDocument()
    expect(screen.queryByLabelText('Address')).toBeNull()
  })

  it('adds a shared mailbox with its signature, and saves as it closes', async () => {
    const { onSave, user } = setup({ signatures: { m: 'Max' } })
    await user.click(screen.getAllByRole('button', { name: 'Add address' })[1])
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Sales' } })
    fireEvent.change(screen.getByLabelText('Address'), { target: { value: ' Sales@Company.com' } })
    fireEvent.change(screen.getByLabelText('Signature for sales@company.com'), { target: { value: 'The sales team' } })
    expect(onSave).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Done' }))
    expect(onSave).toHaveBeenCalledWith({
      identities: { m: [{ name: 'Sales', email: 'sales@company.com' }] },
      signatures: { m: 'Max', 'm sales@company.com': 'The sales team' },
    })
  })

  it('keeps no address that is not one, and removes one', async () => {
    const { onSave, user } = setup({ identities: { g: [{ name: 'Old', email: 'old@example.com' }] } })
    await user.click(screen.getByRole('button', { name: 'Remove old@example.com' }))
    await user.click(screen.getAllByRole('button', { name: 'Add address' })[0])
    fireEvent.change(screen.getByLabelText('Address'), { target: { value: 'not an address' } })
    expect(screen.getByLabelText('Address')).toHaveAttribute('aria-invalid', 'true')
    await user.click(screen.getByRole('button', { name: 'Done' }))
    expect(onSave).toHaveBeenCalledWith({ identities: { g: [] }, signatures: {} })
  })

  it('saves nothing when nothing changed', async () => {
    const { onSave, user } = setup({ identities: { m: [{ name: 'Sales', email: 'sales@company.com' }] } })
    await user.click(screen.getByRole('button', { name: 'Done' }))
    expect(onSave).not.toHaveBeenCalled()
  })
})
