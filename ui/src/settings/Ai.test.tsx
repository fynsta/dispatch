import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { account, FakeServer, Refusal } from '../../../test/fake-backend'
import { AiSettings } from './Ai'
import { SettingsUndo } from './undoing'
import type { Undoing } from '../undoing'
import { setLanguage } from '../i18n'
import { Keys, keymapOf } from '../keys'
import { AI_OFF, type AiState } from '../../../server/api/ai.ts'

const me = account('a1', 'me@example.com', 'Me')
const work = account('a2', 'me@work.org', 'Me at work')

function open(start: Partial<AiState> = {}, listed?: object) {
  const server = new FakeServer({ accounts: [me, work] }).install()
  if (listed) server.on('POST ai/check', () => listed)
  let state: AiState = { ...AI_OFF, ...start }
  const onChange = vi.fn()
  server.on('PUT ai', ({ body }) => {
    const { key, ...changes } = body as Partial<AiState> & { key?: string }
    state = { ...state, ...changes, ...(key !== undefined && { key: key ? key.slice(-4) : null }) }
    if (changes.provider) state.model = changes.provider === 'anthropic' ? 'Sonnet' : null
    state.ready = state.on && Boolean(state.model) && (Boolean(state.key) || state.provider === 'other')
    return state
  })
  const view = render(<AiSettings state={state} accounts={[me, work]} onChange={onChange} />)
  onChange.mockImplementation((next: AiState) => view.rerender(<AiSettings state={next} accounts={[me, work]} onChange={onChange} />))
  return { server, onChange }
}

afterEach(() => {
  vi.unstubAllGlobals()
  cleanup()
  setLanguage('en')
})

describe('undoing in Settings → AI', () => {
  function openUndoing(start: Partial<AiState>) {
    const server = new FakeServer({ accounts: [me] }).install()
    const state: AiState = { ...AI_OFF, on: true, provider: 'openai', model: 'big', quick: null, key: '1234', ...start }
    server.on('PUT ai', () => state)
    server.on('POST ai/check', () => ({ models: ['big'], names: {}, families: [], resolved: { model: null, quick: null } }))
    const undos: (() => Promise<unknown>)[] = []
    const refused = vi.fn()
    const cannotUndo: Undoing['cannotUndo'] = (change) => (refused(), change)
    const undoable: Undoing['undoable'] = (change, putBack) => (undos.push(async () => putBack(await change)), change)
    render(
      <SettingsUndo.Provider value={{ undoable, cannotUndo, undosBegun: 0, undosDone: 0 }}>
        <AiSettings state={state} accounts={[me]} onChange={vi.fn()} />
      </SettingsUndo.Provider>,
    )
    const sent = () => server.requests('PUT ai').map((request) => request.body)
    return { undos, refused, sent }
  }

  it('puts the provider back with its models', async () => {
    const { undos, refused, sent } = openUndoing({})
    fireEvent.click(screen.getByRole('tab', { name: /Anthropic|Claude/ }))
    await undos[0]()
    expect(sent()).toEqual([{ provider: 'anthropic' }, { provider: 'openai', model: 'big', quick: '', url: '' }])
    expect(refused).not.toHaveBeenCalled()
  })

  it('can’t bring back a removed key', async () => {
    const { undos, refused, sent } = openUndoing({})
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(sent()).toEqual([{ key: '' }]))
    expect(refused).toHaveBeenCalledOnce()
    expect(undos).toEqual([])
  })

  it('remembers no undo for the model it picks itself', async () => {
    const { undos, refused, sent } = openUndoing({ model: null })
    await waitFor(() => expect(sent()).toEqual([{ model: 'big' }]))
    expect(undos).toEqual([])
    expect(refused).not.toHaveBeenCalled()
  })
})

