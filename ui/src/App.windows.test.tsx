import { act, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { account, day, emit, FakeServer, mail } from '../../test/fake-backend'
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
    expect(document.querySelector('.list-row')).toBeNull()
    const close = vi.spyOn(window, 'close').mockImplementation(() => {})
    emit({ type: 'link', url: 'dispatch://message?id=numbers@test&account=me@example.com' })
    await waitFor(() => expect(document.querySelector('.reader')?.textContent).toContain('Quarterly numbers'))
    expect(document.querySelector('.list-row')).toBeNull()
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

  it('shows Tasks alone, named so', async () => {
    await start()
    emit({ type: 'link', url: 'dispatch://tasks' })
    await waitFor(() => expect(document.querySelector('.tasks-view')).not.toBeNull())
    expect(document.querySelector('.sidebar')).toBeNull()
    expect(document.title).toBe('Tasks')
  })
})
