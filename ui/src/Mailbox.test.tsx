import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Account, AutoReplyState, Filters, Folder } from './api'
import { AutoReplySheet, describeFilter, FiltersSheet, NewFilterSheet } from './Mailbox'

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
    render(<AutoReplySheet accounts={[gmail]} onSaved={onSaved} onClose={onClose} />)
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
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ enabled: true }), 1)
  })

  it('sets one for several accounts, leaving out a host that takes none', async () => {
    answers['GET autoreply'] = replyState()
    answers['PUT autoreply'] = (body: Record<string, unknown>) => replyState(body)
    const onSaved = vi.fn()
    // Gmail has one; the other host answers null.
    fetch.mockImplementationOnce(async () => new Response(JSON.stringify(replyState({ text: 'Gina is away.' })))).mockImplementationOnce(async () => new Response('null'))
    render(<AutoReplySheet accounts={[gmail, imap]} onSaved={onSaved} onClose={() => {}} />)
    const user = userEvent.setup()
    expect(await screen.findByText(/Not for pat@example.com/)).toBeInTheDocument()
    expect(screen.getByLabelText('Message')).toHaveValue('Gina is away.')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ text: 'Gina is away.' }), 1))
    expect(sent.filter((s) => s.key === 'PUT autoreply').map((s) => (s.body as { accountId: string }).accountId)).toEqual(['g'])
  })

  it('says a host without one has none', async () => {
    answers['GET autoreply'] = null
    render(<AutoReplySheet accounts={[imap]} onSaved={() => {}} onClose={() => {}} />)
    expect(await screen.findByText(/doesn’t let apps set an auto-reply/)).toBeInTheDocument()
  })

  it('offers to sign in again for an account Google hasn’t allowed to change its settings', async () => {
    answers['GET autoreply'] = replyState()
    answers['PUT autoreply'] = Object.assign(new Error('Google hasn’t allowed Dispatch to change this account’s Gmail settings.'), { access: 'google' })
    answers['POST oauth'] = { state: 's1' }
    answers['GET oauth/s1'] = { status: 'waiting' }
    render(<AutoReplySheet accounts={[gmail]} onSaved={() => {}} onClose={() => {}} />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Save' }))
    expect(await screen.findByText(/Google hasn’t allowed Dispatch to change this account’s Gmail settings\./)).toBeInTheDocument()
    expect(screen.getByText('Signing in to Google again asks for it.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Sign in to Google again' }))
    expect(sent.find((s) => s.key === 'POST oauth')?.body).toEqual({ provider: 'google', email: 'gina@gmail.com', ask: ['settings'] })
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

  it('says who keeps each account’s filters, and changes one in place', async () => {
    answers['GET filters'] = filters([{ id: 'r1', when: { from: 'shop.com' }, then: { read: true } }])
    answers['PUT filters/r1'] = ({ rule }: { rule: Omit<Filters['rules'][0], 'id'> }) => filters([{ id: 'r1', ...rule }])
    render(<FiltersSheet accounts={[imap]} folders={{ p: folders }} onNew={() => {}} onClose={() => {}} />)
    const user = userEvent.setup()
    expect(await screen.findByText(/Dispatch runs them/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Change filter: Mail from shop.com → mark read' }))
    expect(within(screen.getByLabelText('Move it to')).getAllByRole('option').map((o) => o.textContent)).toEqual(['Leave it where it is', 'Receipts'])
    fireEvent.change(screen.getByLabelText('Move it to'), { target: { value: 'Receipts' } })
    await user.click(screen.getByRole('button', { name: 'Save filter' }))
    expect(await screen.findByText('Mail from shop.com → move to Receipts, mark read')).toBeInTheDocument()
  })

  it('deletes filters, also those made elsewhere', async () => {
    answers['GET filters'] = { ...filters([], [{ id: 'f9', description: 'from: x → forward to y' }]), where: 'google' }
    answers['DELETE filters/f9'] = { ...filters(), where: 'google' }
    render(<FiltersSheet accounts={[gmail]} folders={{ g: folders }} onNew={() => {}} onClose={() => {}} />)
    const user = userEvent.setup()
    expect(await screen.findByText('made in Gmail')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Delete filter: from: x → forward to y' }))
    expect(await screen.findByText('No filters yet.')).toBeInTheDocument()
  })

  it('hands adding one to the New filter sheet, for that account', async () => {
    answers['GET filters'] = filters()
    const onNew = vi.fn()
    render(<FiltersSheet accounts={[gmail, imap]} folders={{}} onNew={onNew} onClose={() => {}} />)
    await screen.findAllByText('No filters yet.')
    await userEvent.setup().click(screen.getAllByRole('button', { name: 'Add filter' })[1])
    expect(onNew).toHaveBeenCalledWith(imap)
  })
})

describe('NewFilterSheet', () => {
  const caps = (where: Filters['where'], then: Filters['then']): Filters => ({ where, when: ['from', 'to', 'subject', 'words', 'attachment'], then, rules: [], foreign: [] })

  it('offers what every account can do and the folders all of them have, and adds the filter to each', async () => {
    const outlook: Account = { id: 'm', kind: 'microsoft', name: 'Max', email: 'max@company.com' }
    fetch.mockImplementation(async (url: string, init: RequestInit) => {
      const key = `${init.method} ${url.replace(/^\/api\//, '').split('?')[0]}`
      sent.push({ key, body: init.body ? JSON.parse(String(init.body)) : undefined })
      if (key === 'GET filters') return new Response(JSON.stringify(url.includes('account=m') ? caps('microsoft', ['folder', 'archive', 'read', 'trash']) : caps('dispatch', ['folder', 'archive', 'read', 'star', 'trash'])))
      return new Response(JSON.stringify(caps('dispatch', [])))
    })
    const onSaved = vi.fn()
    render(<NewFilterSheet accounts={[imap, outlook]} folders={{ p: folders, m: [...folders, { path: 'Other', name: 'Other', role: null }] }} onSaved={onSaved} onClose={() => {}} />)
    const user = userEvent.setup()
    expect(await screen.findByRole('heading', { name: 'New filter for all accounts' })).toBeInTheDocument()
    expect(screen.queryByLabelText('Star it')).toBeNull()
    expect(within(screen.getByLabelText('Move it to')).getAllByRole('option').map((o) => o.textContent)).toEqual(['Leave it where it is', 'Receipts'])
    fireEvent.change(screen.getByLabelText('Subject has'), { target: { value: 'Invoice' } })
    fireEvent.change(screen.getByLabelText('Move it to'), { target: { value: 'Receipts' } })
    await user.click(screen.getByRole('button', { name: 'Add to 2 accounts' }))
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(2))
    expect(sent.filter((s) => s.key === 'POST filters').map((s) => s.body)).toEqual([
      { accountId: 'p', rule: { when: { subject: 'Invoice' }, then: { folder: 'Receipts' } } },
      { accountId: 'm', rule: { when: { subject: 'Invoice' }, then: { folder: 'Receipts' } } },
    ])
  })
})

describe('describeFilter', () => {
  it('names the folder as the sidebar does', () => {
    expect(describeFilter({ when: { to: 'team', attachment: true }, then: { archive: true, star: true } })).toBe('Mail to team, with attachments → archive, star')
  })

  it('says a block is for that address alone', () => {
    expect(describeFilter({ when: { sender: 'anne@company.com' }, then: { trash: true } })).toBe('Mail from anne@company.com only → delete')
  })
})
