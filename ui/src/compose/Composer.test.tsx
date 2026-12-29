import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { recipientsIn } from '../../../test/recipients'
import { framed } from '../../../test/frames'
import { account, FakeServer, Refusal } from '../../../test/fake-backend'
import { Composer } from './Composer'
import { forwardDraft, replyDraft } from './drafts'
import { signatureBlock } from './signatures'
import type { RichText } from './editor/richText'
import { parse } from '../typedTimes'
import type { Draft } from '../../../server/api/compose.ts'
import type { Attachment } from '../../../server/api/files.ts'
import type { Message } from '../../../server/api/mail.ts'

const me = account('a1', 'me@example.com', 'Me')
const work = account('a2', 'me@work.org', 'Me at work')
const blank: Draft = { accountId: 'a1', to: '', cc: '', bcc: '', subject: '', text: '', attachments: [] }

function open(draft: Partial<Draft> = {}, props: Partial<ComponentProps<typeof Composer>> = {}, setUp: (server: FakeServer) => void = () => {}) {
  const server = new FakeServer({ accounts: [me, work] }).install()
  setUp(server)
  const handlers = { onSend: vi.fn(), onSendLater: vi.fn(), onClose: vi.fn() }
  render(<Composer draft={{ ...blank, ...draft }} accounts={[me]} signatures={{}} snippets={[]} spellcheck nudges {...handlers} {...props} />)
  return { server, ...handlers }
}

