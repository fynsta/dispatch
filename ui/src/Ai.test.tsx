import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { account, FakeServer, Refusal } from '../../test/fake-backend'
import { AiSettings, OFF } from './Ai'
import type { AiState } from './api'

const me = account('a1', 'me@example.com', 'Me')
const work = account('a2', 'me@work.org', 'Me at work')

/** Settings → AI against a server that keeps what it is sent, as /api/ai does, without the key. */
function open(start: Partial<AiState> = {}) {
  const server = new FakeServer({ accounts: [me, work] }).install()
  let state: AiState = { ...OFF, ...start }
  const onChange = vi.fn()
  server.on('PUT ai', ({ body }) => {
    const { key, ...changes } = body as Partial<AiState> & { key?: string }
    state = { ...state, ...changes, ...(key !== undefined && { key: key ? key.slice(-4) : null }) }
    if (changes.provider) state.model = changes.provider === 'anthropic' ? 'claude-opus-5-5' : null
    state.ready = state.on && Boolean(state.model) && (Boolean(state.key) || state.provider === 'other')
    return state
  })
  const view = render(<AiSettings state={state} accounts={[me, work]} onChange={onChange} />)
  // The section shows what the server answered, as App does.
  onChange.mockImplementation((next: AiState) => view.rerender(<AiSettings state={next} accounts={[me, work]} onChange={onChange} />))
  return { server, onChange }
}

afterEach(() => {
  vi.unstubAllGlobals()
  cleanup()
})

describe('Settings → AI', () => {
  it('is off until turned on, and says what it would send', () => {
    open()
    expect(screen.getByRole('switch', { name: 'Write with AI' })).not.toBeChecked()
    expect(screen.getByText(/Only what you ask about goes to the provider you pick/)).toBeInTheDocument()
    expect(screen.queryByRole('radiogroup', { name: 'Provider' })).toBeNull()
  })

  it('takes a provider and its key, then shows only the key’s end', async () => {
    const { server } = open()
    fireEvent.click(screen.getByRole('switch', { name: 'Write with AI' }))
    fireEvent.click(await screen.findByRole('radio', { name: 'Anthropic' }))
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Anthropic' })).toHaveAttribute('aria-checked', 'true'))
    expect(screen.getByLabelText('Model')).toHaveValue('claude-opus-5-5')
    fireEvent.change(screen.getByLabelText('Key'), { target: { value: 'sk-ant-secret-4f2a' } })
    fireEvent.keyDown(screen.getByLabelText('Key'), { key: 'Enter' })
    expect(await screen.findByText('…4f2a')).toBeInTheDocument()
    expect(server.requests('PUT ai').map((r) => r.body)).toEqual([{ on: true }, { provider: 'anthropic' }, { key: 'sk-ant-secret-4f2a' }])
    expect(screen.queryByDisplayValue('sk-ant-secret-4f2a')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(screen.getByLabelText('Key')).toHaveValue(''))
    expect(server.requests('PUT ai').at(-1)!.body).toEqual({ key: '' })
  })

  it('checks the key by listing its models, and picks one if none is', async () => {
    const { server } = open({ on: true, provider: 'other', url: 'http://localhost:11434/v1' })
    server.on('POST ai/check', () => ({ models: ['llama', 'qwen'] }))
    expect(screen.getByText('Key, if it needs one')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Check' }))
    expect(await screen.findByText('It answers, with 2 models.')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByLabelText('Model')).toHaveValue('llama'))

    server.on('POST ai/check', () => {
      throw new Refusal('Nothing answers at http://localhost:11434/v1. Is the server running?', 400)
    })
    fireEvent.click(screen.getByRole('button', { name: 'Check' }))
    expect(await screen.findByText('Nothing answers at http://localhost:11434/v1. Is the server running?')).toBeInTheDocument()
  })

  it('leaves accounts out, and warns about Gemini’s free keys', async () => {
    const { server } = open({ on: true, provider: 'gemini' })
    expect(screen.getByText(/free Gemini key/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('checkbox', { name: 'me@work.org' }))
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'me@work.org' })).not.toBeChecked())
    expect(server.requests('PUT ai').at(-1)!.body).toEqual({ left: ['a2'] })
    expect(screen.getByRole('checkbox', { name: 'me@example.com' })).toBeChecked()
  })
})
