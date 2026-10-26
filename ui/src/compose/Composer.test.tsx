import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { recipientsIn } from '../../../test/recipients'
import { account, FakeServer, Refusal } from '../../../test/fake-backend'
import type { Draft } from '../api'
import { Composer } from './Composer'
import { signatureBlock } from './drafts'
import type { RichText } from './Editor'
import { parse } from '../times'

const me = account('a1', 'me@example.com', 'Me')
const work = account('a2', 'me@work.org', 'Me at work')
const blank: Draft = { accountId: 'a1', to: '', cc: '', bcc: '', subject: '', text: '', attachments: [] }

function open(draft: Partial<Draft> = {}, props: Partial<ComponentProps<typeof Composer>> = {}, setUp: (server: FakeServer) => void = () => {}) {
  const server = new FakeServer({ accounts: [me, work] }).install()
  setUp(server)
  const handlers = { onSend: vi.fn(), onSendLater: vi.fn(), onClose: vi.fn() }
  render(<Composer draft={{ ...blank, ...draft }} accounts={[me]} signatures={{}} snippets={[]} {...handlers} {...props} />)
  return { server, ...handlers }
}

describe('a contact group’s people in To and Cc', () => {
  const club = { id: 'g1', name: 'Book club', where: 'me@example.com', place: { account: 'a1' }, members: Array.from({ length: 12 }, (_, i) => ({ name: `Reader ${i + 1}`, address: `reader${i + 1}@example.com` })) }
  const line = (n: number, from = 0) => club.members.slice(from, from + n).map((m) => `${m.name} <${m.address}>`).join(', ')
  const exposed = () => document.querySelector('.note.exposed')
  // Who a field's chips name, by address; away from the field, what was typed in it shows as one too.
  const addressesIn = (name: string) =>
    [...([...document.querySelectorAll('.composer .field')].find((f) => f.querySelector('span')?.textContent === name)?.querySelectorAll('.recipient') ?? [])].map((c) => c.getAttribute('title'))
  const addresses = (n: number, from = 0) => club.members.slice(from, from + n).map((m) => m.address)

  it('says when more than ten would see each other’s addresses, and moves them to Bcc, leaving the others', async () => {
    const onExposed = vi.fn()
    open({ to: `Anna <anna@example.com>, ${line(8)}`, cc: line(3, 8) }, { onExposed }, (s) => (s.groups = [club]))
    await waitFor(() => expect(exposed()).toHaveTextContent('11 people from Book club will see each other’s addresses.'))
    // Said from an effect, which runs after the note shows.
    await waitFor(() => expect(onExposed).toHaveBeenLastCalledWith(true))
    fireEvent.click(within(exposed() as HTMLElement).getByRole('button', { name: 'Move to Bcc' }))
    expect(addressesIn('To')).toEqual(['anna@example.com'])
    expect(addressesIn('Cc')).toEqual([])
    expect(addressesIn('Bcc')).toEqual(addresses(11))
    expect(exposed()).toBeNull()
    await waitFor(() => expect(onExposed).toHaveBeenLastCalledWith(false))
  })

  it('moves them as ⌘K asks', async () => {
    Object.assign(new FakeServer({ accounts: [me] }).install(), { groups: [club] })
    const props = { onSend: vi.fn(), onSendLater: vi.fn(), onClose: vi.fn() }
    const { rerender } = render(<Composer draft={{ ...blank, to: line(11) }} accounts={[me]} signatures={{}} snippets={[]} {...props} />)
    await waitFor(() => expect(exposed()).not.toBeNull())
    rerender(<Composer draft={{ ...blank, to: line(11) }} accounts={[me]} signatures={{}} snippets={[]} {...props} bccRequest={1} />)
    expect(addressesIn('To')).toEqual([])
    expect(addressesIn('Bcc')).toEqual(addresses(11))
  })

  it('says nothing for ten, and nothing more once left as they are', async () => {
    open({ to: line(10) }, {}, (s) => (s.groups = [club]))
    await act(async () => {})
    expect(exposed()).toBeNull()
    type(field('To')!, line(12))
    await waitFor(() => expect(exposed()).toHaveTextContent('12 people'))
    fireEvent.click(within(exposed() as HTMLElement).getByRole('button', { name: 'Leave them' }))
    expect(exposed()).toBeNull()
    expect(new Set(addressesIn('To'))).toEqual(new Set(addresses(12)))
  })
})


const field = (name: string) =>
  [...document.querySelectorAll('.composer .field')].find((f) => f.querySelector('span')?.textContent === name)?.querySelector('input, select') as HTMLInputElement | undefined
