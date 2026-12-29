import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AutoReplySheet, FiltersSheet, NewFilterSheet } from './Mailbox'
import { addDays, dayKey } from '../../../server/text/dates.ts'
import type { Account } from '../../../server/api/accounts.ts'
import { Folders, type AutoReplyState, type Filters, type Folder } from '../../../server/api/mail.ts'

const gmail: Account = { id: 'g', kind: 'google', name: 'Gina', email: 'gina@gmail.com' }
const imap: Account = { id: 'p', kind: 'password', name: 'Pat', email: 'pat@example.com' }
const folders: Folder[] = [
  { path: 'INBOX', name: 'INBOX', role: 'inbox' },
  { path: 'Sent', name: 'Sent', role: 'sent' },
  { path: 'Receipts', name: 'Receipts', role: null },
]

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
afterEach(() => (vi.unstubAllGlobals(), fetch.mockReset()))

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
    await user.click(screen.getByLabelText('Only between two days'))
    await user.click(screen.getByRole('button', { name: 'Until' }))
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Until' }), { key: 'ArrowRight' })
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Until' }), { key: 'Enter' })
    await user.click(screen.getByLabelText('Only my contacts'))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    const today = new Date()
    expect(sent.find((s) => s.key === 'PUT autoreply')?.body).toEqual({ accountId: 'g', enabled: true, subject: 'Away', text: 'Back Monday.', start: dayKey(today), end: dayKey(addDays(today, 8)), audience: 'contacts' })
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ enabled: true }), 1)
  })

  it('sets one for several accounts', async () => {
    answers['GET autoreply'] = replyState()
    answers['PUT autoreply'] = (body: Record<string, unknown>) => replyState(body)
    const onSaved = vi.fn()
    fetch.mockImplementationOnce(async () => new Response(JSON.stringify(replyState({ text: 'Gina is away.' })))).mockImplementationOnce(async () => new Response('null'))
    render(<AutoReplySheet accounts={[gmail, imap]} onSaved={onSaved} onClose={() => {}} />)
    const user = userEvent.setup()
    expect(await screen.findByText('Set the auto-reply for pat@example.com on your mail provider’s website.')).toBeInTheDocument()
    expect(screen.getByLabelText('Message')).toHaveValue('Gina is away.')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ text: 'Gina is away.' }), 1))
    expect(sent.filter((s) => s.key === 'PUT autoreply').map((s) => (s.body as { accountId: string }).accountId)).toEqual(['g'])
  })

  it('says where to set one a host has none for', async () => {
    answers['GET autoreply'] = null
    render(<AutoReplySheet accounts={[gmail, imap]} onSaved={() => {}} onClose={() => {}} />)
    expect(await screen.findByText('Set the auto-reply for gina@gmail.com and pat@example.com on your mail provider’s website.')).toBeInTheDocument()
  })

  it('offers to sign in again where Google has not allowed it', async () => {
    answers['GET autoreply'] = replyState()
    answers['PUT autoreply'] = Object.assign(new Error('Google hasn’t allowed Dispatch to change this account’s Gmail settings.'), { access: 'google', permission: 'settings' })
    answers['POST oauth'] = { state: 's1', url: 'https://accounts.example.com/sign-in', opened: true }
    answers['GET oauth/s1'] = { status: 'waiting' }
    render(<AutoReplySheet accounts={[gmail]} onSaved={() => {}} onClose={() => {}} />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Google hasn’t allowed Dispatch to change this account’s Gmail settings.')).toBeInTheDocument()
    expect(screen.getByText('Sign in to Google again to allow it.')).toBeInTheDocument()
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

  it('changes a filter in place', async () => {
    answers['GET filters'] = filters([{ id: 'r1', when: { from: 'shop.com' }, then: { read: true } }])
    answers['PUT filters/r1'] = ({ rule }: { rule: Omit<Filters['rules'][0], 'id'> }) => filters([{ id: 'r1', ...rule }])
    render(<FiltersSheet accounts={[imap]} folders={{ p: new Folders(folders) }} onNew={() => {}} onClose={() => {}} />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Change filter: Mail from shop.com → mark read' }))
    expect(within(screen.getByLabelText('Move it to')).getAllByRole('option').map((o) => o.textContent)).toEqual(['Leave it where it is', 'Receipts'])
    fireEvent.change(screen.getByLabelText('Move it to'), { target: { value: 'Receipts' } })
    await user.click(screen.getByRole('button', { name: 'Save filter' }))
    expect(await screen.findByText('Mail from shop.com → move to Receipts, mark read')).toBeInTheDocument()
  })

  it('deletes filters, also those made elsewhere, once asked', async () => {
    answers['GET filters'] = { ...filters([], [{ id: 'f9', description: 'from: x → forward to y' }]), where: 'google' }
    answers['DELETE filters/f9'] = { ...filters(), where: 'google' }
    render(<FiltersSheet accounts={[gmail]} folders={{ g: new Folders(folders) }} onNew={() => {}} onClose={() => {}} />)
    const user = userEvent.setup()
    expect(await screen.findByText('made in Gmail')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Delete filter: from: x → forward to y' }))
    await user.click(screen.getByRole('button', { name: /^Keep/ }))
    expect(screen.getByText('made in Gmail')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Delete filter: from: x → forward to y' }))
    await user.click(screen.getByRole('button', { name: /^Delete filter ↵/ }))
    expect(await screen.findByText('No filters yet.')).toBeInTheDocument()
  })

  it('hands adding one to the New filter sheet, for that account', async () => {
    answers['GET filters'] = filters()
    const onNew = vi.fn()
    render(<FiltersSheet accounts={[gmail, imap]} folders={{}} onNew={onNew} onClose={() => {}} />)
    await screen.findAllByText('No filters yet.')
    await userEvent.setup().click(screen.getAllByRole('button', { name: 'Add filter…' })[1])
    expect(onNew).toHaveBeenCalledWith(imap)
  })
})

describe('NewFilterSheet', () => {
  const caps = (where: Filters['where'], then: Filters['then']): Filters => ({ where, when: ['from', 'to', 'subject', 'words', 'attachment'], then, rules: [], foreign: [] })

  it('adds the filter to each account', async () => {
    const outlook: Account = { id: 'm', kind: 'microsoft', name: 'Max', email: 'max@company.com' }
    fetch.mockImplementation(async (url: string, init: RequestInit) => {
      const key = `${init.method} ${url.replace(/^\/api\//, '').split('?')[0]}`
      sent.push({ key, body: init.body ? JSON.parse(String(init.body)) : undefined })
      if (key === 'GET filters') return new Response(JSON.stringify(url.includes('account=m') ? caps('microsoft', ['folder', 'archive', 'read', 'trash']) : caps('dispatch', ['folder', 'archive', 'read', 'star', 'trash'])))
      return new Response(JSON.stringify(caps('dispatch', [])))
    })
    const onSaved = vi.fn()
    render(<NewFilterSheet accounts={[imap, outlook]} folders={{ p: new Folders(folders), m: new Folders([...folders, { path: 'Other', name: 'Other', role: null }]) }} onSaved={onSaved} onClose={() => {}} />)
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

  it('keeps a whole search where the host filters by one, and labels mail', async () => {
    answers['GET filters'] = { where: 'google', when: ['from', 'to', 'subject', 'search', 'unless', 'attachment'], then: ['folder', 'label', 'archive', 'read', 'star', 'trash'], rules: [], foreign: [] }
    answers['POST filters'] = caps('google', [])
    const onSaved = vi.fn()
    render(<NewFilterSheet accounts={[gmail]} folders={{ g: new Folders(folders) }} query="from:shop OR from:store -draft in:inbox" onSaved={onSaved} onClose={() => {}} />)
    expect(await screen.findByLabelText('Matches the search')).toHaveValue('from:shop OR from:store -draft')
    expect(screen.getByText('From the search “from:shop OR from:store -draft in:inbox”. A filter can’t be for in:inbox, so it leaves that out.')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Doesn’t have any of'), { target: { value: 'refund' } })
    fireEvent.change(screen.getByLabelText('Label it'), { target: { value: 'Receipts' } })
    await userEvent.setup().click(screen.getByRole('button', { name: 'Add filter' }))
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(1))
    expect(sent.find((s) => s.key === 'POST filters')?.body).toEqual({ accountId: 'g', rule: { when: { search: 'from:shop OR from:store -draft', unless: 'refund' }, then: { label: 'Receipts' } } })
  })

  it('forwards to any address, on Gmail to those it has confirmed', async () => {
    const outlook: Account = { id: 'm', kind: 'microsoft', name: 'Max', email: 'max@company.com' }
    answers['GET filters'] = { ...caps('microsoft', ['folder', 'read', 'forward']) }
    answers['POST filters'] = caps('microsoft', [])
    const onSaved = vi.fn()
    const { unmount } = render(<NewFilterSheet accounts={[outlook]} folders={{ m: new Folders(folders) }} onSaved={onSaved} onClose={() => {}} />)
    fireEvent.change(await screen.findByLabelText('From'), { target: { value: 'boss' } })
    fireEvent.change(screen.getByLabelText('Forward it to'), { target: { value: 'phone@example.com' } })
    await userEvent.setup().click(screen.getByRole('button', { name: 'Add filter' }))
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(sent.find((s) => s.key === 'POST filters')?.body).toEqual({ accountId: 'm', rule: { when: { from: 'boss' }, then: { forward: 'phone@example.com' } } })
    unmount()

    answers['GET filters'] = { ...caps('google', ['folder', 'forward']), forwardsTo: ['phone@example.com'] }
    render(<NewFilterSheet accounts={[gmail]} folders={{ g: new Folders(folders) }} onSaved={() => {}} onClose={() => {}} />)
    expect(within(await screen.findByLabelText('Forward it to')).getAllByRole('option').map((o) => o.textContent)).toEqual(['Don’t forward it', 'phone@example.com'])
  })

  it('says where forwarding can be set up where it can’t be yet', async () => {
    answers['GET filters'] = { ...caps('google', ['folder', 'forward']), forwardsTo: [] }
    const { unmount } = render(<NewFilterSheet accounts={[gmail]} folders={{ g: new Folders(folders) }} onSaved={() => {}} onClose={() => {}} />)
    expect(await screen.findByText('To forward, add an address under Forwarding in Gmail’s settings first.')).toBeInTheDocument()
    expect(screen.queryByLabelText('Forward it to')).toBeNull()
    unmount()
    answers['GET filters'] = caps('dispatch', ['folder', 'read'])
    render(<NewFilterSheet accounts={[imap]} folders={{ p: new Folders(folders) }} onSaved={() => {}} onClose={() => {}} />)
    expect(await screen.findByText('Forwarding needs a Dispatch server of your own.')).toBeInTheDocument()
  })

  it('takes the words a search leaves out as what mail must not have', async () => {
    answers['GET filters'] = { ...caps('microsoft', ['folder', 'read']), when: ['from', 'to', 'subject', 'words', 'unless', 'attachment'] }
    render(<NewFilterSheet accounts={[imap]} folders={{ p: new Folders(folders) }} query="budget -draft" onSaved={() => {}} onClose={() => {}} />)
    expect(await screen.findByLabelText('Has the words')).toHaveValue('budget')
    expect(screen.getByLabelText('Doesn’t have any of')).toHaveValue('draft')
  })
})
