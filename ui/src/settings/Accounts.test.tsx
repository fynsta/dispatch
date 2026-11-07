import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Accounts } from './Accounts'
import type { Account } from '../../../server/api/accounts.js'

type Reply = { status?: number; body: unknown }
type Route = (body: unknown) => Reply | Promise<Reply>

let routes: Record<string, Route>
let requests: { method: string; path: string; body: unknown }[]

/** A server that answers `METHOD /api/path` from `routes` and remembers what was asked. */
function serve(next: Record<string, Route>) {
  routes = next
  requests = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      const body = init.body ? JSON.parse(String(init.body)) : undefined
      const key = `${init.method} ${url}`
      requests.push({ method: String(init.method), path: url, body })
      const route = routes[key]
      if (!route) throw new Error(`unexpected ${key}`)
      const reply = await route(body)
      const status = reply.status ?? 200
      return { ok: status < 400, status, statusText: '', json: async () => reply.body }
    }),
  )
}

const found = { kind: 'password', imap: { host: 'imap.example.com', port: 993 }, smtp: { host: 'smtp.example.com', port: 465 }, found: true }
const accounts: Account[] = [
  { id: '1', kind: 'google', name: 'Me', email: 'me@gmail.com' },
  { id: '2', kind: 'password', name: '', email: 'x@host.com' },
]

beforeEach(() => {
  serve({})
})

afterEach(() => {
  vi.unstubAllGlobals()
})

/** Lets the answers to requests made so far come in. */
const settle = () => act(async () => {})