const body = () => screen.getByPlaceholderText(/Write your message/) as RichText
const type = (element: Element, value: string) => fireEvent.change(element, { target: { value } })
const status = () => document.querySelector('.composer-foot .muted')?.textContent
// Saving to Drafts says so only by a faint mark, named for screen readers.
// What became of the draft the composer closed, which it hands over as it closes.
const stored = (onClose: { mock: { calls: unknown[][] } }) => {
  expect(onClose.mock.calls).toHaveLength(1)
  return onClose.mock.calls[0][0] as Promise<unknown>
}
const mark = () => document.querySelector('.composer-foot .draft-mark')?.getAttribute('aria-label')

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('saving', () => {
  it('saves to Drafts two seconds after a change, each time in place of the version before', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { server } = open()
    type(field('Subject')!, 'Hello')
    await act(() => vi.advanceTimersByTimeAsync(1500))
    expect(server.requests('POST drafts')).toHaveLength(0)
    await act(() => vi.advanceTimersByTimeAsync(500))
    expect(server.requests('POST drafts')).toHaveLength(1)
    expect(server.requests('POST drafts')[0].body).toEqual({ ...blank, subject: 'Hello' })
    await waitFor(() => expect(mark()).toBe('Saved'))

    type(field('Subject')!, 'Hello again')
    await act(() => vi.advanceTimersByTimeAsync(2000))
    expect(server.requests('POST drafts')[1].body).toEqual({ ...blank, subject: 'Hello again', saved: server.requests('POST drafts')[0].result })
  })

  it('saves once after a burst of typing', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { server } = open()
    for (const text of ['H', 'He', 'Hel', 'Hell', 'Hello']) {
      type(field('Subject')!, text)
      await act(() => vi.advanceTimersByTimeAsync(500))
    }
    await act(() => vi.advanceTimersByTimeAsync(2000))
    expect(server.requests('POST drafts').map((c) => c.body.subject)).toEqual(['Hello'])
  })

  it('marks that it is saving, and says when saving failed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { server } = open()
    let fail = () => {}
    server.on('POST drafts', () => new Promise((_, reject) => (fail = () => reject(new Refusal('me@example.com has no Drafts folder.')))))
    type(field('Subject')!, 'Hello')
    await act(() => vi.advanceTimersByTimeAsync(2000))
    expect(mark()).toBe('Saving…')
    expect(status()).toBeUndefined()
    await act(async () => fail())
    await waitFor(() => expect(status()).toBe('Not saved: me@example.com has no Drafts folder.'))
    expect(mark()).toBeUndefined()
  })

  it('saves nothing while there is nothing but the signature', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const signature = '\n\n-- \nMe'
    const { server } = open({ text: signature }, { signatures: { a1: 'Me' } })
    type(body(), `  ${signature}  `)
    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(server.requests('POST drafts')).toHaveLength(0)
    expect(mark()).toBeUndefined()
  })

  it('deletes the copy in Drafts once all that was written is taken out again, rather than save it empty', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { server, onClose } = open()
    type(field('Subject')!, 'Hello')
    await act(() => vi.advanceTimersByTimeAsync(2000))
    const saved = server.requests('POST drafts')[0].result
    type(field('Subject')!, '')
    await act(() => vi.advanceTimersByTimeAsync(2000))
    expect(server.requests('POST drafts')).toHaveLength(1)
    expect(server.requests('POST drafts/discard').map((r) => r.body)).toEqual([saved])
    fireEvent.keyDown(body(), { key: 'Escape' })
    expect(await stored(onClose)).toEqual({ saved: undefined })
    expect(server.requests('POST drafts')).toHaveLength(1)
  })

  it('deletes the copy in Drafts of a reply whose own words are taken out again, its recipients, subject and quote as it began', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const reply = { to: 'anna@example.com', subject: 'Re: Lunch', inReplyTo: '<m1@example.com>', quote: '<p>On Tue, Anna wrote:</p><blockquote type="cite">Lunch?</blockquote>' }
    const { server, onClose } = open(reply)
    type(body(), 'Yes')
    await act(() => vi.advanceTimersByTimeAsync(2000))
    const saved = server.requests('POST drafts')[0].result
    type(body(), '')
    await act(() => vi.advanceTimersByTimeAsync(2000))
    expect(server.requests('POST drafts')).toHaveLength(1)
    expect(server.requests('POST drafts/discard').map((r) => r.body)).toEqual([saved])
    fireEvent.click(screen.getByRole('button', { name: 'Leave out the quoted message' }))
    fireEvent.keyDown(body(), { key: 'Escape' })
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    await expect(stored(onClose)).resolves.toEqual({ saved: undefined })
    expect(server.requests('POST drafts')).toHaveLength(1)
  })

  it('deletes the copy in Drafts of a reply to plain text once only its quote is left, which is in the text', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const quote = 'On Tue, Anna wrote:\n\n> Lunch?'
    const { server, onClose } = open({ to: 'anna@example.com', subject: 'Re: Lunch', inReplyTo: '<m1@example.com>', text: `\n\n${quote}` })
    type(body(), `Yes\n\n${quote}`)
    await act(() => vi.advanceTimersByTimeAsync(2000))
    const saved = server.requests('POST drafts')[0].result
    type(body(), quote)
    fireEvent.keyDown(body(), { key: 'Escape' })
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    await expect(stored(onClose)).resolves.toEqual({ saved: undefined })
    expect(server.requests('POST drafts')).toHaveLength(1)
    expect(server.requests('POST drafts/discard').map((r) => r.body)).toEqual([saved])
  })

  it.each([
    ['a quote written in a new message', '> These notes must survive closing'],
    ['words below the signature', '\n\n-- \nMe\nThese notes must survive closing'],
  ])('saves %s, with nothing else written', async (_, text) => {
    const { server, onClose } = open({ kept: 'k1', text: '\n\n-- \nMe' }, { signatures: { a1: 'Me' } })
    type(body(), text)
    fireEvent.keyDown(body(), { key: 'Escape', keyCode: 27 })
    expect(await stored(onClose)).toEqual({ saved: server.requests('POST drafts')[0]?.result })
    expect(server.requests('POST drafts').map((r) => r.body.text)).toEqual([text])
  })

  it('saves a reply sent to someone else with nothing written, as that was written', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { server } = open({ to: 'anna@example.com', subject: 'Re: Lunch', inReplyTo: '<m1@example.com>' })
    type(field('To')!, 'ben@example.com')
    await act(() => vi.advanceTimersByTimeAsync(2000))
    expect(server.requests('POST drafts').map((r) => r.body.to)).toEqual(['ben@example.com'])
  })

  it('saves nothing to the account an emptied draft is moved to, and deletes it from the one it was saved in', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { server, onClose } = open({}, { accounts: [me, work] })
    type(body(), 'Some thoughts')
    await act(() => vi.advanceTimersByTimeAsync(2000))
    const saved = server.requests('POST drafts')[0].result
    type(body(), '')
    fireEvent.change(field('From')!, { target: { value: 'a2' } })
    fireEvent.keyDown(body(), { key: 'Escape' })
    expect(await stored(onClose)).toEqual({ saved: undefined })
    expect(server.requests('POST drafts').map((r) => r.body.accountId)).toEqual(['a1'])
    expect(server.requests('POST drafts/discard').map((r) => r.body)).toEqual([saved])
  })

  it('writes again what is written after emptying it, as a new draft', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { server } = open()
    type(field('Subject')!, 'Hello')
    await act(() => vi.advanceTimersByTimeAsync(2000))
    type(field('Subject')!, '')
    await act(() => vi.advanceTimersByTimeAsync(2000))
    type(field('Subject')!, 'Hello')
    await act(() => vi.advanceTimersByTimeAsync(2000))
    expect(server.requests('POST drafts').map((r) => r.body)).toEqual([
      { ...blank, subject: 'Hello' },
      { ...blank, subject: 'Hello' },
    ])
  })

  it('marks a draft it carries on with as saved', () => {
    open({ subject: 'Packing list', saved: { accountId: 'a1', folder: 'Drafts', uid: 7 } })
    expect(mark()).toBe('Saved')
  })
})

