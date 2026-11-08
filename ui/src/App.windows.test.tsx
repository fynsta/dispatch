import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { account, day, emit, FakeServer, mail } from '../../test/fake-backend'
import { firstShown } from '../../test/app'
import { App } from './App'

// A window the app opened at one thing: api.ts reads so from the address as it loads, before App does.
vi.hoisted(() => history.replaceState(null, '', '/?main=m1&focus=1'))

const me = account('a1', 'me@example.com', 'Me')
const anna = { name: 'Anna Schmidt', address: 'anna@example.com' }
const ben = { name: 'Ben Okafor', address: 'ben@example.com' }

function inbox() {
  const server = new FakeServer({
    accounts: [me],
    mail: [mail({ subject: 'Lunch on Friday?', messageId: '<lunch@test>', from: anna, date: day(11) }), mail({ subject: 'Quarterly numbers', messageId: '<numbers@test>', from: ben, date: day(14) })],
  })
  server.desktop = { quickLook: false, mailApp: null, windows: true }
  return server
}

async function start(server = inbox()) {
  server.install()
  render(<App />)
  await waitFor(() => expect(server.requests('GET messages')[0]?.result).toBeDefined())
  return server
}

afterEach(() => vi.restoreAllMocks())

describe('a window opened at one thing', () => {
  it('shows nothing but its conversation, without the sidebar, the list or the way back, and closes with Esc', async () => {
    await start()
    expect(document.querySelector('.sidebar')).toBeNull()
    expect(firstShown('.list-row')).toBeNull()
    const close = vi.spyOn(window, 'close').mockImplementation(() => {})
    emit({ type: 'link', url: 'dispatch://message?id=numbers@test&account=me@example.com' })
    await waitFor(() => expect(document.querySelector('.reader')?.textContent).toContain('Quarterly numbers'))
    expect(firstShown('.list-row')).toBeNull()
    expect(document.querySelector('.sidebar')).toBeNull()
    expect(screen.queryByRole('button', { name: /^Back to/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Search' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Show sidebar' })).toBeNull()
    expect(document.title).toBe('Quarterly numbers')
    act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    expect(close).toHaveBeenCalled()
  })

  it('closes once its conversation is gone, as done', async () => {
    await start()
    const close = vi.spyOn(window, 'close').mockImplementation(() => {})
    emit({ type: 'link', url: 'dispatch://message?id=numbers@test' })
    await waitFor(() => expect(document.querySelector('.reader')).not.toBeNull())
    act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', bubbles: true })))
    await waitFor(() => expect(close).toHaveBeenCalled())
  })

  it('shows Tasks alone, named so, with its sidebar', async () => {
    await start()
    emit({ type: 'link', url: 'dispatch://tasks' })
    await waitFor(() => expect(firstShown('.tasks-view')).not.toBeNull())
    expect(document.querySelector('.section-rail')).toBeNull()
    expect(screen.getByRole('navigation', { name: 'Tasks' })).toBeInTheDocument()
    expect(document.title).toBe('Tasks')
  })

  it('names a mail window by its section and folder', async () => {
    await start()
    emit({ type: 'link', url: 'dispatch://open' })
    await waitFor(() => expect(document.title).toBe('Mail – Inbox'))
  })

  it('shows the feeds with their sidebar, to switch to Unread, and hides it in this window alone', async () => {
    const server = inbox()
    const blog = { name: 'A Blog', address: 'https://blog.example/feed.xml' }
    server.settings.feeds = true
    server.feeds = [{ id: 'f1', url: blog.address, title: 'A Blog' }]
    server.mail.push(
      mail({ accountId: 'feeds', folder: 'f1', subject: 'New post', from: blog, to: [], feed: 'f1', date: day(15) }),
      mail({ accountId: 'feeds', folder: 'f1', subject: 'Old post', from: blog, to: [], feed: 'f1', seen: true, date: day(9) }),
    )
    await start(server)
    emit({ type: 'link', url: 'dispatch://feeds' })
    const subjects = () => [...document.querySelectorAll('.list-row .subject')].map((s) => s.textContent)
    await waitFor(() => expect(subjects()).toEqual(['New post', 'Old post']))
    expect(document.title).toBe('Feeds')
    const feeds = screen.getByRole('navigation', { name: 'Feeds' })
    fireEvent.click(within(feeds).getByText('Unread'))
    await waitFor(() => expect(subjects()).toEqual(['New post']))
    expect(document.title).toBe('Feeds – Unread')
    fireEvent.click(within(feeds).getByRole('button', { name: /^Hide sidebar/ }))
    expect(screen.queryByRole('navigation', { name: 'Feeds' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^Show sidebar/ }))
    expect(screen.getByRole('navigation', { name: 'Feeds' })).toBeInTheDocument()
    expect(server.requests('POST settings').filter((r) => 'sidebar' in (r.body as object))).toEqual([])
  })
})
