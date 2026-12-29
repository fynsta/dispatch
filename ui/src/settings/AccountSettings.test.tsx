import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AccountSettings } from './AccountSettings'
import { dayText } from '../times'
import type { Account } from '../../../server/api/accounts.ts'

const work: Account = { id: 'a2', kind: 'microsoft', name: 'Me Myself', email: 'me@work.org' }
const home: Account = { id: 'a1', kind: 'password', name: '', email: 'me@example.com' }

let answers: Record<string, unknown>
let sent: { key: string; body: unknown }[]
beforeEach(() => {
  answers = { 'GET accounts/a2/permissions': [], 'GET keychain/identities': { here: false, identities: [] } }
  sent = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      const key = `${init.method} ${url.replace(/^\/api\//, '')}`
      const body = init.body ? JSON.parse(String(init.body)) : undefined
      sent.push({ key, body })
      return new Response(JSON.stringify(answers[key] === undefined ? {} : answers[key]))
    }),
  )
})
afterEach(() => vi.unstubAllGlobals())

function setup(account = work, signature = '') {
  const onSave = vi.fn()
  const onRemove = vi.fn()
  const view = render(<AccountSettings account={account} accounts={[home, work]} signature={signature} onSave={(changes) => onSave(changes)}onRemove={onRemove} />)
  return { ...view, onSave, onRemove }
}

function setupKeys(onCertificate = vi.fn()) {
  return render(<AccountSettings account={work} accounts={[home, work]} signature="" onSave={vi.fn()} onRemove={vi.fn()} onCertificate={onCertificate} />)
}