describe('spelling', () => {
  it('checks the subject and the body, unless Settings → Writing has it off', () => {
    open()
    expect(field('Subject')).toHaveAttribute('spellcheck', 'true')
    expect(document.querySelector('.composer .rich-text')).toHaveAttribute('spellcheck', 'true')
    cleanup()
    open({}, { spellcheck: false })
    expect(field('Subject')).toHaveAttribute('spellcheck', 'false')
    expect(document.querySelector('.composer .rich-text')).toHaveAttribute('spellcheck', 'false')
  })
})

describe('sending', () => {
  it('sends with ⌘↵ at once, without saving to Drafts first', async () => {
    const { server, onSend } = open({ to: 'anna@example.com' })
    type(field('Subject')!, 'Plans')
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    expect(onSend).toHaveBeenCalledWith({ ...blank, to: 'anna@example.com', subject: 'Plans' }, expect.any(Promise))
    expect(server.requests('POST drafts')).toHaveLength(0)
    expect(mark()).toBeUndefined()
  })

  it('hands over the copy in Drafts that a save under way makes, for the app to remove once sent', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { server, onSend } = open({ to: 'anna@example.com' })
    let finish = () => {}
    server.on('POST drafts', () => new Promise((resolve) => (finish = () => resolve({ accountId: 'a1', folder: 'Drafts', uid: 9 }))))
    type(field('Subject')!, 'Plans')
    await act(() => vi.advanceTimersByTimeAsync(2000))
    expect(mark()).toBe('Saving…')
    type(field('Subject')!, 'Plans for Friday')
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    expect(onSend).toHaveBeenCalledTimes(1)
    const [draft, saved] = onSend.mock.calls[0]
    // The save under way has the older subject: what comes back from Undo is newer than its copy.
    expect(draft).toEqual({ ...blank, to: 'anna@example.com', subject: 'Plans for Friday', newer: true })
    finish()
    await expect(saved).resolves.toEqual({ accountId: 'a1', folder: 'Drafts', uid: 9 })
    expect(server.requests('POST drafts')).toHaveLength(1)
  })

  it('sends with the button, and with Ctrl+Enter', async () => {
    const { onSend } = open({ to: 'anna@example.com', subject: 'Hi' })
    fireEvent.click(screen.getByRole('button', { name: /Send/ }))
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
    fireEvent.keyDown(body(), { key: 'Enter', ctrlKey: true })
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(2))
  })

  it('shows the buttons below the message as icons, each with its name and key in its tip', () => {
    open()
    expect(screen.getByRole('button', { name: 'Later' })).toHaveTextContent('')
    expect(screen.getByRole('button', { name: 'Later' })).toHaveAttribute('title', 'Send later  ⌘⇧↵')
    expect(screen.getByRole('button', { name: 'Remind' })).toHaveAttribute('title', 'Remind me if nobody answers  ⌘⇧H')
    expect(screen.getByRole('button', { name: 'Discard' })).toHaveAttribute('title', 'Discard the draft')
  })

  it('needs a recipient', async () => {
    const { onSend } = open()
    fireEvent.click(screen.getByRole('button', { name: /Send/ }))
    expect(screen.getByText('Add at least one recipient.')).toBeInTheDocument()
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    expect(onSend).not.toHaveBeenCalled()
  })

  it('says which recipient isn’t an address, until the recipients change', async () => {
    const { onSend } = open({ to: 'Anna, ben@example.com', cc: 'carla@', subject: 'Hi' })
    fireEvent.click(screen.getByRole('button', { name: /Send/ }))
    expect(screen.getByText('“Anna” and “carla@” aren’t email addresses.')).toBeInTheDocument()
    expect(onSend).not.toHaveBeenCalled()
    type(field('To')!, 'anna@example.com, ben@example.com')
    expect(screen.queryByText(/email address/)).toBeNull()
  })

  it('takes addresses between semicolons, as Outlook lists them', async () => {
    const { onSend } = open({ to: 'anna@example.com; ben@example.com', cc: 'carla@example.com;dora@example.com', subject: 'Hi' })
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    expect(screen.queryByText(/email address/)).toBeNull()
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
  })

  it('takes a recipient in Bcc alone', async () => {
    const { onSend } = open({ bcc: 'list@example.com', subject: 'News' })
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
  })

  it('shows the error a send came back with', () => {
    open({ to: 'anna@example.com' }, { error: 'Mailbox full' })
    expect(screen.getByText('Mailbox full')).toBeInTheDocument()
  })
})

