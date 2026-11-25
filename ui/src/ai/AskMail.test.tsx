import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { account, FakeServer, mail, Refusal } from '../../../test/fake-backend'
import { AskMail } from './AskMail'

const me = account('a1', 'me@example.com', 'Me')

afterEach(() => {
  vi.unstubAllGlobals()
  cleanup()
})

describe('Ask your mail', () => {
  const lines = (...parts: object[]) => new Response(parts.map((p) => `${JSON.stringify(p)}\n`).join(''))
  const lease = mail({ subject: 'Your lease', from: { name: 'Landlord', address: 'l@example.com' } })
  const deposit = mail({ subject: 'Deposit', from: { name: 'Landlord', address: 'l@example.com' } })

  function open() {
    const server = new FakeServer({ accounts: [me] }).install()
    const onOpen = vi.fn()
    const onSearch = vi.fn()
    const context = { now: new Date(), lists: [], accounts: [me], isOwn: () => false }
    render(<AskMail context={context} onOpen={onOpen} onSearch={onSearch} onClose={() => {}} />)
    const field = screen.getByRole('textbox', { name: 'Ask your mail' })
    const ask = (question: string) => (fireEvent.change(field, { target: { value: question } }), fireEvent.keyDown(field, { key: 'Enter' }))
    return { server, onOpen, onSearch, field, ask }
  }
  const opened = (summary: object) => expect.objectContaining({ kind: 'mail', thread: expect.objectContaining({ latest: summary }) })

  it('lists the tasks and people it read too, and shows a search’s results', async () => {
    const { server, onOpen, onSearch, ask } = open()
    const task = { id: 't1', list: 'local', title: 'Renew the lease', notes: '', due: null, remind: null, repeat: null, important: false, done: null, parent: null, created: '2026-10-01T09:00:00.000Z', attachments: [], mail: null }
    const landlord = { name: 'Lena Landlord', address: 'l@example.com', organization: null, title: null, domain: null, saved: false, count: 2, fromYou: 0, fromThem: 2, last: null }
    server.on('POST ai/ask', () => lines({ queries: ['lease'], sources: [{ task, query: 'lease' }, { person: landlord, query: 'lease' }] }, { text: 'Renew it [1], ask Lena [2].' }))
    ask('what about my lease?')
    expect(await screen.findByText(/Renew it/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Lena Landlord/ }))
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ kind: 'person', person: landlord }))
    fireEvent.click(screen.getByRole('button', { name: /Renew the lease/ }))
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ kind: 'task', task }))
    fireEvent.click(screen.getByRole('button', { name: 'lease' }))
    expect(onSearch).toHaveBeenCalledWith('lease')
  })

  it('goes through the messages it read with ↑ and ↓', async () => {
    const { server, onOpen, field, ask } = open()
    server.on('POST ai/ask', () => lines({ queries: ['lease'], sources: [{ summary: lease, query: 'lease' }, { summary: deposit, query: 'lease' }] }, { text: 'It ends in March [1], deposit back [2].' }))
    ask('when does my lease end?')
    expect(await screen.findByText(/It ends in March/)).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /Landlord/ }).map((b) => b.textContent)).toEqual([expect.stringContaining('Your lease'), expect.stringContaining('Deposit')])
    fireEvent.keyDown(field, { key: 'ArrowDown' })
    fireEvent.keyDown(field, { key: 'ArrowDown' })
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(onOpen).toHaveBeenCalledWith(opened(deposit))
    expect(server.requests('POST ai/ask')).toHaveLength(1)
  })

  it('numbers what a second search finds after the first', async () => {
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

  it('shows the answer’s Markdown formatted, its [1]s still opening what they name', async () => {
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
    expect(onOpen).toHaveBeenCalledWith(opened(deposit))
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

  it('asks nothing on the ↵ that takes an input method’s candidate', () => {
    const { server, field } = open()
    fireEvent.change(field, { target: { value: '契約は' } })
    fireEvent.keyDown(field, { key: 'Enter', isComposing: true, keyCode: 229 })
    expect(server.requests('POST ai/ask')).toHaveLength(0)
  })
})