describe('Settings → AI', () => {
  it('is headed KI in German, as the section is named', () => {
    setLanguage('de')
    open()
    expect(screen.getByRole('heading', { name: 'KI' })).toBeInTheDocument()
  })

  it('is off until turned on, and says what it would send', () => {
    open()
    expect(screen.getByRole('switch', { name: /Enable AI features/ })).not.toBeChecked()
    expect(screen.getByText(/Only what you ask about is sent/)).toBeInTheDocument()
    expect(screen.queryByRole('tablist', { name: 'Provider' })).toBeNull()
  })

  it('names the keys as they are set', () => {
    const state: AiState = { ...AI_OFF, on: true, ready: true }
    new FakeServer({ accounts: [me] }).install()
    render(
      <Keys.Provider value={keymapOf({ ai: ['⌘B'], palette: ['⌘Y'] })}>
        <AiSettings state={state} accounts={[me]} onChange={vi.fn()} onTour={vi.fn()} />
      </Keys.Provider>,
    )
    expect(screen.getByText(/Only what you ask about is sent/)).toHaveTextContent('when you press ⌘B.')
    expect(screen.getByText(/Later, ⌘Y → Tour: AI/)).toBeInTheDocument()
  })

  it('shows only the end of a key once it is saved', async () => {
    const { server } = open()
    fireEvent.click(screen.getByRole('switch', { name: /Enable AI features/ }))
    expect(await screen.findByText('Pick a provider.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('tab', { name: 'Anthropic' }))
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Anthropic' })).toHaveAttribute('aria-selected', 'true'))
    expect(screen.getByRole('tabpanel')).toContainElement(screen.getByRole('combobox', { name: 'Model' }))
    expect(screen.getByRole('combobox', { name: 'Model' })).toHaveValue('Sonnet')
    fireEvent.change(screen.getByLabelText('Key'), { target: { value: 'sk-ant-secret-4f2a' } })
    fireEvent.keyDown(screen.getByLabelText('Key'), { key: 'Enter' })
    expect(await screen.findByText('…4f2a')).toBeInTheDocument()
    expect(server.requests('PUT ai').map((r) => r.body)).toEqual([{ on: true }, { provider: 'anthropic' }, { key: 'sk-ant-secret-4f2a' }])
    expect(screen.queryByDisplayValue('sk-ant-secret-4f2a')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(screen.getByLabelText('Key')).toHaveValue(''))
    expect(server.requests('PUT ai').at(-1)!.body).toEqual({ key: '' })
  })

  it('checks the key by listing its models', async () => {
    const { server } = open({ on: true, provider: 'other', url: 'http://localhost:11434/v1' }, { models: ['llama', 'qwen'], names: {}, families: [], resolved: { model: null, quick: null } })
    expect(screen.getByText('Key, if it needs one')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Check' })).toBeNull()
    expect(await screen.findByText('It answers, with 2 models.')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Model' })).toHaveValue('llama'))

    server.on('POST ai/check', () => {
      throw new Refusal('Nothing answers at http://localhost:11434/v2. Is the server running?', 400)
    })
    fireEvent.blur(screen.getByRole('textbox', { name: 'Address' }), { target: { value: 'http://localhost:11434/v2' } })
    expect(await screen.findByText('Nothing answers at http://localhost:11434/v2. Is the server running?')).toBeInTheDocument()
  })

  it('completes a model from what the provider lists', async () => {
    const { server } = open({ on: true, provider: 'anthropic', key: '4f2a', model: 'Opus', ready: true, resolved: { model: 'claude-opus-5-5', quick: null } }, {
      models: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'],
      names: { 'claude-opus-5-5': 'Claude Opus 5.5', 'claude-sonnet-5-5': 'Claude Sonnet 5.5', 'claude-haiku-5-5': 'Claude Haiku 5.5' },
      families: [
        { name: 'Opus', id: 'claude-opus-5-5' },
        { name: 'Sonnet', id: 'claude-sonnet-5-5' },
        { name: 'Haiku', id: 'claude-haiku-5-5' },
      ],
      resolved: { model: 'claude-opus-5-5', quick: null },
    })
    expect(screen.getByText('Now claude-opus-5-5')).toBeInTheDocument()
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'All models' })[0]).toBeEnabled())
    expect(server.requests('POST ai/check')).toHaveLength(1)
    const field = screen.getByRole('combobox', { name: 'Quick model' })
    fireEvent.change(field, { target: { value: 'hai' } })
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Haikunow claude-haiku-5-5', 'claude-haiku-5-5Claude Haiku 5.5'])
    fireEvent.keyDown(field, { key: 'ArrowDown' })
    fireEvent.keyDown(field, { key: 'Enter' })
    await waitFor(() => expect(server.requests('PUT ai').at(-1)!.body).toEqual({ quick: 'Haiku' }))
    expect(screen.queryByRole('option')).toBeNull()

    fireEvent.click(screen.getAllByRole('button', { name: 'All models' })[0])
    expect(screen.getAllByRole('option')).toHaveLength(6)
    fireEvent.mouseDown(screen.getByRole('option', { name: /^claude-sonnet-5-5/ }))
    await waitFor(() => expect(server.requests('PUT ai').at(-1)!.body).toEqual({ model: 'claude-sonnet-5-5' }))
  })

  it('says what the month comes to', () => {
    open({
      on: true,
      provider: 'anthropic',
      usage: {
        input: 2_000_000,
        output: 150_000,
        cost: 9.4,
        priced: false,
        models: [
          { model: 'claude-opus-5-5', input: 1_500_000, output: 100_000, cost: 8 },
          { model: 'claude-haiku-5-5', input: 400_000, output: 40_000, cost: 0.06 },
          { model: null, input: 100_000, output: 10_000, cost: null },
        ],
      },
    })
    expect(screen.getByText('At least $9.40')).toBeInTheDocument()
    expect(screen.getByText('2,000,000 tokens sent, 150,000 written')).toBeInTheDocument()
    expect(screen.getByText('claude-opus-5-5').parentElement).toHaveTextContent('claude-opus-5-51,500,000100,000$8.00')
    expect(screen.getByText('Earlier').parentElement).toHaveTextContent('100,00010,000—')
  })

  it('leaves accounts out, and warns about Gemini’s free keys', async () => {
    const { server } = open({ on: true, provider: 'gemini' })
    expect(screen.getByText(/Free Gemini keys/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('switch', { name: 'me@work.org' }))
    await waitFor(() => expect(screen.getByRole('switch', { name: 'me@work.org' })).not.toBeChecked())
    expect(server.requests('PUT ai').at(-1)!.body).toEqual({ left: ['a2'] })
    expect(screen.getByRole('switch', { name: 'me@example.com' })).toBeChecked()
  })
})
