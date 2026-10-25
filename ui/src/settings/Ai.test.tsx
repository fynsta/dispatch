import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { account, FakeServer, mail, Refusal } from '../../../test/fake-backend'
import { AiSettings, AskMail, OFF } from './Ai'
import type { AiState } from '../api'
import { setLanguage } from '../i18n'

const me = account('a1', 'me@example.com', 'Me')
const work = account('a2', 'me@work.org', 'Me at work')

/** Settings → AI against a server that keeps what it is sent, as /api/ai does, without the key. */
function open(start: Partial<AiState> = {}, listed?: object) {
  const server = new FakeServer({ accounts: [me, work] }).install()
  // What the provider lists, which the section asks for as it opens.
  if (listed) server.on('POST ai/check', () => listed)
  let state: AiState = { ...OFF, ...start }
  const onChange = vi.fn()
  server.on('PUT ai', ({ body }) => {
    const { key, ...changes } = body as Partial<AiState> & { key?: string }
    state = { ...state, ...changes, ...(key !== undefined && { key: key ? key.slice(-4) : null }) }
    if (changes.provider) state.model = changes.provider === 'anthropic' ? 'Sonnet' : null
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
  setLanguage('en')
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

  it('takes a provider and its key, then shows only the key’s end', async () => {
    const { server } = open()
    fireEvent.click(screen.getByRole('switch', { name: /Enable AI features/ }))
    expect(await screen.findByText('Pick a provider.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('tab', { name: 'Anthropic' }))
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Anthropic' })).toHaveAttribute('aria-selected', 'true'))
    // The key and the models are the provider's own, in the tab's panel.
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

  it('checks the key by listing its models as soon as it can, and picks one if none is', async () => {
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

  it('completes a model from what the provider lists, families first, and ▾ lists them all', async () => {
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
    // Listed as the section opens, without Check.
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
    fireEvent.click(screen.getByRole('option', { name: /^claude-sonnet-5-5/ }))
    await waitFor(() => expect(server.requests('PUT ai').at(-1)!.body).toEqual({ model: 'claude-sonnet-5-5' }))
  })

  it('says what the month comes to, in all and by model, where prices are known', () => {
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

describe('Ask your mail', () => {
  const lines = (...parts: object[]) => new Response(parts.map((p) => `${JSON.stringify(p)}\n`).join(''))
  const lease = mail({ subject: 'Your lease', from: { name: 'Landlord', address: 'l@example.com' } })
  const deposit = mail({ subject: 'Deposit', from: { name: 'Landlord', address: 'l@example.com' } })

  function open() {
    const server = new FakeServer({ accounts: [me] }).install()
    const onOpen = vi.fn()
    render(<AskMail onOpen={onOpen} onClose={() => {}} />)
    const field = screen.getByRole('textbox', { name: 'Ask your mail' })
    const ask = (question: string) => (fireEvent.change(field, { target: { value: question } }), fireEvent.keyDown(field, { key: 'Enter' }))
    return { server, onOpen, field, ask }
  }

  it('goes through the messages it read with ↑ and ↓, and opens one with ↵', async () => {
    const { server, onOpen, field, ask } = open()
    server.on('POST ai/ask', () => lines({ queries: ['lease'], sources: [{ summary: lease, query: 'lease' }, { summary: deposit, query: 'lease' }] }, { text: 'It ends in March [1], deposit back [2].' }))
    ask('when does my lease end?')
    expect(await screen.findByText(/It ends in March/)).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /Landlord/ }).map((b) => b.textContent)).toEqual([expect.stringContaining('Your lease'), expect.stringContaining('Deposit')])
    fireEvent.keyDown(field, { key: 'ArrowDown' })
    fireEvent.keyDown(field, { key: 'ArrowDown' })
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(onOpen).toHaveBeenCalledWith({ summary: deposit, query: 'lease' })
    expect(server.requests('POST ai/ask')).toHaveLength(1)
  })

  it('says what it searched for again from what it read, and numbers what that found after the rest', async () => {
    const { server, ask } = open()
    const seat = mail({ subject: 'Seat confirmation', from: { name: 'Alaska', address: 's@example.com' } })
    server.on('POST ai/ask', () =>
      lines(
        { queries: ['flight seat'], sources: [{ summary: lease, query: 'flight seat' }] },
        { queries: ['flight seat'], followed: ['RKTVNI'], sources: [{ summary: lease, query: 'flight seat' }, { summary: seat, query: 'RKTVNI' }] },
        { text: 'Seat 14A [2].' },
      ),
    )
    ask('which seat do I have?')
    expect(await screen.findByText(/Seat 14A/)).toBeInTheDocument()
    expect(screen.getByText(/Searched for/)).toHaveTextContent('Searched for flight seat, then RKTVNI')
    expect(screen.getByRole('button', { name: /Seat confirmation/ })).toHaveTextContent(/^2/)
  })

  // Models answer in Markdown, which showed as it was written: "- **Alaska Airlines AS 612, LAX → SFO:** Fri Dec 4 [1]".
  it('shows the answer’s Markdown as what it formats, its [1]s still opening what they name', async () => {
    const { server, onOpen, ask } = open()
    const answer = 'You have two flights:\n\n- **Alaska AS 612:** Fri Dec 4 [1].\n- **United UA 415:** Thu Dec 3 [2], on `FPTX3M`.\n\nSafe travels.'
    server.on('POST ai/ask', () => lines({ queries: ['flight'], sources: [{ summary: lease, query: 'flight' }, { summary: deposit, query: 'flight' }] }, { text: answer }))
    ask('when is my flight to SF?')
    const items = await screen.findAllByRole('listitem')
    expect(items.map((li) => li.textContent)).toEqual(['Alaska AS 612: Fri Dec 4 1.', 'United UA 415: Thu Dec 3 2, on FPTX3M.'])
    expect(items[0].querySelector('strong')).toHaveTextContent('Alaska AS 612:')
    expect(items[1].querySelector('code')).toHaveTextContent('FPTX3M')
    expect(screen.getByText('You have two flights:').tagName).toBe('P')
    expect(screen.getByText('Safe travels.').tagName).toBe('P')
    expect(document.querySelector('.ask-answer')!.textContent).not.toMatch(/\*\*|^- /m)
    fireEvent.click(screen.getByRole('button', { name: '2' }))
    expect(onOpen).toHaveBeenCalledWith({ summary: deposit, query: 'flight' })
  })

  it('says when nothing matched, and why it could not ask', async () => {
    const { server, ask } = open()
    server.on('POST ai/ask', () => lines({ queries: ['passport'], sources: [] }))
    ask('where is my passport?')
    expect(await screen.findByText('Nothing in your mail matched.')).toBeInTheDocument()
    server.on('POST ai/ask', () => {
      throw new Refusal('AI is off. Settings → AI turns it on.', 409)
    })
    ask('again?')
    expect(await screen.findByRole('alert')).toHaveTextContent('AI is off.')
  })
})
