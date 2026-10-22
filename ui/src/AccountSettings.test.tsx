import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AccountSettings } from './AccountSettings'
import type { Account } from './api'

const work: Account = { id: 'a2', kind: 'microsoft', name: 'Me Myself', email: 'me@work.org' }
const home: Account = { id: 'a1', kind: 'password', name: '', email: 'me@example.com' }

// The server, as fetch sees it: answers by method and path, and what was sent.
let answers: Record<string, unknown>
let sent: { key: string; body: unknown }[]
beforeEach(() => {
  answers = { 'GET accounts/a2/permissions': [] }
  sent = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      const key = `${init.method} ${url.replace(/^\/api\//, '')}`
      const body = init.body ? JSON.parse(String(init.body)) : undefined
      sent.push({ key, body })
      return new Response(JSON.stringify(answers[key] ?? {}))
    }),
  )
})
afterEach(() => vi.unstubAllGlobals())

function setup(account = work, signature = '') {
  const onSave = vi.fn()
  const onRemove = vi.fn()
  const view = render(<AccountSettings account={account} accounts={[home, work]} signature={signature} onSave={onSave} onRemove={onRemove} />)
  return { ...view, onSave, onRemove }
}

describe('AccountSettings', () => {
  it('shows what is set for the account, with its domain as the name it has without one', () => {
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

  it('heads the page with the name as it is typed, and the address below it', () => {
    setup()
    fireEvent.change(screen.getByLabelText('Name in Dispatch'), { target: { value: 'LAUNCH' } })
    expect(screen.getByRole('heading', { name: 'LAUNCH' })).toBeInTheDocument()
    expect(screen.getByText('me@work.org · Microsoft')).toBeInTheDocument()
    expect(document.querySelector('.badge')).toHaveTextContent('L')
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
    const confirm = vi.fn(() => false)
    vi.stubGlobal('confirm', confirm)
    const { unmount, onSave, onRemove } = setup()
    fireEvent.change(screen.getByLabelText('Name in Dispatch'), { target: { value: 'Work' } })
    fireEvent.click(screen.getByRole('button', { name: 'Remove account' }))
    expect(confirm).toHaveBeenCalledWith('Remove me@work.org from Dispatch? Its mail stays on the server.')
    expect(onRemove).not.toHaveBeenCalled()
    confirm.mockReturnValue(true)
    fireEvent.click(screen.getByRole('button', { name: 'Remove account' }))
    expect(onRemove).toHaveBeenCalledOnce()
    unmount()
    expect(onSave).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('lists what Microsoft allows the account, and asks again for what it doesn’t', async () => {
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
    answers['POST oauth'] = { state: 's1' }
    answers['GET oauth/s1'] = { status: 'waiting' }
    setup()
    expect(await screen.findByText('Send mail')).toBeInTheDocument()
    expect(screen.getByText('What Microsoft allows Dispatch besides your mail')).toBeInTheDocument()
    expect(screen.getByText('Change the auto-reply and filters').closest('li')).toHaveClass('missing')
    expect(screen.getByText('Send mail').closest('li')).toHaveClass('granted')
    expect(screen.getByText('Change the auto-reply and filters')).toHaveAttribute(
      'title',
      'https://graph.microsoft.com/MailboxSettings.ReadWrite\nhttps://graph.microsoft.com/Mail.ReadBasic',
    )
    expect(screen.getByText(/only your organisation’s admin can allow it/)).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Ask' })).toHaveLength(2)
    const user = userEvent.setup()
    await user.click(within(screen.getByText('Change the auto-reply and filters').closest('li')!).getByRole('button', { name: 'Ask' }))
    expect(sent.find((s) => s.key === 'POST oauth')?.body).toEqual({ provider: 'microsoft', email: 'me@work.org', ask: ['settings'] })
    // Only the button that asked waits; the others can't ask meanwhile.
    expect(await screen.findByRole('button', { name: 'Waiting for Microsoft…' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Ask Microsoft for all of them' })).toBeDisabled()
  })

  it('asks for every one missing at once', async () => {
    answers['GET accounts/a2/permissions'] = [
      { id: 'send', what: 'Send mail', scopes: ['https://graph.microsoft.com/Mail.Send'], granted: false, admin: false },
      { id: 'settings', what: 'Change the auto-reply and filters', scopes: ['https://graph.microsoft.com/Mail.ReadBasic'], granted: false, admin: false },
    ]
    answers['POST oauth'] = { state: 's1' }
    answers['GET oauth/s1'] = { status: 'waiting' }
    setup()
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Ask Microsoft for all of them' }))
    expect(sent.find((s) => s.key === 'POST oauth')?.body).toEqual({ provider: 'microsoft', email: 'me@work.org', ask: ['send', 'settings'] })
  })

  it('offers nothing to ask for when everything is allowed, and lists nothing for a password account', async () => {
    answers['GET accounts/a2/permissions'] = [{ id: 'send', what: 'Send mail', scopes: ['https://graph.microsoft.com/Mail.Send'], granted: true, admin: false }]
    const { unmount } = setup()
    expect(await screen.findByText('Send mail')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Ask/ })).not.toBeInTheDocument()
    unmount()
    setup(home)
    expect(screen.queryByText(/allows Dispatch besides your mail/)).not.toBeInTheDocument()
    expect(sent.filter((s) => s.key === 'GET accounts/a1/permissions')).toEqual([])
  })

  describe('certificate', () => {
    it('adds a certificate from its file and password, and shows what it is', async () => {
      answers['GET accounts/a2/smime'] = null
      answers['POST accounts/a2/smime'] = { addresses: ['me@work.org'], name: 'Me Myself', issuer: 'Work Authority', expires: '2027-10-21T00:00:00.000Z', sign: true }
      const user = userEvent.setup()
      setup()
      await user.click(await screen.findByRole('button', { name: 'Add certificate…' }))
      await user.upload(screen.getByLabelText('Certificate file'), new File(['p12'], 'me.p12', { type: 'application/x-pkcs12' }))
      await user.type(screen.getByLabelText('Password for me.p12'), 'secret')
      await user.click(screen.getByRole('button', { name: 'Add certificate' }))
      expect(await screen.findByText(/Me Myself · me@work.org/)).toHaveTextContent('from Work Authority, until 21 October 2027')
      expect(sent.find((s) => s.key === 'POST accounts/a2/smime')?.body).toEqual({ file: btoa('p12'), password: 'secret' })
      expect(screen.getByLabelText('Sign new mail with it')).toBeChecked()
    })

    it('turns signing off, and says when the certificate is for another address', async () => {
      answers['GET accounts/a2/smime'] = { addresses: ['me@home.org'], name: null, issuer: null, expires: '2027-10-21T00:00:00.000Z', sign: true }
      answers['PATCH accounts/a2/smime'] = { ...(answers['GET accounts/a2/smime'] as object), sign: false }
      const user = userEvent.setup()
      setup()
      expect(await screen.findByText(/only mail from me@home.org can be signed with it/)).toBeInTheDocument()
      await user.click(screen.getByLabelText('Sign new mail with it'))
      expect(sent.find((s) => s.key === 'PATCH accounts/a2/smime')?.body).toEqual({ sign: false })
      await waitFor(() => expect(screen.getByLabelText('Sign new mail with it')).not.toBeChecked())
    })
  })
})