describe('signing', () => {
  const signer = { ...me, smime: { addresses: ['me@example.com'], sign: true } }
  const sign = () => screen.queryByRole('button', { name: /Signed|Unsigned/ })

  it('signs mail from an address the account’s certificate is for, unless ⌘⇧S says not', async () => {
    const { onSend } = open({ to: 'anna@example.com', subject: 'Plans' }, { accounts: [signer] })
    expect(sign()).toHaveAccessibleName('Signed')
    expect(sign()).toHaveAttribute('aria-pressed', 'true')
    fireEvent.keyDown(body(), { key: 'S', metaKey: true, shiftKey: true })
    expect(sign()).toHaveAccessibleName('Unsigned')
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await waitFor(() => expect(onSend).toHaveBeenCalledWith(expect.objectContaining({ sign: false }), expect.any(Promise)))
  })

  it('starts unsigned where the account’s settings say so, and offers nothing without a certificate for the address', async () => {
    const { onSend } = open({ to: 'anna@example.com', subject: 'Plans' }, { accounts: [{ ...signer, smime: { addresses: ['me@example.com'], sign: false } }] })
    await userEvent.setup().click(sign()!)
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await waitFor(() => expect(onSend).toHaveBeenCalledWith(expect.objectContaining({ sign: true }), expect.any(Promise)))
    cleanup()
    open({}, { accounts: [{ ...signer, smime: { addresses: ['other@example.com'], sign: true } }] })
    expect(sign()).not.toBeInTheDocument()
  })
})

describe('encrypting', () => {
  const signer = { ...me, smime: { addresses: ['me@example.com'], sign: true } }
  const lock = () => screen.queryByRole('button', { name: /Encrypted|Not encrypted/ })

  it('encrypts what ⌘⇧E says to, and saves its draft encrypted too', async () => {
    const { server, onSend } = open({ to: 'anna@example.com', subject: 'Plans' }, { accounts: [signer] })
    expect(lock()).toHaveAccessibleName('Not encrypted')
    fireEvent.keyDown(body(), { key: 'E', metaKey: true, shiftKey: true })
    expect(lock()).toHaveAccessibleName('Encrypted')
    expect(lock()).toHaveAttribute('aria-pressed', 'true')
    await waitFor(() => expect(server.requests('GET encryption')[0]?.params.get('addresses')).toBe('anna@example.com'))
    await waitFor(() => expect(server.requests('POST drafts')[0]?.body).toMatchObject({ encrypt: true }), { timeout: 3000 })
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    expect(onSend).toHaveBeenCalledWith(expect.objectContaining({ encrypt: true, sign: true }), expect.any(Promise))
  })

  it('says a reply to encrypted mail won’t be, where the account has no certificate for the address it goes from', () => {
    const note = /^It won’t be encrypted: there is no certificate or key for team@example.com/
    open({ to: 'hr@example.org', subject: 'Re: Salaries', from: 'team@example.com', encrypt: true, text: 'Thanks!\n\n> The secret numbers' }, { accounts: [signer] })
    expect(screen.getByText(note)).toBeInTheDocument()
    cleanup()
    open({ to: 'hr@example.org', subject: 'Re: Salaries', from: 'team@example.com', encrypt: true }, { accounts: [{ ...signer, smime: { addresses: ['me@example.com', 'team@example.com'], sign: true } }] })
    expect(screen.queryByText(note)).not.toBeInTheDocument()
  })

  it('names the recipients it can’t be encrypted to, and doesn’t send until they go or it goes unencrypted', async () => {
    const { server, onSend } = open({ to: 'Anna <anna@example.com>, ben@example.com', subject: 'Plans', encrypt: true }, { accounts: [signer] })
    const problem = 'Dispatch has no certificate for ben@example.com: it keeps the one signed mail from them comes with.'
    server.on('GET encryption', ({ params }) => ({ problem: params.get('addresses')!.includes('ben') ? problem : null }))
    await waitFor(() => expect(screen.getByText(problem)).toBeInTheDocument())
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    expect(await screen.findByText(`It can’t be encrypted. ${problem}`)).toBeInTheDocument()
    expect(onSend).not.toHaveBeenCalled()
    await userEvent.setup().click(lock()!)
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await waitFor(() => expect(onSend).toHaveBeenCalledWith(expect.objectContaining({ to: 'Anna <anna@example.com>, ben@example.com' }), expect.any(Promise)))
    expect(onSend.mock.calls[0][0].encrypt).toBeUndefined()
  })

  it('encrypts with a PGP key, and looks for the recipients’ keys when asked', async () => {
    const withKey = { ...me, pgp: { addresses: ['me@example.com'], sign: false } }
    const { server, onSend } = open({ to: 'dora@example.org', subject: 'Plans' }, { accounts: [withKey] })
    let found = false
    server.on('GET encryption', () => (found ? { problem: null, missing: [] } : { problem: 'Dispatch has no PGP key for dora@example.org.', missing: ['dora@example.org'] }))
    server.on('POST keys/lookup', () => ((found = true), { found: ['dora@example.org'] }))
    expect(screen.getByRole('button', { name: 'Unsigned' })).toBeInTheDocument()
    fireEvent.keyDown(body(), { key: 'E', metaKey: true, shiftKey: true })
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Look for their keys' }))
    await waitFor(() => expect(server.requests('POST keys/lookup')[0]?.body).toEqual({ addresses: ['dora@example.org'] }))
    expect(await screen.findByText('Found the key of dora@example.org')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByText(/no PGP key/)).not.toBeInTheDocument())
    await waitFor(() => expect(server.requests('GET encryption').length).toBeGreaterThan(1))
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await waitFor(() => expect(onSend).toHaveBeenCalledWith(expect.objectContaining({ encrypt: true, sign: false }), expect.any(Promise)))
  })

  it('attaches the account’s public key as a file, and takes it off again, only with a PGP key for the address it is from', async () => {
    const withKey = { ...me, pgp: { addresses: ['me@example.com'], sign: false } }
    const { server, onSend } = open({ to: 'dora@example.org', subject: 'Plans' }, { accounts: [withKey] })
    server.on('GET accounts/a1/pgp/public', () => ({ key: '-----BEGIN PGP PUBLIC KEY BLOCK-----\nabc\n-----END PGP PUBLIC KEY BLOCK-----\n' }))
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Key' }))
    expect(await screen.findByText('me@example.com.asc')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Key' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await waitFor(() => expect(onSend).toHaveBeenCalled())
    const [file] = onSend.mock.calls[0][0].attachments
    expect(file).toMatchObject({ filename: 'me@example.com.asc', contentType: 'application/pgp-keys' })
    expect(atob(file.content)).toContain('BEGIN PGP PUBLIC KEY BLOCK')
  })

  it('offers no key without one for the address it is from', () => {
    open({ to: 'dora@example.org' }, { accounts: [{ ...me, pgp: { addresses: ['other@example.com'], sign: false } }] })
    expect(screen.queryByRole('button', { name: 'Key' })).not.toBeInTheDocument()
  })

  it('offers nothing, and saves the draft unencrypted, without a certificate for the address it is from', async () => {
    const { server } = open({ to: 'anna@example.com', subject: 'Plans', encrypt: true })
    expect(lock()).not.toBeInTheDocument()
    type(body(), 'Hello')
    await waitFor(() => expect(server.requests('POST drafts')).toHaveLength(1), { timeout: 4000 })
    expect(server.requests('POST drafts')[0].body.encrypt).toBeUndefined()
  })
})

