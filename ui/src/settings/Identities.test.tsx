import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { IdentitySettings } from './Identities'
import type { Account, Identity } from '../../../server/api/accounts.js'
import type { Settings } from '../../../server/api/settings.js'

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

/** The section as Settings shows it: there until Settings closes or goes to another section. */
function setup(settings: Settings = {}) {
  const onSave = vi.fn()
  const view = render(<IdentitySettings accounts={accounts} identities={found} settings={settings} onSave={onSave} />)
  return { onSave, close: () => view.unmount(), user: userEvent.setup() }
}

describe('IdentitySettings', () => {
  it('shows Gmail’s addresses, which are not typed in, and says what to add for each kind of account', () => {
    setup()
    expect(screen.getByText(/Gina at work <gina@work.com>/)).toBeInTheDocument()
    expect(screen.getByText(/shared mailbox/)).toBeInTheDocument()
    expect(screen.queryByLabelText('Address')).toBeNull()
  })

  it('adds a shared mailbox with its signature, and saves as it closes', async () => {
    const { onSave, close, user } = setup({ signatures: { m: 'Max' } })
    await user.click(screen.getAllByRole('button', { name: 'Add address' })[1])
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Sales' } })
    fireEvent.change(screen.getByLabelText('Address'), { target: { value: ' Sales@Company.com' } })
    fireEvent.change(screen.getByLabelText('Signature for sales@company.com'), { target: { value: 'The sales team' } })
    expect(onSave).not.toHaveBeenCalled()
    close()
    expect(onSave).toHaveBeenCalledWith({
      identities: { m: [{ name: 'Sales', email: 'sales@company.com' }] },
      signatures: { m: 'Max', 'm sales@company.com': 'The sales team' },
    })
  })

  it('keeps no address that is not one, and removes one', async () => {
    const { onSave, close, user } = setup({ identities: { g: [{ name: 'Old', email: 'old@example.com' }] } })
    await user.click(screen.getByRole('button', { name: 'Remove old@example.com' }))
    await user.click(screen.getAllByRole('button', { name: 'Add address' })[0])
    fireEvent.change(screen.getByLabelText('Address'), { target: { value: 'not an address' } })
    expect(screen.getByLabelText('Address')).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByText(/^Not an address yet/)).toBeInTheDocument()
    close()
    expect(onSave).toHaveBeenCalledWith({ identities: { g: [] }, signatures: {} })
  })

  it('saves nothing when nothing changed', async () => {
    const { onSave, close, user } = setup({ identities: { m: [{ name: 'Sales', email: 'sales@company.com' }] } })
    close()
    expect(onSave).not.toHaveBeenCalled()
  })
})