describe('AccountSettings', () => {
  it('says how full the account is where its server tells', async () => {
    answers['GET accounts/a2/storage'] = { storage: { used: 12.34 * 1024 ** 3, limit: 15 * 1024 ** 3 } }
    setup()
    expect(await screen.findByText(/12\.3 of 15 GB/)).toBeInTheDocument()
    cleanup()
    answers['GET accounts/a2/storage'] = { storage: null }
    setup()
    await waitFor(() => expect(sent.filter((s) => s.key === 'GET accounts/a2/storage')).toHaveLength(2))
    expect(screen.queryByText(/ of 15 GB/)).toBeNull()
  })

  it('shows what is set for the account', () => {
    setup({ ...work, color: 265 }, 'Me\nWork Inc.')
    expect(screen.getByRole('heading', { name: 'me@work.org' })).toBeInTheDocument()
    expect(screen.getByText('Microsoft')).toBeInTheDocument()
    expect(screen.getByLabelText('Name in Dispatch')).toHaveValue('')
    expect(screen.getByLabelText('Name in Dispatch')).toHaveAttribute('placeholder', 'work.org')
    expect(screen.getByLabelText('Name in Dispatch')).toHaveFocus()
    expect(screen.getByRole('radio', { name: 'Purple' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByLabelText('Your name, as recipients see it')).toHaveValue('Me Myself')
    expect(screen.getByLabelText('Signature')).toHaveValue('Me\nWork Inc.')
  })

  it('heads the page with the name as it is typed', () => {
    setup()
    fireEvent.change(screen.getByLabelText('Name in Dispatch'), { target: { value: 'LAUNCH' } })
    expect(screen.getByRole('heading', { name: 'LAUNCH' })).toBeInTheDocument()
    expect(screen.getByText('me@work.org · Microsoft')).toBeInTheDocument()
  })

  it('marks the account with the icon picked, guessed until then', () => {
    const { unmount, onSave } = setup()
    expect(screen.getByRole('radio', { name: 'Work' })).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(screen.getByRole('radio', { name: 'Rocket' }))
    expect(screen.getByRole('radio', { name: 'Rocket' })).toHaveAttribute('aria-checked', 'true')
    unmount()
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ account: { pictogram: 'rocket' }, signature: undefined })
  })

  it('saves only what changed, trimmed, as it closes', () => {
    const { unmount, onSave } = setup({ ...work, label: 'Work' })
    fireEvent.change(screen.getByLabelText('Name in Dispatch'), { target: { value: ' Work ' } })
    fireEvent.change(screen.getByLabelText('Your name, as recipients see it'), { target: { value: ' Me ' } })
    fireEvent.click(screen.getByRole('radio', { name: 'Red' }))
    expect(onSave).not.toHaveBeenCalled()
    unmount()
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ account: { name: 'Me', color: 355 }, signature: undefined })
  })

  it('saves the signature alone when only it changed', () => {
    const { unmount, onSave } = setup(work, 'Old')
    fireEvent.change(screen.getByLabelText('Signature'), { target: { value: '' } })
    unmount()
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ account: {}, signature: '' })
  })

  it('saves nothing when nothing changed', () => {
    const { unmount, onSave } = setup()
    fireEvent.change(screen.getByLabelText('Name in Dispatch'), { target: { value: '  ' } })
    unmount()
    expect(onSave).not.toHaveBeenCalled()
  })

  it('removes the account once you confirm, and then saves nothing', () => {
    const { unmount, onSave, onRemove } = setup()
    fireEvent.change(screen.getByLabelText('Name in Dispatch'), { target: { value: 'Work' } })
    fireEvent.click(screen.getByRole('button', { name: 'Remove account' }))
    expect(screen.getByRole('alertdialog', { name: 'Remove me@work.org from Dispatch?' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Keep/ }))
    expect(onRemove).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Remove account' }))
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: /Remove account/ }))
    expect(onRemove).toHaveBeenCalledOnce()
    unmount()
    expect(onSave).not.toHaveBeenCalled()
  })

  it('lists what Microsoft allows the account', async () => {
    answers['GET accounts/a2/permissions'] = [
      { id: 'send', what: 'Send mail', scopes: ['https://graph.microsoft.com/Mail.Send'], granted: true, admin: false },
      {
        id: 'settings',
        what: 'Change the auto-reply and filters',
        scopes: ['https://graph.microsoft.com/MailboxSettings.ReadWrite', 'https://graph.microsoft.com/Mail.ReadBasic'],
        granted: false,
        admin: false,
      },
      { id: 'pictures', what: 'Show colleagues’ pictures', scopes: ['https://graph.microsoft.com/ProfilePhoto.Read.All'], granted: false, admin: true },
    ]
    answers['POST oauth'] = { state: 's1', url: 'https://login.example.com/sign-in', opened: true }
    answers['GET oauth/s1'] = { status: 'waiting' }
    setup()
    expect(await screen.findByText('Send mail')).toBeInTheDocument()
    expect(screen.getByText('Connected to Microsoft')).toBeInTheDocument()
    expect(screen.getByText('Change the auto-reply and filters').closest('li')).toHaveClass('missing')
    expect(screen.getByText('Send mail').closest('li')).toHaveClass('granted')
    expect(screen.getByText('Change the auto-reply and filters')).toHaveAttribute(
      'title',
      'https://graph.microsoft.com/MailboxSettings.ReadWrite\nhttps://graph.microsoft.com/Mail.ReadBasic',
    )
    expect(screen.getByText(/only your organization’s admin can allow it/)).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Ask' })).toHaveLength(2)
    const user = userEvent.setup()
    await user.click(within(screen.getByText('Change the auto-reply and filters').closest('li')!).getByRole('button', { name: 'Ask' }))
    expect(sent.find((s) => s.key === 'POST oauth')?.body).toEqual({ provider: 'microsoft', email: 'me@work.org', ask: ['settings'] })
    expect(await screen.findByRole('button', { name: 'Waiting for Microsoft…' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Allow everything' })).toBeDisabled()
  })

  it('asks for the address the sign-in ended on where the server opens no browser', async () => {
    const open = vi.fn()
    vi.stubGlobal('open', open)
    answers['GET accounts/a2/permissions'] = [{ id: 'send', what: 'Send mail', scopes: ['https://graph.microsoft.com/Mail.Send'], granted: false, admin: false }]
    answers['POST oauth'] = { state: 's1', url: 'https://login.example.com/sign-in', opened: false }
    answers['GET oauth/s1'] = { status: 'waiting' }
    setup()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Ask' }))
    const address = 'http://localhost:4517/oauth/callback?state=s1&code=c1'
    await user.type(await screen.findByRole('textbox', { name: 'Address of the page that doesn’t load' }), `${address}{Enter}`)
    expect(open).toHaveBeenCalledWith('https://login.example.com/sign-in', '_blank', 'noopener,noreferrer')
    expect(sent.find((s) => s.key === 'POST oauth/s1/callback')?.body).toEqual({ address })
  })

  it('asks for every one missing at once', async () => {
    answers['GET accounts/a2/permissions'] = [
      { id: 'send', what: 'Send mail', scopes: ['https://graph.microsoft.com/Mail.Send'], granted: false, admin: false },
      { id: 'settings', what: 'Change the auto-reply and filters', scopes: ['https://graph.microsoft.com/Mail.ReadBasic'], granted: false, admin: false },
    ]
    answers['POST oauth'] = { state: 's1', url: 'https://login.example.com/sign-in', opened: true }
    answers['GET oauth/s1'] = { status: 'waiting' }
    setup()
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Allow everything' }))
    expect(sent.find((s) => s.key === 'POST oauth')?.body).toEqual({ provider: 'microsoft', email: 'me@work.org', ask: ['send', 'settings'] })
  })

  it('offers nothing to ask for when everything is allowed', async () => {
    answers['GET accounts/a2/permissions'] = [{ id: 'send', what: 'Send mail', scopes: ['https://graph.microsoft.com/Mail.Send'], granted: true, admin: false }]
    const { unmount } = setup()
    expect(await screen.findByText('Send mail')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Ask/ })).not.toBeInTheDocument()
    unmount()
    setup(home)
    expect(screen.queryByText(/Connected to/)).not.toBeInTheDocument()
    expect(sent.filter((s) => s.key === 'GET accounts/a1/permissions')).toEqual([])
  })

  describe('certificate', () => {
    it('adds a certificate from its file and password', async () => {
      answers['GET accounts/a2/smime'] = null
      answers['POST accounts/a2/smime'] = { addresses: ['me@work.org'], name: 'Me Myself', issuer: 'Work Authority', expires: '2027-10-21T00:00:00.000Z', sign: true }
      const user = userEvent.setup()
      setupKeys()
      await user.click(await screen.findByRole('button', { name: 'Add certificate…' }))
      await user.upload(screen.getByLabelText('Certificate file'), new File(['p12'], 'me.p12', { type: 'application/x-pkcs12' }))
      await user.type(screen.getByLabelText('Password for me.p12'), 'secret')
      await user.click(screen.getByRole('button', { name: 'Add certificate' }))
      expect(await screen.findByText(/Me Myself · me@work.org/)).toHaveTextContent(`from Work Authority, until ${dayText(new Date('2027-10-21T00:00:00.000Z'), new Date(), { inSentence: true })}`)
      expect(sent.find((s) => s.key === 'POST accounts/a2/smime')?.body).toEqual({ file: btoa('p12'), password: 'secret' })
      expect(screen.getByLabelText('Sign new mail with it')).toBeChecked()
    })

    it('uses a certificate from the Keychain', async () => {
      answers['GET accounts/a2/smime'] = null
      answers['GET keychain/identities'] = {
        here: true,
        identities: [
          { id: 'abc', addresses: ['other@home.org'], name: 'Other One', issuer: null, expires: '2027-10-21T00:00:00.000Z' },
          { id: 'def', addresses: ['me@work.org'], name: 'Me Myself', issuer: 'Work Authority', expires: '2027-10-21T00:00:00.000Z' },
        ],
      }
      answers['POST accounts/a2/smime'] = { addresses: ['me@work.org'], name: 'Me Myself', issuer: 'Work Authority', expires: '2027-10-21T00:00:00.000Z', sign: true, keychain: true }
      const user = userEvent.setup()
      setupKeys()
      const uses = await screen.findAllByRole('button', { name: 'Use' })
      expect(uses).toHaveLength(2)
      await user.click(uses[0])
      expect(await screen.findByLabelText('Sign new mail with it')).toBeChecked()
      expect(sent.find((s) => s.key === 'POST accounts/a2/smime')?.body).toEqual({ keychain: 'def' })
    })

    it('turns signing off', async () => {
      answers['GET accounts/a2/smime'] = { addresses: ['me@home.org'], name: null, issuer: null, expires: '2027-10-21T00:00:00.000Z', sign: true }
      answers['PATCH accounts/a2/smime'] = { ...(answers['GET accounts/a2/smime'] as object), sign: false }
      const user = userEvent.setup()
      setupKeys()
      expect(await screen.findByText(/only mail from me@home.org can be signed with it/)).toBeInTheDocument()
      await user.click(screen.getByLabelText('Sign new mail with it'))
      expect(sent.find((s) => s.key === 'PATCH accounts/a2/smime')?.body).toEqual({ sign: false })
      await waitFor(() => expect(screen.getByLabelText('Sign new mail with it')).not.toBeChecked())
    })

    it('asks before removing it', async () => {
      answers['GET accounts/a2/smime'] = { addresses: ['me@home.org'], name: null, issuer: null, expires: '2027-10-21T00:00:00.000Z', sign: true }
      const user = userEvent.setup()
      setupKeys()
      await user.click(await screen.findByRole('button', { name: 'Remove certificate' }))
      const ask = screen.getByRole('alertdialog', { name: 'Remove this certificate?' })
      await user.click(within(ask).getByRole('button', { name: /Keep/ }))
      expect(sent.some((s) => s.key === 'DELETE accounts/a2/smime')).toBe(false)
      await user.click(screen.getByRole('button', { name: 'Remove certificate' }))
      await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: /^Remove certificate/ }))
      await waitFor(() => expect(sent.some((s) => s.key === 'DELETE accounts/a2/smime')).toBe(true))
    })
  })

  describe('PGP key', () => {
    const key = { fingerprint: '0123456789ABCDEF0123456789ABCDEF01234567', addresses: ['me@work.org'], name: 'Me Myself', created: '2026-10-22T10:00:00.000Z', expires: null, sign: true }

    it('makes a key for the account', async () => {
      answers['GET accounts/a2/pgp'] = null
      answers['POST accounts/a2/pgp'] = key
      const user = userEvent.setup()
      const onCertificate = vi.fn()
      setupKeys(onCertificate)
      await user.click(await screen.findByRole('button', { name: 'Make a key' }))
      expect(await screen.findByText('0123 4567 89AB CDEF 0123 4567 89AB CDEF 0123 4567')).toBeInTheDocument()
      expect(screen.getByText(/Me Myself · me@work.org/)).toHaveTextContent(`made ${dayText(new Date(key.created), new Date(), { inSentence: true })}`)
      expect(sent.find((s) => s.key === 'POST accounts/a2/pgp')?.body).toEqual({ generate: true })
      expect(onCertificate).toHaveBeenCalled()
    })

    it('brings a key from another app with its passphrase', async () => {
      answers['GET accounts/a2/pgp'] = null
      answers['POST accounts/a2/pgp'] = key
      const user = userEvent.setup()
      setupKeys()
      await user.upload(await screen.findByLabelText('Key file'), new File(['-----BEGIN PGP PRIVATE KEY BLOCK-----'], 'secret.asc'))
      await user.type(screen.getByLabelText('Passphrase for secret.asc, if it has one'), 'open sesame')
      await user.click(screen.getByRole('button', { name: 'Add key' }))
      expect(await screen.findByText(/0123 4567/)).toBeInTheDocument()
      expect(sent.find((s) => s.key === 'POST accounts/a2/pgp')?.body).toEqual({ key: '-----BEGIN PGP PRIVATE KEY BLOCK-----', passphrase: 'open sesame' })
    })

    it('copies the public key, and asks before removing the key', async () => {
      answers['GET accounts/a2/pgp'] = key
      answers['GET accounts/a2/pgp/public'] = { key: '-----BEGIN PGP PUBLIC KEY BLOCK-----' }
      const user = userEvent.setup()
      setupKeys()
      await user.click(await screen.findByRole('button', { name: 'Copy public key' }))
      expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument()
      expect(await navigator.clipboard.readText()).toBe('-----BEGIN PGP PUBLIC KEY BLOCK-----')
      await user.click(screen.getByRole('button', { name: 'Remove key…' }))
      expect(screen.getByText(/Mail encrypted to this key won’t open any more/)).toBeInTheDocument()
      expect(sent.some((s) => s.key === 'DELETE accounts/a2/pgp')).toBe(false)
      await user.click(within(screen.getByRole('alertdialog', { name: 'Remove this key?' })).getByRole('button', { name: /^Remove key/ }))
      expect(await screen.findByRole('button', { name: 'Make a key' })).toBeInTheDocument()
      expect(sent.some((s) => s.key === 'DELETE accounts/a2/pgp')).toBe(true)
    })
  })
})