describe('protecting with a password', () => {
  const protect = () => screen.getByRole('button', { name: /Password/ })

  it('makes a password with ⌘⇧L, copies it, sends with it, and never saves it with the draft', async () => {
    const user = userEvent.setup()
    const { server, onSend } = open({ to: 'mira@example.com', subject: 'Plans' })
    fireEvent.keyDown(body(), { key: 'L', metaKey: true, shiftKey: true })
    expect(protect()).toHaveAttribute('aria-pressed', 'true')
    const password = document.querySelector('.protected .password')!.textContent!
    expect(password).toMatch(/^[A-HJ-NP-Z2-9]{4}(-[A-HJ-NP-Z2-9]{4}){3}$/)
    await user.click(screen.getByRole('button', { name: 'Copy' }))
    expect(await navigator.clipboard.readText()).toBe(password)
    type(body(), 'The code is 4711')
    await waitFor(() => expect(server.requests('POST drafts')).toHaveLength(1), { timeout: 4000 })
    expect(server.requests('POST drafts')[0].body.protect).toBeUndefined()
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await waitFor(() => expect(onSend).toHaveBeenCalledWith(expect.objectContaining({ protect: { password } }), expect.any(Promise)))
  })

  it('takes the place of encryption that can’t reach everyone, and the other way round', async () => {
    const signer = { ...me, smime: { addresses: ['me@example.com'], sign: true } }
    const { server, onSend } = open({ to: 'mira@example.com', subject: 'Plans', encrypt: true }, { accounts: [signer] })
    server.on('GET encryption', () => ({ problem: 'Dispatch has no certificate for mira@example.com.', missing: ['mira@example.com'] }))
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Protect it with a password instead' }))
    expect(protect()).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: /Not encrypted/ })).toBeInTheDocument()
    fireEvent.keyDown(body(), { key: 'E', metaKey: true, shiftKey: true })
    expect(protect()).toHaveAttribute('aria-pressed', 'false')
    fireEvent.keyDown(body(), { key: 'L', metaKey: true, shiftKey: true })
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await waitFor(() => expect(onSend).toHaveBeenCalledWith(expect.objectContaining({ protect: expect.anything() }), expect.any(Promise)))
    expect(onSend.mock.calls[0][0].encrypt).toBeUndefined()
  })
})

describe('asking for a read receipt', () => {
  it('asks with ⌘⇧R or the Receipt button, keeps it in the saved draft, and sends with it; again takes it back', async () => {
    const { server, onSend } = open({ to: 'mira@example.com', subject: 'Plans' })
    const receipt = () => screen.getByRole('button', { name: 'Receipt' })
    expect(receipt()).toHaveAttribute('aria-pressed', 'false')
    // A real keyboard sends the key's code too; with ⇧ held, its key is the capital.
    fireEvent.keyDown(body(), { key: 'R', code: 'KeyR', keyCode: 82, metaKey: true, shiftKey: true })
    expect(receipt()).toHaveAttribute('aria-pressed', 'true')
    type(body(), 'Did it come?')
    await waitFor(() => expect(server.requests('POST drafts')).toHaveLength(1), { timeout: 4000 })
    expect(server.requests('POST drafts')[0].body.receipt).toBe(true)
    fireEvent.click(receipt())
    expect(receipt()).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(receipt())
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await waitFor(() => expect(onSend).toHaveBeenCalledWith(expect.objectContaining({ receipt: true }), expect.any(Promise)))
  })
})

