import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { NewContactSheet } from './NewContact'
import type { Account } from '../../../server/api/accounts.js'

describe('a new contact', () => {
  it('saves any address Dispatch takes, not only what the browser’s email field would', () => {
    const onSave = vi.fn(async () => {})
    const place = { id: 'a', email: 'me@example.com', kind: 'google' } as Account
    render(<NewContactSheet places={[place]} onSave={onSave} onManage={() => {}} onClose={() => {}} />)
    fireEvent.change(screen.getByLabelText('Address'), { target: { value: 'jürgen@example.de' } })
    fireEvent.click(screen.getByRole('button', { name: /Save/ }))
    expect(onSave).toHaveBeenCalledWith({ name: '', address: 'jürgen@example.de', organization: '' }, place)
  })
})
