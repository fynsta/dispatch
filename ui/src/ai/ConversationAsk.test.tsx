import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { account, FakeServer } from '../../../test/fake-backend'
import { ConversationAsk } from './ConversationAsk'

afterEach(() => {
  vi.unstubAllGlobals()
  cleanup()
})

it('leaves the keys of an input method’s composition to it, as ↵ taking a candidate', async () => {
  const server = new FakeServer({ accounts: [account('a1', 'me@example.com', 'Me')] }).install()
  server.on('POST ai/summary', () => new Response(`${JSON.stringify({ text: 'Lunch on Friday.' })}\n`))
  const onClose = vi.fn()
  render(<ConversationAsk items={[]} subject="Lunch" onClose={onClose} />)
  expect(await screen.findByText('Lunch on Friday.')).toBeInTheDocument()
  const field = screen.getByRole('textbox', { name: 'Ask about this conversation' })
  fireEvent.change(field, { target: { value: '何時に' } })
  // As Chromium sends them with an input method: isComposing, and keyCode 229 whatever the key (fireEvent sends neither unless told).
  for (const key of ['Enter', 'Escape']) fireEvent.keyDown(field, { key, isComposing: true, keyCode: 229 })
  expect(server.requests('POST ai/summary')).toHaveLength(1)
  expect(onClose).not.toHaveBeenCalled()
  expect(field).toHaveValue('何時に')
})
