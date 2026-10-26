import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { account, day, FakeServer, mail, Refusal } from '../../../test/fake-backend'
import type { Message, Summary } from '../api'
import { applyAppearance } from './appearance'
import { bodyStore, type Bodies } from './bodies'
import { Avatar, forgetMissingPictures, Reader, SignedMark, type ReaderControl } from './Reader'
import { threadsOf } from './threads'
import { backArrows, SecurityNote } from './MessageBody'

// The window that opens the UI hands it the server's token, which links to attachments carry.
vi.hoisted(() => sessionStorage.setItem('token', 'secret'))

const me = account('a1', 'me@example.com', 'Me')
const anna = { name: 'Anna Schmidt', address: 'anna@example.com' }
const ben = { name: 'Ben Okafor', address: 'ben@example.com' }
const shop = { name: 'Shop News', address: 'news@shop.example' }
const self = { name: 'Me', address: 'me@example.com' }

function open(messages: Summary[], props: Partial<ComponentProps<typeof Reader>> = {}, bodies: Record<string, Partial<Message>> = {}, prepare = (_: FakeServer) => {}) {
  const server = new FakeServer({ accounts: [me], mail: messages }).install()
  for (const [id, body] of Object.entries(bodies)) server.bodies.set(id, body)
  prepare(server)
  const [thread] = threadsOf(messages.filter((m) => m.folder === 'INBOX'))
  const actions = { onLoaded: vi.fn(), onTrust: vi.fn(), onReply: vi.fn() }
  render(<Reader thread={thread} conversation={null} account={me} bodies={bodyStore()} imagesFrom={[]} {...actions} {...props} />)
  return { server, thread, ...actions }
}

const opened = () => [...document.querySelectorAll('.message:not(.folded)')]
const folded = () => [...document.querySelectorAll<HTMLElement>('.message.folded')]
const fetched = (server: FakeServer) => server.requests('GET message').map((c) => Number(c.params.get('uid')))
const frame = () => screen.getByTitle('Message') as HTMLIFrameElement

/** A conversation of three: an old one read, an unread reply, and my answer, newest. */
function conversation() {
  return [
    mail({ subject: 'Lunch?', messageId: '<1@test>', from: anna, seen: true, date: day(1), snippet: 'Do you have time?' }),
    mail({ subject: 'Re: Lunch?', messageId: '<2@test>', parents: ['<1@test>'], from: ben, date: day(2), snippet: 'Count me in' }),
    mail({ subject: 'Re: Lunch?', messageId: '<3@test>', parents: ['<2@test>'], from: anna, seen: true, date: day(3), snippet: 'See you there' }),
  ]
}

