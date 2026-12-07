import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { NewContactSheet } from './NewContact'
import type { Account } from '../../../server/api/accounts.js'

describe('a new contact', () => {
  it('saves any address Dispatch takes, not only what the browser’s email field would', () => {
    const onSave = vi.fn(async () => {})
    const place = { id: 'a', email: 'me@example.com', kind: 'google' } as Account
    render(<NewContactSheet places={[place]} onSave={onSave} onManage={() => {}} onClose={() => {}} />)
    fireEvent.change(screen.getByLabelText('Add an address'), { target: { value: 'jürgen@example.de' } })
    fireEvent.click(screen.getByRole('button', { name: /Save/ }))
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ name: '', addresses: ['jürgen@example.de'], organization: '' }), place)
  })

  it('takes a title, further addresses and details', () => {
    const onSave = vi.fn(async () => {})
    const place = { id: 'a', email: 'me@example.com', kind: 'google' } as Account
    render(<NewContactSheet places={[place]} onSave={onSave} onManage={() => {}} onClose={() => {}} />)
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Nora Neu' } })
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Lead' } })
    const address = screen.getByLabelText('Add an address')
    fireEvent.change(address, { target: { value: 'nora@neu.example' } })
    fireEvent.keyDown(address, { key: 'Enter' })
    fireEvent.change(address, { target: { value: 'Nora@Home.example' } })
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'Tea' } })
    fireEvent.click(screen.getByRole('button', { name: /Save/ }))
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ name: 'Nora Neu', title: 'Lead', addresses: ['nora@neu.example', 'nora@home.example'], details: expect.objectContaining({ notes: 'Tea' }) }), place)
  })

  it('adds no address while ↵ picks what an input method offers', () => {
    const place = { id: 'a', email: 'me@example.com', kind: 'google' } as Account
    render(<NewContactSheet places={[place]} onSave={async () => {}} onManage={() => {}} onClose={() => {}} />)
    const address = screen.getByLabelText('Add an address')
    fireEvent.change(address, { target: { value: 'nora@neu.example' } })
    fireEvent.keyDown(address, { key: 'Enter', isComposing: true, keyCode: 229 })
    expect(address).toHaveValue('nora@neu.example')
  })

  it('saves nowhere while there is no place to save to', () => {
    render(<NewContactSheet places={[]} onSave={async () => {}} onManage={() => {}} onClose={() => {}} />)
    fireEvent.change(screen.getByLabelText('Add an address'), { target: { value: 'nora@neu.example' } })
    expect(screen.getByRole('button', { name: /Save/ })).toBeDisabled()
  })
})
