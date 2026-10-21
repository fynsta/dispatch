import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Account, AutoReplyState, Filters, Folder } from './api'
import { AutoReplySheet, describeFilter, FiltersSheet } from './Mailbox'

const gmail: Account = { id: 'g', kind: 'google', name: 'Gina', email: 'gina@gmail.com' }
const imap: Account = { id: 'p', kind: 'password', name: 'Pat', email: 'pat@example.com' }
const folders: Folder[] = [
  { path: 'INBOX', name: 'INBOX', role: 'inbox' },
  { path: 'Sent', name: 'Sent', role: 'sent' },
  { path: 'Receipts', name: 'Receipts', role: null },
]

// The server, as fetch sees it: answers by method and path, and what was sent.
let answers: Record<string, unknown>
let sent: { key: string; body: unknown }[]
const fetch = vi.fn(async (url: string, init: RequestInit) => {
  const key = `${init.method} ${url.replace(/^\/api\//, '').split('?')[0]}`
  const body = init.body ? JSON.parse(String(init.body)) : undefined
  sent.push({ key, body })
  const answer = answers[key]
  if (answer instanceof Error) return new Response(JSON.stringify({ error: answer.message, ...(answer as { access?: string }) }), { status: 403 })
  return new Response(JSON.stringify(typeof answer === 'function' ? answer(body) : answer === undefined ? {} : answer))
})

beforeEach(() => {
  answers = {}
  sent = []
  vi.stubGlobal('fetch', fetch)
})
afterEach(() => vi.unstubAllGlobals())

const replyState = (value = {}): AutoReplyState => ({
  where: 'google',
  audiences: ['all', 'contacts'],
  schedule: true,
  value: { enabled: false, subject: '', text: '', start: null, end: null, audience: 'all', ...value },
})

describe('AutoReplySheet', () => {
  it('turns on Gmail’s auto-reply with its days and who gets it', async () => {
    answers['GET autoreply'] = replyState()
    answers['PUT autoreply'] = (body: Record<string, unknown>) => replyState(body)
    const onSaved = vi.fn()
    const onClose = vi.fn()
    render(<AutoReplySheet account={gmail} onSaved={onSaved} onClose={onClose} />)
    const user = userEvent.setup()
    await user.click(await screen.findByLabelText('Send an auto-reply'))
    fireEvent.change(screen.getByLabelText('Subject'), { target: { value: 'Away' } })
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Back Monday.' } })
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-10-24' } })
    fireEvent.change(screen.getByLabelText('Until'), { target: { value: '2026-11-01' } })
    await user.click(screen.getByLabelText('Only my contacts'))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(sent.find((s) => s.key === 'PUT autoreply')?.body).toEqual({ accountId: 'g', enabled: true, subject: 'Away', text: 'Back Monday.', start: '2026-10-24', end: '2026-11-01', audience: 'contacts' })
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ enabled: true }))
  })

  it('says a host without one has none', async () => {
    answers['GET autoreply'] = null
    render(<AutoReplySheet account={imap} onSaved={() => {}} onClose={() => {}} />)
    expect(await screen.findByText(/doesn’t let apps set an auto-reply/)).toBeInTheDocument()
  })

  it('offers to sign in for access when Google has not allowed changes yet', async () => {
    answers['GET autoreply'] = replyState()
    answers['PUT autoreply'] = Object.assign(new Error('Google hasn’t allowed Dispatch to change this account’s Gmail settings yet.'), { access: 'google' })
    answers['POST oauth'] = { state: 's1' }
    answers['GET oauth/s1'] = { status: 'waiting' }
    render(<AutoReplySheet account={gmail} onSaved={() => {}} onClose={() => {}} />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Save' }))
    expect(await screen.findByText(/hasn’t allowed Dispatch/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Allow in Google' }))
    expect(sent.find((s) => s.key === 'POST oauth')?.body).toEqual({ provider: 'google', email: 'gina@gmail.com', settings: true })
    expect(await screen.findByRole('button', { name: 'Waiting for Google…' })).toBeDisabled()
    expect(sent.filter((s) => s.key === 'PUT autoreply')).toHaveLength(1)
  })
})

describe('FiltersSheet', () => {
  const filters = (rules: Filters['rules'] = [], foreign: Filters['foreign'] = []): Filters => ({
    where: 'dispatch',
    when: ['from', 'to', 'subject', 'words', 'attachment'],
    then: ['folder', 'archive', 'read', 'star', 'trash'],
    rules,
    foreign,
  })

  it('says who keeps them, and adds one that moves mail to a folder of the user’s own', async () => {
    answers['GET filters'] = filters()
    answers['POST filters'] = ({ rule }: { rule: Omit<Filters['rules'][0], 'id'> }) => filters([{ id: 'r1', ...rule }])
    render(<FiltersSheet account={imap} folders={folders} onClose={() => {}} />)
    const user = userEvent.setup()
    expect(await screen.findByText(/Dispatch runs them/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Add filter' }))
    fireEvent.change(screen.getByLabelText('From'), { target: { value: 'shop.com' } })
    expect(within(screen.getByLabelText('Move it to')).getAllByRole('option').map((o) => o.textContent)).toEqual(['Leave it where it is', 'Receipts'])
    fireEvent.change(screen.getByLabelText('Move it to'), { target: { value: 'Receipts' } })
    await user.click(screen.getByLabelText('Mark it read'))
    await user.click(screen.getByRole('button', { name: 'Add filter' }))
    expect(await screen.findByText('Mail from shop.com → move to Receipts, mark read')).toBeInTheDocument()
    expect(sent.find((s) => s.key === 'POST filters')?.body).toEqual({ accountId: 'p', rule: { when: { from: 'shop.com' }, then: { folder: 'Receipts', read: true } } })
  })

  it('deletes filters, also those made elsewhere', async () => {
    answers['GET filters'] = { ...filters([], [{ id: 'f9', description: 'from: x → forward to y' }]), where: 'google' }
    answers['DELETE filters/f9'] = { ...filters(), where: 'google' }
    render(<FiltersSheet account={gmail} folders={folders} onClose={() => {}} />)
    const user = userEvent.setup()
    expect(await screen.findByText('made in Gmail')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Delete filter: from: x → forward to y' }))
    expect(await screen.findByText('No filters yet.')).toBeInTheDocument()
  })

  it('offers only what the host’s filters can do', async () => {
    answers['GET filters'] = { ...filters(), where: 'microsoft', then: ['folder', 'archive', 'read', 'trash'] }
    render(<FiltersSheet account={{ ...gmail, kind: 'microsoft' }} folders={folders} onClose={() => {}} />)
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Add filter' }))
    expect(screen.queryByLabelText('Star it')).toBeNull()
    expect(screen.getByLabelText('Delete it')).toBeInTheDocument()
  })
})

describe('describeFilter', () => {
  it('names the folder as the sidebar does', () => {
    expect(describeFilter({ when: { to: 'team', attachment: true }, then: { archive: true, star: true } })).toBe('Mail to team, with attachments → archive, star')
  })
})