afterEach(() => {
  applyAppearance()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('the conversation', () => {
  it('opens the unread messages and the newest, and folds the others to a line', async () => {
    const messages = conversation()
    const { server } = open(messages)
    expect(screen.getByRole('heading', { name: 'Lunch?' })).toBeInTheDocument()
    expect(opened()).toHaveLength(2)
    expect(folded()).toHaveLength(1)
    expect(folded()[0]).toHaveTextContent('Anna Schmidt')
    expect(folded()[0]).toHaveTextContent('Do you have time?')
    await waitFor(() => expect(fetched(server).sort()).toEqual([messages[1].uid, messages[2].uid]))
  })

  it('opens a folded message with a click, and folds it again', async () => {
    const messages = conversation()
    const { server } = open(messages)
    fireEvent.click(folded()[0])
    expect(await screen.findByText('Text of Lunch?')).toBeInTheDocument()
    expect(fetched(server)).toContain(messages[0].uid)
    expect(folded()).toHaveLength(0)
    fireEvent.click(opened()[2].querySelector('.meta')!)
    expect(folded()).toHaveLength(1)
    expect(folded()[0]).toHaveTextContent('See you there')
  })

  it('keeps the only message open', () => {
    open([mail({ seen: true })])
    const meta = opened()[0].querySelector('.meta')!
    expect(meta).not.toHaveAttribute('data-toggles')
    fireEvent.click(meta)
    expect(opened()).toHaveLength(1)
    expect(folded()).toHaveLength(0)
  })

  it('shows the whole conversation once it is looked up, my replies as Me', async () => {
    const messages = conversation()
    const mine = mail({ folder: 'Sent', subject: 'Re: Lunch?', messageId: '<4@test>', parents: ['<3@test>'], from: self, to: [anna], seen: true, date: day(4) })
    open([...messages, mine], { conversation: [...messages, mine] })
    expect(opened()).toHaveLength(2)
    expect(within(opened()[1] as HTMLElement).getByText('Me')).toBeInTheDocument()
    expect(opened()[1]).toHaveTextContent('to Anna Schmidt')
    expect(folded().map((f) => f.querySelector('strong')!.textContent)).toEqual(['Anna Schmidt', 'Anna Schmidt'])
  })

  it('tells a draft apart', () => {
    const first = mail({ seen: true, date: day(1) })
    const draft = mail({ draft: true, seen: true, from: self, date: day(2) })
    open([first], { conversation: [first, draft] })
    expect(opened()[1].querySelector('.draft-tag')).toHaveTextContent('Draft')
    expect(opened()[1]).toHaveClass('is-draft')
  })

  it('offers to edit or send a draft, and not for a message sent', () => {
    const first = mail({ seen: true, date: day(1) })
    const draft = mail({ draft: true, seen: true, from: self, date: day(2) })
    const onDraft = vi.fn()
    open([first], { conversation: [first, draft], onDraft })
    expect(opened()[0].querySelector('.draft-actions')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Edit draft' }))
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(onDraft.mock.calls.map(([m, send]) => [m.id, send])).toEqual([[draft.id, false], [draft.id, true]])
  })

  it('deletes a draft in the conversation', () => {
    const first = mail({ seen: true, date: day(1) })
    const draft = mail({ draft: true, seen: true, from: self, date: day(2) })
    const onDiscard = vi.fn()
    open([first], { conversation: [first, draft], onDraft: vi.fn(), onDiscard })
    fireEvent.click(screen.getByRole('button', { name: 'Delete draft' }))
    expect(onDiscard.mock.calls.map(([m]) => m.id)).toEqual([draft.id])
  })

  it('names each message for a screen reader by who wrote it and when, and says a folded one is folded', () => {
    open(conversation())
    expect(opened()[0]).toHaveAccessibleName(/^From Ben Okafor, /)
    expect(screen.getByRole('region', { name: /^From Anna Schmidt, / })).toBe(opened()[1])
    expect(folded()[0]).toHaveAttribute('aria-expanded', 'false')
  })

  it('reads out the message N and P move to, as focus stays on the page', () => {
    const c = { current: null as ReaderControl | null }
    open(conversation(), { control: c })
    const status = document.querySelector('.conversation + [aria-live="polite"]')
    expect(status).toHaveTextContent(/^Message 2 of 3, From Ben Okafor, /)
    expect(document.querySelector('[aria-current="true"]')).toBe(opened()[0])
    act(() => void c.current!.act('next-message'))
    expect(status).toHaveTextContent(/^Message 3 of 3, From Anna Schmidt, /)
  })

  it('keeps the message it was opened from the one N and P are on, with an answer after it', () => {
    const first = mail({ seen: true, date: day(1) })
    const answer = mail({ seen: true, from: self, date: day(2) })
    const c = { current: null as ReaderControl | null }
    open([first], { conversation: [first, answer], control: c })
    expect(c.current!.focused()).toBe(first)
    expect(opened()).toHaveLength(2)
  })

  it('says nothing about images in a draft', async () => {
    const first = mail({ seen: true, date: day(1) })
    const draft = mail({ folder: 'Drafts', draft: true, seen: true, from: self, date: day(2), messageId: '<d@test>' })
    open([first, draft], { conversation: [first, draft] }, { '<d@test>': { html: '<html><body><img src="https://images.example.com/a.png"></body></html>' } })
    await waitFor(() => expect(opened()[1].querySelector('iframe')).not.toBeNull())
    expect(screen.queryByText(/Images are off/)).toBeNull()
  })

  it('shows a folded draft as Draft', () => {
    const first = mail({ seen: true, date: day(1) })
    const draft = mail({ draft: true, seen: true, from: self, date: day(2), snippet: 'half a thought' })
    const last = mail({ seen: true, date: day(3) })
    open([first], { conversation: [first, draft, last] })
    expect(folded()[0]).toHaveTextContent('Draft')
    expect(folded()[0]).not.toHaveTextContent('half a thought')
  })

  it('says who a message went to', () => {
    open([mail({ to: [anna, { address: 'ben@example.com' }] })])
    expect(document.querySelector('.message .who .small')).toHaveTextContent(/^to Anna Schmidt, ben@example\.com$/)
  })

  it('shows whoever a name in the header names in the person panel, and their menu on a right-click', () => {
    const onPerson = vi.fn()
    const onPersonMenu = vi.fn()
    const team = { name: 'Team', address: 'team@example.com' }
    open([mail({ from: anna, to: [team, ben] })], { onPerson, onPersonMenu })
    const header = document.querySelector('.message .meta') as HTMLElement
    fireEvent.click(within(header).getByRole('button', { name: 'Anna Schmidt' }))
    expect(onPerson).toHaveBeenLastCalledWith(anna)
    fireEvent.click(within(header).getByRole('button', { name: 'Team' }))
    expect(onPerson).toHaveBeenLastCalledWith(team)
    fireEvent.contextMenu(within(header).getByRole('button', { name: 'Ben Okafor' }), { clientX: 5, clientY: 6 })
    expect(onPersonMenu).toHaveBeenCalledWith(ben, { x: 5, y: 6 })
  })

  it('says who in a team sent a message on its behalf, as its Sender says', async () => {
    const support = { name: 'Support', address: 'support@example.com' }
    const onPerson = vi.fn()
    open([mail({ messageId: '<behalf@test>', from: support, to: [anna] })], { onPerson }, { '<behalf@test>': { from: support, by: ben, text: 'Sent you a new one.' } })
    await waitFor(() => expect(document.querySelector('.message .who .by')).not.toBeNull())
    const by = document.querySelector('.message .who .by') as HTMLElement
    expect(by).toHaveTextContent('by Ben Okafor')
    fireEvent.click(within(by).getByRole('button', { name: 'Ben Okafor' }))
    expect(onPerson).toHaveBeenCalledWith(ben)
  })

  it('says when a message went to undisclosed recipients', () => {
    open([mail({ to: [] })])
    expect(screen.getByText('to undisclosed recipients')).toBeInTheDocument()
  })

  it('shows whom a message was copied to, and blind copied to', async () => {
    const carol = { name: 'Carol Diaz', address: 'carol@example.com' }
    const dan = { name: 'Dan Lee', address: 'dan@example.com' }
    open([mail({ messageId: '<cc@test>', to: [anna] })], {}, { '<cc@test>': { cc: [carol], bcc: [dan] } })
    await waitFor(() => expect([...document.querySelectorAll('.copied')].map((e) => e.textContent)).toEqual(['cc Carol Diaz', 'bcc Dan Lee']))
  })

  it('shows no copy line for a message nobody was copied on', async () => {
    const { server } = open([mail({ messageId: '<plain@test>', to: [anna] })])
    await waitFor(() => expect(fetched(server)).toHaveLength(1))
    expect(document.querySelector('.copied')).toBeNull()
  })

  it('names the subject of a conversation without one', () => {
    open([mail({ subject: '' })])
    expect(screen.getByRole('heading', { name: '(no subject)' })).toBeInTheDocument()
  })

  it('selects the title, and nothing below it, at a double-click beside it', () => {
    open([mail({ subject: 'WG: Team Weekly' })])
    const title = screen.getByRole('heading', { name: 'WG: Team Weekly' })
    // jsdom lays nothing out, so it selects nothing at a double-click: given here is what Chromium selects at one in the
    // space right of the title, from the title's end to the start of the message below, which copies as two newlines.
    const gap = document.createRange()
    gap.setStart(title.firstChild!, 'WG: Team Weekly'.length)
    gap.setEnd(opened()[0].querySelector('.avatar')!, 0)
    getSelection()!.removeAllRanges()
    getSelection()!.addRange(gap)
    fireEvent.doubleClick(title)
    expect(getSelection()!.getRangeAt(0).toString()).toBe('WG: Team Weekly')
    expect(title.contains(getSelection()!.getRangeAt(0).endContainer)).toBe(true)
  })

  it('shows the sender’s initials, covered by their picture once it loads', () => {
    open([mail({ from: anna, seen: true })])
    const avatar = opened()[0].querySelector('.avatar')!
    expect(avatar).toHaveTextContent('AS')
    const picture = avatar.querySelector('img')!
    expect(picture.getAttribute('src')).toBe('/api/picture?address=anna%40example.com&token=secret')
    expect(picture).toHaveAttribute('alt', '')
    expect(picture).not.toHaveClass('loaded')
    fireEvent.load(picture)
    expect(picture).toHaveClass('loaded')
  })

  it('does not ask again for the picture of someone it found none for', () => {
    forgetMissingPictures()
    const person = { name: 'Anna Schmidt', address: 'anna@example.com' }
    const first = render(<Avatar person={person} />)
    fireEvent.error(first.container.querySelector('img')!)
    first.unmount()
    // Another list showing her, or the same one again, has her initials alone.
    const again = render(<Avatar person={person} />)
    expect(again.container.querySelector('img')).toBeNull()
    expect(again.container.querySelector('.avatar')).toHaveTextContent('AS')
    again.unmount()
    // Others are asked for as before, and everyone again after ten minutes.
    expect(render(<Avatar person={{ name: 'Ben', address: 'ben@example.com' }} />).container.querySelector('img')).not.toBeNull()
    vi.useFakeTimers({ now: Date.now() + 11 * 60_000, toFake: ['Date'] })
    expect(render(<Avatar person={person} />).container.querySelector('img')).not.toBeNull()
    vi.useRealTimers()
    forgetMissingPictures()
  })

  it('keeps the initials of a sender without a picture or an address', () => {
    open([mail({ from: anna, seen: true, date: day(1) })], { conversation: [mail({ from: anna, seen: true, date: day(1) }), mail({ from: { name: 'Nobody' }, seen: true, date: day(2) })] })
    const [known, unknown] = [...document.querySelectorAll('.avatar')]
    fireEvent.error(known.querySelector('img')!)
    expect(known.querySelector('img')).not.toHaveClass('loaded')
    expect(unknown).toHaveTextContent('N')
    expect(unknown.querySelector('img')).toBeNull()
  })
})

describe('a message', () => {
  it('tells the app what it loaded', async () => {
    const message = mail({ subject: 'Hello' })
    const { onLoaded } = open([message])
    await waitFor(() => expect(onLoaded).toHaveBeenCalledTimes(1))
    expect(onLoaded).toHaveBeenCalledWith(message, expect.objectContaining({ subject: 'Hello', text: 'Text of Hello' }))
  })

  it('shows at once a body fetched ahead', async () => {
    const message = mail({ subject: 'Ahead' })
    new FakeServer({ accounts: [me], mail: [message] }).install()
    const bodies = bodyStore()
    await bodies.get(message)
    const { server, onLoaded } = open([message], { bodies })
    expect(screen.getByText('Text of Ahead')).toBeInTheDocument()
    expect(document.querySelector('.spinner')).toBeNull()
    await waitFor(() => expect(onLoaded).toHaveBeenCalledWith(message, expect.objectContaining({ text: 'Text of Ahead' })))
    expect(fetched(server)).toEqual([])
  })

  it('says above it why it may not be from whom it says', async () => {
    const message = mail({ messageId: '<phish@test>' })
    const hints = ["This says it's from PayPal, but it was sent from random.ru.", 'Replies would go to help@random.ru, not to random.ru.']
    open([message], {}, { '<phish@test>': { hints } })
    const note = await screen.findByRole('note', { name: 'Reasons to be careful' })
    expect(note).toHaveTextContent(hints[0])
    expect(note).toHaveTextContent(hints[1])
  })

  it('says nothing of the kind about other mail', async () => {
    open([mail({ subject: 'Hello' })])
    await screen.findByText('Text of Hello')
    expect(screen.queryByRole('note')).toBeNull()
  })

  it('turns links in plain text into links, without the punctuation after them', async () => {
    const message = mail({ messageId: '<links@test>' })
    open([message], {}, { '<links@test>': { text: 'Read https://example.com/page. Or (http://example.org/a?b=1), not ftp://example.net.' } })
    const link = await screen.findByRole('link', { name: 'https://example.com/page' })
    expect(link).toHaveAttribute('href', 'https://example.com/page')
    expect(link).toHaveAttribute('target', '_blank')
    expect(screen.getByRole('link', { name: 'http://example.org/a?b=1' })).toHaveAttribute('href', 'http://example.org/a?b=1')
    expect(screen.getAllByRole('link')).toHaveLength(2)
  })

  it('hides the earlier messages a reply quotes behind •••, and shows them on asking', async () => {
    const message = mail({ messageId: '<reply@test>' })
    open([message], {}, { '<reply@test>': { text: 'Count me in.\n\nOn Tue, Anna wrote:\n> Lunch on Friday?' } })
    await screen.findByText('Count me in.')
    expect(screen.queryByText(/Lunch on Friday/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Show quoted text' }))
    expect(screen.getByText(/Lunch on Friday/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Hide quoted text' }))
    expect(screen.queryByText(/Lunch on Friday/)).toBeNull()
  })

  it('shows no ••• for mail without a quote at its end', async () => {
    open([mail({ messageId: '<plain@test>' })], {}, { '<plain@test>': { text: 'Just a note.' } })
    await screen.findByText('Just a note.')
    expect(screen.queryByRole('button', { name: 'Show quoted text' })).toBeNull()
  })

  it('links to the page the message points to, as Gmail’s buttons do', async () => {
    const message = mail({ messageId: '<pr@test>' })
    open([message], {}, { '<pr@test>': { text: 'A review was requested.', action: { name: 'View Pull Request', url: 'https://github.com/fynsta/dispatch/pull/7' } } })
    const link = await screen.findByRole('link', { name: /View Pull Request on github\.com/ })
    expect(link).toHaveAttribute('href', 'https://github.com/fynsta/dispatch/pull/7')
    expect(link).toHaveAttribute('target', '_blank')
  })

  it('shows the error when a message cannot be loaded', async () => {
    open([mail()], {}, {}, (server) =>
      server.on('GET message', () => {
        throw new Refusal('This message is gone; it may have been moved.')
      }),
    )
    expect(await screen.findByText('This message is gone; it may have been moved.')).toBeInTheDocument()
  })

  it('links to its attachments with their sizes', async () => {
    const message = mail({ messageId: '<files@test>' })
    open([message], {}, {
      '<files@test>': {
        attachments: [
          { index: 0, filename: 'q3.csv', contentType: 'text/csv', size: 512 },
          { index: 1, filename: 'report.pdf', contentType: 'application/pdf', size: 20_480 },
          { index: 3, filename: 'video.mov', contentType: 'video/quicktime', size: 3.5 * 1048576 },
        ],
      },
    })
    const csv = await screen.findByRole('link', { name: /q3\.csv/ })
    expect(csv).toHaveAttribute('href', `/api/attachment?account=a1&folder=INBOX&uid=${message.uid}&index=0&token=secret`)
    expect(csv).toHaveAttribute('download', 'q3.csv')
    expect(csv).toHaveTextContent('512 B')
    expect(screen.getByRole('link', { name: /report\.pdf/ })).toHaveTextContent('20 KB')
    expect(screen.getByRole('link', { name: /video\.mov/ })).toHaveAttribute('href', expect.stringContaining('index=3'))
    expect(screen.getByRole('link', { name: /video\.mov/ })).toHaveTextContent('3.5 MB')
  })

  it('shows attachments in Quick Look with its button or Space, where the Mac app offers it', async () => {
    const message = mail({ messageId: '<files@test>' })
    const onQuickLook = vi.fn()
    open([message], { onQuickLook }, { '<files@test>': { attachments: [{ index: 1, filename: 'q3.csv', contentType: 'text/csv', size: 512 }] } })
    fireEvent.click(await screen.findByRole('button', { name: 'Quick Look q3.csv' }))
    expect(onQuickLook).toHaveBeenCalledWith(message, 1)
    fireEvent.keyDown(screen.getByRole('link', { name: /q3\.csv/ }), { key: ' ' })
    expect(onQuickLook).toHaveBeenCalledTimes(2)
  })

  it('offers Save all under more than one attachment', async () => {
    const message = mail({ messageId: '<files@test>' })
    const onSaveAll = vi.fn()
    open([message], { onSaveAll }, {
      '<files@test>': {
        attachments: [
          { index: 0, filename: 'q3.csv', contentType: 'text/csv', size: 512 },
          { index: 1, filename: 'report.pdf', contentType: 'application/pdf', size: 20_480 },
        ],
      },
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Save all' }))
    expect(onSaveAll).toHaveBeenCalledWith(message)
  })

  it('opens a menu on a right-click on an attachment, with Quick Look, Save and Save all, and none elsewhere', async () => {
    const message = mail({ messageId: '<files@test>' })
    const onQuickLook = vi.fn()
    const onSaveAll = vi.fn()
    open([message], { onQuickLook, onSaveAll }, {
      '<files@test>': {
        text: 'See attached.',
        attachments: [
          { index: 0, filename: 'q3.csv', contentType: 'text/csv', size: 512 },
          { index: 1, filename: 'report.pdf', contentType: 'application/pdf', size: 20_480 },
        ],
      },
    })
    const file = await screen.findByRole('link', { name: /report\.pdf/ })
    fireEvent.contextMenu(screen.getByText('See attached.'))
    expect(screen.queryByRole('menu')).toBeNull()
    fireEvent.contextMenu(file)
    expect(screen.getAllByRole('menuitem').map((b) => b.firstChild?.textContent)).toEqual(['Quick Look', 'Save…', 'Save all 2 attachments…'])
    fireEvent.click(screen.getByRole('menuitem', { name: /^Quick Look/ }))
    expect(onQuickLook).toHaveBeenCalledWith(message, 1)
    fireEvent.contextMenu(file)
    fireEvent.click(screen.getByRole('menuitem', { name: /^Save all 2 attachments/ }))
    expect(onSaveAll).toHaveBeenCalledWith(message)
  })

  it('opens a menu on a right-click on a link in plain text, to open or copy it', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.assign(navigator, { clipboard: { writeText } })
    open([mail({ messageId: '<links@test>' })], {}, { '<links@test>': { text: 'Read https://example.com/page.' } })
    const link = await screen.findByRole('link', { name: 'https://example.com/page' })
    fireEvent.contextMenu(link)
    expect(screen.getAllByRole('menuitem').map((b) => b.firstChild?.textContent)).toEqual(['Open link', 'Copy link'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Copy link' }))
    expect(writeText).toHaveBeenCalledWith('https://example.com/page')
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('opens a menu on a right-click on the title of a feed’s item, to open its page as a click does, behind Dispatch, or copy it', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.assign(navigator, { clipboard: { writeText } })
    const onOpenLink = vi.fn()
    const onOpenAs = vi.fn()
    open([mail({ subject: 'Senate splits', link: 'https://www.natesilver.net/p/splits' })], { onOpenLink, onOpenAs })
    fireEvent.contextMenu(await screen.findByRole('link', { name: 'Senate splits' }))
    expect(screen.getAllByRole('menuitem').map((b) => b.firstChild?.textContent)).toEqual(['Open link', 'Open behind Dispatch', 'Copy link'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open behind Dispatch' }))
    expect(onOpenAs).toHaveBeenCalledWith('https://www.natesilver.net/p/splits', true)
    fireEvent.contextMenu(screen.getByRole('link', { name: 'Senate splits' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open link' }))
    expect(onOpenLink).toHaveBeenCalledWith('https://www.natesilver.net/p/splits')
    fireEvent.contextMenu(screen.getByRole('link', { name: 'Senate splits' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Copy link' }))
    expect(writeText).toHaveBeenCalledWith('https://www.natesilver.net/p/splits')
  })

  it('offers Open in front in place of Open behind Dispatch where pages open behind it', async () => {
    const onOpenAs = vi.fn()
    open([mail({ subject: 'Senate splits', link: 'https://www.natesilver.net/p/splits' })], { onOpenLink: vi.fn(), onOpenAs, opensBehind: true })
    fireEvent.contextMenu(await screen.findByRole('link', { name: 'Senate splits' }))
    expect(screen.getAllByRole('menuitem').map((b) => b.firstChild?.textContent)).toEqual(['Open link', 'Open in front', 'Copy link'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open in front' }))
    expect(onOpenAs).toHaveBeenCalledWith('https://www.natesilver.net/p/splits', false)
  })

  it('offers no Open behind Dispatch where the browser can’t be kept behind', async () => {
    open([mail({ messageId: '<links@test>' })], {}, { '<links@test>': { text: 'Read https://example.com/page.' } })
    fireEvent.contextMenu(await screen.findByRole('link', { name: 'https://example.com/page' }))
    expect(screen.getAllByRole('menuitem').map((b) => b.firstChild?.textContent)).toEqual(['Open link', 'Copy link'])
  })

  it('offers no Save all under one attachment', async () => {
    open([mail({ messageId: '<files@test>' })], { onSaveAll: vi.fn() }, { '<files@test>': { attachments: [{ index: 0, filename: 'q3.csv', contentType: 'text/csv', size: 512 }] } })
    await screen.findByRole('link', { name: /q3\.csv/ })
    expect(screen.queryByRole('button', { name: 'Save all' })).toBeNull()
  })

  it('offers no Quick Look in a browser', async () => {
    open([mail({ messageId: '<files@test>' })], {}, { '<files@test>': { attachments: [{ index: 0, filename: 'q3.csv', contentType: 'text/csv', size: 512 }] } })
    await screen.findByRole('link', { name: /q3\.csv/ })
    expect(screen.queryByRole('button', { name: /Quick Look/ })).toBeNull()
  })

  it('marks a password-protected file, which nothing has checked', async () => {
    const files = [{ index: 0, filename: 'invoice.zip', contentType: 'application/zip', size: 512, locked: true }, { index: 1, filename: 'q3.csv', contentType: 'text/csv', size: 512 }]
    open([mail({ messageId: '<files@test>' })], {}, { '<files@test>': { attachments: files } })
    expect(await screen.findByRole('link', { name: /invoice\.zip/ })).toHaveAttribute('title', 'Password-protected: nothing has checked what is in it')
    expect(screen.getByLabelText('Password-protected')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /q3\.csv/ })).not.toHaveAttribute('title')
  })
})

describe('the reply hint', () => {
  it('names whom R answers', () => {
    const { onReply } = open([mail({ from: anna })])
    const hint = screen.getByRole('button', { name: /^Reply to Anna Schmidt/ })
    fireEvent.click(hint)
    expect(onReply).toHaveBeenCalledWith('reply')
  })

  it('names the other side when the newest message is mine', () => {
    const messages = conversation()
    const mine = mail({ folder: 'Sent', subject: 'Re: Lunch?', parents: ['<3@test>'], from: self, to: [ben], seen: true, date: day(4) })
    open(messages, { conversation: [...messages, mine] })
    expect(screen.getByRole('button', { name: /^Reply to Anna Schmidt/ })).toBeInTheDocument()
  })

  it('names whom I wrote to when the conversation is all mine', () => {
    open([mail({ from: self, to: [ben], seen: true })])
    expect(screen.getByRole('button', { name: /^Reply to Ben Okafor/ })).toBeInTheDocument()
  })
})

describe('what prints', () => {
  const control = () => ({ current: null }) as { current: ReaderControl | null }
  const shown = (c: ReturnType<typeof control>) => c.current!.printable().messages.map((m) => m.snippet)

  it('is every message, folded or not, but drafts', () => {
    const messages = conversation()
    const draft = mail({ folder: 'Drafts', subject: 'Re: Lunch?', parents: ['<3@test>'], from: self, draft: true, seen: true, date: day(4), snippet: 'Unsent' })
    const c = control()
    open(messages, { conversation: [...messages, draft], control: c })
    expect(folded()).not.toHaveLength(0)
    expect(shown(c)).toEqual(['Do you have time?', 'Count me in', 'See you there'])
  })

  it('is just the message N and P are on, when one is asked for', () => {
    const c = control()
    open(conversation(), { control: c })
    expect(c.current!.printable(true).messages.map((m) => m.snippet)).toEqual(['Count me in'])
    act(() => void c.current!.act('previous-message'))
    expect(c.current!.printable(true).messages.map((m) => m.snippet)).toEqual(['Do you have time?'])
  })

  it('has images where the reader shows them: once asked for, or from a trusted sender', async () => {
    const message = mail({ from: shop, messageId: '<html@test>' })
    const c = control()
    open([message], { control: c }, { '<html@test>': { html: '<img src="https://images.example.com/a.png">' } })
    const body = { from: shop } as Message
    expect(c.current!.printable().images(message, body)).toBe(false)
    fireEvent.click(await screen.findByRole('button', { name: 'Show' }))
    expect(c.current!.printable().images(message, body)).toBe(true)
  })

  it('has the images of senders always allowed', () => {
    const message = mail({ from: shop })
    const c = control()
    open([message], { control: c, imagesFrom: ['news@shop.example'] })
    expect(c.current!.printable().images(message, { from: shop } as Message)).toBe(true)
  })
})

describe('signed and encrypted mail', () => {
  it('says quietly that it was encrypted, while that holds', () => {
    render(<SecurityNote security={{ signed: { address: 'alice@example.test', name: 'Alice Example', ok: true }, encrypted: { ok: true } }} />)
    expect(screen.getByRole('note')).toHaveTextContent('Encrypted')
    expect(document.querySelector('.caution')).toBeNull()
  })

  it('marks a held signature beside the sender with who signed it on hover', async () => {
    const bodies = { ready: () => ({ security: { signed: { address: 'alice@example.test', name: 'Alice Example', ok: true } } }), get: async () => ({ security: { signed: { address: 'alice@example.test', name: 'Alice Example', ok: true } } }) }
    render(<SignedMark summary={{ id: 'x' } as Summary} bodies={bodies as unknown as Bodies} />)
    expect(screen.getByRole('img')).toHaveAttribute('title', 'Signed by Alice Example · alice@example.test')
  })

  it('cautions when a signature doesn’t hold, or the message can’t be opened', () => {
    render(
      <SecurityNote
        security={{
          signed: { address: 'alice@example.test', name: null, ok: false, problem: 'It was changed after it was signed.' },
          encrypted: { ok: false, problem: 'It was encrypted for a certificate that isn’t in Dispatch.' },
        }}
      />,
    )
    expect(screen.getByRole('note')).toHaveTextContent(
      'The signature doesn’t hold. It was changed after it was signed.This message is encrypted, and Dispatch can’t open it. It was encrypted for a certificate that isn’t in Dispatch.',
    )
    expect(document.querySelector('.secured')).toBeNull()
  })
})

describe('find', () => {
  /** The CSS Custom Highlight API, as Chromium has it and jsdom doesn't, in `view`: what is marked, by name. */
  function highlights(view: Window = window) {
    const marked = new Map<string, Set<Range>>()
    const own = (view as Window & { CSS?: typeof CSS }).CSS
    const css = { ...own, escape: own?.escape ?? ((s: string) => s), highlights: marked }
    if (view === window) vi.stubGlobal('CSS', css)
    else Object.assign(view, { CSS: css })
    Object.assign(view, {
      Highlight: class extends Set<Range> {
        constructor(...ranges: Range[]) {
          super(ranges)
        }
      },
    })
    return (name: string) => [...(marked.get(name) ?? [])].map((r) => r.toString())
  }
  const bar = () => screen.queryByRole('search', { name: 'Find' })
  const field = () => screen.getByRole('textbox', { name: 'Find' }) as HTMLInputElement
  const count = () => bar()!.querySelector('[aria-live]')!.textContent
  const key = (key: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(field(), { key, ...init })

  it('finds in every message of the conversation, folded ones too, marking each and going between them', async () => {
    const marked = highlights()
    const c = { current: null as ReaderControl | null }
    open(conversation(), { control: c })
    expect(bar()).toBeNull()
    act(() => void c.current!.act('find'))
    expect(field()).toHaveFocus()
    fireEvent.change(field(), { target: { value: 'lunch' } })
    // The folded message opens, so what it says is found too.
    await waitFor(() => expect(folded()).toHaveLength(0))
    await waitFor(() => expect(count()).toBe('1 of 3'))
    expect(marked('find-current')).toEqual(['Lunch'])
    expect(marked('find')).toEqual(['Lunch', 'Lunch'])
    key('Enter')
    expect(count()).toBe('2 of 3')
    key('Enter', { shiftKey: true })
    key('Enter', { shiftKey: true })
    expect(count()).toBe('3 of 3')
    key('g', { metaKey: true })
    expect(count()).toBe('1 of 3')
    fireEvent.change(field(), { target: { value: 'nowhere' } })
    expect(count()).toBe('Not found')
    expect(marked('find-current')).toEqual([])
    key('Escape')
    expect(bar()).toBeNull()
    expect(marked('find')).toEqual([])
  })

  it('goes to a footnote from its number in the text, and back, and shows each there', async () => {
    // Substack's footnotes, as its feeds carry them.
    const note =
      '<p>The median margin gap<a class="footnote-anchor" id="footnote-anchor-1" href="#footnote-1" target="_self">1</a> drops.</p>' +
      '<div class="footnote"><a id="footnote-1" href="#footnote-anchor-1" class="footnote-number" target="_self">1</a><div class="footnote-content"><p>Between major statewide contests.</p></div></div>'
    open([mail({ messageId: '<notes@test>' })], {}, { '<notes@test>': { html: note } })
    await waitFor(() => expect(frame()).toBeInTheDocument())
    // jsdom shows no srcdoc: the frame is given what Chromium would show of it, and told it has loaded.
    const doc = frame().contentDocument!
    doc.body.innerHTML = note
    fireEvent.load(frame())
    // jsdom's frame loaded, empty, before it was given the note: its ↩s are added as they would be on loading.
    backArrows(doc)
    const [mark, number] = [doc.getElementById('footnote-anchor-1')!, doc.getElementById('footnote-1')!]
    mark.scrollIntoView = vi.fn()
    number.scrollIntoView = vi.fn()
    const click = (link: Element) => link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    expect(click(mark)).toBe(false)
    expect(number.scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'smooth' })
    expect(doc.querySelector('.dispatch-arrived')).toBe(doc.querySelector('.footnote'))
    expect(click(number)).toBe(false)
    expect(mark.scrollIntoView).toHaveBeenCalled()
    expect(mark).toHaveClass('dispatch-arrived')
    // The ↩ at the note's end goes back too.
    const back = doc.querySelector('.footnote-content p a')!
    expect(back).toHaveAccessibleName('Back to the text')
    mark.classList.remove('dispatch-arrived')
    expect(click(back)).toBe(false)
    expect(mark).toHaveClass('dispatch-arrived')
    // A right-click on either shows no menu, as their addresses are only places in the mail.
    fireEvent.contextMenu(mark)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('finds in HTML mail, in its frame', async () => {
    highlights()
    const message = mail({ messageId: '<html@test>' })
    const c = { current: null as ReaderControl | null }
    open([message], { control: c }, { '<html@test>': { html: '<p>The <b>budget</b> is attached.</p>' } })
    await waitFor(() => expect(frame()).toBeInTheDocument())
    // jsdom shows no srcdoc: the frame is given what Chromium would show of it.
    frame().contentDocument!.body.innerHTML = '<p>The <b>budget</b> is attached.</p><style>.budget {}</style>'
    const marked = highlights(frame().contentWindow!)
    act(() => void c.current!.act('find'))
    fireEvent.change(field(), { target: { value: 'budget' } })
    await waitFor(() => expect(count()).toBe('1 of 1'))
    expect(marked('find-current')).toEqual(['budget'])
  })
})

