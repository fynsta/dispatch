import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { account, FakeServer } from '../../../test/fake-backend'
import { MenuBar } from './MenuBar'
import type { MenuBarMail as Mail } from '../../../server/api/desktop.ts'

const row = (uid: number, from: string, subject: string, fields: Partial<Mail> = {}): Mail => ({ id: `a1:${uid}`, accountId: 'a1', folder: 'INBOX', uid, messageId: `<${uid}@test>`, parents: [], threadId: null, from, subject, preview: `About ${subject}`, date: '2026-10-20T10:00:00.000Z', hasDoneFolder: true, ...fields })

function open(mail: Mail[], unread = mail.length) {
  const server = new FakeServer({ accounts: [account('a1', 'me@example.com')] }).install()
  server.on('GET menubar', () => ({ unread, mail }))
  server.on('POST menubar', () => ({}))
  render(<MenuBar />)
  return server
}

const press = (key: string) => act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })))

afterEach(() => vi.restoreAllMocks())

describe('the menu bar popover', () => {
  it('counts what is unread and lists the newest, with sender, subject and the start of the text', async () => {
    open([row(2, 'Anna Schmidt', 'Lunch?'), row(1, 'Ben Okafor', 'Numbers')], 7)
    await waitFor(() => expect(screen.getByText('7 unread')).toBeInTheDocument())
    expect(screen.getByText('Anna Schmidt')).toBeInTheDocument()
    expect(screen.getByText('Lunch?')).toBeInTheDocument()
    expect(screen.getByText('About Lunch?')).toBeInTheDocument()
    expect(screen.getByText('Numbers')).toBeInTheDocument()
  })

  it('reports its height only once its mail has loaded', async () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private readonly seen: ResizeObserverCallback) {}
        observe() {
          this.seen([{ borderBoxSize: [{ blockSize: 120 }] } as unknown as ResizeObserverEntry], this as unknown as ResizeObserver)
        }
        disconnect() {}
      },
    )
    let answer = (_: unknown) => {}
    const server = open([])
    server.on('GET menubar', () => new Promise((resolve) => (answer = resolve)))
    server.on('POST menubar/height', () => ({}))
    await waitFor(() => expect(server.requests('GET menubar')).toHaveLength(1))
    expect(server.requests('POST menubar/height')).toHaveLength(0)
    await act(async () => answer({ unread: 0, mail: [] }))
    await waitFor(() => expect(server.requests('POST menubar/height')).toHaveLength(1))
  })

  it('says so when nothing is unread', async () => {
    open([], 0)
    await waitFor(() => expect(screen.getByText('Nothing unread')).toBeInTheDocument())
    expect(screen.getByText('You are all caught up.')).toBeInTheDocument()
  })

  it('moves with J and K or the arrows, and shows the keys of what it does to the one it is on', async () => {
    open([row(2, 'Anna', 'Lunch?'), row(1, 'Ben', 'Numbers')])
    await screen.findByText('Lunch?')
    const current = () => document.querySelector('.menubar-row.current')?.textContent
    expect(current()).toContain('Anna')
    expect(document.querySelector('.menubar-actions')?.textContent).toBe('Done EReply R')
    press('j')
    expect(current()).toContain('Ben')
    press('k')
    expect(current()).toContain('Anna')
    press('ArrowDown')
    expect(current()).toContain('Ben')
  })

  it('keeps showing its mail after moving, where scrolling answers a promise', async () => {
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => Promise.resolve() as never)
    open([row(2, 'Anna', 'Lunch?'), row(1, 'Ben', 'Numbers')])
    await screen.findByText('Lunch?')
    press('j')
    press('k')
    expect(screen.getByText('Numbers')).toBeInTheDocument()
  })

  it('takes up keys changed in the window while it was hidden', async () => {
    const server = open([row(1, 'Anna', 'Lunch?')])
    await screen.findByText('Lunch?')
    server.settings.keys = { done: ['Y'] }
    act(() => void window.dispatchEvent(new Event('focus')))
    await waitFor(() => expect(document.querySelector('.menubar-actions')?.textContent).toBe('Done YReply R'))
  })

  it('marks the conversation it is on done with E', async () => {
    const server = open([row(2, 'Anna', 'Lunch?', { parents: ['<1@test>'], threadId: 't1' }), row(1, 'Ben', 'Numbers')])
    await screen.findByText('Lunch?')
    press('e')
    await waitFor(() => expect(server.requests('POST move')).toHaveLength(1))
    const item = { accountId: 'a1', folder: 'INBOX', uid: 2, messageId: '<2@test>' }
    expect(server.requests('POST move')[0].body).toEqual({ items: [item], conversations: [{ items: [item], ids: ['<2@test>', '<1@test>'], threadId: 't1' }], to: 'archive' })
    await waitFor(() => expect(screen.queryByText('Lunch?')).toBeNull())
    expect(screen.getByText('1 unread')).toBeInTheDocument()
    await waitFor(() => expect(server.requests('GET menubar')).toHaveLength(2), { timeout: 4000 })
  })

  it('asks for a Done folder before marking mail done without one', async () => {
    const server = open([row(2, 'Anna', 'Lunch?', { hasDoneFolder: false }), row(1, 'Ben', 'Numbers', { hasDoneFolder: false })])
    await screen.findByText('Lunch?')
    press('e')
    expect(screen.getByText('Make a Done folder?')).toBeInTheDocument()
    press('Escape')
    expect(screen.queryByText('Make a Done folder?')).toBeNull()
    expect(server.requests('POST move')).toHaveLength(0)
    press('e')
    press('Enter')
    await waitFor(() => expect(screen.queryByText('Lunch?')).toBeNull())
    expect(server.requests('POST folders/done').map((r) => r.body)).toEqual([{ accountId: 'a1' }])
    press('e')
    await waitFor(() => expect(server.requests('POST move')).toHaveLength(2))
  })

  it('leaves ↵ to the Cancel button it is on', async () => {
    const server = open([row(2, 'Anna', 'Lunch?', { hasDoneFolder: false })])
    await screen.findByText('Lunch?')
    press('e')
    const cancel = screen.getByRole('button', { name: /^Cancel/ })
    cancel.focus()
    expect(fireEvent.keyDown(cancel, { key: 'Enter' })).toBe(true)
    expect(server.requests('POST folders/done')).toHaveLength(0)
  })

  it('keeps the mail when the Done folder can’t be made', async () => {
    const server = open([row(2, 'Anna', 'Lunch?', { hasDoneFolder: false })])
    server.on('POST folders/done', () => Promise.reject(new Error('Not allowed')))
    await screen.findByText('Lunch?')
    fireEvent.click(screen.getByRole('button', { name: /^Done/ }))
    fireEvent.click(screen.getByRole('button', { name: /^Make folder/ }))
    await screen.findByText('Not allowed')
    expect(screen.getByText('Lunch?')).toBeInTheDocument()
    expect(server.requests('POST move')).toHaveLength(0)
  })

  it('opens the one it is on in the window', async () => {
    const server = open([row(2, 'Anna', 'Lunch?'), row(1, 'Ben', 'Numbers')])
    await screen.findByText('Lunch?')
    press('o')
    press('ArrowDown')
    press('Enter')
    fireEvent.click(screen.getByText('Lunch?'))
    await waitFor(() => expect(server.requests('POST menubar').map((r) => [r.body.action, r.body.mail.uid])).toEqual([['open', 2], ['open', 1], ['open', 2]]))
  })

  it('takes a key pressed the moment the mail shows', async () => {
    const server = new FakeServer({ accounts: [account('a1', 'me@example.com')] }).install()
    let arrive: (() => void) | undefined
    server.on('GET menubar', () => new Promise((answer) => (arrive = () => answer({ unread: 1, mail: [row(2, 'Anna', 'Lunch?')] }))))
    server.on('POST menubar', () => ({}))
    render(<MenuBar />)
    await waitFor(() => expect(arrive).toBeDefined())
    const pressed = new Promise<void>((resolve) => {
      const watch = new MutationObserver(() => {
        if (!document.querySelector('.menubar-row')) return
        watch.disconnect()
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', bubbles: true, cancelable: true }))
        resolve()
      })
      watch.observe(document.body, { subtree: true, childList: true })
    })
    arrive!()
    await pressed
    await waitFor(() => expect(server.requests('POST menubar').map((r) => r.body.mail.uid)).toEqual([2]))
  })

  it('writes a reply with R and sends it with Enter', async () => {
    const server = open([row(2, 'Anna', 'Lunch?')])
    await screen.findByText('Lunch?')
    press('r')
    const field = await screen.findByPlaceholderText('Reply to Anna')
    fireEvent.change(field, { target: { value: 'Friday works' } })
    press('Escape')
    expect(screen.queryByPlaceholderText('Reply to Anna')).toBeNull()
    expect(server.requests('POST menubar')).toHaveLength(0)
    press('r')
    fireEvent.change(await screen.findByPlaceholderText('Reply to Anna'), { target: { value: 'Friday works' } })
    press('Enter')
    await waitFor(() => expect(server.requests('POST menubar')).toHaveLength(1))
    expect(server.requests('POST menubar')[0].body).toEqual({ action: 'reply', mail: row(2, 'Anna', 'Lunch?'), text: 'Friday works' })
    await waitFor(() => expect(screen.queryByPlaceholderText('Reply to Anna')).toBeNull())
  })

  it('names the account each came to when there are several, and closes its window with Esc', async () => {
    open([row(2, 'Anna', 'Lunch?', { account: 'Work' })])
    await screen.findByText('Work')
    const close = vi.spyOn(window, 'close').mockImplementation(() => {})
    press('Escape')
    expect(close).toHaveBeenCalled()
  })
})
