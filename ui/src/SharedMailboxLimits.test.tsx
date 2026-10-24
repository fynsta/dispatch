import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AccountSettings } from './AccountSettings'
import { CalendarSettings } from './Calendars'
import { AutoReplySheet } from './Mailbox'
import { TaskListSettings } from './TaskLists'
import type { Account } from './api'

// What Microsoft lets no app change in a shared mailbox shows where it would be, rather than a button that fails.
const work: Account = { id: 'w', kind: 'microsoft', name: 'Fynn', email: 'fynn@work.org' }
const info: Account = { id: 'i', kind: 'microsoft', via: 'w', name: 'Info', email: 'info@work.org' }

beforeEach(() => {
  // No calendars, lists or auto-reply anywhere: what the shared mailbox shows doesn't depend on them.
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => new Response(JSON.stringify(url.startsWith('/api/autoreply') ? null : []))),
  )
})
afterEach(() => vi.unstubAllGlobals())

describe('a shared mailbox', () => {
  it('has no calendars to show, and its account does', async () => {
    render(<CalendarSettings accounts={[work, info]} onSubscribe={() => {}} onChanged={() => {}} />)
    expect(await screen.findByText('A shared mailbox’s calendar doesn’t show in Dispatch.')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /Show its calendars/ })).toHaveLength(1)
  })

  it('says Microsoft keeps its tasks from apps, and its account has them', async () => {
    render(<TaskListSettings accounts={[work, info]} onChanged={() => {}} onManageCalendars={() => {}} />)
    expect(await screen.findByText('Microsoft doesn’t let apps reach a shared mailbox’s tasks.')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /Show its tasks from/ })).toHaveLength(1)
  })

  it('says where its auto-reply is set', async () => {
    render(<AutoReplySheet accounts={[info]} onSaved={() => {}} onClose={() => {}} />)
    expect(await screen.findByText(/Microsoft doesn’t let apps set a shared mailbox’s auto-reply/)).toBeInTheDocument()
  })

  it('offers its filters but no auto-reply in its settings, and says why', () => {
    render(<AccountSettings account={info} accounts={[work, info]} signature="" onSave={() => {}} onRemove={() => {}} onMailbox={() => {}} />)
    expect(screen.getByRole('button', { name: 'Filters…' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Auto-reply…' })).toBeNull()
    expect(screen.getByText(/Microsoft doesn’t let apps change a shared mailbox’s auto-reply, Outlook rules or tasks/)).toBeInTheDocument()
  })

  it('says when its messages go on its behalf, and not before', () => {
    const { rerender } = render(<AccountSettings account={info} accounts={[work, info]} signature="" onSave={() => {}} onRemove={() => {}} onMailbox={() => {}} />)
    expect(screen.queryByText(/go on its behalf/)).toBeNull()
    const behalf = { ...info, sendsOnBehalf: '2026-10-24T10:00:00Z' }
    rerender(<AccountSettings account={behalf} accounts={[work, behalf]} signature="" onSave={() => {}} onRemove={() => {}} onMailbox={() => {}} />)
    expect(screen.getByText(/Its messages go on its behalf, as Exchange doesn’t let you send as it/)).toBeInTheDocument()
  })

  it('leaves its account’s auto-reply as it was', () => {
    render(<AccountSettings account={work} accounts={[work, info]} signature="" onSave={() => {}} onRemove={() => {}} onMailbox={() => {}} />)
    expect(screen.getByRole('button', { name: 'Auto-reply…' })).toBeInTheDocument()
    expect(screen.queryByText(/Microsoft doesn’t let apps change/)).toBeNull()
  })
})
