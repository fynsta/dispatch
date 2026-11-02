import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { account, FakeServer } from '../../../test/fake-backend'
import { ExportMail } from './ExportMail'

const one = account('a1', 'me@example.com', 'Me')
const two = account('a2', 'work@example.com', 'Work')
const lines = (...parts: object[]) => new Response(parts.map((p) => `${JSON.stringify(p)}\n`).join(''), { headers: { 'content-type': 'application/x-ndjson' } })
const done = { folder: 'Dispatch export 2026-11-02', messages: 1250, folders: 7, contacts: 40, calendars: 2, failed: [] }

function open(accounts = [one, two]) {
  const server = new FakeServer({ accounts }).install()
  render(<ExportMail accounts={accounts} onBack={() => {}} />)
  return server
}

describe('Export mail', () => {
  it('asks for every account’s mail as .eml files, the contacts and the calendars, and says what it wrote', async () => {
    const server = open()
    server.on('POST export', () => lines({ folder: 'INBOX', account: 'Me' }, { messages: 25 }, { done }))
    fireEvent.click(screen.getByRole('button', { name: 'Export…' }))
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Exported to “Dispatch export 2026-11-02”: 1250 messages'))
    expect(screen.getByRole('status')).toHaveTextContent('1250 messages in 7 folders, 40 contacts, 2 calendars.')
    expect(server.requests('POST export')[0].body).toEqual({ format: 'eml', mail: true, contacts: true, calendars: true })
    // Ready for another.
    expect(screen.getByRole('button', { name: 'Export…' })).toBeInTheDocument()
  })

  it('exports one account as mbox, and only what is ticked', async () => {
    const server = open()
    server.on('POST export', () => lines({ done: { ...done, contacts: 0, calendars: 0 } }))
    fireEvent.click(screen.getByRole('radio', { name: 'work@example.com' }))
    fireEvent.change(screen.getByRole('combobox', { name: 'Mail as' }), { target: { value: '1' } })
    fireEvent.click(screen.getByRole('checkbox', { name: 'Contacts' }))
    fireEvent.click(screen.getByRole('button', { name: 'Export…' }))
    await waitFor(() => expect(server.requests('POST export')).toHaveLength(1))
    expect(server.requests('POST export')[0].body).toEqual({ format: 'mbox', mail: true, contacts: false, calendars: true, accounts: ['a2'] })
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('1250 messages in 7 folders.'))
  })

  it('asks nothing of mail where mail is not ticked, and exports nothing where nothing is', async () => {
    const server = open()
    server.on('POST export', () => lines({ done: { ...done, messages: 0, folders: 0 } }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Mail' }))
    expect(screen.queryByRole('radio', { name: 'All accounts' })).toBeNull()
    expect(screen.queryByRole('combobox', { name: 'Mail as' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Export…' }))
    await waitFor(() => expect(server.requests('POST export')).toHaveLength(1))
    expect(server.requests('POST export')[0].body).toEqual({ format: 'eml', mail: false, contacts: true, calendars: true })
    fireEvent.click(screen.getByRole('checkbox', { name: 'Contacts' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Calendars' }))
    expect(screen.getByRole('button', { name: 'Export…' })).toBeDisabled()
  })

  it('has no choice of account with one', () => {
    open([one])
    expect(screen.queryByRole('radio', { name: 'All accounts' })).toBeNull()
  })

  it('says nothing where the user picks no folder', async () => {
    const server = open()
    server.on('POST export', () => lines({ declined: true }))
    fireEvent.click(screen.getByRole('button', { name: 'Export…' }))
    await waitFor(() => expect(server.requests('POST export')).toHaveLength(1))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Export…' })).toBeInTheDocument())
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
  })

  it('lists what it could not read, and shows a refusal', async () => {
    const server = open()
    server.on('POST export', () => lines({ done: { ...done, failed: [{ account: 'me@example.com', folder: 'Broken', error: 'No such mailbox' }, { account: 'work@example.com', folder: '', error: 'Not reachable' }] } }))
    fireEvent.click(screen.getByRole('button', { name: 'Export…' }))
    await waitFor(() => expect(screen.getByText('me@example.com · Broken: No such mailbox')).toBeInTheDocument())
    expect(screen.getByText('work@example.com: Not reachable')).toBeInTheDocument()
    server.on('POST export', () => lines({ error: 'The disk is full.' }))
    fireEvent.click(screen.getByRole('button', { name: 'Export…' }))
    await waitFor(() => expect(screen.getByText('The disk is full.')).toBeInTheDocument())
  })
})