describe('shared mailboxes', () => {
  const info: Account = { id: 'a3', kind: 'microsoft', via: 'a2', name: 'Info', email: 'info@work.org' }
  const show = (account: Account, accounts = [home, work, info]) => {
    const onChanged = vi.fn()
    render(<AccountSettings account={account} accounts={accounts} signature="" onSave={vi.fn()} onRemove={vi.fn()} onChanged={onChanged} />)
    return onChanged
  }

  it('lists a Microsoft account’s shared mailboxes', async () => {
    answers['POST accounts/a2/shared'] = { id: 'a4', kind: 'microsoft', via: 'a2', name: 'Sales', email: 'sales@work.org' }
    const onChanged = show(work)
    const section = screen.getByRole('form', { name: 'Add shared mailbox' })
    expect(screen.getByText('info@work.org')).toBeInTheDocument()
    await userEvent.type(within(section).getByRole('textbox', { name: 'The shared mailbox’s address' }), 'sales@work.org')
    await userEvent.click(within(section).getByRole('button', { name: 'Add' }))
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
    expect(sent.find((s) => s.key === 'POST accounts/a2/shared')?.body).toEqual({ email: 'sales@work.org' })
    expect(within(section).getByRole('textbox')).toHaveValue('')
  })

  it('says why Exchange would not open a shared mailbox', async () => {
    const reply = { status: 500, body: { error: 'Your organization hasn’t given you access to sales@work.org.' } as Record<string, string> }
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => (url.endsWith('/shared') ? new Response(JSON.stringify(reply.body), { status: reply.status }) : new Response(JSON.stringify(url.endsWith('/keychain/identities') ? { here: false, identities: [] } : [])))),
    )
    const onChanged = show(work)
    const section = screen.getByRole('form', { name: 'Add shared mailbox' })
    await userEvent.type(within(section).getByRole('textbox'), 'sales@work.org{Enter}')
    expect(await screen.findByText('Your organization hasn’t given you access to sales@work.org.')).toBeInTheDocument()
    Object.assign(reply, { status: 403, body: { error: 'Not yet.', access: 'microsoft', permission: 'shared' } })
    await userEvent.click(within(section).getByRole('button', { name: 'Add' }))
    expect(await screen.findByRole('button', { name: 'Sign in to Microsoft again' })).toBeInTheDocument()
    expect(onChanged).not.toHaveBeenCalled()
  })

  it('says a shared mailbox opens through its account, with no permissions of its own', () => {
    show(info)
    expect(screen.getByText('Shared mailbox, through me@work.org')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: /Connected to/ })).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Shared mailboxes' })).toBeNull()
  })

  it('says removing an account takes its shared mailboxes with it', async () => {
    show(work)
    await userEvent.click(screen.getByRole('button', { name: 'Remove account' }))
    expect(screen.getByText('Its mail stays on the server. Its shared mailboxes go with it.')).toBeInTheDocument()
  })

  it('has none for an IMAP account', () => {
    show(home)
    expect(screen.queryByRole('heading', { name: 'Shared mailboxes' })).toBeNull()
  })
})

describe('a shared mailbox in its account’s settings', () => {
  it('opens its own settings when clicked', async () => {
    const info: Account = { id: 'a3', kind: 'microsoft', via: 'a2', name: 'Info', email: 'info@work.org' }
    const onOpen = vi.fn()
    render(<AccountSettings account={work} accounts={[home, work, info]} signature="" onSave={vi.fn()} onRemove={vi.fn()} onChanged={vi.fn()} onOpen={onOpen} />)
    await userEvent.click(screen.getByRole('button', { name: 'Settings for info@work.org' }))
    expect(onOpen).toHaveBeenCalledWith('a3')
  })
})
