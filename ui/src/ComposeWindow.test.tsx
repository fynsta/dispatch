import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { account, emit, FakeEvents, FakeServer } from '../../test/fake-backend'
import type { Draft } from './api'
import type { RichText } from './Editor'
import { ComposeWindow } from './ComposeWindow'
import { parse } from './times'

const me = account('a1', 'me@example.com', 'Me')
const draft: Draft = { accountId: 'a1', to: 'anna@example.com', cc: '', bcc: '', subject: 'Lunch?', text: 'Friday?', attachments: [], saved: { accountId: 'a1', folder: 'Drafts', uid: 7 } }

function open(opened: { draft: Draft; error?: string } = { draft }) {
  const server = new FakeServer({ accounts: [me] }).install()
  server.windows.set('w1', opened)
  server.settings = { snippets: [{ name: 'thanks', text: 'Thanks!' }], appearance: { theme: 'dark' } }
  render(<ComposeWindow id="w1" />)
  return server
}

const body = () => screen.getByPlaceholderText(/Write your message/) as RichText

afterEach(() => {
  vi.unstubAllGlobals()
  delete document.documentElement.dataset.theme
})

describe('ComposeWindow', () => {
  it('shows the draft the window was opened with, in the theme set, and listens for its own news', async () => {
    open({ draft, error: 'Mailbox full' })
    await waitFor(() => expect(body()).toHaveValue('Friday?'))
    expect(screen.getByText('Mailbox full')).toBeInTheDocument()
    expect(document.querySelector('.composer.windowed')).toBeInTheDocument()
    expect(document.title).toBe('Lunch?')
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(FakeEvents.current?.url).toMatch(/[?&]window=w1(&|$)/)
  })

  it('hands what it sends to the main window, which closes it', async () => {
    const server = open()
    await waitFor(() => expect(body()).toHaveValue('Friday?'))
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await waitFor(() => expect(server.closed.get('w1')).toEqual({ draft: expect.objectContaining({ subject: 'Lunch?', text: 'Friday?' }) }))
  })

  it('hands on what is to be sent later, with the time', async () => {
    const server = open()
    await waitFor(() => expect(body()).toHaveValue('Friday?'))
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true, shiftKey: true })
    await userEvent.type(screen.getByPlaceholderText(/^Send later…/), 'tomorrow 9am{Enter}')
    await waitFor(() => expect(server.closed.get('w1')).toEqual({ draft: expect.objectContaining({ subject: 'Lunch?' }), at: parse('tomorrow 9am')!.toISOString() }))
  })

  it('closes with the draft kept when the window is closed, as with Esc', async () => {
    const server = open()
    await waitFor(() => expect(body()).toHaveValue('Friday?'))
    emit({ type: 'mail', accountId: 'a1' })
    expect(server.closed.size).toBe(0)
    emit({ type: 'close' })
    await waitFor(() => expect(server.closed.get('w1')).toEqual({}))
  })

  it('says so when the draft is no longer open here', async () => {
    const server = new FakeServer({ accounts: [me] }).install()
    render(<ComposeWindow id="gone" />)
    expect(await screen.findByText('This draft is no longer open here.')).toBeInTheDocument()
    expect(server.closed.size).toBe(0)
  })
})
