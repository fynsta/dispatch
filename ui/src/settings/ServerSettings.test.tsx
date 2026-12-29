import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SignedInBrowsers } from './ServerSettings'
import type { SignedInBrowser } from '../../../server/api/session.ts'

const here: SignedInBrowser = { id: 'b1', browser: 'Firefox', system: 'Linux', since: '2026-12-01T09:00:00.000Z', used: '2026-12-28T09:00:00.000Z', here: true }
const phone: SignedInBrowser = { id: 'b2', browser: 'Chrome', system: 'Android', since: '2026-12-02T09:00:00.000Z', used: '2026-12-20T09:00:00.000Z', here: false }
const unnamed: SignedInBrowser = { id: 'b3', browser: null, system: null, since: '2026-12-03T09:00:00.000Z', used: '2026-12-21T09:00:00.000Z', here: false }

const reload = vi.fn()
const sent: string[] = []

beforeEach(() => {
  sent.length = 0
  reload.mockReset()
  vi.stubGlobal('location', { ...location, reload })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      sent.push(`${init.method} ${url}`)
      return new Response(JSON.stringify(init.method === 'GET' ? { browsers: [here, phone, unnamed] } : {}))
    }),
  )
})
afterEach(() => vi.unstubAllGlobals())

const rowOf = async (name: string) => (await screen.findByText(name)).closest('.source-row') as HTMLElement
const signOut = async (name: string) => fireEvent.click(await screen.findByRole('button', { name: `Sign out ${name}` }))

describe('SignedInBrowsers', () => {
  it('lists the browsers signed in, and when each was last used', async () => {
    render(<SignedInBrowsers />)
    expect(within(await rowOf('Firefox · Linux')).getByText('This browser')).toBeInTheDocument()
    expect(within(await rowOf('Chrome · Android')).getByText(/^Last used /)).toBeInTheDocument()
    expect(await rowOf('Unknown browser')).toBeInTheDocument()
  })

  it('signs another browser out', async () => {
    render(<SignedInBrowsers />)
    await signOut('Chrome · Android')
    await waitFor(() => expect(screen.queryByText('Chrome · Android')).not.toBeInTheDocument())
    expect(sent).toContain('DELETE /api/browsers/b2')
    expect(reload).not.toHaveBeenCalled()
  })

  it('signs this browser out and reloads', async () => {
    render(<SignedInBrowsers />)
    await signOut('Firefox · Linux')
    await waitFor(() => expect(reload).toHaveBeenCalledOnce())
    expect(sent).toContain('POST /api/sign-out')
  })
})