describe('adding the first account', () => {
  it('welcomes you with the drawing and the address alone, with nowhere to go back to', () => {
    const { container } = render(<Accounts accounts={[]} onChanged={() => {}} />)
    expect(container.querySelector('.welcome-art')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Your email address' })).toHaveFocus()
    expect(container.querySelector('.welcome-start p:not(.welcome-name)')).toBeNull()
    expect(screen.queryByRole('heading')).toBeNull()
    expect(screen.queryByRole('button', { name: /Back/ })).toBeNull()
  })

  it('shows whose the address is, by the service’s mark, once it is looked up', async () => {
    serve({ 'POST /api/discover': () => ({ body: { ...found, service: { id: 'icloud', name: 'iCloud' } } }) })
    const user = userEvent.setup()
    const { container } = render(<Accounts accounts={[]} onChanged={() => {}} />)
    await user.type(screen.getByPlaceholderText('you@example.com'), 'me@icloud.com{Enter}')
    await screen.findByRole('heading', { name: 'me@icloud.com' })
    expect(container.querySelector('.service-head .service-icon')).toHaveClass('icloud')
    expect(container.querySelector('.service-head')).toHaveTextContent('iCloud')
  })

  it('shows Google’s mark for an address that signs in with Google, and IMAP’s for a host it doesn’t know', async () => {
    serve({ 'POST /api/discover': () => ({ body: { kind: 'google', imap: found.imap, smtp: found.smtp } }) })
    const user = userEvent.setup()
    const { container, unmount } = render(<Accounts accounts={[]} onChanged={() => {}} />)
    await user.type(screen.getByPlaceholderText('you@example.com'), 'me@gmail.com{Enter}')
    await screen.findByRole('button', { name: 'Continue with Google' })
    expect(container.querySelector('.service-icon')).toHaveClass('google')
    unmount()
    serve({ 'POST /api/discover': () => ({ body: found }) })
    const other = render(<Accounts accounts={[]} onChanged={() => {}} />)
    await user.type(screen.getByPlaceholderText('you@example.com'), 'me@example.com{Enter}')
    await screen.findByLabelText('Password')
    expect(other.container.querySelector('.service-icon')).toHaveClass('other')
    expect(other.container.querySelector('.service-head')).toHaveTextContent('Mail over IMAP')
  })

  it('continues only with an address', async () => {
    const user = userEvent.setup()
    render(<Accounts accounts={[]} onChanged={() => {}} />)
    const button = screen.getByRole('button', { name: 'Continue' })
    expect(button).toBeDisabled()
    await user.type(screen.getByPlaceholderText('you@example.com'), 'me')
    expect(button).toBeDisabled()
    await user.type(screen.getByPlaceholderText('you@example.com'), '@example.com')
    expect(button).toBeEnabled()
  })

  it('asks a host found in the database for a password, with its servers filled in and folded away', async () => {
    serve({ 'POST /api/discover': () => ({ body: found }) })
    const user = userEvent.setup()
    const { container } = render(<Accounts accounts={[]} onChanged={() => {}} />)
    await user.type(screen.getByPlaceholderText('you@example.com'), '  me@example.com {Enter}')
    expect(requests).toEqual([{ method: 'POST', path: '/api/discover', body: { email: 'me@example.com' } }])
    expect(await screen.findByRole('heading', { name: 'me@example.com' })).toBeInTheDocument()
    expect(screen.getByText('Server settings (found automatically)')).toBeInTheDocument()
    expect(container.querySelector('details')).not.toHaveAttribute('open')
    expect(screen.getByLabelText('IMAP server')).toHaveValue('imap.example.com')
    expect(screen.getByLabelText('SMTP server')).toHaveValue('smtp.example.com')
    expect(screen.getAllByLabelText('Port').map((input) => (input as HTMLInputElement).value)).toEqual(['993', '465'])
    expect(screen.getByLabelText('Username, if not the address')).toHaveAttribute('placeholder', 'me@example.com')
  })

  it('shows the guessed servers open when the host is not in the database', async () => {
    serve({ 'POST /api/discover': () => ({ body: { ...found, imap: { host: 'imap.odd.example', port: 993 }, found: false } }) })
    const user = userEvent.setup()
    const { container } = render(<Accounts accounts={[]} onChanged={() => {}} />)
    await user.type(screen.getByPlaceholderText('you@example.com'), 'me@odd.example{Enter}')
    expect(await screen.findByText('Server settings — check them against your provider’s help page')).toBeInTheDocument()
    expect(container.querySelector('details')).toHaveAttribute('open')
  })

  it('adds the account with what was entered, then shows its settings to name it', async () => {
    serve({ 'POST /api/discover': () => ({ body: found }), 'POST /api/accounts': () => ({ body: { id: '9' } }) })
    const onChanged = vi.fn()
    const user = userEvent.setup()
    const { rerender } = render(<Accounts accounts={[]} onChanged={onChanged} />)
    await user.type(screen.getByPlaceholderText('you@example.com'), 'me@example.com{Enter}')
    await screen.findByLabelText('Password')
    expect(screen.getByRole('button', { name: 'Add account' })).toBeDisabled()
    await user.type(screen.getByLabelText('Your name, as recipients see it'), 'Me Myself')
    await user.type(screen.getByLabelText('Password'), 'secret')
    await user.clear(screen.getByLabelText('IMAP server'))
    await user.type(screen.getByLabelText('IMAP server'), 'mail.example.com')
    const [imapPort] = screen.getAllByLabelText('Port')
    await user.clear(imapPort)
    await user.type(imapPort, '143')
    await user.type(screen.getByLabelText('Username, if not the address'), 'me')
    await user.click(screen.getByRole('button', { name: 'Add account' }))
    await settle()
    expect(requests.at(-1)).toEqual({
      method: 'POST',
      path: '/api/accounts',
      body: {
        email: 'me@example.com',
        name: 'Me Myself',
        username: 'me',
        password: 'secret',
        imap: { host: 'mail.example.com', port: 143 },
        smtp: { host: 'smtp.example.com', port: 465 },
      },
    })
    expect(onChanged).toHaveBeenCalledOnce()
    // Until the list of accounts has it, there is nothing to show.
    expect(document.querySelector('.empty-small .spinner')).not.toBeNull()
    rerender(<Accounts accounts={[{ id: '9', kind: 'password', name: 'Me Myself', email: 'me@example.com' }]} onChanged={onChanged} />)
    expect(screen.getByRole('heading', { name: 'me@example.com' })).toBeInTheDocument()
    expect(screen.getByLabelText('Name in Dispatch')).toHaveAttribute('placeholder', 'example.com')
  })

  it('shows why the server refused the account, and lets you try again', async () => {
    let answer: () => void = () => {}
    serve({
      'POST /api/discover': () => ({ body: found }),
      'POST /api/accounts': () => new Promise((resolve) => (answer = () => resolve({ status: 500, body: { error: 'Invalid credentials (Failure)' } }))),
    })
    const onChanged = vi.fn()
    const user = userEvent.setup()
    render(<Accounts accounts={[]} onChanged={onChanged} />)
    await user.type(screen.getByPlaceholderText('you@example.com'), 'me@example.com{Enter}')
    await user.type(await screen.findByLabelText('Password'), 'wrong{Enter}')
    expect(screen.getByRole('button', { name: 'Checking…' })).toBeDisabled()
    await act(async () => answer())
    expect(screen.getByText('Invalid credentials (Failure)')).toHaveClass('error')
    expect(screen.getByRole('button', { name: 'Add account' })).toBeEnabled()
    expect(onChanged).not.toHaveBeenCalled()
  })

  it('opens the server settings when they are what to check', async () => {
    serve({
      'POST /api/discover': () => ({ body: found }),
      'POST /api/accounts': () => ({ status: 400, body: { error: 'imap.example.com did not answer on port 993.', servers: true } }),
    })
    const user = userEvent.setup()
    const { container } = render(<Accounts accounts={[]} onChanged={() => {}} />)
    await user.type(screen.getByPlaceholderText('you@example.com'), 'me@example.com{Enter}')
    await user.type(await screen.findByLabelText('Password'), 'secret{Enter}')
    expect(await screen.findByText('imap.example.com did not answer on port 993.')).toHaveClass('error')
    expect(container.querySelector('details')).toHaveAttribute('open')
  })

  it('says before the password what the host takes in its place, with where to make it', async () => {
    const note = { note: 'GMX lets mail apps in once IMAP is turned on.', url: 'https://www.gmx.net/' }
    serve({ 'POST /api/discover': () => ({ body: { ...found, note } }) })
    const user = userEvent.setup()
    render(<Accounts accounts={[]} onChanged={() => {}} />)
    await user.type(screen.getByPlaceholderText('you@example.com'), 'me@gmx.net{Enter}')
    expect(await screen.findByText(/GMX lets mail apps in once IMAP is turned on\./)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open www.gmx.net' })).toHaveAttribute('href', 'https://www.gmx.net/')
    expect(screen.getByLabelText('Password')).toBeInTheDocument()
  })

  it('asks iCloud for an app-specific password, saying why and how to make one, and points out one that isn’t', async () => {
    const note = { note: 'iCloud takes an app-specific password here.', url: 'https://account.apple.com/', appPassword: true }
    serve({ 'POST /api/discover': () => ({ body: { ...found, note, service: { id: 'icloud', name: 'iCloud' } } }) })
    const user = userEvent.setup()
    render(<Accounts accounts={[]} onChanged={() => {}} />)
    await user.type(screen.getByPlaceholderText('you@example.com'), 'me@icloud.com{Enter}')
    const guide = await screen.findByRole('region', { name: 'Which password' })
    expect(guide).toHaveTextContent('iCloud needs an app-specific password, not your Apple Account password')
    expect(guide).toHaveTextContent('Other mail apps need an app-specific password')
    expect(within(guide).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Sign in at account.apple.com, with your Apple Account.',
      'Open Sign-In and Security, then App-Specific Passwords.',
      'Make one named Dispatch, and paste it here.',
    ])
    expect(within(guide).getByRole('link', { name: 'Open account.apple.com' })).toHaveAttribute('href', 'https://account.apple.com/')
    const field = screen.getByLabelText('App-specific password')
    expect(field).toHaveAttribute('placeholder', 'xxxx-xxxx-xxxx-xxxx')
    await user.type(field, 'MyApplePassword1!')
    await user.tab()
    expect(screen.getByText(/isn’t an app-specific password/)).toBeInTheDocument()
    await user.clear(field)
    await user.type(field, 'abcd-efgh-ijkl-mnop')
    expect(screen.queryByText(/isn’t an app-specific password/)).not.toBeInTheDocument()
  })

  it('shows why the address could not be looked up', async () => {
    serve({ 'POST /api/discover': () => ({ status: 500, body: { error: 'getaddrinfo ENOTFOUND autoconfig.thunderbird.net' } }) })
    const user = userEvent.setup()
    render(<Accounts accounts={[]} onChanged={() => {}} />)
    await user.type(screen.getByPlaceholderText('you@example.com'), 'me@example.com{Enter}')
    expect(await screen.findByText('getaddrinfo ENOTFOUND autoconfig.thunderbird.net')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Your email address' })).toBeInTheDocument()
  })

  it('goes back from the password to the address', async () => {
    serve({ 'POST /api/discover': () => ({ body: found }) })
    const user = userEvent.setup()
    render(<Accounts accounts={[]} onChanged={() => {}} />)
    await user.type(screen.getByPlaceholderText('you@example.com'), 'me@example.com{Enter}')
    await user.click(await screen.findByRole('button', { name: /Back/ }))
    expect(screen.getByPlaceholderText('you@example.com')).toHaveValue('')
  })
})

describe('signing in with Google or Microsoft', () => {
  async function toSignIn(provider: 'google' | 'microsoft', status: Route) {
    serve({
      'POST /api/discover': () => ({ body: { ...found, kind: provider } }),
      'POST /api/oauth': () => ({ body: { state: 's1', url: 'https://accounts.example.com' } }),
      'GET /api/oauth/s1': status,
    })
    vi.useFakeTimers()
    const onChanged = vi.fn()
    render(<Accounts accounts={[]} onChanged={onChanged} />)
    fireEvent.change(screen.getByPlaceholderText('you@example.com'), { target: { value: 'me@gmail.com' } })
    fireEvent.submit(screen.getByPlaceholderText('you@example.com'))
    await settle()
    return { onChanged }
  }

  it('offers the provider’s sign-in for the address', async () => {
    await toSignIn('microsoft', () => ({ body: { status: 'waiting' } }))
    expect(screen.getByRole('heading', { name: 'me@gmail.com' })).toBeInTheDocument()
    expect(screen.getByText(/Signs in with Microsoft in your browser/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Continue with Microsoft' })).toBeInTheDocument()
  })

  it('waits for the browser, then goes on to the account once signed in', async () => {
    let status = 'waiting'
    const { onChanged } = await toSignIn('google', () => ({ body: { status, accountId: status === 'done' ? '5' : undefined } }))
    fireEvent.click(screen.getByRole('button', { name: 'Continue with Google' }))
    await settle()
    expect(requests.at(-1)).toEqual({ method: 'POST', path: '/api/oauth', body: { provider: 'google', email: 'me@gmail.com' } })
    expect(screen.getByText(/Finish signing in with Google in your browser/)).toBeInTheDocument()
    await act(() => vi.advanceTimersByTimeAsync(1200))
    expect(requests.at(-1)).toEqual({ method: 'GET', path: '/api/oauth/s1', body: undefined })
    expect(onChanged).not.toHaveBeenCalled()
    status = 'done'
    await act(() => vi.advanceTimersByTimeAsync(1200))
    expect(onChanged).toHaveBeenCalledOnce()
    expect(document.querySelector('.empty-small .spinner')).not.toBeNull()
    const polls = requests.filter((r) => r.path === '/api/oauth/s1').length
    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(requests.filter((r) => r.path === '/api/oauth/s1')).toHaveLength(polls)
  })

  it('shows why a sign-in failed and offers it again', async () => {
    const { onChanged } = await toSignIn('google', () => ({ body: { status: 'failed', error: 'access_denied' } }))
    fireEvent.click(screen.getByRole('button', { name: 'Continue with Google' }))
    await settle()
    await act(() => vi.advanceTimersByTimeAsync(1200))
    expect(screen.getByText('access_denied')).toHaveClass('error')
    expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeEnabled()
    expect(onChanged).not.toHaveBeenCalled()
  })

  it('says a sign-in the server lost did not finish', async () => {
    await toSignIn('google', () => ({ body: { status: 'unknown' } }))
    fireEvent.click(screen.getByRole('button', { name: 'Continue with Google' }))
    await settle()
    await act(() => vi.advanceTimersByTimeAsync(1200))
    expect(screen.getByText('The sign-in did not finish.')).toBeInTheDocument()
  })

  it('shows why the sign-in could not start', async () => {
    await toSignIn('google', () => ({ body: { status: 'waiting' } }))
    routes['POST /api/oauth'] = () => ({ status: 500, body: { error: 'Google sign-in is not set up yet; the README says how.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Continue with Google' }))
    await settle()
    expect(screen.getByText('Google sign-in is not set up yet; the README says how.')).toBeInTheDocument()
  })
})

describe('the account list', () => {
  it('lists the accounts by the name set for them, address, kind and sender name', () => {
    const labelled = [{ ...accounts[0], label: 'Personal' }, accounts[1]]
    const { container } = render(<Accounts accounts={labelled} onChanged={() => {}} />)
    expect([...container.querySelectorAll('.account-row')].map((row) => row.textContent)).toEqual(['PPersonalme@gmail.com · Google · MeMail', 'Hx@host.comIMAPMail'])
  })

  it("opens an account's settings, and goes back to the list, saving what changed", async () => {
    const onSave = vi.fn()
    const user = userEvent.setup()
    render(<Accounts accounts={accounts} signatures={{ 2: 'X' }} onSave={onSave} onChanged={() => {}} />)
    await user.click(screen.getByRole('button', { name: /x@host\.com/ }))
    expect(screen.getByRole('heading', { name: 'x@host.com' })).toBeInTheDocument()
    expect(screen.getByLabelText('Signature')).toHaveValue('X')
    await user.type(screen.getByLabelText('Name in Dispatch'), 'Host')
    await user.click(screen.getByRole('button', { name: /Back/ }))
    expect(screen.getByRole('heading', { name: 'Accounts' })).toBeInTheDocument()
    expect(onSave).toHaveBeenCalledWith('2', { account: { label: 'Host' }, signature: undefined })
  })

  it("opens on one account's settings when asked, with the way to the others", async () => {
    const user = userEvent.setup()
    render(<Accounts accounts={accounts} start={{ name: 'settings', id: '1' }} onChanged={() => {}} />)
    expect(screen.getByRole('heading', { name: 'me@gmail.com' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Back/ }))
    expect(screen.getByRole('heading', { name: 'Accounts' })).toBeInTheDocument()
  })

  it('opens on adding an account when asked', () => {
    render(<Accounts accounts={accounts} start={{ name: 'email' }} onChanged={() => {}} />)
    expect(screen.getByRole('heading', { name: 'Add an account' })).toBeInTheDocument()
  })

  it('removes an account from its settings once you confirm', async () => {
    serve({ 'DELETE /api/accounts/1': () => ({ body: {} }), 'GET /api/accounts/1/permissions': () => ({ body: [] }), 'GET /api/accounts/1/smime': () => ({ body: null }), 'GET /api/accounts/1/pgp': () => ({ body: null }) })
    const onChanged = vi.fn()
    const onSave = vi.fn()
    const user = userEvent.setup()
    render(<Accounts accounts={accounts} onSave={onSave} onChanged={onChanged} />)
    await user.click(screen.getByRole('button', { name: /me@gmail\.com/ }))
    await user.type(screen.getByLabelText('Name in Dispatch'), 'Gone soon')
    await user.click(screen.getByRole('button', { name: 'Remove account' }))
    expect(screen.getByRole('alertdialog', { name: 'Remove me@gmail.com from Dispatch?' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Keep/ }))
    expect(requests).toEqual([{ method: 'GET', path: '/api/accounts/1/permissions', body: undefined }])
    requests.length = 0
    await user.click(screen.getByRole('button', { name: 'Remove account' }))
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: /Remove account/ }))
    await settle()
    expect(requests).toEqual([{ method: 'DELETE', path: '/api/accounts/1', body: {} }])
    expect(onChanged).toHaveBeenCalledOnce()
    expect(screen.getByRole('heading', { name: 'Accounts' })).toBeInTheDocument()
    // What was typed goes with the account.
    expect(onSave).not.toHaveBeenCalled()
  })

  it('adds another account, with a way back to the list', async () => {
    const user = userEvent.setup()
    render(<Accounts accounts={accounts} onChanged={() => {}} />)
    await user.click(screen.getByRole('button', { name: 'Add account' }))
    expect(screen.getByRole('heading', { name: 'Add an account' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Back/ }))
    expect(screen.getByRole('heading', { name: 'Accounts' })).toBeInTheDocument()
  })
})