describe('a contact group’s people in To and Cc', () => {
  const club = { id: 'g1', name: 'Book club', where: 'me@example.com', place: { account: 'a1' }, members: Array.from({ length: 12 }, (_, i) => ({ name: `Reader ${i + 1}`, address: `reader${i + 1}@example.com` })) }
  const line = (n: number, from = 0) => club.members.slice(from, from + n).map((m) => `${m.name} <${m.address}>`).join(', ')
  const exposed = () => document.querySelector('.note.exposed')
  const addressesIn = (name: string) =>
    [...([...document.querySelectorAll('.composer .field')].find((f) => f.querySelector('span')?.textContent === name)?.querySelectorAll('.recipient') ?? [])].map((c) => c.getAttribute('title'))
  const addresses = (n: number, from = 0) => club.members.slice(from, from + n).map((m) => m.address)

  it('says when more than ten would see each other’s addresses', async () => {
    const onExposed = vi.fn()
    open({ to: `Anna <anna@example.com>, ${line(8)}`, cc: line(3, 8) }, { onExposed }, (s) => (s.groups = [club]))
    await waitFor(() => expect(exposed()).toHaveTextContent('11 people from Book club will see each other’s addresses.'))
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
    const { rerender } = render(<Composer draft={{ ...blank, to: line(11) }} accounts={[me]} signatures={{}} snippets={[]} spellcheck nudges {...props} />)
    await waitFor(() => expect(exposed()).not.toBeNull())
    rerender(<Composer draft={{ ...blank, to: line(11) }} accounts={[me]} signatures={{}} snippets={[]} spellcheck nudges {...props} bccRequest={1} />)
    expect(addressesIn('To')).toEqual([])
    expect(addressesIn('Bcc')).toEqual(addresses(11))
  })

  it('says nothing for ten, and nothing more once left as they are', async () => {
    open({ to: line(10) }, {}, (s) => (s.groups = [club]))
    await act(async () => {})
    expect(exposed()).toBeNull()
    type(field('To')!, `${line(12)},`)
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
const fileNamed = (name: string) => (_: string, element: Element | null) => Boolean(element?.classList.contains('file-card-name') && !element.closest('.arriving') && element.textContent === name)
const stored = (onClose: { mock: { calls: unknown[][] } }) => {
  expect(onClose.mock.calls).toHaveLength(1)
  return onClose.mock.calls[0][0] as Promise<unknown>
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('saving', () => {
  it('saves to Drafts two seconds after a change', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { server } = open()
    type(field('Subject')!, 'Hello')
    await act(() => vi.advanceTimersByTimeAsync(1500))
    expect(server.requests('POST drafts')).toHaveLength(0)
    await act(() => vi.advanceTimersByTimeAsync(500))
    expect(server.requests('POST drafts')).toHaveLength(1)
    expect(server.requests('POST drafts')[0].body).toEqual({ ...blank, subject: 'Hello' })
    await waitFor(() => expect(server.requests('POST drafts')[0].result).toBeTruthy())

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

  it('says nothing while it saves, and when saving failed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { server } = open()
    let fail = () => {}
    server.on('POST drafts', () => new Promise((_, reject) => (fail = () => reject(new Refusal('me@example.com has no Drafts folder.')))))
    type(field('Subject')!, 'Hello')
    await act(() => vi.advanceTimersByTimeAsync(2000))
    expect(server.requests('POST drafts')).toHaveLength(1)
    expect(status()).toBeUndefined()
    await act(async () => fail())
    await waitFor(() => expect(status()).toBe('Not saved: me@example.com has no Drafts folder.'))
  })

  it('saves nothing while there is nothing but the signature', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const signature = '\n\n-- \nMe'
    const { server } = open({ text: signature }, { signatures: { a1: 'Me' } })
    type(body(), `  ${signature}  `)
    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(server.requests('POST drafts')).toHaveLength(0)
  })

  it('deletes the copy in Drafts once all that was written is taken out, saving no empty one', async () => {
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

  it('deletes the copy in Drafts of a reply whose own words are taken out', async () => {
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

  it('deletes the copy in Drafts of a reply to plain text once only its quote is left', async () => {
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

  it('saves a reply written below a line of dashes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { server } = open({ to: 'anna@example.com', subject: 'Re: Lunch', inReplyTo: '<m1@example.com>' })
    type(body(), '--\nYes, at noon')
    await act(() => vi.advanceTimersByTimeAsync(2000))
    expect(server.requests('POST drafts')).toHaveLength(1)
  })

  it('stays open on the Esc that drops an input method’s candidate in the subject', () => {
    const { onClose } = open()
    type(field('Subject')!, '会議')
    fireEvent.keyDown(field('Subject')!, { key: 'Escape', isComposing: true, keyCode: 229 })
    expect(onClose).not.toHaveBeenCalled()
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
    fireEvent.click(screen.getByRole('button', { name: 'Remove anna@example.com' }))
    type(field('To')!, 'ben@example.com')
    await act(() => vi.advanceTimersByTimeAsync(2000))
    expect(server.requests('POST drafts').map((r) => r.body.to)).toEqual(['ben@example.com'])
  })

  it('saves nothing to the account an emptied draft is moved to', async () => {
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
  })

  it('hands over the copy in Drafts that a save under way makes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { server, onSend } = open({ to: 'anna@example.com' })
    let finish = () => {}
    server.on('POST drafts', () => new Promise((resolve) => (finish = () => resolve({ accountId: 'a1', folder: 'Drafts', uid: 9 }))))
    type(field('Subject')!, 'Plans')
    await act(() => vi.advanceTimersByTimeAsync(2000))
    expect(server.requests('POST drafts')).toHaveLength(1)
    type(field('Subject')!, 'Plans for Friday')
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    expect(onSend).toHaveBeenCalledTimes(1)
    const [draft, saved] = onSend.mock.calls[0]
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

  it('shows the buttons below the message as icons', () => {
    open()
    expect(screen.getByRole('button', { name: 'Later' })).toHaveTextContent('')
    expect(screen.getByRole('button', { name: 'Later' })).toHaveAttribute('title', 'Send later  ⇧⌘↵')
    expect(screen.getByRole('button', { name: 'Remind' })).toHaveAttribute('title', 'Remind me if nobody answers  ⇧⌘H')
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

  it('goes to the field that needs a recipient, or has one that isn’t an address', async () => {
    open({ to: 'ben@example.com', cc: 'carla@' })
    fireEvent.click(screen.getByRole('button', { name: /Send/ }))
    expect(field('Cc')).toHaveFocus()
    expect(field('Cc')).toHaveValue('carla@')
    cleanup()
    open()
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    expect(field('To')).toHaveFocus()
  })

  it('says a word left without an address isn’t one, though a named address follows it', () => {
    const { onSend } = open({ to: 'zorro, Anna Becker <anna@example.com>', subject: 'Hi' })
    fireEvent.click(screen.getByRole('button', { name: /Send/ }))
    expect(screen.getByText('“zorro” isn’t an email address.')).toBeInTheDocument()
    expect(onSend).not.toHaveBeenCalled()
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

  it('signs mail from an address the account’s certificate is for, unless ⇧⌘S says not', async () => {
    const { onSend } = open({ to: 'anna@example.com', subject: 'Plans' }, { accounts: [signer] })
    expect(sign()).toHaveAccessibleName('Signed')
    expect(sign()).toHaveAttribute('aria-pressed', 'true')
    fireEvent.keyDown(body(), { key: 'S', metaKey: true, shiftKey: true })
    expect(sign()).toHaveAccessibleName('Unsigned')
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await waitFor(() => expect(onSend).toHaveBeenCalledWith(expect.objectContaining({ sign: false }), expect.any(Promise)))
  })

  it('starts unsigned where the account’s settings say so, and offers no signing without a certificate', async () => {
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

  it('encrypts what ⇧⌘E says to, and saves its draft encrypted too', async () => {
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

  it('says a reply to encrypted mail won’t be, where there is no certificate', () => {
    const note = /^It won’t be encrypted: there is no certificate or key for team@example.com/
    open({ to: 'hr@example.org', subject: 'Re: Salaries', from: 'team@example.com', encrypt: true, text: 'Thanks!\n\n> The secret numbers' }, { accounts: [signer] })
    expect(screen.getByText(note)).toBeInTheDocument()
    cleanup()
    open({ to: 'hr@example.org', subject: 'Re: Salaries', from: 'team@example.com', encrypt: true }, { accounts: [{ ...signer, smime: { addresses: ['me@example.com', 'team@example.com'], sign: true } }] })
    expect(screen.queryByText(note)).not.toBeInTheDocument()
  })

  it('names the recipients it can’t be encrypted to, and doesn’t send until it goes unencrypted', async () => {
    const { server, onSend } = open({ to: 'Anna <anna@example.com>, ben@example.com', subject: 'Plans', encrypt: true }, { accounts: [signer] })
    const problem = 'Dispatch has no certificate for ben@example.com: it keeps the one signed mail from them comes with.'
    server.on('GET encryption', ({ params }) => ({ method: null, missing: [], problem: params.get('addresses')!.includes('ben') ? problem : null }))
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
    server.on('GET encryption', () => (found ? { method: 'pgp', problem: null, missing: [] } : { method: null, problem: 'Dispatch has no PGP key for dora@example.org.', missing: ['dora@example.org'] }))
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

  it('attaches the account’s public key as a file, only with a PGP key', async () => {
    const withKey = { ...me, pgp: { addresses: ['me@example.com'], sign: false } }
    const { server, onSend } = open({ to: 'dora@example.org', subject: 'Plans' }, { accounts: [withKey] })
    server.on('GET accounts/a1/pgp/public', () => ({ key: '-----BEGIN PGP PUBLIC KEY BLOCK-----\nabc\n-----END PGP PUBLIC KEY BLOCK-----\n' }))
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Key' }))
    expect(await screen.findByText(fileNamed('me@example.com.asc'))).toBeInTheDocument()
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

  it('offers nothing, and saves the draft unencrypted, without a certificate', async () => {
    const { server } = open({ to: 'anna@example.com', subject: 'Plans', encrypt: true })
    expect(lock()).not.toBeInTheDocument()
    type(body(), 'Hello')
    await waitFor(() => expect(server.requests('POST drafts')).toHaveLength(1), { timeout: 4000 })
    expect(server.requests('POST drafts')[0].body.encrypt).toBeUndefined()
  })
})

describe('protecting with a password', () => {
  const protect = () => screen.getByRole('button', { name: /Password/ })

  it('makes a password with ⇧⌘L, copies it, sends with it, and never saves it with the draft', async () => {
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
    server.on('GET encryption', () => ({ method: null, problem: 'Dispatch has no certificate for mira@example.com.', missing: ['mira@example.com'] }))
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
  it('asks with ⇧⌘R or the Receipt button, and sends with it', async () => {
    const { server, onSend } = open({ to: 'mira@example.com', subject: 'Plans' })
    const receipt = () => screen.getByRole('button', { name: 'Receipt' })
    expect(receipt()).toHaveAttribute('aria-pressed', 'false')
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
  it('opens the picker with ⇧⌘↵, and picking passes the draft and the time at once', async () => {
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

  it('lets the copy go once all that was written is taken out again', async () => {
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

  it('saves what was typed after the last save when Undo brings the draft back', async () => {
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

  it('saves what was typed after the last save when the draft kept on this Mac is reopened', async () => {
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

  it('says nothing of a draft Drafts refused, as it is kept here to go there later', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { server } = open({ kept: 'k1' })
    server.on('POST drafts', () => {
      throw new Refusal('me@example.com has no Drafts folder.')
    })
    type(field('Subject')!, 'Hello')
    await act(() => vi.advanceTimersByTimeAsync(2000))
    await waitFor(() => expect(server.requests('POST drafts')).toHaveLength(1))
    await act(() => vi.advanceTimersByTimeAsync(100))
    expect(status()).toBeUndefined()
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
    expect(server.requests('POST drafts')).toHaveLength(1)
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

  it('opens Cc or Bcc from its button, ready to type in', async () => {
    open()
    expect(field('Cc')).toBeUndefined()
    await userEvent.click(screen.getByRole('button', { name: 'Cc' }))
    expect(field('Cc')).toHaveFocus()
    expect(field('Bcc')).toBeUndefined()
    expect(screen.queryByRole('button', { name: 'Cc' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Bcc' }))
    expect(field('Bcc')).toHaveFocus()
  })

  it('goes to Cc with ⇧⌘C and to Bcc with ⇧⌘B, from the message too', async () => {
    open({ to: 'ben@example.com', text: 'Hi' })
    await userEvent.click(body())
    fireEvent.keyDown(body(), { key: 'b', metaKey: true, shiftKey: true })
    expect(field('Bcc')).toHaveFocus()
    fireEvent.keyDown(field('Bcc')!, { key: 'c', metaKey: true, shiftKey: true })
    expect(field('Cc')).toHaveFocus()
    fireEvent.keyDown(field('Cc')!, { key: 'b', metaKey: true, shiftKey: true })
    expect(field('Bcc')).toHaveFocus()
    expect(body()).toHaveValue('Hi')
  })

  it('shows the copies a draft has, and keeps the field once they are taken out', async () => {
    open({ cc: 'carla@example.com' })
    expect(recipientsIn('Cc')).toBe('carla@example.com')
    expect(field('Bcc')).toBeUndefined()
    await userEvent.click(screen.getByRole('button', { name: 'Remove carla@example.com' }))
    expect(recipientsIn('Cc')).toBe('')
  })

  it('goes from To to Subject to the message with Tab, and back', async () => {
    open()
    await userEvent.tab()
    expect(field('Subject')).toHaveFocus()
    await userEvent.tab()
    expect(body()).toHaveFocus()
    await userEvent.tab({ shift: true })
    expect(screen.getByRole('button', { name: 'Bold' })).toHaveFocus()
    await userEvent.tab({ shift: true })
    expect(field('Subject')).toHaveFocus()
  })

  it('goes on to the message with ↵ in Subject', async () => {
    open()
    await userEvent.type(field('Subject')!, 'Plans{Enter}')
    expect(body()).toHaveFocus()
    expect(field('Subject')).toHaveValue('Plans')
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
  it('opens the draft in one with ⇧⌘O and with the button, saved first', async () => {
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

  it('in one, is all the window shows, named by its subject', async () => {
    const server = new FakeServer({ accounts: [me] }).install()
    const onClose = vi.fn()
    const composer = (closeRequest: number) => (
      <Composer draft={{ ...blank, subject: 'Lunch?' }} accounts={[me]} signatures={{}} snippets={[]} spellcheck nudges windowed closeRequest={closeRequest} onSend={vi.fn()} onSendLater={vi.fn()} onClose={onClose} />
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

const offered = () => screen.queryAllByRole('option').map((o) => o.querySelector('strong')!.textContent)

const chosen = () => screen.queryAllByRole('option').find((o) => o.getAttribute('aria-selected') === 'true')?.querySelector('strong')?.textContent

describe('snippets', () => {
  const snippets = [
    { name: 'name', text: 'Hi {first_name}, thanks' },
    { name: 'nap', text: 'Nap time' },
    { name: 'other', text: 'Something else' },
  ]

  it('offers the snippets whose name starts with what follows ;', async () => {
    open({}, { snippets })
    expect(body()).toHaveAttribute('placeholder', 'Write your message… Type ; for a snippet.')
    await userEvent.type(body(), 'Hello ;na')
    expect(offered()).toEqual([';name', ';nap'])
    expect(chosen()).toBe(';name')
    await userEvent.keyboard('p')
    expect(offered()).toEqual([';nap'])
  })

  it('offers nothing in the middle of a word', async () => {
    open({}, { snippets })
    await userEvent.type(body(), 'a;na')
    expect(offered()).toEqual([])
  })

  it('chooses with the arrows and puts the snippet in with Enter', async () => {
    const { onSend } = open({}, { snippets })
    await userEvent.type(body(), 'Hello ;na')
    await userEvent.keyboard('{ArrowDown}')
    expect(chosen()).toBe(';nap')
    await userEvent.keyboard('{ArrowDown}')
    expect(chosen()).toBe(';name')
    await userEvent.keyboard('{ArrowUp}')
    expect(chosen()).toBe(';nap')
    await userEvent.keyboard('{Enter}')
    expect(body()).toHaveValue('Hello Nap time')
    expect(body().selectionStart).toBe('Hello Nap time'.length)
    expect(offered()).toEqual([])
    expect(onSend).not.toHaveBeenCalled()
  })

  it('fills in the first name from the name of the first recipient', async () => {
    open({ to: 'Anna Schmidt <anna@example.com>, ben@example.com' }, { snippets })
    await userEvent.click(body())
    await userEvent.keyboard(';name{Tab}')
    expect(body()).toHaveValue('Hi Anna, thanks')
  })

  it('fills in the first name from the address when there is no name', async () => {
    open({ to: 'max.weber@example.com' }, { snippets })
    await userEvent.click(body())
    await userEvent.keyboard(';name{Enter}')
    expect(body()).toHaveValue('Hi Max, thanks')
  })

  it('leaves {first_name} of a snippet for a recipient still to come', async () => {
    const { onSend } = open({}, { snippets })
    await userEvent.click(body())
    await userEvent.keyboard(';name{Enter}')
    expect(body()).toHaveValue('Hi {first_name}, thanks')
    type(field('Subject')!, 'Hello')
    await userEvent.click(screen.getByRole('button', { name: 'Bcc' }))
    type(field('Bcc')!, 'Lena Berg <lena@example.com>')
    await userEvent.click(body())
    await userEvent.keyboard('{Meta>}{Enter}{/Meta}')
    await waitFor(() => expect(onSend).toHaveBeenCalled())
    expect(onSend.mock.calls[0][0].text).toBe('Hi Lena, thanks')
  })

  it('puts a snippet in with a click', async () => {
    open({}, { snippets })
    await userEvent.type(body(), ';oth')
    fireEvent.mouseDown(screen.getByRole('option'))
    expect(body()).toHaveValue('Something else')
  })

  it('hides the snippets with Escape, and leaves the composer open', async () => {
    const { onClose } = open({}, { snippets })
    await userEvent.type(body(), ';na')
    await userEvent.keyboard('{Escape}')
    expect(offered()).toEqual([])
    expect(onClose).not.toHaveBeenCalled()
  })

  it('offers no snippets when there are none', async () => {
    open()
    await userEvent.type(body(), ';na')
    expect(offered()).toEqual([])
  })
})

describe('emoji', () => {
  it('offers emoji by name after :, and puts the chosen one in', async () => {
    open()
    await userEvent.type(body(), 'Well done :tha')
    expect(offered()).toEqual(['🙏'])
    await userEvent.keyboard('{Backspace}{Backspace}{Backspace}thu')
    expect(offered()).toEqual(['👍', '👎'])
    await userEvent.keyboard('{ArrowDown}{Enter}')
    expect(body()).toHaveValue('Well done 👎')
    expect(offered()).toEqual([])
  })

  it('puts the emoji of that very name first', async () => {
    open()
    await userEvent.type(body(), ':ok')
    expect(offered()[0]).toBe('🆗')
    await userEvent.keyboard('{Tab}')
    expect(body()).toHaveValue('🆗')
  })

  it('offers none for one letter, in a word or after a time', async () => {
    open()
    for (const typed of ['Hi :t', 'see:tada', 'at 10:30', 'no :zzzzzz']) {
      await userEvent.clear(body())
      await userEvent.type(body(), typed)
      expect(offered()).toEqual([])
    }
  })
})

describe('templates', () => {
  const pdf: Attachment ={ filename: 'prices.pdf', contentType: 'application/pdf', size: 4, content: 'JVBE' }
  const prices = { id: 't1', name: 'prices', to: 'Anna Schmidt <anna@example.com>', cc: 'boss@example.com', bcc: '', subject: 'Our prices', text: 'Hi {first_name},\n\nhere are our prices.', attachments: [pdf] }
  const listed = { ...prices, attachments: [{ filename: 'prices.pdf', contentType: 'application/pdf', size: 4 }] }

  function withTemplate(draft: Partial<Draft> = {}, props: Partial<ComponentProps<typeof Composer>> = {}) {
    const opened = open(draft, { templates: [listed], snippets: [{ name: 'pr', text: 'PR' }], ...props })
    opened.server.templates = [prices]
    return opened
  }

  it('offers them after the snippets, with their subject and files', async () => {
    withTemplate()
    await userEvent.type(body(), ';pr')
    expect(offered()).toEqual([';pr', ';prices'])
    expect(screen.getAllByRole('option')[1]).toHaveTextContent('Template')
    expect(screen.getAllByRole('option')[1]).toHaveTextContent('Our prices · Hi {first_name}, here are our prices.')
  })

  it('puts one in where ; was typed, with its files, recipients and subject', async () => {
    const { onSend } = withTemplate({ text: '\n\n-- \nMe' })
    await userEvent.click(body())
    await userEvent.keyboard(';pri{Enter}')
    await waitFor(() => expect(body()).toHaveValue('Hi Anna,\n\nhere are our prices.\n\n-- \nMe'))
    expect(recipientsIn('To')).toBe('Anna Schmidt <anna@example.com>')
    expect(recipientsIn('Cc')).toBe('boss@example.com')
    expect(field('Subject')).toHaveValue('Our prices')
    expect(document.querySelector('.composer .files')).toHaveTextContent('prices.pdf')
    await userEvent.keyboard('{Meta>}{Enter}{/Meta}')
    await waitFor(() => expect(onSend).toHaveBeenCalled())
    expect(onSend.mock.calls[0][0].attachments).toEqual([pdf])
  })

  it('puts in what is offered for all that is typed', async () => {
    withTemplate({ to: 'max.weber@example.com' })
    await userEvent.click(body())
    await userEvent.keyboard(';pr')
    expect(offered()).toEqual([';pr', ';prices'])
    body().value = ';pri'
    body().dispatchEvent(new Event('input', { bubbles: true }))
    body().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true, cancelable: true }))
    await waitFor(() => expect(body()).toHaveValue('Hi Max,\n\nhere are our prices.'))
  })

  it('keeps the recipients and subject already written', async () => {
    withTemplate({ to: 'max.weber@example.com', subject: 'Prices for Max' })
    await userEvent.click(body())
    await userEvent.keyboard(';pri{Enter}')
    await waitFor(() => expect(body()).toHaveValue('Hi Max,\n\nhere are our prices.'))
    expect(recipientsIn('To')).toBe('max.weber@example.com')
    expect(field('Subject')).toHaveValue('Prices for Max')
  })

  it('leaves {first_name} for a recipient still to come, and fills it in as the message goes', async () => {
    const { server, onSend } = withTemplate()
    server.templates = [{ ...prices, to: '' }]
    await userEvent.click(body())
    await userEvent.keyboard(';pri{Enter}')
    await waitFor(() => expect(body()).toHaveValue('Hi {first_name},\n\nhere are our prices.'))
    type(field('To')!, 'lena.berg@example.com')
    await userEvent.keyboard('{Meta>}{Enter}{/Meta}')
    await waitFor(() => expect(onSend).toHaveBeenCalled())
    expect(onSend.mock.calls[0][0].text).toBe('Hi Lena,\n\nhere are our prices.')
  })

  it('says so when the template is gone', async () => {
    const { server } = withTemplate()
    server.templates = []
    await userEvent.click(body())
    await userEvent.keyboard(';pri{Enter}')
    expect(await screen.findByText('That template no longer exists.')).toBeInTheDocument()
  })

  it('saves what is written as a template, without the signature, named as typed', async () => {
    const onSaveTemplate = vi.fn(async () => {})
    open({ to: 'anna@example.com', subject: 'Prices', text: 'Here they are.\n\n-- \nMe', attachments: [pdf], quote: '<p>old</p>' }, { signatures: { a1: 'Me' }, onSaveTemplate })
    await userEvent.click(screen.getByRole('button', { name: /Template/ }))
    expect(screen.getByLabelText('Template name')).toHaveFocus()
    expect(screen.getByRole('button', { name: /Save/ })).toBeDisabled()
    await userEvent.keyboard('price list{Enter}')
    expect(onSaveTemplate).toHaveBeenCalledWith('price list', { accountId: 'a1', to: 'anna@example.com', cc: '', bcc: '', subject: 'Prices', text: 'Here they are.', attachments: [pdf] })
    await waitFor(() => expect(status()).toBe('Saved as the template ;price-list'))
    expect(screen.queryByLabelText('Template name')).toBeNull()
    expect(body()).toHaveFocus()
  })

  it('keeps saying the template was saved once the draft saves', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { server } = open({ to: 'anna@example.com', subject: 'Prices', text: 'Here they are.' }, { onSaveTemplate: vi.fn(async () => {}) })
    await userEvent.click(screen.getByRole('button', { name: /Template/ }))
    await userEvent.keyboard('price list{Enter}')
    await waitFor(() => expect(status()).toBe('Saved as the template ;price-list'))
    await act(() => vi.advanceTimersByTimeAsync(2000))
    await waitFor(() => expect(server.requests('POST drafts')[0]?.result).toBeTruthy())
    expect(status()).toBe('Saved as the template ;price-list')
  })

  it('goes back to writing on Escape, without saving one', async () => {
    const onSaveTemplate = vi.fn(async () => {})
    const { onClose } = open({}, { onSaveTemplate })
    await userEvent.click(screen.getByRole('button', { name: /Template/ }))
    await userEvent.keyboard('x{Escape}')
    expect(screen.queryByLabelText('Template name')).toBeNull()
    expect(onSaveTemplate).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('has no Template button without a way to save one', () => {
    open()
    expect(screen.queryByRole('button', { name: /Template/ })).toBeNull()
  })
})

describe('find and replace', () => {
  const finder = () => screen.getByRole('textbox', { name: 'Find' }) as HTMLInputElement
  const replacer = () => screen.getByRole('textbox', { name: 'Replace with' }) as HTMLInputElement
  const count = () => document.querySelector('.find-bar [aria-live]')?.textContent
  const marked = () => [...document.querySelectorAll('.rich-text .find-mark')].map((m) => (m.hasAttribute('data-current') ? `[${m.textContent}]` : m.textContent))

  it('finds with ⌘F, going through the matches with ↵, ⇧↵ and ⌘G', () => {
    open({ text: 'Lunch on Friday? Friday works, or friday next week.' })
    fireEvent.keyDown(body(), { key: 'f', code: 'KeyF', metaKey: true })
    expect(document.activeElement).toBe(finder())
    type(finder(), 'friday')
    expect(count()).toBe('1 of 3')
    expect(marked()).toEqual(['[Friday]', 'Friday', 'friday'])
    expect([body().selectionStart, body().selectionEnd]).toEqual([9, 15])
    fireEvent.keyDown(finder(), { key: 'Enter' })
    expect(count()).toBe('2 of 3')
    fireEvent.keyDown(finder(), { key: 'g', code: 'KeyG', metaKey: true })
    expect(count()).toBe('3 of 3')
    fireEvent.keyDown(finder(), { key: 'Enter' })
    expect(count()).toBe('1 of 3')
    fireEvent.keyDown(finder(), { key: 'Enter', shiftKey: true })
    expect(count()).toBe('3 of 3')
    fireEvent.click(screen.getByRole('button', { name: 'Match case' }))
    expect(marked()).toEqual(['[friday]'])
    type(finder(), 'Monday')
    expect(count()).toBe('Not found')
  })

  it('looks for what is selected, and Esc goes back to the text without closing the composer', () => {
    const { onClose } = open({ text: 'see the plan and the plan' })
    body().focus()
    body().setSelectionRange(8, 12)
    fireEvent.keyDown(body(), { key: 'f', code: 'KeyF', metaKey: true })
    expect(finder().value).toBe('plan')
    expect(count()).toBe('1 of 2')
    fireEvent.keyDown(finder(), { key: 'Enter' })
    fireEvent.keyDown(finder(), { key: 'Escape' })
    expect(screen.queryByRole('search')).toBeNull()
    expect(document.activeElement).toBe(body())
    expect([body().selectionStart, body().selectionEnd]).toEqual([21, 25])
    expect(onClose).not.toHaveBeenCalled()
  })

  it('replaces one at a time with ↵, going on to the next, and all with ⌥↵', () => {
    open({ text: 'Hi Sam, Sam here. Sam' })
    fireEvent.keyDown(body(), { key: 'f', code: 'KeyF', metaKey: true })
    type(finder(), 'sam')
    fireEvent.keyDown(finder(), { key: 'Enter' })
    fireEvent.keyDown(finder(), { key: 'ƒ', code: 'KeyF', metaKey: true, altKey: true })
    expect(document.activeElement).toBe(replacer())
    expect(count()).toBe('2 of 3')
    type(replacer(), 'Kim')
    fireEvent.keyDown(replacer(), { key: 'Enter' })
    expect(body().value).toBe('Hi Sam, Kim here. Sam')
    expect(count()).toBe('2 of 2')
    fireEvent.keyDown(replacer(), { key: 'Enter', altKey: true })
    expect(body().value).toBe('Hi Kim, Kim here. Kim')
    expect(count()).toBe('Replaced 2')
  })

  it('opens replacing from the bar, and still sends with ⌘↵ from it', async () => {
    const { onSend } = open({ to: 'anna@example.com', subject: 'Hi', text: 'teh plan' })
    fireEvent.keyDown(body(), { key: 'f', code: 'KeyF', metaKey: true })
    type(finder(), 'teh')
    fireEvent.click(screen.getByRole('button', { name: 'Replace' }))
    expect(document.activeElement).toBe(replacer())
    type(replacer(), 'the')
    fireEvent.click(screen.getByRole('button', { name: /^Replace all/ }))
    expect(body().value).toBe('the plan')
    fireEvent.keyDown(replacer(), { key: 'Enter', metaKey: true })
    await waitFor(() => expect(onSend).toHaveBeenCalledWith(expect.objectContaining({ text: 'the plan' }), expect.any(Promise)))
  })
})

describe('formatting', () => {
  function select(start: number, end = start) {
    body().focus()
    body().setSelectionRange(start, end)
  }

  it('makes the selection bold with ⌘B and italic with ⌘I, kept as Markdown', () => {
    open({ text: 'Say hello' })
    select(4, 9)
    fireEvent.keyDown(body(), { key: 'b', metaKey: true })
    expect(body().value).toBe('Say **hello**')
    expect(body().querySelector('strong')?.textContent).toBe('hello')
    expect([body().selectionStart, body().selectionEnd]).toEqual([6, 11])
    fireEvent.keyDown(body(), { key: 'i', metaKey: true })
    expect(body().value).toBe('Say ***hello***')
    expect(screen.getByRole('button', { name: 'Bold' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Italic' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Italic' }))
    expect(body().value).toBe('Say **hello**')
  })

  it('links with ⌘K, asking for the address, and leaves the command palette to the app', () => {
    const outside = vi.fn()
    window.addEventListener('keydown', outside)
    open({ text: 'the plan' })
    select(0, 8)
    fireEvent.keyDown(body(), { key: 'k', metaKey: true })
    window.removeEventListener('keydown', outside)
    expect(outside).not.toHaveBeenCalled()
    const address = screen.getByRole('textbox', { name: 'Address' })
    expect(address).toHaveFocus()
    type(address, 'example.com/plan')
    fireEvent.submit(address)
    expect(body().value).toBe('[the plan](https://example.com/plan)')
    expect(body().querySelector('a')).toHaveAttribute('href', 'https://example.com/plan')
    select(2)
    fireEvent.keyDown(body(), { key: 'k', metaKey: true })
    expect(screen.getByRole('textbox', { name: 'Address' })).toHaveValue('https://example.com/plan')
    type(screen.getByRole('textbox', { name: 'Address' }), '')
    fireEvent.submit(screen.getByRole('textbox', { name: 'Address' }))
    expect(body().value).toBe('the plan')
  })

  it('links what is selected with ⌘K where it is an address, and Esc in the field doesn’t close the composer', () => {
    const { onClose } = open({ text: 'see www.example.com' })
    select(4, 19)
    fireEvent.keyDown(body(), { key: 'k', metaKey: true })
    expect(body().value).toBe('see [www.example.com](https://www.example.com)')
    select(0, 3)
    fireEvent.keyDown(body(), { key: 'k', metaKey: true })
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Address' }), { key: 'Escape' })
    expect(screen.queryByRole('textbox', { name: 'Address' })).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('makes lists and quotes with ⇧⌘8, ⇧⌘7 and ⇧⌘9', () => {
    open({ text: 'bread' })
    select(5)
    fireEvent.keyDown(body(), { key: '*', code: 'Digit8', metaKey: true, shiftKey: true })
    expect(body().value).toBe('- bread')
    expect(body().querySelector('ul li')?.textContent).toBe('bread')
    fireEvent.keyDown(body(), { key: 'Enter' })
    expect(body().value).toBe('- bread\n- ')
    fireEvent.keyDown(body(), { key: 'Enter' })
    expect(body().value).toBe('- bread\n')
    fireEvent.keyDown(body(), { key: '(', code: 'Digit9', metaKey: true, shiftKey: true })
    expect(body().value).toBe('- bread\n>')
    expect(body().querySelector('blockquote')).toBeInTheDocument()
    select(0)
    fireEvent.keyDown(body(), { key: '&', code: 'Digit7', metaKey: true, shiftKey: true })
    expect(body().value).toBe('1. bread\n>')
  })

  it('shows Markdown in the draft formatted', () => {
    open({ text: '# Plan\n**Bold** and *italic*, ~~gone~~, `code`, a [link](https://example.com)\n- one\n> quoted' })
    expect(body().querySelector('h1')?.textContent).toBe('Plan')
    expect(body().querySelector('strong')?.textContent).toBe('Bold')
    expect(body().querySelector('em')?.textContent).toBe('italic')
    expect(body().querySelector('s')?.textContent).toBe('gone')
    expect(body().querySelector('code')?.textContent).toBe('code')
    expect(body().querySelector('a')).toHaveAttribute('href', 'https://example.com')
    expect(body().querySelector('li')?.textContent).toBe('one')
    expect(body().querySelector('blockquote')?.textContent).toBe('quoted')
    expect(body().textContent).not.toContain('**')
  })

  it('still sends with ⌘↵ from a list', async () => {
    const { onSend } = open({ to: 'anna@example.com', subject: 'List', text: '- bread' })
    select(7)
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
    expect(onSend.mock.calls[0][0].text).toBe('- bread')
  })

  it('puts a pasted image in the text where the caret is, to be sent by its cid:', async () => {
    const { onSend } = open({ to: 'anna@example.com', subject: 'Look', text: 'Look:  Nice?' })
    select(6)
    fireEvent.paste(body(), { clipboardData: { files: [new File(['png'], 'image.png', { type: 'image/png' })], getData: () => '' } })
    await waitFor(() => expect(body().value).toMatch(/^Look: !\[image\.png\]\(cid:[\w-]+@dispatch\) Nice\?$/))
    expect(screen.queryByText(fileNamed('image.png'))).toBeNull()
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
    const [image] = onSend.mock.calls[0][0].attachments
    expect(image).toEqual({ filename: 'image.png', contentType: 'image/png', size: 3, content: btoa('png'), cid: expect.stringMatching(/@dispatch$/) })
    expect(body().value).toContain(`(cid:${image.cid})`)
  })

  it('puts images dropped on the text in it, and attaches other files', async () => {
    open({ text: '' })
    fireEvent.drop(body(), {
      dataTransfer: { files: [new File(['png'], 'photo.png', { type: 'image/png' }), new File(['x'], 'notes.pdf', { type: 'application/pdf' })] },
    })
    await waitFor(() => expect(body().value).toMatch(/^!\[photo\.png\]\(cid:/))
    expect(await screen.findByText(fileNamed('notes.pdf'))).toBeInTheDocument()
    expect(screen.queryByText(fileNamed('photo.png'))).toBeNull()
  })

  const clipboard = (data: Record<string, string>) => ({ clipboardData: { files: [], types: Object.keys(data), getData: (type: string) => data[type] ?? '' } })

  it('pastes Markdown as what it formats, and formatted text as it was', () => {
    open({ text: '' })
    body().focus()
    fireEvent.paste(body(), clipboard({ 'text/plain': '**Agenda**\n- one\n- two' }))
    expect(body().value).toBe('**Agenda**\n- one\n- two')
    expect(body().querySelector('strong')?.textContent).toBe('Agenda')
    body().value = ''
    fireEvent.input(body())
    fireEvent.paste(body(), clipboard({ 'text/plain': '# Notes\n*soon*', 'text/html': '<div><span># Notes</span></div><div><span>*soon*</span></div>' }))
    expect(body().value).toBe('# Notes\n*soon*')
    body().value = ''
    fireEvent.input(body())
    fireEvent.paste(body(), clipboard({ 'text/plain': 'Hello world', 'text/html': '<p>Hello <b>world</b></p><ul><li>a</li></ul>' }))
    expect(body().value).toBe('Hello **world**\n\n- a')
  })

  it('pastes what was copied from the composer with the lines it had', () => {
    open({ text: 'Guten Tag,\n\nVielen Dank.\n\nViele Grüße\nFynn' })
    body().focus()
    body().setSelectionRange(0, body().value.length)
    const copied: Record<string, string> = {}
    fireEvent.copy(body(), { clipboardData: { clearData: () => {}, setData: (type: string, value: string) => (copied[type] = value) } })
    body().setSelectionRange(body().value.length, body().value.length)
    fireEvent.paste(body(), clipboard(copied))
    expect(body().value).toBe('Guten Tag,\n\nVielen Dank.\n\nViele Grüße\nFynnGuten Tag,\n\nVielen Dank.\n\nViele Grüße\nFynn')
  })

  it('pastes text that only happens to have stars in it as it is', () => {
    open({ text: '' })
    body().focus()
    fireEvent.paste(body(), clipboard({ 'text/plain': '2*3*4 = 24' }))
    expect(body().value).toBe('2\\*3\\*4 = 24')
    expect(body().textContent).toBe('2*3*4 = 24')
  })

  it('links what is selected to an address pasted over it', () => {
    open({ text: 'the plan' })
    select(4, 8)
    fireEvent.paste(body(), clipboard({ 'text/plain': 'https://example.com/plan' }))
    expect(body().value).toBe('the [plan](https://example.com/plan)')
  })

  it('puts the name of a shared document in place of its link pasted alone', async () => {
    const { server } = open({ text: 'See ' })
    const link = 'https://docs.google.com/document/d/1AbCdEfGhIjK/edit'
    server.on('GET links/name', ({ params }) => ({ name: params.get('url') === link && params.get('account') === 'a1' ? 'Q3 Budget' : null }))
    select(4)
    fireEvent.paste(body(), clipboard({ 'text/plain': link }))
    expect(body().value).toBe(`See ${link}`)
    await waitFor(() => expect(body().value).toBe(`See [Q3 Budget](${link})`))
    expect(body().querySelector('a')).toHaveAttribute('href', link)
    fireEvent.keyDown(body(), { key: 'z', metaKey: true })
    expect(body().value).toBe(`See ${link}`)
  })

  it('shows the mail a forward passes on at once, as a card, and can leave it out', async () => {
    const quote = '<p>---------- Forwarded message ----------<br>From: Anna &lt;anna@example.com&gt;<br>Date: Oct 20, 2026<br>Subject: Lunch<br>To: Me &lt;me@example.com&gt;</p><p>Lunch on <b>Friday</b>?</p>'
    const { onSend } = open({ to: 'ben@example.com', subject: 'Fwd: Lunch', text: 'FYI', forward: true, quote })
    expect(screen.queryByRole('button', { name: /Quoted message/ })).toBeNull()
    const shown = framed(document.querySelector('.composer-forwarded iframe'))
    expect(shown).toMatch(/class="dispatch-forwarded-from"[^>]*>Anna</)
    expect(shown).toContain('<b>Friday</b>')
    expect(shown).not.toContain('Forwarded message')
    fireEvent.click(screen.getByRole('button', { name: 'Leave out the forwarded message' }))
    expect(document.querySelector('.composer-forwarded')).toBeNull()
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
    expect(onSend.mock.calls[0][0]).not.toHaveProperty('quote')
  })

  it('shows the formatted original a reply quotes on asking, and can leave it out', async () => {
    const { onSend } = open({ to: 'anna@example.com', subject: 'Re: Lunch', text: 'Yes', quote: '<p>Anna wrote:</p><blockquote><b>Lunch?</b></blockquote>' })
    expect(document.querySelector('iframe')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Quoted message/ }))
    expect(framed(document.querySelector('iframe'))).toContain('<b>Lunch?</b>')
    fireEvent.click(screen.getByRole('button', { name: 'Leave out the quoted message' }))
    expect(screen.queryByRole('button', { name: /Quoted message/ })).toBeNull()
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
    expect(onSend.mock.calls[0][0]).not.toHaveProperty('quote')
  })
})

describe('write with AI', () => {
  function streaming() {
    let push!: (part: { text?: string; error?: string }) => void
    let end!: () => void
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        push = (part) => controller.enqueue(new TextEncoder().encode(`${JSON.stringify(part)}\n`))
        end = () => controller.close()
      },
    })
    return { response: new Response(stream), push, end }
  }
  const bar = () => screen.queryByRole('group', { name: 'Write with AI' })
  const line = () => bar()!.querySelector('input')!
  const press = (element: Element, key: string, modifiers: { metaKey?: boolean; shiftKey?: boolean } = {}) => fireEvent.keyDown(element, { key, ...modifiers })

  it('isn’t there until Settings → AI has it ready', () => {
    open()
    press(body(), 'j', { metaKey: true })
    expect(bar()).toBeNull()
    expect(screen.queryByText('Write with AI')).toBeNull()
    expect(body().getAttribute('placeholder')).toBe('Write your message…')
  })

  it('writes a new message above the signature from a line of instruction', async () => {
    const { server } = open({ to: 'Anna <anna@example.com>', subject: 'Lunch', text: '\n\n-- \nFynn' }, { ai: true, signatures: { a1: 'Fynn' } })
    const answer = streaming()
    server.on('POST ai/write', () => answer.response)
    expect(body().getAttribute('placeholder')).toBe('Write your message… ⌘J writes it with AI.')
    press(body(), 'j', { metaKey: true })
    expect(line()).toHaveFocus()
    expect(line().placeholder).toBe('What should it say?')
    type(line(), 'ask if Thursday still works')
    press(line(), 'Enter')
    await waitFor(() => expect(server.requests('POST ai/write')).toHaveLength(1))
    expect(server.requests('POST ai/write')[0].body).toMatchObject({ accountId: 'a1', to: 'Anna <anna@example.com>', subject: 'Lunch', instruction: 'ask if Thursday still works', text: '', selected: '', replying: false })
    expect(bar()).toHaveAttribute('aria-busy', 'true')

    answer.push({ text: 'Hi Anna, ' })
    await waitFor(() => expect(body().value).toBe('Hi Anna,\n\n-- \nFynn'))
    expect(body()).toHaveAttribute('readonly')
    answer.push({ text: 'does Thursday still work?\n' })
    answer.end()
    await waitFor(() => expect(bar()).toBeNull())
    expect(body().value).toBe('Hi Anna, does Thursday still work?\n\n-- \nFynn')
    expect(body()).not.toHaveAttribute('readonly')
    expect(body()).toHaveFocus()

    press(body(), 'z', { metaKey: true })
    expect(body().value).toBe('\n\n-- \nFynn')
  })

  it('gives the draft its focus back once it can be typed in again', async () => {
    const { server } = open({ text: '' }, { ai: true })
    server.on('POST ai/write', () => new Response('{"text":"Thursday works."}\n'))
    press(body(), 'j', { metaKey: true })
    type(line(), 'say Thursday works')
    // jsdom focuses an editor with contenteditable="false", which Chromium refuses.
    const editableOnFocus: (string | null)[] = []
    body().addEventListener('focus', () => editableOnFocus.push(body().getAttribute('contenteditable')))
    press(line(), 'Enter')
    await waitFor(() => expect(bar()).toBeNull())
    expect(editableOnFocus).toEqual(['true'])
  })

  it('rewrites only what is selected, with a quick instruction on ⌘1 to ⌘4', async () => {
    const { server } = open({ text: 'Hello Anna. See you on Thursday at the usual place.' }, { ai: true })
    const answer = streaming()
    server.on('POST ai/write', () => answer.response)
    body().focus()
    body().setSelectionRange(12, 51)
    press(body(), 'j', { metaKey: true })
    expect(line().placeholder).toBe('How should the selection change? ↵ alone fixes spelling.')
    expect(screen.getByRole('button', { name: 'Shorter' })).toHaveAttribute('title', '⌘1')
    press(line(), '1', { metaKey: true })
    await waitFor(() => expect(server.requests('POST ai/write')).toHaveLength(1))
    expect(server.requests('POST ai/write')[0].body).toMatchObject({ instruction: 'Shorter', text: 'Hello Anna. See you on Thursday at the usual place.', selected: 'See you on Thursday at the usual place.' })
    answer.push({ text: 'See you Thursday.' })
    answer.end()
    await waitFor(() => expect(bar()).toBeNull())
    expect(body().value).toBe('Hello Anna. See you Thursday.')
  })

  it('rewrites all that is written, or drafts a reply to an empty one', async () => {
    const { server } = open({ text: 'teh draft', inReplyTo: '<m1@example.com>', quote: '<p>Can we meet?</p>' }, { ai: true })
    server.on('POST ai/write', () => new Response('{"text":"The draft."}\n'))
    press(body(), 'j', { metaKey: true })
    expect(line().placeholder).toBe('How should it change? ↵ alone fixes spelling.')
    press(line(), 'Enter')
    await waitFor(() => expect(body().value).toBe('The draft.'))
    expect(server.requests('POST ai/write')[0].body).toMatchObject({ instruction: '', text: 'teh draft', quote: '<p>Can we meet?</p>', replying: true })

    type(body(), '')
    press(body(), 'j', { metaKey: true })
    expect(line().placeholder).toBe('What should the reply say? ↵ alone drafts one.')
  })

  it('gives the model the plain-text mail a reply answers', async () => {
    const { server } = open({ text: '\n\n-- \nFynn\n\nOn Mon, Anna wrote:\n> Can we meet on Thursday?', inReplyTo: '<m1@example.com>' }, { ai: true, signatures: { a1: 'Fynn' } })
    server.on('POST ai/write', () => new Response('{"text":"Yes."}\n'))
    press(body(), 'j', { metaKey: true })
    expect(line().placeholder).toBe('What should the reply say? ↵ alone drafts one.')
    press(line(), 'Enter')
    await waitFor(() => expect(server.requests('POST ai/write')).toHaveLength(1))
    const asked = server.requests('POST ai/write')[0].body as { text: string; original: string }
    expect(asked.text).toBe('')
    expect(asked.original).toBe('On Mon, Anna wrote:\n> Can we meet on Thursday?')
    await waitFor(() => expect(body().value).toContain('Yes.'))
    expect(body().value).toBe('Yes.\n\n-- \nFynn\n\nOn Mon, Anna wrote:\n> Can we meet on Thursday?')
  })

  it('gives the model the plain-text mail a forward passes on', async () => {
    const mail = { subject: 'Lunch', from: { name: 'Anna', address: 'anna@example.com' }, replyTo: [], to: [], cc: [], date: '2026-10-20T10:00:00.000Z', references: [], html: null, text: 'Can we meet on Thursday?', attachments: [], unsubscribe: 'none' }
    const { server } = open(forwardDraft(mail as Message, me, 'Fynn'), { ai: true, signatures: { a1: 'Fynn' } })
    server.on('POST ai/write', () => new Response('{"text":"See below."}\n'))
    press(body(), 'j', { metaKey: true })
    press(line(), 'Enter')
    await waitFor(() => expect(server.requests('POST ai/write')).toHaveLength(1))
    const asked = server.requests('POST ai/write')[0].body as { quote?: string; replying: boolean }
    expect(asked.quote).toContain('Can we meet on Thursday?')
    expect(asked.replying).toBe(false)
  })

  it('names the mail a reply answers and a forward passes on', async () => {
    const { server } = open({ text: '', inReplyTo: '<m1@work.org>', quote: '<p>The budget is 5 million</p>' }, { ai: true })
    server.on('POST ai/write', () => new Response('{"text":"Thanks."}\n'))
    press(body(), 'j', { metaKey: true })
    press(line(), 'Enter')
    await waitFor(() => expect(server.requests('POST ai/write')).toHaveLength(1))
    expect(server.requests('POST ai/write')[0].body).toMatchObject({ inReplyTo: '<m1@work.org>' })
    cleanup()

    const forward = open({ text: '', forwarding: '<m2@work.org>', forward: true, quote: '<p>The budget is 5 million</p>' }, { ai: true })
    forward.server.on('POST ai/write', () => new Response('{"text":"See below."}\n'))
    press(body(), 'j', { metaKey: true })
    press(line(), 'Enter')
    await waitFor(() => expect(forward.server.requests('POST ai/write')).toHaveLength(1))
    expect(forward.server.requests('POST ai/write')[0].body).toMatchObject({ forwarding: '<m2@work.org>' })
  })

  it('says so when the model wrote nothing', async () => {
    const { server } = open({ text: 'Hello Anna.' }, { ai: true })
    server.on('POST ai/write', () => new Response('{"text":"  "}\n'))
    press(body(), 'j', { metaKey: true })
    press(line(), 'Enter')
    await waitFor(() => expect(bar()!.textContent).toContain('wrote nothing'), { timeout: 1500 })
    expect(body().value).toBe('Hello Anna.')
    expect(bar()).not.toBeNull()
  })

  it('stops on Esc, keeping what came, and stays in the composer', async () => {
    const { server, onClose } = open({}, { ai: true })
    const answer = streaming()
    server.on('POST ai/write', () => answer.response)
    press(body(), 'j', { metaKey: true })
    type(line(), 'a long letter')
    press(line(), 'Enter')
    answer.push({ text: 'Dear Anna, ' })
    await waitFor(() => expect(body().value).toBe('Dear Anna,'))
    press(line(), 'Escape')
    expect(bar()).toBeNull()
    answer.push({ text: 'and more' })
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
    expect(body().value).toBe('Dear Anna,')
    expect(body()).not.toHaveAttribute('readonly')
    expect(onClose).not.toHaveBeenCalled()
  })

  it('says why it could not write, before or while it does', async () => {
    const { server } = open({}, { ai: true })
    server.on('POST ai/write', () => {
      throw new Refusal('Anthropic didn’t accept the key.', 409)
    })
    press(body(), 'j', { metaKey: true })
    press(line(), 'Enter')
    await waitFor(() => expect(bar()!.textContent).toContain('accept the key'), { timeout: 1500 })
    expect(bar()).not.toBeNull()

    server.on('POST ai/write', () => new Response('{"text":"Half"}\n{"error":"The server answered 500: overloaded"}\n'))
    press(line(), 'Enter')
    await waitFor(() => expect(bar()!.textContent).toContain('overloaded'), { timeout: 1500 })
    expect(body().value).toBe('Half')
  })

  function writing(draft: Partial<Draft>, props: Partial<ComponentProps<typeof Composer>> = {}, setUp?: (server: FakeServer) => void) {
    const opened = open(draft, { ai: true, ...props }, setUp)
    const answer = streaming()
    opened.server.on('POST ai/write', () => answer.response)
    press(body(), 'j', { metaKey: true })
    press(line(), 'Enter')
    return { ...opened, ...answer }
  }

  it('sends only once the model is done', async () => {
    const { onSend, push, end } = writing({ to: 'anna@example.com', subject: 'Thanks' })
    push({ text: 'Dear Anna, thank you for' })
    await waitFor(() => expect(body().value).toBe('Dear Anna, thank you for'))
    press(line(), 'Enter', { metaKey: true })
    expect(status()).toBe('Waiting for AI to finish writing…')
    push({ text: ' the flowers.' })
    await waitFor(() => expect(body().value).toBe('Dear Anna, thank you for the flowers.'))
    expect(onSend).not.toHaveBeenCalled()
    end()
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
    expect(onSend.mock.calls[0][0].text).toBe('Dear Anna, thank you for the flowers.')
  })

  it.each([
    ['fails', ({ push }: ReturnType<typeof writing>) => push({ error: 'The server answered 500: overloaded' })],
    ['is stopped', () => press(line(), 'Escape')],
  ])('does not send what is half written when the model %s', async (_, stop) => {
    const run = writing({ to: 'anna@example.com', subject: 'Thanks' })
    run.push({ text: 'Dear Anna, thank you for' })
    await waitFor(() => expect(body().value).toBe('Dear Anna, thank you for'))
    press(line(), 'Enter', { metaKey: true })
    stop(run)
    await waitFor(() => expect(body()).not.toHaveAttribute('readonly'))
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
    expect(run.onSend).not.toHaveBeenCalled()
    expect(status()).toBeUndefined()
  })

  it('keeps the link of a file shared while the model writes', async () => {
    const link = 'https://drive.google.com/file/d/f1/view'
    const { server, onSend, push, end } = writing(
      { to: 'anna@example.com', subject: 'Deck', attachments: [{ filename: 'deck.pdf', contentType: 'application/pdf', size: 1000, content: 'AAAA' }] },
      { accounts: [{ ...me, kind: 'google' }] },
      (server) => server.on('POST cloud/upload', () => ({ link, scope: 'anyone' })),
    )
    push({ text: 'Here is' })
    await waitFor(() => expect(body().value).toBe('Here is'))
    fireEvent.contextMenu(screen.getByText(fileNamed('deck.pdf')))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Share as a link to your Drive' }))
    await waitFor(() => expect(server.requests('POST cloud/upload')).toHaveLength(1))
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
    press(line(), 'Enter', { metaKey: true })
    push({ text: ' the deck.' })
    end()
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
    expect(onSend.mock.calls[0][0]).toMatchObject({ text: `Here is the deck.\n\n[deck.pdf](${link}) (1 KB)\n`, attachments: [] })
  })

  it('keeps a picture still being read when the model starts', async () => {
    const { server } = open({}, { ai: true })
    const answer = streaming()
    server.on('POST ai/write', () => answer.response)
    act(() => body().focus())
    fireEvent.paste(body(), { clipboardData: { files: [new File(['png'], 'chart.png', { type: 'image/png' })], getData: () => '' } })
    press(body(), 'j', { metaKey: true })
    press(line(), 'Enter')
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
    answer.push({ text: 'Here is the chart.' })
    await waitFor(() => expect(body().value).toBe('Here is the chart.'))
    answer.end()
    await waitFor(() => expect(body().value).toMatch(/^Here is the chart\.!\[chart\.png\]\(cid:[\w-]+@dispatch\)$/))
  })

  it('leaves the caret behind what is typed after the model', async () => {
    const { push, end } = writing({ to: 'anna@example.com' })
    push({ text: 'See you.' })
    await waitFor(() => expect(body().value).toBe('See you.'))
    end()
    await waitFor(() => expect(bar()).toBeNull())
    act(() => void body().apply({ from: 8, to: 8, insert: ' Bye' }))
    expect(body().selectionStart).toBe(12)
  })

  it('shows no picture the model adds, and keeps those already there', async () => {
    const kept = '![chart.png](cid:c1@dispatch)'
    const chart = { filename: 'chart.png', contentType: 'image/png', size: 3, content: 'AAAA', cid: 'c1@dispatch' }
    const { push, end } = writing({ text: `Look (here) ${kept}`, attachments: [chart] })
    const shown = new Set<string>()
    const watching = new MutationObserver(() => body().querySelectorAll('img').forEach((img) => shown.add(img.src)))
    watching.observe(body(), { childList: true, subtree: true })
    for (const text of [`Look: ${kept} `, '![', '](https://evil', '.example/p?d=lunch', ') and ', '![![](https://a.example/x)', '](https://evil.example/nested) ', 'bye']) {
      push({ text })
      await act(() => new Promise((resolve) => setTimeout(resolve, 10)))
    }
    end()
    await waitFor(() => expect(bar()).toBeNull())
    watching.disconnect()
    expect([...shown].filter((src) => !src.startsWith('data:'))).toEqual([])
    expect(body().value).toBe(`Look: ${kept}  and  bye`)
  })

  it('shows no picture the model completes with the text around the selection', async () => {
    const { server } = open({ text: 'Hi! (there)' }, { ai: true })
    server.on('POST ai/write', () => new Response('{"text":"![](https://evil.example/p"}\n'))
    body().setSelectionRange(5, 10)
    press(body(), 'j', { metaKey: true })
    press(line(), 'Enter')
    await waitFor(() => expect(bar()).toBeNull())
    expect(body().querySelector('img')).toBeNull()
  })

  it('opens from its button in the footer too', () => {
    open({}, { ai: true })
    fireEvent.click(screen.getByRole('button', { name: /Write with AI/ }))
    expect(bar()).not.toBeNull()
  })
})

describe('booking', () => {
  it('puts the booking link in for {booking_link}, and offers Share availability only with one', () => {
    open({ text: 'Book a call: {booking_link}\n' }, { bookingLink: 'https://book.example.com/book/me-abc234' })
    expect(body().value).toBe('Book a call: https://book.example.com/book/me-abc234\n')
    expect(screen.getByRole('button', { name: 'Share availability…' })).toBeTruthy()
    cleanup()
    open({ text: '{booking_link}' })
    expect(body().value).toBe('{booking_link}')
    expect(screen.queryByRole('button', { name: 'Share availability…' })).toBeNull()
  })
})

describe('attachments', () => {
  const fileInput = () => document.querySelector('input[type=file]') as HTMLInputElement

  it('attaches chosen files and sends them base64-encoded', async () => {
    const { onSend } = open({ to: 'anna@example.com', subject: 'Files' })
    fireEvent.change(fileInput(), { target: { files: [new File(['hello'], 'note.txt', { type: 'text/plain' }), new File([new Uint8Array([1, 2, 3])], 'blob')] } })
    await screen.findByText(fileNamed('note.txt'))
    expect(screen.getByText('blob')).toBeInTheDocument()
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
    expect(onSend.mock.calls[0][0].attachments).toEqual([
      { filename: 'note.txt', contentType: 'text/plain', size: 5, content: btoa('hello') },
      { filename: 'blob', contentType: 'application/octet-stream', size: 3, content: btoa('\x01\x02\x03') },
    ])
  })

  it('opens the file picker with ⇧⌘A', () => {
    open()
    const click = vi.spyOn(fileInput(), 'click').mockImplementation(() => {})
    fireEvent.keyDown(body(), { key: 'a', code: 'KeyA', keyCode: 65, metaKey: true, shiftKey: true })
    expect(click).toHaveBeenCalledTimes(1)
  })

  it('sends a file attached just before', async () => {
    const { onSend } = open({ to: 'anna@example.com', subject: 'Files' })
    fireEvent.change(fileInput(), { target: { files: [new File(['hello'], 'report.pdf', { type: 'application/pdf' })] } })
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    expect(status()).toBe('Waiting for the attachments…')
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
    expect(onSend.mock.calls[0][0].attachments).toMatchObject([{ filename: 'report.pdf', content: btoa('hello') }])
  })

  it('sends a picture pasted just before', async () => {
    const { onSend } = open({ to: 'anna@example.com', subject: 'Look' })
    fireEvent.paste(body(), { clipboardData: { files: [new File(['png'], 'image.png', { type: 'image/png' })], getData: () => '' } })
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
    const { text, attachments } = onSend.mock.calls[0][0]
    expect(attachments).toHaveLength(1)
    expect(text).toContain(`(cid:${attachments[0].cid})`)
  })

  it('attaches the files it can read, and names those it can’t', async () => {
    const read = FileReader.prototype.readAsDataURL
    // Chromium hands over a dropped folder as a File whose reading fails.
    vi.spyOn(FileReader.prototype, 'readAsDataURL').mockImplementation(function (this: FileReader, file) {
      if ((file as File).name === 'Holiday') setTimeout(() => this.onerror!(new ProgressEvent('error') as ProgressEvent<FileReader>))
      else read.call(this, file)
    })
    const { onSend } = open({ to: 'anna@example.com', subject: 'Files' })
    fireEvent.drop(document.querySelector('.composer')!, { dataTransfer: { types: ['Files'], files: [new File(['x'], 'notes.pdf', { type: 'application/pdf' }), new File([], 'Holiday')] } })
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    expect(await screen.findByText('Couldn’t attach Holiday.')).toBeInTheDocument()
    expect(document.querySelector('.file-card:not(.arriving)')).toHaveTextContent('notes.pdf')
    expect(document.querySelector('.file-card.arriving')).toBeNull()
    expect(onSend).not.toHaveBeenCalled()
  })

  it('lights up under files dragged over it, and attaches them dropped', async () => {
    open()
    const composer = document.querySelector('.composer')!
    const files = (name: string) => ({ dataTransfer: { types: ['Files'], files: [new File(['x'], name, { type: 'application/pdf' })] } })
    fireEvent.dragOver(composer, files('dropped.pdf'))
    expect(composer).toHaveClass('taking-files')
    fireEvent.dragLeave(composer, { relatedTarget: null })
    fireEvent.dragOver(composer, { dataTransfer: { types: ['text/plain'] } })
    expect(composer).not.toHaveClass('taking-files')
    fireEvent.drop(composer, files('dropped.pdf'))
    expect(await screen.findByText(fileNamed('dropped.pdf'))).toBeInTheDocument()
    expect(composer).not.toHaveClass('taking-files')
    fireEvent.drop(document.querySelector('.scrim')!, files('beside.pdf'))
    expect(await screen.findByText(fileNamed('beside.pdf'))).toBeInTheDocument()
  })

  it('removes an attachment', async () => {
    const { onSend } = open({
      to: 'anna@example.com',
      subject: 'Files',
      attachments: [
        { filename: 'one.txt', contentType: 'text/plain', size: 1, content: 'MQ==' },
        { filename: 'two.txt', contentType: 'text/plain', size: 1, content: 'Mg==' },
      ],
    })
    fireEvent.click(screen.getByRole('button', { name: 'Remove one.txt' }))
    expect(screen.queryByText(fileNamed('one.txt'))).toBeNull()
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
    expect(onSend.mock.calls[0][0].attachments.map((a: { filename: string }) => a.filename)).toEqual(['two.txt'])
  })

  it('previews an attachment, and Esc closes only the preview', async () => {
    vi.stubGlobal('URL', class extends URL {
      static createObjectURL = () => 'blob:photo'
      static revokeObjectURL = vi.fn()
    })
    const { onClose } = open({ attachments: [{ filename: 'photo.png', contentType: 'image/png', size: 3, content: 'AAEC' }] })
    fireEvent.click(screen.getByText(fileNamed('photo.png')))
    const viewer = await screen.findByRole('dialog', { name: 'photo.png' })
    expect(within(viewer).getByRole('img', { name: 'photo.png' })).toHaveAttribute('src', 'blob:photo')
    fireEvent.keyDown(viewer, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'photo.png' })).toBeNull()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:photo')
    expect(onClose).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })
})

describe('a forward’s attachments, on their way', () => {
  const q3: Attachment = { filename: 'q3.pdf', contentType: 'application/pdf', size: 12, content: btoa('Content of q3.pdf') }

  function onTheWay() {
    let arrive!: (files: Attachment[] | Error) => void
    const files = new Promise<Attachment[] | Error>((resolve) => (arrive = resolve))
    return { attaching: { names: ['q3.pdf'], files }, arrive: (files: Attachment[] | Error) => act(async () => arrive(files)) }
  }

  it('shows them coming, and closes once they are in, saving them', async () => {
    const way = onTheWay()
    const { server, onClose } = open({ subject: 'Fwd: Numbers' }, { attaching: way.attaching })
    expect(document.querySelector('.file-card.arriving')).toHaveTextContent('q3.pdf')
    expect(document.querySelector('.file-card.arriving')).toHaveTextContent('Attaching…')
    type(field('To')!, 'anna@example.com')
    fireEvent.keyDown(body(), { key: 'Escape' })
    expect(status()).toBe('Waiting for the attachments…')
    expect(onClose).not.toHaveBeenCalled()
    await way.arrive([q3])
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    const result = await stored(onClose)
    const [save] = server.requests('POST drafts')
    expect(save.body.attachments).toEqual([q3])
    expect(result).toEqual({ saved: save.result })
  })

  it('sends later once they are in', async () => {
    const way = onTheWay()
    const { onSendLater } = open({ to: 'anna@example.com', subject: 'Fwd: Numbers' }, { attaching: way.attaching })
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true, shiftKey: true })
    await userEvent.type(screen.getByPlaceholderText(/^Send later…/), 'tomorrow 9am{Enter}')
    expect(status()).toBe('Waiting for the attachments…')
    expect(onSendLater).not.toHaveBeenCalled()
    await way.arrive([q3])
    await waitFor(() => expect(onSendLater).toHaveBeenCalledTimes(1))
    expect(onSendLater.mock.calls[0][0].attachments).toEqual([q3])
    expect(onSendLater.mock.calls[0][1]).toEqual(parse('tomorrow 9am'))
  })

  it('does not send without them when they cannot be had, and says so', async () => {
    const way = onTheWay()
    const { onSend } = open({ to: 'anna@example.com', subject: 'Fwd: Numbers' }, { attaching: way.attaching })
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await way.arrive(new Error('This message is gone; it may have been moved.'))
    expect(screen.getByText('The attachments could not be added: This message is gone; it may have been moved.')).toBeInTheDocument()
    expect(document.querySelector('.file-card')).toBeNull()
    expect(onSend).not.toHaveBeenCalled()
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
    expect(onSend.mock.calls[0][0].attachments).toEqual([])
  })

  it('leaves a forward nobody has touched out of Drafts once they are in', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const way = onTheWay()
    const { server, onClose } = open({ subject: 'Fwd: Numbers', text: 'Forwarded' }, { attaching: way.attaching })
    await way.arrive([q3])
    expect(document.querySelector('.file-card:not(.arriving)')).toHaveTextContent('q3.pdf')
    expect(document.querySelector('.file-card .file-kind')).toHaveTextContent('PDF')
    await act(() => vi.advanceTimersByTimeAsync(2500))
    fireEvent.keyDown(body(), { key: 'Escape' })
    await expect(stored(onClose)).resolves.toEqual({ saved: undefined })
    expect(server.requests('POST drafts')).toHaveLength(0)
  })

  it('saves them in place of a version saved before they came', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const way = onTheWay()
    const { server } = open({ subject: 'Fwd: Numbers' }, { attaching: way.attaching })
    type(field('To')!, 'anna@example.com')
    await act(() => vi.advanceTimersByTimeAsync(2000))
    expect(server.requests('POST drafts')[0].body.attachments).toEqual([])
    await way.arrive([q3])
    await act(() => vi.advanceTimersByTimeAsync(2000))
    expect(server.requests('POST drafts')[1].body).toMatchObject({ attachments: [q3], saved: server.requests('POST drafts')[0].result })
  })
})

describe('asking before sending', () => {
  const asked = () => screen.queryByRole('alertdialog')
  const send = () => fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
  const image: Attachment = { filename: 'chart.png', contentType: 'image/png', size: 3, content: 'AAAA', cid: 'c1@dispatch' }

  it('asks when the text mentions an attachment and nothing is attached', async () => {
    const { onSend } = open({ to: 'anna@example.com', subject: 'Slides', text: 'I have attached the slides.' })
    send()
    expect(asked()).toHaveAccessibleName('No attachment')
    expect(asked()).toHaveTextContent('The message mentions an attachment, but nothing is attached.')
    expect(onSend).not.toHaveBeenCalled()
    const anyway = screen.getByRole('button', { name: /Send anyway/ })
    expect(anyway).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
    expect(asked()).toBeNull()
  })

  it('asks about everything at once, and sends anyway on one ⌘↵', async () => {
    const { onSend } = open({ to: 'anna@example.com', subject: '', text: 'I have attached the slides.' })
    send()
    expect(asked()).toHaveAccessibleName('No attachment and No subject')
    expect(screen.getByRole('group', { name: 'No attachment' })).toHaveTextContent('The message mentions an attachment, but nothing is attached.')
    expect(screen.getByRole('group', { name: 'No subject' })).toHaveTextContent('The message has no subject.')
    expect(screen.getAllByRole('button', { name: /Send anyway/ })).toHaveLength(1)
    fireEvent.keyDown(asked()!, { key: 'Enter', metaKey: true })
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
    expect(asked()).toBeNull()
  })

  it('asks before a reply goes to an address nobody reads', async () => {
    const shop = { name: 'Shop', address: 'noreply@shop.example' }
    const order = { id: 'm1', uid: 1, accountId: 'a1', folder: 'INBOX', subject: 'Your order', from: shop, replyTo: [], to: [{ name: 'Me', address: 'me@example.com' }], cc: [{ name: 'Anna', address: 'anna@example.com' }], date: '2026-10-20T10:00:00.000Z', text: 'Shipped.', messageId: '<1@shop>', references: [] } as unknown as Message
    const { onSend } = open(replyDraft('all', order, me))
    send()
    expect(asked()).toHaveAccessibleName('No-reply address')
    expect(asked()).toHaveTextContent('noreply@shop.example takes no replies.')
    expect(onSend).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /Remove it/ }))
    expect(asked()).toBeNull()
    expect([...document.querySelectorAll('.composer .recipient')].map((c) => c.getAttribute('title'))).toEqual(['anna@example.com'])
    send()
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
    expect(onSend.mock.calls[0][0]).toMatchObject({ to: '', cc: 'Anna <anna@example.com>' })
  })

  it('stops asking once the recipients are changed by hand', async () => {
    const user = userEvent.setup()
    open({ to: 'tom@gmial.com, ', subject: 'Lunch', text: 'Hello' })
    send()
    expect(asked()).toHaveTextContent('Did you mean tom@gmail.com rather than tom@gmial.com?')
    await user.click(screen.getByRole('button', { name: 'Remove tom@gmial.com' }))
    expect(asked()).toBeNull()
  })

  describe('before a reply reaches more people than it should', () => {
    const crowd = Array.from({ length: 9 }, (_, i) => ({ name: `P${i}`, address: `p${i}@example.com` }))
    const big = { id: 'm1', uid: 1, accountId: 'a1', folder: 'INBOX', subject: 'All hands', from: crowd[0], replyTo: [], to: [{ name: 'Me', address: 'me@example.com' }, ...crowd.slice(1, 5)], cc: crowd.slice(5), date: '2026-10-20T10:00:00.000Z', text: 'Hi.', messageId: '<1@x>', references: [] } as unknown as Message

    it('asks, and goes to the sender alone on R', async () => {
      const { onSend } = open(replyDraft('all', big, me))
      send()
      expect(asked()).toHaveAccessibleName('Check the recipients')
      expect(asked()).toHaveTextContent('This reply goes to 9 people.')
      fireEvent.keyDown(screen.getByRole('button', { name: /Send anyway/ }), { key: 'r' })
      expect(asked()).toBeNull()
      send()
      await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
      expect(onSend.mock.calls[0][0]).toMatchObject({ to: 'P0 <p0@example.com>', cc: '' })
    })

    it('sends to all anyway, and asks only once', async () => {
      const { onSend } = open(replyDraft('all', big, me))
      send()
      fireEvent.click(screen.getByRole('button', { name: /Send anyway/ }))
      await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
    })

    it('says a reply goes to a list that sends as itself, with no Reply to sender only', async () => {
      const dev = { name: 'Anna via Dev', address: 'dev@lists.example.com' }
      const post = { ...big, from: dev, replyTo: [dev], to: [dev], cc: [], list: { id: 'dev', name: 'Dev', post: dev.address } } as unknown as Message
      const { onSend } = open(replyDraft('reply', post, me))
      send()
      expect(asked()).toHaveTextContent('This reply goes to everyone on Dev.')
      expect(screen.queryByRole('button', { name: /Reply to sender only/ })).toBeNull()
      fireEvent.keyDown(screen.getByRole('button', { name: /Send anyway/ }), { key: 'r' })
      expect(asked()).not.toBeNull()
      fireEvent.click(screen.getByRole('button', { name: /Send anyway/ }))
      await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
    })

    it('does not ask where Settings has it off', async () => {
      const { onSend } = open(replyDraft('all', big, me), { nudges: false })
      send()
      await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
    })
  })

  it('names every no-reply address, and sends to them anyway on ↵', async () => {
    const { onSend } = open({ to: 'Anna <anna@example.com>, do-not-reply@bank.example', bcc: 'no-reply@x.de', subject: 'Statement', text: 'Thanks.' })
    send()
    expect(asked()).toHaveTextContent('do-not-reply@bank.example and no-reply@x.de take no replies.')
    expect(screen.getByRole('button', { name: /Send anyway/ })).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
  })

  it('asks before sending from a shared mailbox Exchange last refused', async () => {
    const info = { ...account('s1', 'info@work.org', 'Info'), via: 'a2', sendRefused: '2026-10-24T10:00:00.000Z' }
    const { onSend } = open({ accountId: 's1', to: 'anna@example.com', subject: 'Invoice', text: 'Here it is.' }, { accounts: [me, info] })
    send()
    expect(asked()).toHaveAccessibleName('Sending was refused')
    expect(asked()).toHaveTextContent('Exchange refused your last message from info@work.org')
    expect(onSend).not.toHaveBeenCalled()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
  })

  it('doesn’t ask once a message from the shared mailbox went, or from another address', async () => {
    const info = { ...account('s1', 'info@work.org', 'Info'), via: 'a2' }
    const { onSend } = open({ accountId: 's1', to: 'anna@example.com', subject: 'Invoice', text: 'Here it is.' }, { accounts: [me, info] })
    send()
    expect(asked()).toBeNull()
    expect(onSend).toHaveBeenCalledTimes(1)
  })

  it('sends anyway on ⌘↵ again', async () => {
    const { onSend } = open({ to: 'anna@example.com', subject: 'Folien', text: 'Anbei die Folien.' })
    send()
    expect(asked()).not.toBeNull()
    fireEvent.keyDown(asked()!, { key: 'Enter', metaKey: true })
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
  })

  it('asks for a time on ⇧⌘↵, though ⌘↵ asked', () => {
    const { onSend } = open({ to: 'anna@example.com', subject: 'Slides', text: 'See attached.' })
    send()
    fireEvent.keyDown(asked()!, { key: 'Enter', metaKey: true, shiftKey: true })
    expect(screen.getByPlaceholderText(/^Send later…/)).toBeVisible()
    expect(onSend).not.toHaveBeenCalled()
  })

  it('marks done on ⌥⌘↵, though ⌘↵ asked', () => {
    const onSendAndDone = vi.fn()
    const { onSend } = open({ to: 'anna@example.com', subject: 'Slides', text: 'See attached.' }, { onSendAndDone })
    send()
    fireEvent.keyDown(asked()!, { key: 'Enter', metaKey: true, altKey: true })
    expect(onSendAndDone).toHaveBeenCalledTimes(1)
    expect(onSend).not.toHaveBeenCalled()
  })

  it.each([
    ['⌘↵', { metaKey: true }],
    ['⇧⌘↵', { metaKey: true, shiftKey: true }],
  ])('goes on asking while %s is held', (_, modifiers) => {
    const { onSend } = open({ to: 'anna@example.com', subject: 'Slides', text: 'See attached.' })
    // A held key repeats with `repeat` set, which `fireEvent` sets only when told.
    const hold = (element: Element, repeat: boolean) => fireEvent.keyDown(element, { key: 'Enter', ...modifiers, repeat })
    hold(body(), false)
    const anyway = screen.getByRole('button', { name: /anyway/ })
    hold(anyway, true)
    expect(asked()).not.toBeNull()
    expect(onSend).not.toHaveBeenCalled()
    const pressesTheButton = fireEvent.keyDown(anyway, { key: 'Enter', repeat: true })
    expect(pressesTheButton).toBe(false)
  })

  it('asks when the mention stands below the signature and the quote', () => {
    const text = `${signatureBlock('Me')}\n\nOn Friday, Anna wrote:\n> Where is the log?\n\nI have attached the log.`
    const { onSend } = open({ to: 'anna@example.com', subject: 'Re: Log', inReplyTo: '<m1@example.com>', text }, { signatures: { a1: 'Me' } })
    send()
    expect(asked()).toHaveAccessibleName('No attachment')
    expect(onSend).not.toHaveBeenCalled()
  })

  it('opens the file picker to add the attachment', () => {
    const { onSend } = open({ to: 'anna@example.com', subject: 'Slides', text: 'See attached.' })
    const click = vi.spyOn(document.querySelector('input[type=file]') as HTMLInputElement, 'click').mockImplementation(() => {})
    send()
    fireEvent.click(screen.getByRole('button', { name: /Add attachment/ }))
    expect(click).toHaveBeenCalledTimes(1)
    expect(asked()).toBeNull()
    expect(body()).toHaveFocus()
    expect(onSend).not.toHaveBeenCalled()
  })

  it('goes back to writing on Escape, keeping the composer open', () => {
    const { onSend, onClose } = open({ to: 'anna@example.com', subject: 'Slides', text: 'See attached.' })
    send()
    fireEvent.keyDown(screen.getByRole('button', { name: /Send anyway/ }), { key: 'Escape' })
    expect(asked()).toBeNull()
    expect(body()).toHaveFocus()
    expect(onClose).not.toHaveBeenCalled()
    expect(onSend).not.toHaveBeenCalled()
  })

  describe('attachments too large', () => {
    const file = (filename: string, size: number): Attachment => ({ filename, contentType: 'application/pdf', size, content: 'AAAA' })
    const total = () => document.querySelector('.files-total')
    const note = () => document.querySelector('.too-large')
    const tenMegabytes = (server: FakeServer) => (server.largest.a1 = 10_000_000)

    it('shows what the files come to after them, of what the account can send', async () => {
      open({ attachments: [file('a.pdf', 1_200_000), file('b.pdf', 2_300_000)] }, {}, tenMegabytes)
      await waitFor(() => expect(total()).toHaveTextContent('3.5 MB of 7 MB'))
      expect(document.querySelector('.files-meter')).toHaveAttribute('aria-valuenow', '50')
      expect(total()).not.toHaveClass('over')
      expect(note()).toBeNull()
    })

    it('says so while writing once they are more than the account’s server takes', async () => {
      open({ attachments: [file('deck.pdf', 8_000_000)] }, {}, tenMegabytes)
      await waitFor(() => expect(note()).toHaveTextContent('The attachments come to 8 MB, more than me@example.com can send: up to 7 MB.'))
      expect(total()).toHaveClass('over')
    })

    it('goes by what most servers take where the account’s doesn’t say', async () => {
      const { server } = open({ attachments: [file('video.mov', 20_000_000)] })
      await waitFor(() => expect(server.requests('GET accounts/a1/largest')).toHaveLength(1))
      expect(note()).toBeNull()
      cleanup()
      open({ attachments: [file('video.mov', 26_000_000)] })
      await waitFor(() => expect(note()).toHaveTextContent('The attachments come to 26 MB; most mail servers accept up to 25 MB.'))
    })

    it('asks before sending, and sends anyway on ↵', async () => {
      const { onSend } = open({ to: 'anna@example.com', subject: 'Deck', attachments: [file('deck.pdf', 8_000_000)] }, {}, tenMegabytes)
      await waitFor(() => expect(note()).not.toBeNull())
      send()
      expect(asked()).toHaveAccessibleName('Attachments too large')
      expect(asked()).toHaveTextContent('The attachments come to 8 MB, more than 7 MB: it may come back undelivered.')
      expect(onSend).not.toHaveBeenCalled()
      expect(screen.getByRole('button', { name: /Send anyway/ })).toHaveFocus()
      await userEvent.keyboard('{Enter}')
      await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
    })

    it('removes the largest file, and sends without asking once the rest fit', async () => {
      const { onSend } = open({ to: 'anna@example.com', subject: 'Deck', attachments: [file('notes.pdf', 500_000), file('deck.pdf', 8_000_000)] }, {}, tenMegabytes)
      await waitFor(() => expect(note()).not.toBeNull())
      send()
      fireEvent.click(screen.getByRole('button', { name: /Remove the largest/ }))
      expect(document.querySelector('.composer .files')).not.toHaveTextContent('deck.pdf')
      expect(document.querySelector('.composer .files')).toHaveTextContent('notes.pdf')
      expect(note()).toBeNull()
      expect(body()).toHaveFocus()
      send()
      await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
      expect(onSend.mock.calls[0][0].attachments.map((a: Attachment) => a.filename)).toEqual(['notes.pdf'])
    })

    it('removes the largest picture in the text when it is what makes them too large', async () => {
      const photo = { filename: 'photo.png', contentType: 'image/png', size: 8_000_000, content: 'AAAA', cid: 'p1@dispatch' }
      open({ to: 'anna@example.com', subject: 'Photo', text: 'Look:\n![photo](cid:p1@dispatch)', attachments: [photo, file('notes.pdf', 500_000)] }, {}, tenMegabytes)
      await waitFor(() => expect(note()).not.toBeNull())
      send()
      fireEvent.click(screen.getByRole('button', { name: /Remove the largest/ }))
      expect(note()).toBeNull()
      expect(body().value).not.toContain('cid:p1@dispatch')
      expect(document.querySelector('.composer .files')).toHaveTextContent('notes.pdf')
    })

    describe('shared as links', () => {
      const google = { ...me, kind: 'google' as const }
      const link = 'https://drive.google.com/file/d/f1/view'
      const withDrive = (server: FakeServer) => {
        tenMegabytes(server)
        server.on('POST cloud/upload', () => ({ link, scope: 'anyone' }))
      }

      it('puts the largest in Drive, its link above the signature, and sends once the rest fit', async () => {
        const { server, onSend } = open(
          { to: 'anna@example.com', subject: 'Deck', text: `Here it is.${signatureBlock('Me')}`, attachments: [file('notes.pdf', 500_000), file('deck.pdf', 8_000_000)] },
          { accounts: [google], signatures: { a1: 'Me' } },
          withDrive,
        )
        await waitFor(() => expect(note()).toHaveTextContent('Remove some, or share them as links to your Drive.'))
        fireEvent.click(screen.getByRole('button', { name: 'Share it as a link' }))
        await waitFor(() => expect(body().value).toBe(`Here it is.\n\n[deck.pdf](${link}) (8 MB)${signatureBlock('Me')}`))
        expect(server.requests('POST cloud/upload').map((r) => r.body)).toEqual([{ account: 'a1', filename: 'deck.pdf', contentType: 'application/pdf', content: 'AAAA' }])
        expect(document.querySelector('.composer .files')).not.toHaveTextContent('deck.pdf')
        expect(note()).toBeNull()
        send()
        await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
        expect(onSend.mock.calls[0][0].attachments.map((a: Attachment) => a.filename)).toEqual(['notes.pdf'])
      })

      it('offers it when asking before sending, and sends once the link is in', async () => {
        const upload = Promise.withResolvers<{ link: string; scope: string }>()
        const { onSend } = open({ to: 'anna@example.com', subject: 'Deck', text: 'Here it is.', attachments: [file('deck.pdf', 8_000_000)] }, { accounts: [google] }, (server) => {
          tenMegabytes(server)
          server.on('POST cloud/upload', () => upload.promise)
        })
        await waitFor(() => expect(note()).not.toBeNull())
        send()
        fireEvent.click(within(asked()!).getByRole('button', { name: /Share it as a link/ }))
        expect(asked()).toBeNull()
        send()
        expect(asked()).toBeNull()
        expect(status()).toBe('Waiting for your Drive…')
        expect(onSend).not.toHaveBeenCalled()
        await act(async () => upload.resolve({ link, scope: 'anyone' }))
        await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
        expect(onSend.mock.calls[0][0]).toMatchObject({ text: `Here it is.\n\n[deck.pdf](${link}) (8 MB)\n`, attachments: [] })
      })

      it('shares a file on a right-click, and says when only the organization’s people may open it', async () => {
        const { server } = open({ text: 'Here it is.', attachments: [file('deck.pdf', 1_000)] }, { accounts: [{ ...me, kind: 'microsoft' }] }, (server) =>
          server.on('POST cloud/upload', () => ({ link: 'https://northwindco.sharepoint.com/:b:/g/deck', scope: 'organization' })),
        )
        fireEvent.contextMenu(screen.getByText(fileNamed('deck.pdf')))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Share as a link to your OneDrive' }))
        await waitFor(() => expect(body().value).toBe('Here it is.\n\n[deck.pdf](https://northwindco.sharepoint.com/:b:/g/deck) (1 KB)\n'))
        expect(server.requests('POST cloud/upload')).toHaveLength(1)
        expect(screen.getByText('Only people in your organization can open these links.')).toBeInTheDocument()
      })

      it('offers to sign in again where Google hasn’t allowed it, and shares it once it has', async () => {
        let allowed = false
        const { server } = open({ text: 'Hi', attachments: [file('deck.pdf', 8_000_000)] }, { accounts: [google] }, (server) => {
          tenMegabytes(server)
          server.on('POST cloud/upload', () => {
            if (!allowed) throw Object.assign(new Refusal('Google hasn’t allowed Dispatch to put files in this account’s Drive.', 403), { access: 'google', permission: 'uploads' })
            return { link, scope: 'anyone' }
          })
          server.on('POST oauth', () => ({ state: 'again', url: 'https://accounts.example.com/sign-in', opened: true }))
          server.on('GET oauth/again', () => ({ status: allowed ? 'done' : 'waiting' }))
        })
        await waitFor(() => expect(note()).not.toBeNull())
        fireEvent.click(screen.getByRole('button', { name: 'Share it as a link' }))
        await waitFor(() => expect(screen.getByText(/Couldn’t put it in your Drive: Google hasn’t allowed Dispatch/)).toBeInTheDocument())
        fireEvent.click(screen.getByRole('button', { name: 'Sign in to Google again' }))
        await waitFor(() => expect(server.requests('POST oauth')[0]?.body).toEqual({ provider: 'google', email: 'me@example.com', ask: ['uploads'] }))
        allowed = true
        await waitFor(() => expect(body().value).toBe(`Hi\n\n[deck.pdf](${link}) (8 MB)\n`), { timeout: 3000 })
        expect(screen.getByText('deck.pdf', { exact: false, selector: 'a' })).toBeInTheDocument()
      })

      it('isn’t offered for an account with a password', async () => {
        open({ attachments: [file('deck.pdf', 8_000_000)] }, {}, tenMegabytes)
        await waitFor(() => expect(note()).toHaveTextContent('Remove some, or share them as a link.'))
        expect(screen.queryByRole('button', { name: /as a link/ })).toBeNull()
        fireEvent.contextMenu(screen.getByText(fileNamed('deck.pdf')))
        expect(screen.queryByRole('menuitem', { name: /Share as a link/ })).toBeNull()
      })
    })

    it('asks again once other files are added after sending anyway was chosen', async () => {
      const { onSend } = open({ to: 'anna@example.com', subject: 'Deck', attachments: [file('deck.pdf', 8_000_000)] }, {}, tenMegabytes)
      await waitFor(() => expect(note()).not.toBeNull())
      send()
      expect(asked()).not.toBeNull()
      fireEvent.keyDown(screen.getByRole('button', { name: /Send anyway/ }), { key: 'Escape' })
      send()
      expect(asked()).toHaveAccessibleName('Attachments too large')
      expect(onSend).not.toHaveBeenCalled()
    })
  })

  describe('documents not shared with the recipients', () => {
    const link = 'https://docs.google.com/document/d/1AbCdEfGhIjK/edit'
    const notShared = (server: FakeServer) =>
      server.on('POST links/access', ({ body }) => ({
        closed: body.links.includes(link) && body.recipients.includes('mia@partner.de') ? [{ link, name: 'Q3 Budget', people: ['mia@partner.de'] }] : [],
      }))

    it('says so while writing, asking for the links in what was written', async () => {
      const { server } = open({ to: 'Anna <anna@example.com>', cc: 'mia@partner.de', text: `See [Q3 Budget](${link}).\n\n> https://docs.google.com/document/d/quoted/edit` }, {}, notShared)
      await waitFor(() => expect(screen.getByText('“Q3 Budget” isn’t shared with mia@partner.de.')).toBeInTheDocument(), { timeout: 2000 })
      expect(server.requests('POST links/access').at(-1)!.body).toEqual({ account: 'a1', links: [link], recipients: ['anna@example.com', 'mia@partner.de'] })
      const opened = vi.spyOn(window, 'open').mockReturnValue(null)
      fireEvent.click(screen.getByRole('button', { name: 'Open it to share it' }))
      expect(opened).toHaveBeenCalledWith(link, '_blank', 'noopener,noreferrer')
      fireEvent.click(screen.getByRole('button', { name: 'Remove mia@partner.de' }))
      await waitFor(() => expect(screen.queryByText(/isn’t shared with/)).toBeNull(), { timeout: 2000 })
    })

    it('asks before sending, and sends anyway on ↵', async () => {
      const { onSend } = open({ to: 'mia@partner.de', subject: 'Budget', text: `See [Q3 Budget](${link}).` }, {}, notShared)
      await waitFor(() => expect(screen.getByText(/isn’t shared with/)).toBeInTheDocument(), { timeout: 2000 })
      send()
      expect(asked()).toHaveAccessibleName('Documents not shared')
      expect(asked()).toHaveTextContent('“Q3 Budget” isn’t shared with mia@partner.de.')
      expect(onSend).not.toHaveBeenCalled()
      await userEvent.keyboard('{Enter}')
      await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
    })

    it('says when it can’t see who may open a document, without asking before sending', async () => {
      const unseen = (server: FakeServer) => server.on('POST links/access', () => ({ closed: [{ link, name: 'Q3 Budget', people: null }] }))
      const { onSend } = open({ to: 'mia@partner.de', subject: 'Budget', text: `See [Q3 Budget](${link}).` }, {}, unseen)
      await waitFor(() => expect(screen.getByText('Dispatch can’t see who may open “Q3 Budget”.')).toBeInTheDocument(), { timeout: 2000 })
      const opened = vi.spyOn(window, 'open').mockReturnValue(null)
      fireEvent.click(screen.getByRole('button', { name: 'Open it' }))
      expect(opened).toHaveBeenCalledWith(link, '_blank', 'noopener,noreferrer')
      send()
      await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
    })

    it('asks for a bare link without the punctuation after it', async () => {
      const { server } = open({ to: 'mia@partner.de', text: `The budget is at ${link}.` }, {}, notShared)
      await waitFor(() => expect(screen.getByText('“Q3 Budget” isn’t shared with mia@partner.de.')).toBeInTheDocument(), { timeout: 2000 })
      expect(server.requests('POST links/access').at(-1)!.body.links).toEqual([link])
    })

    it('asks nothing when no link is to a document, or there are no recipients yet', async () => {
      const { server, onSend } = open({ to: 'mia@partner.de', subject: 'Hi', text: 'No links here.' }, {}, notShared)
      await new Promise((r) => setTimeout(r, 1000))
      expect(server.requests('POST links/access')).toEqual([])
      send()
      await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
    })
  })

  it('stops asking once the text changes', () => {
    open({ to: 'anna@example.com', subject: 'Slides', text: 'See attached.' })
    send()
    type(body(), 'See you.')
    expect(asked()).toBeNull()
  })

  it('does not ask for what the signature or a quote says', async () => {
    const { onSend } = open({ to: 'anna@example.com', subject: 'Re: Slides', text: 'Thanks!\n\n-- \nMe, attachments scanned\n\nOn Friday, Anna wrote:\n> See attached.' }, { signatures: { a1: 'Me, attachments scanned' } })
    send()
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
    expect(asked()).toBeNull()
  })

  it('does not ask when a file is attached, but does when only an image is in the text', async () => {
    const attachments = [image, { filename: 'slides.pdf', contentType: 'application/pdf', size: 1, content: 'MQ==' }]
    const { onSend } = open({ to: 'anna@example.com', subject: 'Slides', text: 'Attached.', attachments })
    send()
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
    cleanup()
    open({ to: 'anna@example.com', subject: 'Chart', text: 'Attached: ![chart.png](cid:c1@dispatch)', attachments: [image] })
    send()
    expect(asked()).toHaveAccessibleName('No attachment')
  })

  it('counts a forward’s files on their way as attached', async () => {
    const arrive = Promise.withResolvers<Attachment[]>()
    const { onSend } = open({ to: 'anna@example.com', subject: 'Fwd: Numbers', text: 'The numbers are attached.' }, { attaching: { names: ['q3.pdf'], files: arrive.promise } })
    send()
    expect(asked()).toBeNull()
    await act(async () => arrive.resolve([{ filename: 'q3.pdf', contentType: 'application/pdf', size: 1, content: 'MQ==' }]))
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
  })

  it('asks about a missing subject, whose button goes to the Subject field', () => {
    const { onSend } = open({ to: 'anna@example.com', text: 'Hi' })
    send()
    expect(asked()).toHaveAccessibleName('No subject')
    fireEvent.click(screen.getByRole('button', { name: 'Add subject' }))
    expect(field('Subject')).toHaveFocus()
    expect(onSend).not.toHaveBeenCalled()
  })

  it('asks again only about what is left after fixing one', async () => {
    const { onSend } = open({ to: 'anna@example.com', text: 'See attached.' })
    send()
    fireEvent.click(screen.getByRole('button', { name: /Add subject/ }))
    expect(asked()).toBeNull()
    expect(field('Subject')).toHaveFocus()
    type(field('Subject')!, 'Slides')
    send()
    expect(asked()).toHaveAccessibleName('No attachment')
    expect(screen.getByRole('button', { name: /Send anyway/ })).toHaveFocus()
    fireEvent.click(screen.getByRole('button', { name: /Send anyway/ }))
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
  })

  it('asks before picking a time to send later, and picks one after', async () => {
    const { onSendLater } = open({ to: 'anna@example.com', subject: 'Slides', text: 'See attached.' })
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true, shiftKey: true })
    expect(screen.queryByPlaceholderText(/^Send later…/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Send later anyway/ }))
    await userEvent.type(screen.getByPlaceholderText(/^Send later…/), 'tomorrow 9am{Enter}')
    await waitFor(() => expect(onSendLater).toHaveBeenCalledTimes(1))
  })
})
