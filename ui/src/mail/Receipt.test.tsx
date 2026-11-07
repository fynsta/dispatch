import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { account, FakeServer, mail, Refusal } from '../../../test/fake-backend'
import { setLanguage } from '../i18n'
import { ReceiptAsk, ReceiptCard } from './Receipt'
import type { Message, Receipt } from '../../../server/api/mail.js'

afterEach(() => (setLanguage('en'), vi.unstubAllGlobals()))

const message = (asksReceipt: Message['asksReceipt']) =>
  ({ subject: 'The plan', from: { name: 'Anna', address: 'anna@example.org' }, replyTo: [], to: [], cc: [], date: '2026-10-22T09:30:00.000Z', references: [], html: null, text: 'Here', attachments: [], unsubscribe: false, asksReceipt }) as Message

function asking(asks: Message['asksReceipt']) {
  const server = new FakeServer({ accounts: [account('a1', 'me@example.com', 'Me')] }).install()
  server.on('POST receipt', ({ body }) => ({ sent: body.send }))
  const summary = mail({ accountId: 'a1', folder: 'INBOX' })
  render(<ReceiptAsk summary={summary} message={message(asks)} />)
  return { server, summary }
}

describe('a message that asks for a read receipt', () => {
  it('says who asks, and sends the receipt at a click, then says it went', async () => {
    const { server, summary } = asking({ address: 'anna@example.org', name: 'Anna', auto: false })
    expect(screen.getByRole('note')).toHaveTextContent('Anna asks to know you opened this.')
    fireEvent.click(screen.getByRole('button', { name: 'Send receipt' }))
    await waitFor(() => expect(screen.getByRole('note')).toHaveTextContent('Read receipt sent to anna@example.org.'))
    expect(server.requests('POST receipt')[0].body).toEqual({ accountId: 'a1', folder: 'INBOX', uid: summary.uid, send: true, automatically: false })
    expect(screen.queryByRole('button', { name: 'Send receipt' })).toBeNull()
  })

  it('sends none when refused, and asks no more', async () => {
    const { server } = asking({ address: 'anna@example.org', name: '', auto: false })
    expect(screen.getByRole('note')).toHaveTextContent('anna@example.org asks to know you opened this.')
    fireEvent.click(screen.getByRole('button', { name: 'Don’t send' }))
    await waitFor(() => expect(screen.queryByRole('note')).toBeNull())
    expect(server.requests('POST receipt')[0].body).toMatchObject({ send: false })
  })

  it('sends it as it shows, without asking, where the setting and the server say it may', async () => {
    const { server } = asking({ address: 'anna@example.org', name: 'Anna', auto: true })
    expect(screen.queryByRole('button', { name: 'Send receipt' })).toBeNull()
    await waitFor(() => expect(screen.getByRole('note')).toHaveTextContent('Read receipt sent to anna@example.org.'))
    expect(server.requests('POST receipt')).toHaveLength(1)
    expect(server.requests('POST receipt')[0].body).toMatchObject({ send: true, automatically: true })
  })

  it('says why it couldn’t be sent, and can be tried again', async () => {
    const { server } = asking({ address: 'anna@example.org', name: 'Anna', auto: false })
    server.on('POST receipt', () => {
      throw new Refusal('me@example.com can’t be reached.')
    })
    fireEvent.click(screen.getByRole('button', { name: 'Send receipt' }))
    await waitFor(() => expect(screen.getByRole('note')).toHaveTextContent('me@example.com can’t be reached.'))
    expect(screen.getByRole('button', { name: 'Send receipt' })).toBeInTheDocument()
  })
})

describe('a read receipt that came back', () => {
  const receipt = (fields: Partial<Receipt> = {}): Receipt => ({ by: 'anna@example.org', disposition: 'displayed', original: { messageId: '<mine-1@example.com>', subject: 'The plan', date: '2026-10-22T09:30:00.000Z' }, ...fields })

  it('says who opened which message, and finds it by its Message-ID', () => {
    const onFind = vi.fn()
    render(<ReceiptCard receipt={receipt()} onFind={onFind} />)
    const card = screen.getByRole('note', { name: 'Opened by anna@example.org' })
    expect(card).toHaveTextContent('Their mail app says it showed your message. It can’t say it was read.')
    expect(card).toHaveTextContent(/Your message “The plan”, Thu, /)
    fireEvent.click(screen.getByRole('button', { name: 'Find message' }))
    expect(onFind).toHaveBeenCalledWith('<mine-1@example.com>')
  })

  it('says when it was deleted unopened, in German too', () => {
    setLanguage('de')
    render(<ReceiptCard receipt={receipt({ disposition: 'deleted', original: null })} />)
    expect(screen.getByRole('note', { name: 'Ungeöffnet gelöscht von anna@example.org' })).toBeInTheDocument()
    expect(screen.queryByRole('button')).toBeNull()
  })
})