describe('sending later', () => {
  it('opens the picker with ⌘⇧↵, and picking passes the draft and the time at once', async () => {
    const { onSendLater, onSend } = open({ subject: 'Hi' })
    type(field('To')!, 'anna@example.com')
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true, shiftKey: true })
    await userEvent.type(screen.getByPlaceholderText(/^Send later…/), 'tomorrow 9am{Enter}')
    await waitFor(() => expect(onSendLater).toHaveBeenCalledTimes(1))
    expect(onSendLater).toHaveBeenCalledWith({ ...blank, subject: 'Hi', to: 'anna@example.com' }, parse('tomorrow 9am'), expect.any(Promise))
    expect(onSend).not.toHaveBeenCalled()
  })

  it('opens the picker with the Later button', async () => {
    open({ to: 'anna@example.com', subject: 'Hi' })
    fireEvent.click(screen.getByRole('button', { name: /Later/ }))
    expect(screen.getByPlaceholderText(/^Send later…/)).toBeInTheDocument()
  })

  it('needs a recipient before picking a time', () => {
    open()
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true, shiftKey: true })
    expect(screen.queryByPlaceholderText(/^Send later…/)).toBeNull()
    expect(screen.getByText('Add at least one recipient.')).toBeInTheDocument()
  })

  it('goes back to writing when the picker closes', async () => {
    const { onClose, onSendLater } = open({ to: 'anna@example.com', subject: 'Hi' })
    fireEvent.click(screen.getByRole('button', { name: /Later/ }))
    fireEvent.keyDown(screen.getByPlaceholderText(/^Send later…/), { key: 'Escape' })
    expect(screen.queryByPlaceholderText(/^Send later…/)).toBeNull()
    expect(body()).toHaveFocus()
    expect(onClose).not.toHaveBeenCalled()
    expect(onSendLater).not.toHaveBeenCalled()
  })
})

describe('kept on this Mac', () => {
  it('keeps what is written a moment after each change, before Drafts has it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { server } = open({ kept: 'k1' })
    type(body(), 'First thoughts')
    await act(() => vi.advanceTimersByTimeAsync(500))
    expect(server.requests('POST drafts')).toHaveLength(0)
    expect(server.kept.get('k1')).toEqual({ draft: expect.objectContaining({ text: 'First thoughts', kept: 'k1' }), open: true })
  })

  it('lets the copy go once all that was written is taken out again, so that a quit leaves nothing to save', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { server } = open({ kept: 'k1' })
    type(body(), 'First thoughts')
    await act(() => vi.advanceTimersByTimeAsync(500))
    expect(server.kept.has('k1')).toBe(true)
    type(body(), '')
    await act(() => vi.advanceTimersByTimeAsync(500))
    expect(server.kept.has('k1')).toBe(false)
  })

  it('keeps nothing on this Mac of an emptied draft Drafts can’t delete now', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { server, onClose } = open({ kept: 'k1' })
    type(body(), 'Written offline')
    await act(() => vi.advanceTimersByTimeAsync(2000))
    server.on('POST drafts/discard', () => {
      throw new Refusal('imap.example.com can’t be reached.')
    })
    type(body(), '')
    fireEvent.keyDown(body(), { key: 'Escape' })
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(onClose.mock.calls[0][1]).toBeUndefined()
    expect(server.kept.has('k1')).toBe(false)
    expect(server.requests('POST drafts')).toHaveLength(1)
  })

  it('closes a draft Drafts can’t take, keeping it on this Mac to go there later', async () => {
    const { server, onClose } = open({ kept: 'k1' })
    server.on('POST drafts', () => {
      throw new Refusal('imap.example.com can’t be reached.')
    })
    type(body(), 'Written offline')
    fireEvent.keyDown(body(), { key: 'Escape' })
    await expect(stored(onClose)).resolves.toEqual({ kept: true })
    expect(server.kept.get('k1')).toEqual({ draft: expect.objectContaining({ text: 'Written offline' }), open: false })
  })

  it('saves a draft it opened with that Drafts doesn’t have, closed as it was', async () => {
    const text = 'Written before Undo brought the composer back.'
    const { server, onClose } = open({ kept: 'k1', to: 'anna@example.com', subject: 'Please keep this', text })
    fireEvent.keyDown(body(), { key: 'Escape', keyCode: 27 })
    expect(await stored(onClose)).toEqual({ saved: server.requests('POST drafts')[0].result })
    expect(server.requests('POST drafts').map((r) => r.body.text)).toEqual([text])
  })

  it('saves what was typed after the last save when Undo brings the draft back and it is closed as it was', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { onSend } = open({ kept: 'k1', to: 'anna@example.com', subject: 'Plan' })
    type(body(), 'Thanks.')
    await act(() => vi.advanceTimersByTimeAsync(2500))
    type(body(), 'Thanks. One more thing.')
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await waitFor(() => expect(onSend).toHaveBeenCalled())
    const [back, saving] = onSend.mock.calls[0]
    cleanup()
    const reopened = open({ ...(await saving.then((saved: unknown) => ({ ...back, saved }))) })
    fireEvent.keyDown(body(), { key: 'Escape', keyCode: 27 })
    await stored(reopened.onClose)
    expect(reopened.server.requests('POST drafts').at(-1)?.body.text).toBe('Thanks. One more thing.')
  })

  it('saves what was typed after the last save when the draft kept on this Mac is reopened and closed as it was', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { server } = open({ kept: 'k1', to: 'anna@example.com', subject: 'Plan' })
    type(body(), 'Thanks.')
    await act(() => vi.advanceTimersByTimeAsync(2500))
    type(body(), 'Thanks. Written while Drafts was away.')
    await act(() => vi.advanceTimersByTimeAsync(500))
    const draft = server.kept.get('k1')!.draft
    cleanup()
    const reopened = open(draft)
    fireEvent.keyDown(body(), { key: 'Escape', keyCode: 27 })
    await stored(reopened.onClose)
    expect(reopened.server.requests('POST drafts').at(-1)?.body.text).toBe('Thanks. Written while Drafts was away.')
  })

  it('lets the copy go once Drafts has the draft as it was last written', async () => {
    const { server, onClose } = open({ kept: 'k1' })
    type(body(), 'Some thoughts')
    fireEvent.keyDown(body(), { key: 'Escape' })
    expect(await stored(onClose)).toEqual({ saved: server.requests('POST drafts')[0].result })
    expect(server.requests('DELETE kept/k1')).toHaveLength(1)
  })

  it('says a draft Drafts refused is kept here', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { server } = open({ kept: 'k1' })
    server.on('POST drafts', () => {
      throw new Refusal('me@example.com has no Drafts folder.')
    })
    type(field('Subject')!, 'Hello')
    await act(() => vi.advanceTimersByTimeAsync(2000))
    await waitFor(() => expect(status()).toBe('Kept on this Mac, not in Drafts: me@example.com has no Drafts folder.'))
  })
})

