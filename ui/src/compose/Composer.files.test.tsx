// The composer's files: attaching them, a forward's on their way, and what is asked before a message goes.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { account, FakeServer, Refusal } from '../../../test/fake-backend'
import type { Attachment, Draft, Message } from '../api'
import { Composer } from './Composer'
import { replyDraft, signatureBlock } from './drafts'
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

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('attachments', () => {
  const fileInput = () => document.querySelector('input[type=file]') as HTMLInputElement

  it('attaches chosen files and sends them base64-encoded', async () => {
    const { onSend } = open({ to: 'anna@example.com', subject: 'Files' })
    fireEvent.change(fileInput(), { target: { files: [new File(['hello'], 'note.txt', { type: 'text/plain' }), new File([new Uint8Array([1, 2, 3])], 'blob')] } })
    await screen.findByText('note.txt')
    expect(screen.getByText('blob')).toBeInTheDocument()
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
    expect(onSend.mock.calls[0][0].attachments).toEqual([
      { filename: 'note.txt', contentType: 'text/plain', size: 5, content: btoa('hello') },
      { filename: 'blob', contentType: 'application/octet-stream', size: 3, content: btoa('\x01\x02\x03') },
    ])
  })

  it('lights up under files dragged over it, and attaches them dropped on it or beside it', async () => {
    open()
    const composer = document.querySelector('.composer')!
    const files = (name: string) => ({ dataTransfer: { types: ['Files'], files: [new File(['x'], name, { type: 'application/pdf' })] } })
    fireEvent.dragOver(composer, files('dropped.pdf'))
    expect(composer).toHaveClass('files-over')
    // Text dragged over it is the text's to take.
    fireEvent.dragLeave(composer, { relatedTarget: null })
    fireEvent.dragOver(composer, { dataTransfer: { types: ['text/plain'] } })
    expect(composer).not.toHaveClass('files-over')
    fireEvent.drop(composer, files('dropped.pdf'))
    expect(await screen.findByText('dropped.pdf')).toBeInTheDocument()
    expect(composer).not.toHaveClass('files-over')
    fireEvent.drop(document.querySelector('.scrim')!, files('beside.pdf'))
    expect(await screen.findByText('beside.pdf')).toBeInTheDocument()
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
    fireEvent.click(screen.getByText('one.txt').querySelector('button')!)
    expect(screen.queryByText('one.txt')).toBeNull()
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
    expect(onSend.mock.calls[0][0].attachments.map((a: { filename: string }) => a.filename)).toEqual(['two.txt'])
  })
})

