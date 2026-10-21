import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { AccountSettings } from './AccountSettings'
import type { Account } from './api'

const work: Account = { id: 'a2', kind: 'microsoft', name: 'Me Myself', email: 'me@work.org' }
const home: Account = { id: 'a1', kind: 'password', name: '', email: 'me@example.com' }

function setup(account = work, signature = '') {
  const onSave = vi.fn()
  const onRemove = vi.fn()
  const view = render(<AccountSettings account={account} accounts={[home, work]} signature={signature} onSave={onSave} onRemove={onRemove} />)
  return { ...view, onSave, onRemove }
}

describe('AccountSettings', () => {
  it('shows what is set for the account, with its domain as the name it has without one', () => {
    setup({ ...work, color: 265 }, 'Me\nWork Inc.')
    expect(screen.getByRole('heading', { name: 'me@work.org' })).toBeInTheDocument()
    expect(screen.getByText('Microsoft')).toBeInTheDocument()
    expect(screen.getByLabelText('Name in Dispatch')).toHaveValue('')
    expect(screen.getByLabelText('Name in Dispatch')).toHaveAttribute('placeholder', 'work.org')
    expect(screen.getByLabelText('Name in Dispatch')).toHaveFocus()
    expect(screen.getByRole('radio', { name: 'Purple' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByLabelText('Your name, as recipients see it')).toHaveValue('Me Myself')
    expect(screen.getByLabelText('Signature')).toHaveValue('Me\nWork Inc.')
  })

  it('heads the page with the name as it is typed, and the address below it', () => {
    setup()
    fireEvent.change(screen.getByLabelText('Name in Dispatch'), { target: { value: 'LAUNCH' } })
    expect(screen.getByRole('heading', { name: 'LAUNCH' })).toBeInTheDocument()
    expect(screen.getByText('me@work.org · Microsoft')).toBeInTheDocument()
    expect(document.querySelector('.badge')).toHaveTextContent('L')
  })

  it('saves only what changed, trimmed, as it closes', () => {
    const { unmount, onSave } = setup({ ...work, label: 'Work' })
    fireEvent.change(screen.getByLabelText('Name in Dispatch'), { target: { value: ' Work ' } })
    fireEvent.change(screen.getByLabelText('Your name, as recipients see it'), { target: { value: ' Me ' } })
    fireEvent.click(screen.getByRole('radio', { name: 'Red' }))
    expect(onSave).not.toHaveBeenCalled()
    unmount()
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ account: { name: 'Me', color: 355 }, signature: undefined })
  })

  it('saves the signature alone when only it changed', () => {
    const { unmount, onSave } = setup(work, 'Old')
    fireEvent.change(screen.getByLabelText('Signature'), { target: { value: '' } })
    unmount()
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ account: {}, signature: '' })
  })

  it('saves nothing when nothing changed', () => {
    const { unmount, onSave } = setup()
    fireEvent.change(screen.getByLabelText('Name in Dispatch'), { target: { value: '  ' } })
    unmount()
    expect(onSave).not.toHaveBeenCalled()
  })

  it('removes the account once you confirm, and then saves nothing', () => {
    const confirm = vi.fn(() => false)
    vi.stubGlobal('confirm', confirm)
    const { unmount, onSave, onRemove } = setup()
    fireEvent.change(screen.getByLabelText('Name in Dispatch'), { target: { value: 'Work' } })
    fireEvent.click(screen.getByRole('button', { name: 'Remove account' }))
    expect(confirm).toHaveBeenCalledWith('Remove me@work.org from Dispatch? Its mail stays on the server.')
    expect(onRemove).not.toHaveBeenCalled()
    confirm.mockReturnValue(true)
    fireEvent.click(screen.getByRole('button', { name: 'Remove account' }))
    expect(onRemove).toHaveBeenCalledOnce()
    unmount()
    expect(onSave).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })
})