describe('closing', () => {
  it('closes with Escape at once, and saves to Drafts after', async () => {
    const { server, onClose } = open()
    let finish = () => {}
    server.on('POST drafts', () => new Promise((resolve) => (finish = () => resolve({ accountId: 'a1', folder: 'Drafts', uid: 9 }))))
    type(field('Subject')!, 'Hello')
    fireEvent.keyDown(field('Subject')!, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(server.requests('POST drafts')).toHaveLength(1))
    finish()
    await expect(onClose.mock.calls[0][0]).resolves.toEqual({ saved: { accountId: 'a1', folder: 'Drafts', uid: 9 } })
  })

  it('discards at once, removing from Drafts the copy a save under way makes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { server, onClose } = open()
    let finish = () => {}
    server.on('POST drafts', () => new Promise((resolve) => (finish = () => resolve({ accountId: 'a1', folder: 'Drafts', uid: 9 }))))
    type(field('Subject')!, 'Hello')
    await act(() => vi.advanceTimersByTimeAsync(2000))
    expect(mark()).toBe('Saving…')
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: /Discard/ }))
    expect(onClose).toHaveBeenCalledWith()
    finish()
    await waitFor(() => expect(server.requests('POST drafts/discard')[0]?.body).toEqual({ accountId: 'a1', folder: 'Drafts', uid: 9 }))
  })

  it('keeps the draft when Escape closes', async () => {
    const { server, onClose } = open()
    type(field('Subject')!, 'Hello')
    fireEvent.keyDown(field('Subject')!, { key: 'Escape' })
    expect(await stored(onClose)).toEqual({ saved: server.requests('POST drafts')[0].result })
  })

  it('keeps the draft when ✕ closes', async () => {
    const { server, onClose } = open()
    type(body(), 'Some thoughts')
    fireEvent.click(screen.getByTitle(/^Close and keep the draft/))
    expect(await stored(onClose)).toEqual({ saved: server.requests('POST drafts')[0].result })
    expect(server.requests('POST drafts')[0].body.text).toBe('Some thoughts')
  })

  it('closes a draft that has not changed without saving it again', async () => {
    const saved = { accountId: 'a1', folder: 'Drafts', uid: 7 }
    const { server, onClose } = open({ subject: 'Packing list', saved })
    fireEvent.keyDown(body(), { key: 'Escape' })
    await expect(stored(onClose)).resolves.toEqual({ saved })
    expect(server.requests('POST drafts')).toHaveLength(0)
  })

  it('closes an empty message without keeping anything', async () => {
    const { server, onClose } = open()
    fireEvent.keyDown(body(), { key: 'Escape' })
    await expect(stored(onClose)).resolves.toEqual({ saved: undefined })
    expect(server.requests('POST drafts')).toHaveLength(0)
  })

  it('discards a draft after asking, and removes it from Drafts', async () => {
    const saved = { accountId: 'a1', folder: 'Drafts', uid: 7 }
    const { server, onClose } = open({ subject: 'Packing list', saved })
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    expect(screen.getByRole('alertdialog', { name: 'Discard this draft?' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Keep/ }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(onClose).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: /Discard/ }))
    await waitFor(() => expect(onClose).toHaveBeenCalledWith())
    expect(server.requests('POST drafts/discard')[0].body).toEqual(saved)
  })

  it.each<[string, Partial<Record<'a1' | 'a2', string>>]>([
    ['from an account without a signature to one with', { a2: 'Work' }],
    ['from an account with a signature to one without', { a1: 'Me' }],
    ['between two signatures', { a1: 'Me', a2: 'Work' }],
  ])('keeps no draft of a message with only another From picked, %s', async (_, signatures) => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { server, onClose } = open({ text: signatureBlock(signatures.a1) }, { accounts: [me, work], signatures })
    fireEvent.change(field('From')!, { target: { value: 'a2' } })
    await act(() => vi.advanceTimersByTimeAsync(5000))
    fireEvent.keyDown(body(), { key: 'Escape' })
    await expect(stored(onClose)).resolves.toEqual({ saved: undefined })
    expect(server.requests('POST drafts')).toHaveLength(0)
  })

  it('discards an empty message without asking', async () => {
    const { server, onClose } = open()
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    await waitFor(() => expect(onClose).toHaveBeenCalledWith())
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(server.requests('POST drafts/discard')).toHaveLength(0)
  })

  it('saves nothing more once discarded', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { server } = open()
    type(field('Subject')!, 'Never mind')
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: /Discard/ }))
    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(server.requests('POST drafts')).toHaveLength(0)
  })
})

