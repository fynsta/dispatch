import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { day, FakeServer, mail } from '../../test/fake-backend'
import { anna, body, me, press, reading, start, toast } from '../../test/app'

// How often the window's larger parts render, as App holds most of its state: a key renders the window once, what is
// typed in the composer renders none of the rest, and a toast renders only itself.
const { counts, counted } = vi.hoisted(() => {
  const counts: Record<string, number> = {}
  const counted = <T,>(name: string, component: T) =>
    ((...args: unknown[]) => ((counts[name] = (counts[name] ?? 0) + 1), (component as (...a: unknown[]) => unknown)(...args))) as T
  return { counts, counted }
})

vi.mock('./mail/Sidebar', async (original) => {
  const m = await original<typeof import('./mail/Sidebar')>()
  return { ...m, Sidebar: counted('Sidebar', m.Sidebar) }
})
vi.mock('./mail/MessageList', async (original) => {
  const m = await original<typeof import('./mail/MessageList')>()
  return { ...m, MessageList: counted('MessageList', m.MessageList) }
})
vi.mock('./mail/Reader', async (original) => {
  const m = await original<typeof import('./mail/Reader')>()
  return { ...m, Reader: counted('Reader', m.Reader) }
})

const reset = () => Object.keys(counts).forEach((k) => delete counts[k])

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
    expect(counts).toEqual({ Sidebar: 1, MessageList: 1 })

    press('c')
    await screen.findByPlaceholderText(/Write your message/)
    // Opening the composer asks for contacts and the largest message its server takes; the window renders when they are in.
    for (const route of ['GET contacts', 'POST sizes']) await waitFor(() => expect(server.requests(route).at(-1)?.result).toBeDefined())
    await act(async () => {})
    reset()
    for (const text of ['H', 'He', 'Hel', 'Hell', 'Hello']) fireEvent.change(body(), { target: { value: text } })
    expect(counts).toEqual({})
  })

  it('renders neither the sidebar, the list nor the reader for a toast, as Z says there is nothing to undo', async () => {
    await started()
    press('Enter')
    await waitFor(() => expect(reading()).not.toBeNull())
    reset()
    press('z')
    expect(toast()).toHaveTextContent('Nothing to undo')
    expect(counts).toEqual({})
  })
})
