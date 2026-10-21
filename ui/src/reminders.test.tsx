import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { account, FakeServer } from '../../test/fake-backend'
import type { Draft } from './api'
import { Composer } from './Composer'
import { describe as describeTime, remindChoices } from './times'

const me = account('a1', 'me@example.com', 'Me')
const blank: Draft = { accountId: 'a1', to: 'anna@example.com', cc: '', bcc: '', subject: 'Contract', text: '', attachments: [] }

function open(draft: Partial<Draft> = {}) {
  new FakeServer({ accounts: [me] }).install()
  const handlers = { onSend: vi.fn(), onSendLater: vi.fn(), onClose: vi.fn() }
  render(<Composer draft={{ ...blank, ...draft }} accounts={[me]} signatures={{}} snippets={[]} {...handlers} />)
  return handlers
}
const body = () => screen.getByPlaceholderText(/Write your message/)

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('remindChoices', () => {
  it('offers tomorrow, three days, next week and two weeks, each in the morning', () => {
    // A Wednesday.
    const now = new Date(2026, 9, 21, 15, 30)
    expect(remindChoices(now)).toEqual([
      { label: 'Tomorrow', at: new Date(2026, 9, 22, 8) },
      { label: 'In 3 days', at: new Date(2026, 9, 24, 8) },
      { label: 'Next week', at: new Date(2026, 9, 26, 8) },
      { label: 'In 2 weeks', at: new Date(2026, 10, 4, 8) },
    ])
  })

  it('offers a day once when two choices fall on it', () => {
    // On a Friday, in three days is next Monday.
    expect(remindChoices(new Date(2026, 9, 23, 10)).map((c) => c.label)).toEqual(['Tomorrow', 'In 3 days', 'In 2 weeks'])
  })
})

describe('reminding in the composer', () => {
  it('picks a time with ⌘⇧H, shows it, and sends with it', async () => {
    const { onSend } = open()
    fireEvent.keyDown(body(), { key: 'H', metaKey: true, shiftKey: true })
    await userEvent.click(screen.getByText('In 3 days'))
    const at = remindChoices().find((c) => c.label === 'In 3 days')!.at
    expect(screen.getByRole('button', { name: new RegExp(describeTime(at)) })).toBeInTheDocument()
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
    expect(onSend.mock.calls[0][0].remind).toBe(at.toISOString())
  })

  it('takes the reminder off again', async () => {
    const { onSend } = open({ remind: new Date(2026, 11, 1, 8).toISOString() })
    await userEvent.click(screen.getByRole('button', { name: 'No reminder' }))
    expect(screen.getByRole('button', { name: /Remind/ })).toBeInTheDocument()
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
    expect(onSend.mock.calls[0][0]).not.toHaveProperty('remind')
  })
})