describe('fields', () => {
  it('offers the From line with several accounts, and swaps the signature', () => {
    const signatures = { a1: 'Me', a2: 'Me\nWork Inc.' }
    open({ text: 'Hi\n\n-- \nMe' }, { accounts: [me, work], signatures })
    expect(field('From')).toHaveValue('a1')
    expect(screen.getByRole('option', { name: 'Me at work <me@work.org>' })).toBeInTheDocument()
    fireEvent.change(field('From')!, { target: { value: 'a2' } })
    expect(body()).toHaveValue('Hi\n\n-- \nMe\nWork Inc.')
  })

  it('offers each account’s other addresses, and their signatures', () => {
    const identities = {
      a1: [
        { name: 'Me', email: 'me@example.com', source: 'account' as const },
        { name: 'Support', email: 'help@example.com', source: 'manual' as const },
      ],
    }
    const { onSend } = open({ to: 'ben@example.com', subject: 'Hi', text: 'Hi\n\n-- \nMe' }, { identities, signatures: { a1: 'Me', 'a1 help@example.com': 'The support team' } })
    expect(field('From')).toHaveValue('a1')
    fireEvent.change(field('From')!, { target: { value: 'a1 help@example.com' } })
    expect(field('From')).toHaveValue('a1 help@example.com')
    expect(body()).toHaveValue('Hi\n\n-- \nThe support team')
    fireEvent.change(field('From')!, { target: { value: 'a1' } })
    expect(body()).toHaveValue('Hi\n\n-- \nMe')
    fireEvent.change(field('From')!, { target: { value: 'a1 help@example.com' } })
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    return waitFor(() => expect(onSend).toHaveBeenCalledWith(expect.objectContaining({ accountId: 'a1', from: 'help@example.com' }), expect.any(Promise)))
  })

  it('keeps the address a draft was written from', () => {
    open({ from: 'old@example.com' }, { identities: { a1: [{ name: 'Me', email: 'me@example.com', source: 'account' }] }, accounts: [me, work] })
    expect(field('From')).toHaveValue('a1 old@example.com')
  })

  it('leaves a signature the user changed', () => {
    open({ text: 'Hi, Me' }, { accounts: [me, work], signatures: { a1: 'Me', a2: 'Work' } })
    fireEvent.change(field('From')!, { target: { value: 'a2' } })
    expect(body()).toHaveValue('Hi, Me')
  })

  it('has no From line with one account', () => {
    open()
    expect(field('From')).toBeUndefined()
  })

  it('shows Cc and Bcc when asked', () => {
    open()
    expect(field('Cc')).toBeUndefined()
    fireEvent.click(screen.getByRole('button', { name: 'Cc Bcc' }))
    expect(field('Cc')).toBeInTheDocument()
    expect(field('Bcc')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Cc Bcc' })).toBeNull()
  })

  it('shows Cc and Bcc at once when the draft has copies', () => {
    open({ cc: 'carla@example.com' })
    expect(recipientsIn('Cc')).toBe('carla@example.com')
    expect(recipientsIn('Bcc')).toBe('')
    expect(screen.queryByRole('button', { name: 'Cc Bcc' })).toBeNull()
  })

  it('starts a new message in To', () => {
    open()
    expect(field('To')).toHaveFocus()
  })

  it('starts a reply at the top of the body, above the quote', () => {
    open({ to: 'anna@example.com', subject: 'Re: Lunch', text: '\n\n-- \nMe\n\nOn Friday, Anna wrote:\n> Lunch?' })
    expect(body()).toHaveFocus()
    expect(body().selectionStart).toBe(0)
    expect(body().selectionEnd).toBe(0)
  })

  it('names the message by its subject', () => {
    open()
    expect(screen.getByText('New message')).toBeInTheDocument()
    type(field('Subject')!, 'Plans')
    expect(document.querySelector('.composer-head')).toHaveTextContent('Plans')
  })
})

describe('a window of its own', () => {
  it('opens the draft in one with ⌘⇧O and with the button, saved first', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const onPopOut = vi.fn()
    const { server } = open({}, { onPopOut })
    type(field('Subject')!, 'Hello')
    fireEvent.keyDown(body(), { key: 'O', metaKey: true, shiftKey: true })
    await waitFor(() => expect(onPopOut).toHaveBeenCalledWith({ ...blank, subject: 'Hello', saved: server.requests('POST drafts')[0].result }))
    cleanup()
    const again = vi.fn()
    open({}, { onPopOut: again })
    await userEvent.click(screen.getByRole('button', { name: 'Open in its own window' }))
    await waitFor(() => expect(again).toHaveBeenCalledWith(blank))
  })

  it('offers none where there are none', () => {
    open()
    expect(screen.queryByRole('button', { name: 'Open in its own window' })).toBeNull()
    fireEvent.keyDown(body(), { key: 'O', metaKey: true, shiftKey: true })
  })

  it('in one, is all the window shows, named by its subject, and closes as Esc would when the window is asked to', async () => {
    const server = new FakeServer({ accounts: [me] }).install()
    const onClose = vi.fn()
    const composer = (closeRequest: number) => (
      <Composer draft={{ ...blank, subject: 'Lunch?' }} accounts={[me]} signatures={{}} snippets={[]} windowed closeRequest={closeRequest} onSend={vi.fn()} onSendLater={vi.fn()} onClose={onClose} />
    )
    const { rerender } = render(composer(0))
    expect(document.querySelector('.scrim')).toBeNull()
    expect(document.querySelector('.composer.windowed')).toBeInTheDocument()
    expect(document.querySelector('.composer-head')).toBeNull()
    expect(document.title).toBe('Lunch?')
    type(field('Subject')!, '')
    expect(document.title).toBe('New message')
    type(body(), 'See you at noon')
    expect(onClose).not.toHaveBeenCalled()
    rerender(composer(1))
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(await stored(onClose)).toEqual({ saved: server.requests('POST drafts')[0].result })
    expect(server.requests('POST drafts')[0].body).toEqual({ ...blank, text: 'See you at noon' })
  })
})

