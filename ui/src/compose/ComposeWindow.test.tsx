import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { account, emit, FakeEvents, FakeServer } from '../../../test/fake-backend'
import type { RichText } from './Editor'
import { ComposeWindow } from './ComposeWindow'
import { parse } from '../times'
import type { Draft } from '../../../server/api/compose.js'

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
    // The title and the theme are set by effects, which may run a moment after the body shows its text.
    await waitFor(() => expect(document.title).toBe('Lunch?'))
    await waitFor(() => expect(document.documentElement.dataset.theme).toBe('dark'))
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

  // A save under way when the window closes goes on in the server, which knows the draft by the ID it is kept by.
  const savingForever = (server: FakeServer) => server.on('POST drafts', () => new Promise(() => {}))
  const kept = { ...draft, kept: 'k1' }

  it('closes at once on Esc, handing the draft to be kept on this Mac, which saves it to Drafts', async () => {
    const server = open({ draft: kept })
    savingForever(server)
    await waitFor(() => expect(body()).toHaveValue('Friday?'))
    fireEvent.change(body(), { target: { value: 'Friday at one?' } })
    fireEvent.keyDown(body(), { key: 'Escape' })
    await waitFor(() => expect(server.closed.get('w1')).toEqual({}))
    expect(server.kept.get('k1')).toEqual({ draft: expect.objectContaining({ text: 'Friday at one?', saved: draft.saved }), open: false })
    expect(server.requests('POST drafts')).toHaveLength(0)
  })

  it('closes at once on Esc once emptied, leaving the copy in Drafts to the server to delete', async () => {
    const server = open({ draft: kept })
    await waitFor(() => expect(body()).toHaveValue('Friday?'))
    fireEvent.click(screen.getByRole('button', { name: 'Remove anna@example.com' }))
    fireEvent.change(screen.getByLabelText('Subject'), { target: { value: '' } })
    fireEvent.change(body(), { target: { value: '' } })
    fireEvent.keyDown(body(), { key: 'Escape' })
    await waitFor(() => expect(server.closed.get('w1')).toEqual({}))
    expect(server.requests('POST drafts/discard')[0].body).toEqual({ ...draft.saved, kept: 'k1' })
    expect(server.kept.has('k1')).toBe(false)
  })

  it('closes at once on Send while a save is under way, handing the message on', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const server = open({ draft: kept })
    savingForever(server)
    await waitFor(() => expect(body()).toHaveValue('Friday?'))
    fireEvent.change(body(), { target: { value: 'Friday at one?' } })
    await act(() => vi.advanceTimersByTimeAsync(2000))
    expect(server.requests('POST drafts')).toHaveLength(1)
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await waitFor(() => expect(server.closed.get('w1')).toEqual({ draft: expect.objectContaining({ text: 'Friday at one?', kept: 'k1' }) }))
    vi.useRealTimers()
  })

  it('closes at once on Discard while a save is under way, leaving the copy in Drafts to the server', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const server = open({ draft: kept })
    savingForever(server)
    await waitFor(() => expect(body()).toHaveValue('Friday?'))
    fireEvent.change(body(), { target: { value: 'Friday at one?' } })
    await act(() => vi.advanceTimersByTimeAsync(2000))
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: /Discard/ }))
    await waitFor(() => expect(server.closed.get('w1')).toEqual({}))
    expect(server.requests('POST drafts/discard')[0].body).toEqual({ ...draft.saved, kept: 'k1' })
    vi.useRealTimers()
  })

  it('says so when the draft is no longer open here', async () => {
    const server = new FakeServer({ accounts: [me] }).install()
    render(<ComposeWindow id="gone" />)
    expect(await screen.findByText('This draft is no longer open here.')).toBeInTheDocument()
    expect(server.closed.size).toBe(0)
  })
})