describe('a forward’s attachments, on their way', () => {
  const q3: Attachment = { filename: 'q3.pdf', contentType: 'application/pdf', size: 12, content: btoa('Content of q3.pdf') }

  /** A forward's file that comes in, or fails to, when `arrive` says. */
  function onTheWay() {
    let arrive!: (files: Attachment[] | Error) => void
    const files = new Promise<Attachment[] | Error>((resolve) => (arrive = resolve))
    return { attaching: { names: ['q3.pdf'], files }, arrive: (files: Attachment[] | Error) => act(async () => arrive(files)) }
  }

  it('shows them coming, and closes once they are in, saving them', async () => {
    const way = onTheWay()
    const { server, onClose } = open({ subject: 'Fwd: Numbers' }, { attaching: way.attaching })
    expect(document.querySelector('.file.arriving')).toHaveTextContent('q3.pdf')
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
    expect(document.querySelector('.file')).toBeNull()
    expect(onSend).not.toHaveBeenCalled()
    // Asked again, it sends without them.
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
    expect(onSend.mock.calls[0][0].attachments).toEqual([])
  })

  it('leaves a forward nobody has touched out of Drafts once they are in', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const way = onTheWay()
    const { server, onClose } = open({ subject: 'Fwd: Numbers', text: 'Forwarded' }, { attaching: way.attaching })
    await way.arrive([q3])
    expect(document.querySelector('.file:not(.arriving)')).toHaveTextContent('q3.pdf')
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

  it('asks when the text mentions an attachment and nothing is attached, and sends anyway on ↵', async () => {
    const { onSend } = open({ to: 'anna@example.com', subject: 'Slides', text: 'I have attached the slides.' })
    send()
    expect(asked()).toHaveAccessibleName('No attachment')
    expect(asked()).toHaveTextContent('The message mentions an attachment, but nothing is attached.')
    expect(onSend).not.toHaveBeenCalled()
    // Send anyway has focus, so ↵ presses it.
    const anyway = screen.getByRole('button', { name: /Send anyway/ })
    expect(anyway).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
    expect(asked()).toBeNull()
  })

  it('asks before a reply goes to an address nobody reads, and takes it out, leaving the others', async () => {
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

  it('names every no-reply address, and sends to them anyway on ↵', async () => {
    const { onSend } = open({ to: 'Anna <anna@example.com>, do-not-reply@bank.example', bcc: 'no-reply@x.de', subject: 'Statement', text: 'Thanks.' })
    send()
    expect(asked()).toHaveTextContent('do-not-reply@bank.example, no-reply@x.de take no replies.')
    expect(screen.getByRole('button', { name: /Send anyway/ })).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
  })

  it('asks before sending from a shared mailbox Exchange last refused, and sends anyway on ↵', async () => {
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
    // A server that says it takes 10 MB, which in files is 7 MB once they are encoded.
    const tenMegabytes = (server: FakeServer) => (server.largest.a1 = 10_000_000)

    it('shows what the files come to after them', async () => {
      open({ attachments: [file('a.pdf', 1_200_000), file('b.pdf', 2_300_000)] }, {}, tenMegabytes)
      await waitFor(() => expect(total()).toHaveTextContent('3.5 MB'))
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
      await waitFor(() => expect(note()).toHaveTextContent('The attachments come to 26 MB; most mail servers take up to 25 MB.'))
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
      expect(screen.queryByText('deck.pdf')).toBeNull()
      expect(screen.getByText('notes.pdf')).toBeInTheDocument()
      expect(note()).toBeNull()
      expect(body()).toHaveFocus()
      send()
      await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))
      expect(onSend.mock.calls[0][0].attachments.map((a: Attachment) => a.filename)).toEqual(['notes.pdf'])
    })

    describe('shared as links', () => {
      const google = { ...me, kind: 'google' as const }
      const link = 'https://drive.google.com/file/d/f1/view'
      const withDrive = (server: FakeServer) => {
        tenMegabytes(server)
        server.on('POST cloud/upload', () => ({ link, scope: 'anyone' }))
      }

      it('puts the largest in Drive, its link above the signature, and sends without asking once the rest fit', async () => {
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

      it('shares a file on a right-click, and says when only the organisation’s people may open it', async () => {
        const { server } = open({ text: 'Here it is.', attachments: [file('deck.pdf', 1_000)] }, { accounts: [{ ...me, kind: 'microsoft' }] }, (server) =>
          server.on('POST cloud/upload', () => ({ link: 'https://northwind.sharepoint.com/:b:/g/deck', scope: 'organization' })),
        )
        fireEvent.contextMenu(screen.getByText('deck.pdf'))
        fireEvent.click(screen.getByRole('menuitem', { name: 'Share as a link to your OneDrive' }))
        await waitFor(() => expect(body().value).toBe('Here it is.\n\n[deck.pdf](https://northwind.sharepoint.com/:b:/g/deck) (1 KB)\n'))
        expect(server.requests('POST cloud/upload')).toHaveLength(1)
        expect(screen.getByText('Your organisation allows no links for anyone, so only its people can open them.')).toBeInTheDocument()
      })

      it('offers to sign in again where Google hasn’t allowed it, and shares it once it has', async () => {
        let allowed = false
        const { server } = open({ text: 'Hi', attachments: [file('deck.pdf', 8_000_000)] }, { accounts: [google] }, (server) => {
          tenMegabytes(server)
          server.on('POST cloud/upload', () => {
            if (!allowed) throw Object.assign(new Refusal('Google hasn’t allowed Dispatch to put files in this account’s Drive.', 403), { access: 'google' })
            return { link, scope: 'anyone' }
          })
          server.on('POST oauth', () => ({ state: 'again' }))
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
        fireEvent.contextMenu(screen.getByText('deck.pdf'))
        expect(screen.queryByRole('menuitem', { name: /Share as a link/ })).toBeNull()
      })
    })

    it('asks again once other files are added after sending anyway was chosen', async () => {
      const { onSend } = open({ to: 'anna@example.com', subject: 'Deck', attachments: [file('deck.pdf', 8_000_000)] }, {}, tenMegabytes)
      await waitFor(() => expect(note()).not.toBeNull())
      send()
      expect(asked()).not.toBeNull()
      // Esc rather than Send anyway: sending would close the composer.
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

    it('says so while writing, asking for the links in what was written and everyone it goes to', async () => {
      const { server } = open({ to: 'Anna <anna@example.com>', cc: 'mia@partner.de', text: `See [Q3 Budget](${link}).\n\n> https://docs.google.com/document/d/quoted/edit` }, {}, notShared)
      await waitFor(() => expect(screen.getByText('“Q3 Budget” isn’t shared with mia@partner.de.')).toBeInTheDocument(), { timeout: 2000 })
      expect(server.requests('POST links/access').at(-1)!.body).toEqual({ account: 'a1', links: [link], recipients: ['anna@example.com', 'mia@partner.de'] })
      const opened = vi.spyOn(window, 'open').mockReturnValue(null)
      fireEvent.click(screen.getByRole('button', { name: 'Open it to share it' }))
      expect(opened).toHaveBeenCalledWith(link, '_blank', 'noreferrer')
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
    const { onSend } = open({ to: 'anna@example.com', subject: 'Re: Slides', text: 'Thanks!\n\n-- \nMe, attachments scanned\n\nOn Friday, Anna wrote:\n> See attached.' })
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

  it('asks about the attachment, then the subject, then sends, asking each only once', async () => {
    const { onSend } = open({ to: 'anna@example.com', text: 'See attached.' })
    send()
    expect(asked()).toHaveAccessibleName('No attachment')
    fireEvent.click(screen.getByRole('button', { name: /Send anyway/ }))
    expect(asked()).toHaveAccessibleName('No subject')
    expect(screen.getByRole('button', { name: /Send anyway/ })).toHaveFocus()
    fireEvent.keyDown(asked()!, { key: 'Escape' })
    send()
    expect(asked()).toHaveAccessibleName('No subject')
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
