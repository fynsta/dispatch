import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { day, FakeServer, mail } from '../../test/fake-backend'
import { anna, body, me, press, reading, start, toast } from '../../test/app'
import * as messageList from './mail/MessageList'
import * as reader from './mail/Reader'
import * as sidebar from './mail/Sidebar'

// How often the window's larger parts render, as App holds most of its state: a key renders the window once, what is
// typed in the composer renders none of the rest, and a toast renders only itself.
vi.mock('./mail/Sidebar', { spy: true })
vi.mock('./mail/MessageList', { spy: true })
vi.mock('./mail/Reader', { spy: true })

const rendered = { Sidebar: vi.mocked(sidebar.Sidebar), MessageList: vi.mocked(messageList.MessageList), Reader: vi.mocked(reader.Reader) }
const counts = () => Object.fromEntries(Object.entries(rendered).map(([name, spy]) => [name, spy.mock.calls.length]).filter(([, count]) => count))
const reset = () => Object.values(rendered).forEach((spy) => spy.mockClear())

/** Ten messages, with their sizes answered: an answer still on its way would render the list while it is counted. */
async function started() {
  const server = new FakeServer({ accounts: [me], mail: Array.from({ length: 10 }, (_, i) => mail({ subject: `Message ${i}`, from: anna, date: day(i) })) })
  await start(server)
  await waitFor(() => expect(server.requests('POST sizes').length).toBeGreaterThan(0))
  await waitFor(() => expect(document.querySelector('.list-row')).not.toBeNull())
  return server
}

describe('rendering', () => {
  it('renders the list once for a key, and not at all for what is typed in the composer', async () => {
    const server = await started()
    reset()
    press('j')
    expect(counts()).toEqual({ Sidebar: 1, MessageList: 1 })

    press('c')
    await screen.findByPlaceholderText(/Write your message/)
    // Opening the composer asks for contacts and the largest message its server takes; the window renders when they are in.
    for (const route of ['GET contacts', 'POST sizes']) await waitFor(() => expect(server.requests(route).at(-1)?.result).toBeDefined())
    await act(async () => {})
    reset()
    for (const text of ['H', 'He', 'Hel', 'Hell', 'Hello']) fireEvent.change(body(), { target: { value: text } })
    expect(counts()).toEqual({})
  })

  it('renders neither the sidebar, the list nor the reader for a toast, as Z says there is nothing to undo', async () => {
    await started()
    press('Enter')
    await waitFor(() => expect(reading()).not.toBeNull())
    reset()
    press('z')
    expect(toast()).toHaveTextContent('Nothing to undo')
    expect(counts()).toEqual({})
  })
})
