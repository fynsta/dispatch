import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, describe, expect, it, vi, beforeEach } from 'vitest'
import { account, day, FakeServer, mail, Refusal, type Call } from '../../../test/fake-backend'
import { framed } from '../../../test/frames'
import { highlights } from '../../../test/highlights'
import { applyAppearance } from '../appearance'
import { DEFAULT_SETTINGS } from '../../../server/api/settings.ts'
import { bodyStore, type Bodies } from './bodies'
import { Reader, SignedMark, type ReaderAction, type ReaderControl } from './Reader'
import { useImages } from './reading'
import { threadsOf } from './threads'
import { SecurityNote } from './SecurityNote'
import { hasRemoteContent } from './images'
import { frameStyle, keepSizes, opensOutside, readOnly } from './MailFrame'
import { linkText } from './links'
import { keyOf } from '../keys'
import type { Message, Summary } from '../../../server/api/mail.ts'
import { ownBy } from '../../../server/text/addresses.ts'
import { inOrganisationOf } from '../../../server/net/hosts.ts'

vi.hoisted(() => sessionStorage.setItem('token', 'secret'))

const me = account('a1', 'me@example.com', 'Me')
const anna = { name: 'Anna Schmidt', address: 'anna@example.com' }
const ben = { name: 'Ben Okafor', address: 'ben@example.com' }
const shop = { name: 'Shop News', address: 'news@shop.example' }
const self = { name: 'Me', address: 'me@example.com' }

function open(messages: Summary[], { always = false, imagesFrom = [], own = [], scroller, ...props }: Partial<ComponentProps<typeof Reader>> & { always?: boolean; imagesFrom?: string[]; own?: string[]; scroller?: HTMLElement } = {}, bodies: Record<string, Partial<Message>> = {}, prepare = (_: FakeServer) => {}) {
  const server = new FakeServer({ accounts: [me], mail: messages }).install()
  for (const [id, body] of Object.entries(bodies)) server.bodies.set(id, body)
  prepare(server)
  let [thread] = threadsOf(messages.filter((m) => m.folder === 'INBOX'))
  const actions = { onLoaded: vi.fn(), onTrust: vi.fn(), onReply: vi.fn(), onUntranslated: vi.fn() }
  function WithImages() {
    const images = useImages(always, imagesFrom, inOrganisationOf(own), actions.onTrust)
    return <Reader thread={thread} conversation={thread.messages} isOwn={ownBy([me.email])} bodies={bodyStore()} images={images} {...actions} {...props} />
  }
  const { rerender } = render(<WithImages />, scroller && { container: document.body.appendChild(scroller) })
  function arrive(message: Summary) {
    server.mail.push(message)
    ;[thread] = threadsOf([...thread.messages, message])
    rerender(<WithImages />)
  }
  return { server, thread, arrive, ...actions }
}

const opened = () => [...document.querySelectorAll('.reader-message:not(.folded)')]
const folded = () => [...document.querySelectorAll<HTMLElement>('.reader-message.folded')]
const markedNew = () => [...document.querySelectorAll('.reader-message')].map((m) => m.querySelector('.reader-new-tag')?.textContent ?? null)
const fetched = (server: FakeServer) => server.requests('GET message').map((c) => Number(c.params.get('uid')))
const frame = () => screen.getByTitle('Message') as HTMLIFrameElement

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

  it('marks the messages that were unread as New', () => {
    open(conversation())
    expect(markedNew()).toEqual([null, 'New', null])
  })

  it('keeps a New message marked once folded', () => {
    open(conversation())
    fireEvent.click(opened()[0].querySelector('.meta')!)
    expect(folded()).toHaveLength(2)
    expect(markedNew()).toEqual([null, 'New', null])
  })

  it('marks none where every message is new', () => {
    open(conversation().map((m) => ({ ...m, seen: false })))
    expect(markedNew()).toEqual([null, null, null])
  })

  it('marks mail that arrives while it shows as New, and keeps it open', () => {
    const { arrive } = open(conversation().map((m) => ({ ...m, seen: true })))
    arrive(mail({ subject: 'Re: Lunch?', messageId: '<4@test>', parents: ['<3@test>'], from: ben, date: day(4) }))
    arrive(mail({ subject: 'Re: Lunch?', messageId: '<5@test>', parents: ['<4@test>'], from: anna, date: day(5) }))
    expect(markedNew()).toEqual([null, null, null, 'New', 'New'])
    expect(opened()).toHaveLength(3)
  })

  it('says on a folded message how many files it holds', async () => {
    const [first, ...rest] = conversation()
    const files = [{ name: 'menu.pdf', size: 10, type: 'application/pdf' }, { name: 'map.png', size: 10, type: 'image/png' }]
    open([{ ...first, files }, ...rest])
    expect(folded()[0].querySelector('.folded-files')).toHaveAccessibleName('2 attachments')
    expect(folded()[0].querySelector('.folded-files')).toHaveTextContent('2')
    expect(opened()[0].querySelector('.folded-files')).toBeNull()
  })

  it('opens and folds a message with a click', async () => {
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

  it('shows the whole conversation once it is looked up', async () => {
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

  it('names each message for a screen reader', () => {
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

  it('scrolls the page it is on', () => {
    const c = { current: null as ReaderControl | null }
    const scroller = document.createElement('main')
    Object.defineProperties(scroller, { clientHeight: { value: 500 }, scrollHeight: { value: 3000 } })
    open(conversation(), { control: c, scroller })
    const to = (id: ReaderAction) => (act(() => void c.current!.act(id)), scroller.scrollTop)
    expect(to('scroll-end')).toBe(2500)
    expect(to('scroll-start')).toBe(0)
  })

  it('opens at the top of its page, not where the list it was opened from was scrolled to', () => {
    const scroller = document.createElement('main')
    scroller.scrollTop = 1072
    open([mail({ seen: true, date: day(1) }), mail({ seen: true, date: day(2) })], { scroller })
    expect(scroller.scrollTop).toBe(0)
  })

  describe('opened at its newest message, in a pane 782 high', () => {
    const messages = Array.from({ length: 12 }, (_, i) => mail({ seen: true, date: day(i + 1) }))
    const newest = messages.at(-1)!
    function openWithNewestAt(top: number) {
      const scroller = document.createElement('main')
      Object.defineProperty(scroller, 'clientHeight', { value: 782 })
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        return { top: this instanceof HTMLElement && this.dataset.id === newest.id ? top : 0 } as DOMRect
      })
      const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView')
      open(messages, { conversation: messages, scroller })
      return scrolled.mock.contexts
    }

    it('scrolls to it where the folded ones before it push it low', () => {
      expect(openWithNewestAt(608)).toEqual([document.querySelector(`[data-id="${newest.id}"]`)])
    })

    it('stays at the top where it shows high enough beneath the subject', () => {
      expect(openWithNewestAt(216)).toEqual([])
    })
  })

  describe('with mail arriving while it shows, in a pane 600 high', () => {
    const animate = vi.fn()
    const jump = () => screen.queryByRole('button', { name: '1 new message' })
    function arriveAt(top: number) {
      Element.prototype.animate = animate
      vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(prefers-reduced-motion: no-preference)', addEventListener() {}, removeEventListener() {} }))
      const late = mail({ subject: 'Re: Lunch?', messageId: '<4@test>', parents: ['<3@test>'], from: ben, date: day(4) })
      const scroller = document.createElement('main')
      const at = { top }
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        return { top: this instanceof HTMLElement && this.dataset.id === late.id ? at.top : 0, bottom: this === scroller ? 600 : 0 } as DOMRect
      })
      const { arrive } = open(conversation().map((m) => ({ ...m, seen: true })), { scroller })
      arrive(late)
      return { scroller, at, row: document.querySelector(`[data-id="${late.id}"]`)! }
    }
    afterEach(() => {
      delete (Element.prototype as Partial<Element>).animate
      animate.mockClear()
    })

    it('fades it in where it shows', () => {
      const { row } = arriveAt(300)
      expect(animate.mock.contexts).toEqual([row])
      expect(jump()).toBeNull()
    })

    it('offers to jump to it below the pane, until it is scrolled to', () => {
      const { scroller, at, row } = arriveAt(900)
      expect(animate).not.toHaveBeenCalled()
      const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView')
      fireEvent.click(jump()!)
      expect(scrolled.mock.contexts).toEqual([row])
      at.top = 300
      fireEvent.scroll(scroller)
      expect(jump()).toBeNull()
    })
  })

  it('keeps the opened message as the one N and P are on', () => {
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
    expect(document.querySelector('.reader-message .reader-who .small')).toHaveTextContent(/^to Anna Schmidt, ben@example\.com$/)
  })

  it('shows the person a header name names in the panel', () => {
    const onPerson = vi.fn()
    const onPersonMenu = vi.fn()
    const team = { name: 'Team', address: 'team@example.com' }
    open([mail({ from: anna, to: [team, ben] })], { onPerson, onPersonMenu })
    const header = document.querySelector('.reader-message .meta') as HTMLElement
    fireEvent.click(within(header).getByRole('button', { name: 'Anna Schmidt' }))
    expect(onPerson).toHaveBeenLastCalledWith(anna)
    fireEvent.click(within(header).getByRole('button', { name: 'Team' }))
    expect(onPerson).toHaveBeenLastCalledWith(team)
    fireEvent.contextMenu(within(header).getByRole('button', { name: 'Ben Okafor' }), { clientX: 5, clientY: 6 })
    expect(onPersonMenu).toHaveBeenCalledWith(ben, { x: 5, y: 6 })
  })

  it('says who sent a message on a team’s behalf', async () => {
    const support = { name: 'Support', address: 'support@example.com' }
    const onPerson = vi.fn()
    open([mail({ messageId: '<behalf@test>', from: support, to: [anna] })], { onPerson }, { '<behalf@test>': { from: support, by: ben, text: 'Sent you a new one.' } })
    await waitFor(() => expect(document.querySelector('.reader-message .reader-who .by')).not.toBeNull())
    const by = document.querySelector('.reader-message .reader-who .by') as HTMLElement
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
    await waitFor(() => expect([...document.querySelectorAll('.recipients-line')].map((e) => e.textContent)).toEqual(['to Anna Schmidt', 'cc Carol Diaz', 'bcc Dan Lee']))
  })

  it('names the user “me” among whom a message went to', async () => {
    open([mail({ messageId: '<me@test>', to: [anna, { name: 'Mila', address: self.address }] })], {}, { '<me@test>': { cc: [{ name: 'Someone', address: self.address }] } })
    await waitFor(() => expect([...document.querySelectorAll('.recipients-line')].map((e) => e.textContent)).toEqual(['to Anna Schmidt, me', 'cc me']))
  })

  it('shows which of the user’s addresses “me” is on hover', () => {
    open([mail({ to: [anna, { name: 'Mila', address: self.address }] })])
    expect(screen.getByText('me')).toHaveAttribute('title', self.address)
  })

  it('says which address a message reached when no recipient line names it', async () => {
    open([mail({ messageId: '<list@test>', to: [anna] })], {}, { '<list@test>': { deliveredTo: { address: self.address } } })
    await waitFor(() => expect([...document.querySelectorAll('.recipients-line')].map((e) => e.textContent)).toEqual(['to Anna Schmidt', 'delivered to me']))
    expect(screen.getByText('me')).toHaveAttribute('title', self.address)
  })

  it('shows no copy line for a message nobody was copied on', async () => {
    const { server } = open([mail({ messageId: '<plain@test>', to: [anna] })])
    await waitFor(() => expect(fetched(server)).toHaveLength(1))
    expect([...document.querySelectorAll('.recipients-line')].map((e) => e.textContent)).toEqual(['to Anna Schmidt'])
  })

  describe('with more recipients than fit on a line', () => {
    beforeEach(() => {
      const width = (e: HTMLElement) => (e.classList.contains('recipients-person') ? 60 : e.classList.contains('recipients-count') ? 28 : 0)
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
        return this.classList.contains('recipients-line') ? 200 : 0
      })
      vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
        return width(this)
      })
      vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (this: HTMLElement) {
        if (this.classList.contains('recipients-names')) return 20
        const persons = [...(this.closest('.recipients-names')?.querySelectorAll('.recipients-person') ?? [])]
        return Math.max(0, persons.indexOf(this)) * 64
      })
    })
    const many = (n: number, at: string) => Array.from({ length: n }, (_, i) => ({ name: `Person ${i + 1}`, address: `p${i + 1}@${at}` }))
    const line = (field: string) => [...document.querySelectorAll<HTMLElement>('.recipients-line')].find((e) => e.textContent?.startsWith(`${field} `))!
    const showing = (field: string) => [...line(field).querySelectorAll<HTMLElement>('.recipients-person')].filter((p) => p.style.visibility !== 'hidden').map((p) => p.textContent)

    it('shows the names that fit and counts the rest', async () => {
      open([mail({ messageId: '<many@test>', to: many(5, 'to.example') })], {}, { '<many@test>': { cc: many(4, 'cc.example') } })
      await waitFor(() => expect(line('cc')).toBeTruthy())
      expect(showing('to')).toEqual(['Person 1,', 'Person 2,'])
      expect(within(line('to')).getByRole('button', { name: '+3' })).toHaveAttribute('aria-expanded', 'false')
      expect(within(line('cc')).getByRole('button', { name: '+2' })).toBeInTheDocument()
      fireEvent.click(within(line('to')).getByRole('button', { name: '+3' }))
      expect(showing('to')).toHaveLength(5)
      expect(within(line('to')).getByRole('button', { name: 'Fewer' })).toHaveAttribute('aria-expanded', 'true')
      expect(showing('cc')).toEqual(['Person 1,', 'Person 2,'])
      fireEvent.click(within(line('to')).getByRole('button', { name: 'Fewer' }))
      expect(showing('to')).toHaveLength(2)
    })

    it('unfolds every line of the message ⇧R is on, and folds them again', async () => {
      const c = { current: null as ReaderControl | null }
      open([mail({ messageId: '<many@test>', to: many(5, 'to.example') })], { control: c }, { '<many@test>': { cc: many(4, 'cc.example') } })
      await waitFor(() => expect(line('cc')).toBeTruthy())
      act(() => void c.current!.act('recipients'))
      expect([showing('to').length, showing('cc').length]).toEqual([5, 4])
      act(() => void c.current!.act('recipients'))
      expect([showing('to').length, showing('cc').length]).toEqual([2, 2])
    })

    it('gives each name its address on hover', () => {
      open([mail({ to: many(5, 'to.example') })], { onPerson: vi.fn() })
      expect(within(line('to')).getByRole('button', { name: 'Person 2' })).toHaveAttribute('title', 'p2@to.example')
    })
  })

  it('names the subject of a conversation without one', () => {
    open([mail({ subject: '' })])
    expect(screen.getByRole('heading', { name: '(no subject)' })).toBeInTheDocument()
  })

  it('selects the title, and nothing below it, at a double-click beside it', () => {
    open([mail({ subject: 'WG: Team Weekly' })])
    const title = screen.getByRole('heading', { name: 'WG: Team Weekly' })
    const gap = document.createRange()
    gap.setStart(title.firstChild!, 'WG: Team Weekly'.length)
    gap.setEnd(opened()[0].querySelector('.avatar')!, 0)
    getSelection()!.removeAllRanges()
    getSelection()!.addRange(gap)
    fireEvent.doubleClick(title)
    expect(getSelection()!.getRangeAt(0).toString()).toBe('WG: Team Weekly')
    expect(title.contains(getSelection()!.getRangeAt(0).endContainer)).toBe(true)
  })

  it('covers the sender’s initials with their picture', () => {
    open([mail({ from: anna, seen: true })])
    const avatar = opened()[0].querySelector('.avatar')!
    expect(avatar).toHaveTextContent('AS')
    const picture = avatar.querySelector('img')!
    expect(picture.getAttribute('src')).toBe('/api/picture?address=anna%40example.com')
    expect(picture).toHaveAttribute('alt', '')
    expect(picture).not.toHaveClass('loaded')
    fireEvent.load(picture)
    expect(picture).toHaveClass('loaded')
  })

  it('keeps initials for a sender with no picture', () => {
    open([mail({ from: anna, seen: true, date: day(1) })], { conversation: [mail({ from: anna, seen: true, date: day(1) }), mail({ from: { name: 'Nobody' }, seen: true, date: day(2) })] })
    const [known, unknown] = [...document.querySelectorAll('.avatar')]
    fireEvent.error(known.querySelector('img')!)
    expect(known.querySelector('img.loaded')).toBeNull()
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

  it('shows a quoted message that never arrived', async () => {
    const message = mail({ subject: 'Re: Lunch?', messageId: '<ben@test>', parents: ['<anna@test>'], from: ben, date: day(2) })
    const html = `<p>Count me in.</p><div class="gmail_quote"><div class="gmail_attr">On Tue, 3 Nov 2026 at 10:00, Anna Schmidt &lt;anna@example.com&gt; wrote:<br></div><blockquote class="gmail_quote">Lunch on Friday?</blockquote></div>`
    const { onReply } = open([message], {}, { '<ben@test>': { html } })
    await waitFor(() => expect(folded()).toHaveLength(1))
    const [quoted] = folded()
    expect(quoted).toHaveClass('is-quoted')
    expect(quoted).toHaveTextContent('Anna Schmidt')
    expect(quoted).toHaveTextContent('Lunch on Friday?')
    expect(within(quoted).getByTitle('Sent before you were on the conversation. Read from Ben Okafor’s reply.')).toHaveTextContent('Quoted')
    fireEvent.click(quoted)
    const section = opened()[0] as HTMLElement
    fireEvent.click(within(section).getByRole('button', { name: 'Reply to this message' }))
    expect(onReply).toHaveBeenCalledWith('reply', { message: expect.objectContaining({ messageId: '<anna@test>', from: anna }) })
  })

  it('says a quoted message sent to the user is no longer in the mailbox', async () => {
    const message = mail({ subject: 'Re: Lunch?', messageId: '<ben@test>', parents: ['<anna@test>'], from: ben, date: day(2) })
    const html = `<p>Count me in.</p><div style="border-top:solid #E1E1E1 1.0pt"><p><b>From:</b> Anna Schmidt &lt;anna@example.com&gt;<br><b>Sent:</b> Tuesday, November 3, 2026 10:00 AM<br><b>To:</b> Ben Okafor &lt;ben@example.com&gt;<br><b>Cc:</b> Me &lt;me@example.com&gt;<br><b>Subject:</b> Lunch?</p></div><p>Lunch on Friday?</p>`
    open([message], {}, { '<ben@test>': { html } })
    await waitFor(() => expect(folded()).toHaveLength(1))
    expect(within(folded()[0]).getByTitle('Sent to or by you, but no longer in your mailbox. Read from Ben Okafor’s reply.')).toBeInTheDocument()
  })

  it('answers a lone message from its own buttons', async () => {
    const { onReply } = open([mail({ messageId: '<alone@test>', from: ben })], {}, { '<alone@test>': { text: 'Just a note.' } })
    await screen.findByText('Just a note.')
    fireEvent.click(screen.getByRole('button', { name: 'Reply all to this message' }))
    expect(onReply).toHaveBeenCalledWith('all', { message: expect.objectContaining({ messageId: '<alone@test>' }) })
  })

  it('shows no ••• for mail without a quote at its end', async () => {
    open([mail({ messageId: '<plain@test>' })], {}, { '<plain@test>': { text: 'Just a note.' } })
    await screen.findByText('Just a note.')
    expect(screen.queryByRole('button', { name: 'Show quoted text' })).toBeNull()
  })

  it('links to the page the message points to, as Gmail’s buttons do', async () => {
    const message = mail({ messageId: '<pr@test>' })
    open([message], {}, { '<pr@test>': { text: 'A review was requested.', action: { name: 'View Pull Request', url: 'https://github.com/fynsta/dispatch/pull/7' } } })
    const link = await screen.findByRole('link', { name: 'View Pull Request' })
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

  it('links to its attachments by name, in full on hover', async () => {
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
    expect(csv).toHaveAttribute('href', `/api/attachment?account=a1&folder=INBOX&uid=${message.uid}&index=0`)
    expect(csv).toHaveAttribute('download', 'q3.csv')
    expect(csv).toHaveAttribute('title', 'q3.csv')
    expect(csv).toHaveTextContent(/^\S*q3\.csv$/)
    expect(screen.getByRole('link', { name: /video\.mov/ })).toHaveAttribute('href', expect.stringContaining('index=3'))
  })

  it('shows attachments with a click or Space, and saves them with its button', async () => {
    const message = mail({ messageId: '<files@test>' })
    const open_ = vi.fn()
    open([message], { quickLook: { shows: () => true, open: open_ } }, { '<files@test>': { attachments: [{ index: 1, filename: 'q3.csv', contentType: 'text/csv', size: 512 }] } })
    const card = await screen.findByRole('link', { name: /^q3\.csv/ })
    expect(fireEvent.click(card)).toBe(false)
    expect(open_).toHaveBeenCalledWith(message, 1)
    fireEvent.keyDown(card, { key: ' ' })
    expect(open_).toHaveBeenCalledTimes(2)
    const save = screen.getByRole('link', { name: 'Download q3.csv' })
    expect(save).toHaveAttribute('download', 'q3.csv')
    expect(save).toHaveAttribute('href', card.getAttribute('href'))
  })

  it('saves a file that can’t be shown, with no Quick Look', async () => {
    const message = mail({ messageId: '<files@test>' })
    const open_ = vi.fn()
    open([message], { quickLook: { shows: (f) => f.filename !== 'Budget.xlsx', open: open_ } }, { '<files@test>': { attachments: [{ index: 0, filename: 'Budget.xlsx', contentType: 'application/vnd.ms-excel', size: 512 }] } })
    const card = await screen.findByRole('link', { name: /^Budget\.xlsx/ })
    expect(fireEvent.click(card)).toBe(true)
    fireEvent.contextMenu(card)
    expect(screen.getAllByRole('menuitem').map((b) => b.firstChild?.textContent)).toEqual(['Save…', 'Copy name'])
    expect(open_).not.toHaveBeenCalled()
  })

  it('shows a photo with a click rather than saving it', async () => {
    const message = mail({ messageId: '<photos@test>' })
    const open_ = vi.fn()
    open([message], { quickLook: { shows: () => true, open: open_ } }, { '<photos@test>': { attachments: [{ index: 0, filename: 'beach.jpg', contentType: 'image/jpeg', size: 512 }] } })
    const photo = (await screen.findByRole('img', { name: 'beach.jpg' })).closest('a')!
    expect(fireEvent.click(photo)).toBe(false)
    expect(open_).toHaveBeenCalledWith(message, 0)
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

  it('opens a menu on a right-click on an attachment, saying what it is below, and none elsewhere', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.assign(navigator, { clipboard: { writeText } })
    const message = mail({ messageId: '<files@test>' })
    const onQuickLook = vi.fn()
    const onSaveAll = vi.fn()
    open([message], { quickLook: { shows: () => true, open: onQuickLook }, onSaveAll }, {
      '<files@test>': {
        text: 'See attached.',
        attachments: [
          { index: 0, filename: 'q3.csv', contentType: 'text/csv', size: 512 },
          { index: 1, filename: 'report.pdf', contentType: 'application/pdf', size: 20_480, pages: 12 },
        ],
      },
    })
    const file = await screen.findByRole('link', { name: /^report\.pdf/ })
    fireEvent.contextMenu(screen.getByText('See attached.'))
    expect(screen.queryByRole('menu')).toBeNull()
    fireEvent.contextMenu(file)
    expect(screen.getAllByRole('menuitem').map((b) => b.firstChild?.textContent)).toEqual(['Preview', 'Save…', 'Save all 2 attachments…', 'Copy name'])
    expect(screen.getByRole('menu').querySelector('.context-menu-about')).toHaveTextContent('report.pdfPDF · 12 pages · 20 KB')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Copy name' }))
    expect(writeText).toHaveBeenCalledWith('report.pdf')
    fireEvent.contextMenu(file)
    fireEvent.click(screen.getByRole('menuitem', { name: /^Preview/ }))
    expect(onQuickLook).toHaveBeenCalledWith(message, 1)
    fireEvent.contextMenu(file)
    fireEvent.click(screen.getByRole('menuitem', { name: /^Save all 2 attachments/ }))
    expect(onSaveAll).toHaveBeenCalledWith(message)
  })

  it('opens a menu on a right-click on a plain-text link', async () => {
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

  it('opens a menu on a right-click on a feed item’s title', async () => {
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

  it('shows a feed item’s site icon as its sender, and the site’s initial where its feed has no icon', async () => {
    const site = { name: 'LessWrong', address: 'https://www.lesswrong.com' }
    open([mail({ subject: 'Rationality', from: site, feed: 'lw', link: 'https://www.lesswrong.com/posts/1' })], { feedIcons: new Map([['lw', '2026-11-03T14:00:00.000Z']]) })
    await screen.findByRole('link', { name: 'Rationality' })
    expect(opened()[0].querySelector('.feed-avatar img')?.getAttribute('src')).toContain('/api/feeds/lw/icon')
    cleanup()
    open([mail({ subject: 'Rationality', from: site, feed: 'lw', link: 'https://www.lesswrong.com/posts/1' })], { feedIcons: new Map([['lw', null]]) })
    await screen.findByRole('link', { name: 'Rationality' })
    expect(opened()[0].querySelector('.feed-avatar')).toBeNull()
    expect(opened()[0].querySelector('.avatar')?.textContent).toBe('L')
  })

  it('offers Open in front where pages open behind Dispatch', async () => {
    const onOpenAs = vi.fn()
    open([mail({ subject: 'Senate splits', link: 'https://www.natesilver.net/p/splits' })], { onOpenLink: vi.fn(), onOpenAs, opensBehind: true })
    fireEvent.contextMenu(await screen.findByRole('link', { name: 'Senate splits' }))
    expect(screen.getAllByRole('menuitem').map((b) => b.firstChild?.textContent)).toEqual(['Open link', 'Open in front', 'Copy link'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open in front' }))
    expect(onOpenAs).toHaveBeenCalledWith('https://www.natesilver.net/p/splits', false)
  })

  it('offers no Open behind Dispatch where it can’t be kept behind', async () => {
    open([mail({ messageId: '<links@test>' })], {}, { '<links@test>': { text: 'Read https://example.com/page.' } })
    fireEvent.contextMenu(await screen.findByRole('link', { name: 'https://example.com/page' }))
    expect(screen.getAllByRole('menuitem').map((b) => b.firstChild?.textContent)).toEqual(['Open link', 'Copy link'])
  })

  it('offers no Save all under one attachment', async () => {
    open([mail({ messageId: '<files@test>' })], { onSaveAll: vi.fn() }, { '<files@test>': { attachments: [{ index: 0, filename: 'q3.csv', contentType: 'text/csv', size: 512 }] } })
    await screen.findByRole('link', { name: /q3\.csv/ })
    expect(screen.queryByRole('button', { name: 'Save all' })).toBeNull()
  })

  it('marks a password-protected file, which nothing has checked', async () => {
    const files = [{ index: 0, filename: 'invoice.zip', contentType: 'application/zip', size: 512, locked: true }, { index: 1, filename: 'q3.csv', contentType: 'text/csv', size: 512 }]
    open([mail({ messageId: '<files@test>' })], {}, { '<files@test>': { attachments: files } })
    const locked = await screen.findByRole('link', { name: /invoice\.zip/ })
    expect(locked).toHaveAttribute('title', 'invoice.zip\nPassword-protected: nothing has checked what is in it')
    expect(locked).toHaveTextContent('Password-protected')
    expect(screen.getByRole('link', { name: /q3\.csv/ })).not.toHaveTextContent('Password-protected')
  })

  it('hides the text of a message its sender sent again, as with more files', async () => {
    const first = mail({ subject: 'Camp', messageId: '<1@test>', from: anna, date: day(1) })
    const again = mail({ subject: 'Camp', messageId: '<2@test>', parents: ['<1@test>'], from: anna, date: day(2) })
    const text = 'Bitte tragt euch in den Zeitplan ein.'
    open([first, again], {}, { '<1@test>': { text }, '<2@test>': { text, attachments: [{ index: 0, filename: 'Zeitplan.xlsx', contentType: 'application/vnd.ms-excel', size: 512 }] } })
    const card = await screen.findByRole('link', { name: /^Zeitplan\.xlsx/ })
    const message = card.closest('.reader-message')!
    await screen.findByRole('button', { name: 'Show repeated text' })
    expect(message).not.toHaveTextContent(text)
    fireEvent.click(screen.getByRole('button', { name: 'Show repeated text' }))
    expect(message).toHaveTextContent(text)
  })

  it('shows a document’s first page where the app can', async () => {
    const message = mail({ messageId: '<files@test>' })
    const files = [
      { index: 0, filename: 'deck.pdf', contentType: 'application/pdf', size: 512 },
      { index: 1, filename: 'archive.zip', contentType: 'application/zip', size: 512 },
    ]
    open([message], { thumbnails: true, always: true }, { '<files@test>': { attachments: files } })
    const deck = await screen.findByRole('link', { name: /deck\.pdf/ })
    const page = deck.querySelector('img.file-card-thumb')!
    expect(page).toHaveAttribute('src', `/api/thumbnail?account=a1&folder=INBOX&uid=${message.uid}&index=0`)
    expect(screen.getByRole('link', { name: /archive\.zip/ }).querySelector('img')).toBeNull()
    fireEvent.error(page)
    expect(deck.querySelector('img')).toBeNull()
    expect(deck.querySelector('.file-kind')).toHaveTextContent('PDF')
  })

  it('draws first pages for a sender whose images are off once asked', async () => {
    open([mail({ messageId: '<files@test>' })], { thumbnails: true }, { '<files@test>': { attachments: [{ index: 0, filename: 'deck.pdf', contentType: 'application/pdf', size: 512 }] } })
    const deck = await screen.findByRole('link', { name: /deck\.pdf/ })
    expect(deck.querySelector('img')).toBeNull()
    expect(screen.getByText('File previews are off for this sender.').compareDocumentPosition(deck) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Show' }))
    expect(deck.querySelector('img.file-card-thumb')).not.toBeNull()
    expect(screen.queryByText('File previews are off for this sender.')).toBeNull()
  })

  it('says only that images are off when previews are too', async () => {
    const attachments = [{ index: 0, filename: 'deck.pdf', contentType: 'application/pdf', size: 512 }]
    open([mail({ messageId: '<files@test>' })], { thumbnails: true }, { '<files@test>': { html: '<img src="https://images.example.com/a.png">', attachments } })
    expect(await screen.findByText('Images are off to prevent tracking.')).toBeInTheDocument()
    expect(screen.queryByText('File previews are off for this sender.')).toBeNull()
  })

  it('says nothing of previews for files that have none', async () => {
    open([mail({ messageId: '<files@test>' })], { thumbnails: true }, { '<files@test>': { attachments: [{ index: 0, filename: 'archive.zip', contentType: 'application/zip', size: 512 }] } })
    await screen.findByRole('link', { name: /archive\.zip/ })
    expect(screen.queryByText('File previews are off for this sender.')).toBeNull()
  })

  it('draws no first pages in a browser', async () => {
    open([mail({ messageId: '<files@test>' })], {}, { '<files@test>': { attachments: [{ index: 0, filename: 'deck.pdf', contentType: 'application/pdf', size: 512 }] } })
    expect((await screen.findByRole('link', { name: /deck\.pdf/ })).querySelector('img')).toBeNull()
    expect(screen.queryByText('File previews are off for this sender.')).toBeNull()
  })

  it('shows the files above the text', async () => {
    open([mail({ messageId: '<files@test>' })], {}, { '<files@test>': { text: 'See attached.', attachments: [{ index: 0, filename: 'q3.csv', contentType: 'text/csv', size: 512 }] } })
    const file = await screen.findByRole('link', { name: /q3\.csv/ })
    expect(file.compareDocumentPosition(screen.getByText('See attached.')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('says what kind of file each is', async () => {
    const files = [
      { index: 0, filename: 'Q3 Board Pack.pdf', contentType: 'application/pdf', size: 512 },
      { index: 1, filename: 'Budget 2027 – final v3.xlsx', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', size: 512 },
      { index: 2, filename: 'notes', contentType: 'text/plain', size: 512 },
    ]
    open([mail({ messageId: '<files@test>' })], {}, { '<files@test>': { attachments: files } })
    expect((await screen.findByRole('link', { name: /Board Pack/ })).querySelector('.file-kind')).toHaveTextContent('PDF')
    expect(screen.getByRole('link', { name: /Budget/ }).querySelector('.file-kind')).toHaveTextContent('XLSX')
    expect(screen.getByRole('link', { name: /notes/ }).querySelector('.file-kind')).toHaveTextContent('TXT')
  })

  it('shows pictures as thumbnails', async () => {
    const message = mail({ messageId: '<photos@test>' })
    const photos = [
      { index: 0, filename: 'IMG_4821.jpg', contentType: 'image/jpeg', size: 512 },
      { index: 1, filename: 'IMG_4822.jpg', contentType: 'image/jpeg', size: 512 },
    ]
    open([message], {}, { '<photos@test>': { attachments: photos } })
    const strip = await screen.findAllByRole('img', { name: /IMG_482/ })
    expect(strip.map((img) => img.getAttribute('src'))).toEqual([`/api/attachment?account=a1&folder=INBOX&uid=${message.uid}&index=0`, `/api/attachment?account=a1&folder=INBOX&uid=${message.uid}&index=1`])
    expect(document.querySelector('.file-card')).toBeNull()
    cleanup()
    open([mail({ messageId: '<mixed@test>' })], {}, { '<mixed@test>': { attachments: [photos[0], { index: 1, filename: 'q3.csv', contentType: 'text/csv', size: 512 }] } })
    expect((await screen.findByRole('link', { name: /IMG_4821/ })).querySelector('img.file-card-thumb')).not.toBeNull()
  })

  it('keeps the files to one line, with +N more opening the rest', async () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('message-files-row') ? 500 : 0
    })
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('file-card') ? 200 : 0
    })
    const files = Array.from({ length: 5 }, (_, index) => ({ index, filename: `part-${index}.pdf`, contentType: 'application/pdf', size: 1000 }))
    open([mail({ messageId: '<many@test>' })], {}, { '<many@test>': { attachments: files } })
    await screen.findByRole('link', { name: /part-0/ })
    expect(screen.getAllByRole('link', { name: /part-/ })).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: '+3 more' }))
    expect(screen.getAllByRole('link', { name: /part-/ })).toHaveLength(5)
    expect(screen.queryByRole('button', { name: /more$/ })).toBeNull()
  })

  it('moves through the files with ⇧A and the arrows', async () => {
    const c = { current: null } as { current: ReaderControl | null }
    const files = [
      { index: 0, filename: 'q3.csv', contentType: 'text/csv', size: 512 },
      { index: 1, filename: 'report.pdf', contentType: 'application/pdf', size: 512 },
    ]
    open([mail({ messageId: '<files@test>' })], { control: c }, { '<files@test>': { attachments: files } })
    const [csv, pdf] = [await screen.findByRole('link', { name: /q3\.csv/ }), screen.getByRole('link', { name: /report\.pdf/ })]
    expect(c.current!.act('files')).toBe(true)
    expect(csv).toHaveFocus()
    fireEvent.keyDown(csv, { key: 'ArrowRight' })
    expect(pdf).toHaveFocus()
    fireEvent.keyDown(pdf, { key: 'ArrowRight' })
    expect(pdf).toHaveFocus()
    fireEvent.keyDown(pdf, { key: 'ArrowLeft' })
    expect(csv).toHaveFocus()
    const esc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    csv.dispatchEvent(esc)
    expect(csv).not.toHaveFocus()
    expect(esc.defaultPrevented).toBe(true)
  })

  it('has nothing to go to with ⇧A in a message without files', async () => {
    const c = { current: null } as { current: ReaderControl | null }
    open([mail({ messageId: '<plain@test>' })], { control: c }, { '<plain@test>': { text: 'No files here.' } })
    await screen.findByText('No files here.')
    expect(c.current!.act('files')).toBe(false)
  })

  it('drags a file out as the file itself', async () => {
    const message = mail({ messageId: '<files@test>' })
    open([message], {}, { '<files@test>': { attachments: [{ index: 2, filename: 'report.pdf', contentType: 'application/pdf', size: 512 }] } })
    const setData = vi.fn()
    fireEvent.dragStart(await screen.findByRole('link', { name: /report\.pdf/ }), { dataTransfer: { setData } })
    expect(setData).toHaveBeenCalledWith('DownloadURL', `application/pdf:report.pdf:${location.origin}/api/attachment?account=a1&folder=INBOX&uid=${message.uid}&index=2`)
  })

  it('drags out a file whose name has colons', async () => {
    const message = mail({ messageId: '<files@test>' })
    open([message], {}, { '<files@test>': { attachments: [{ index: 0, filename: 'a:https://evil.example/x.pdf', contentType: 'text/plain:evil', size: 512 }] } })
    const setData = vi.fn()
    fireEvent.dragStart(await screen.findByRole('link', { name: /evil/ }), { dataTransfer: { setData } })
    expect(setData).toHaveBeenCalledWith('DownloadURL', `application/octet-stream:a https evil.example x.pdf:${location.origin}/api/attachment?account=a1&folder=INBOX&uid=${message.uid}&index=0`)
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
})

describe('signed and encrypted mail', () => {
  it('says quietly that it was encrypted, while that holds', () => {
    render(<SecurityNote security={{ signed: { address: 'alice@example.test', name: 'Alice Example', ok: true }, encrypted: { ok: true } }} />)
    expect(screen.getByRole('note')).toHaveTextContent('Encrypted')
    expect(document.querySelector('.caution')).toBeNull()
  })

  it('cautions when only part was encrypted', () => {
    const problem = 'Only part of this message was encrypted: the words around the encrypted block were not.'
    render(<SecurityNote security={{ encrypted: { ok: true, problem } }} />)
    expect(screen.getByRole('note')).toHaveTextContent(problem)
    expect(document.querySelector('.secured')).toBeNull()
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
  const bar = () => screen.queryByRole('search', { name: 'Find' })
  const field = () => screen.getByRole('textbox', { name: 'Find' }) as HTMLInputElement
  const count = () => bar()!.querySelector('[aria-live]')!.textContent
  const key = (key: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(field(), { key, ...init })

  it('finds in every message, folded ones too', async () => {
    const marked = highlights()
    const c = { current: null as ReaderControl | null }
    open(conversation(), { control: c })
    expect(bar()).toBeNull()
    act(() => void c.current!.act('find'))
    expect(field()).toHaveFocus()
    fireEvent.change(field(), { target: { value: 'lunch' } })
    await waitFor(() => expect(folded()).toHaveLength(0))
    await waitFor(() => expect(count()).toBe('1 of 3'))
    await waitFor(() => expect(marked('find-current')).toEqual(['Lunch']))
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

  it('goes to a footnote and back', async () => {
    const note =
      '<p>The median margin gap<a class="footnote-anchor" id="footnote-anchor-1" href="#footnote-1" target="_self">1</a> drops.</p>' +
      '<div class="footnote"><a id="footnote-1" href="#footnote-anchor-1" class="footnote-number" target="_self">1</a><div class="footnote-content"><p>Between major statewide contests.</p></div></div>'
    open([mail({ messageId: '<notes@test>' })], {}, { '<notes@test>': { html: note } })
    await waitFor(() => expect(frame()).toBeInTheDocument())
    const doc = frame().contentDocument!
    const [mark, number] = [doc.getElementById('footnote-anchor-1')!, doc.getElementById('footnote-1')!]
    mark.scrollIntoView = vi.fn()
    number.scrollIntoView = vi.fn()
    doc.defaultView!.matchMedia = ((query: string) => ({ matches: query === '(prefers-reduced-motion: no-preference)' })) as typeof matchMedia
    const click = (link: Element) => link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    expect(click(mark)).toBe(false)
    expect(number.scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'smooth' })
    expect(doc.querySelector('.dispatch-arrived')).toBe(doc.querySelector('.footnote'))
    expect(click(number)).toBe(false)
    expect(mark.scrollIntoView).toHaveBeenCalled()
    expect(mark).toHaveClass('dispatch-arrived')
    const back = doc.querySelector('.footnote-content p a')!
    expect(back).toHaveAccessibleName('Back to the text')
    mark.classList.remove('dispatch-arrived')
    expect(click(back)).toBe(false)
    expect(mark).toHaveClass('dispatch-arrived')
    fireEvent.contextMenu(mark)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('has the mail in its frame from the start', async () => {
    open([mail({ messageId: '<first@test>' })], {}, { '<first@test>': { html: '<p>The <b>budget</b> is attached.</p>' } })
    await waitFor(() => expect(frame()).toBeInTheDocument())
    expect(frame().contentDocument!.body).toHaveTextContent('The budget is attached.')
  })

  it('lays out mail in standards mode, so a short one shrinks its frame', async () => {
    open([mail({ messageId: '<short@test>' })], {}, { '<short@test>': { html: '<!doctype html><p>Short.</p>' } })
    await waitFor(() => expect(frame()).toBeInTheDocument())
    expect(frame().contentDocument!.compatMode).toBe('CSS1Compat')
  })

  it('finds in HTML mail, in its frame', async () => {
    highlights()
    const message = mail({ messageId: '<html@test>' })
    const c = { current: null as ReaderControl | null }
    open([message], { control: c }, { '<html@test>': { html: '<p>The <b>budget</b> is attached.</p>' } })
    await waitFor(() => expect(frame()).toBeInTheDocument())
    const marked = highlights(frame().contentWindow!)
    act(() => void c.current!.act('find'))
    fireEvent.change(field(), { target: { value: 'budget' } })
    await waitFor(() => expect(count()).toBe('1 of 1'))
    expect(marked('find-current')).toEqual(['budget'])
  })
})

function prefersDark(dark: boolean) {
  const listeners = new Set<() => void>()
  const scheme = { matches: dark, addEventListener: (_: string, f: () => void) => listeners.add(f), removeEventListener: (_: string, f: () => void) => listeners.delete(f) }
  vi.stubGlobal('matchMedia', () => scheme)
  return { set: (to: boolean) => ((scheme.matches = to), listeners.forEach((f) => f())) }
}

const NO_REMOTE = "img-src data: blob:;"
const WEB_ONLY = 'img-src data: blob: http://* https://*;'

describe('looking for remote content', () => {
  it('finds what mail would load, and not what it only says', () => {
    expect(hasRemoteContent('<img src="https://x.example/a.png">')).toBe(true)
    expect(hasRemoteContent('<img src = \'//x.example/a.png\'>')).toBe(true)
    expect(hasRemoteContent('<div style="background: url( "https://x.example/a.png" )">')).toBe(true)
    expect(hasRemoteContent('<link rel="stylesheet" href="https://x.example/a.css">')).toBe(true)
    expect(hasRemoteContent('<img src="cid:logo"><p>src=https://x.example</p>')).toBe(true)
    expect(hasRemoteContent('<img src="data:image/png;base64,AAAA">')).toBe(false)
  })

  it.each([
    ['src= and spaces', `<img src=${' '.repeat(40_000)}`],
    ['url( and spaces', `<p style="background:url(${' '.repeat(40_000)}`],
    ['many <link without >', '<link '.repeat(20_000)],
  ])('looks through %s in linear time', (_name, html) => {
    const start = performance.now()
    hasRemoteContent(html)
    expect(performance.now() - start).toBeLessThan(1000)
  })
})

describe('HTML mail', () => {
  const html = (body: string) => {
    const message = mail({ from: shop, messageId: '<html@test>' })
    return { message, bodies: { '<html@test>': { html: `<html><body>${body}</body></html>` } } }
  }

  it('shows it in a frame without scripts, loading nothing from the web', async () => {
    const { message, bodies } = html('<h1>Sale</h1><img src="https://images.example.com/banner.jpg">')
    open([message], {}, bodies)
    await screen.findByText(/Images are off/)
    expect(frame()).toHaveAttribute('sandbox', 'allow-same-origin allow-popups allow-popups-to-escape-sandbox')
    const doc = framed(frame())
    expect(doc).toContain(NO_REMOTE)
    expect(doc).toContain('<base href="http://nowhere.invalid/" target="_blank">')
    expect(doc).toContain('<h1>Sale</h1>')
  })

  it("lets the frame load the app’s font files only", async () => {
    const { message, bodies } = html('<p>Sale</p>')
    open([message], {}, bodies)
    await waitFor(() => expect(frame()).toBeInTheDocument())
    const fonts = framed(frame()).match(/font-src ([^;"]*)/)![1].split(' ')
    expect(fonts[0]).toBe('data:')
    expect(fonts.slice(1).every((source) => /\.woff2$/.test(source))).toBe(true)
  })

  it.each([
    ['an image', '<img src="https://images.example.com/a.png">'],
    ['an image without a scheme', "<img src='//images.example.com/a.png'>"],
    ['a srcset', '<img srcset="https://images.example.com/a.png 2x">'],
    ['a table background', '<td background="http://images.example.com/bg.png">'],
    ['a video poster', '<video poster="https://images.example.com/p.png"></video>'],
    ['a CSS background', '<div style="background: url(https://images.example.com/bg.png)">x</div>'],
    ['a quoted CSS url', "<div style=\"background-image: url( '//images.example.com/bg.png')\">x</div>"],
    ['a stylesheet', '<link rel="stylesheet" href="https://fonts.example.com/a.css">'],
  ])('says images are off when it would load %s', async (_, body) => {
    const { message, bodies } = html(body)
    open([message], {}, bodies)
    expect(await screen.findByText('Images are off to prevent tracking.')).toBeInTheDocument()
  })

  it.each([
    ['an image it carries itself', '<img src="data:image/png;base64,iVBORw0KGgo=">'],
    ['a link', '<a href="https://example.com/sale">Shop now</a>'],
    ['text alone', '<p>Plain words about https://example.com</p>'],
  ])('says nothing about images for %s', async (_, body) => {
    const { message, bodies } = html(body)
    open([message], {}, bodies)
    await waitFor(() => expect(frame()).toBeInTheDocument())
    expect(screen.queryByText(/Images are off/)).toBeNull()
    expect(framed(frame())).toContain(NO_REMOTE)
  })

  it('sends no referrer from the frame, so images the user allows do not learn the local server', async () => {
    const { message, bodies } = html('<p>Hi</p>')
    open([message], {}, bodies)
    await waitFor(() => expect(frame()).toBeInTheDocument())
    expect(framed(frame())).toContain('<meta name="referrer" content="no-referrer">')
  })

  it.each([
    ['unsafe-url', '<meta name="referrer" content="unsafe-url"><p>Hi</p>'],
    ['in capitals, and unquoted', '<META NAME=Referrer CONTENT=origin><p>Hi</p>'],
    ['written the other way round', '<meta content="always" name="referrer"/><p>Hi</p>'],
  ])('keeps mail from setting its own referrer: %s', async (_, body) => {
    const { message, bodies } = html(body)
    open([message], {}, bodies)
    await waitFor(() => expect(frame()).toBeInTheDocument())
    const doc = framed(frame())
    expect(doc.match(/<meta[^>]*referrer[^>]*>/gi)).toEqual(['<meta name="referrer" content="no-referrer">'])
    expect(doc).toContain('<p>Hi</p>')
  })

  it.each([
    ['a link to look up', 'link', '<li<meta name="referrer" content="origin">nk rel="dns-prefetch" href="//anna.track.example"><p>Hi</p>'],
    ['a link to follow', 'a', `<meta name="referrer" content="><a href='https://evil.example/'>https://www.paypal.com</a>"><p>Hi</p>`],
    ['a link that shows once the page is read again', 'link', '<form><math><mtext></form><form><mglyph><style></math><link rel="dns-prefetch" href="//anna.track.example"><p>Hi</p>'],  ])('makes nothing of what is around the mail’s own referrer: %s', async (_, made, body) => {
    const { message, bodies } = html(body)
    open([message], {}, bodies)
    await waitFor(() => expect(frame()).toBeInTheDocument())
    expect(new DOMParser().parseFromString(framed(frame()), 'text/html').querySelector(made)).toBeNull()
  })

  it('shows the images when asked', async () => {
    const { message, bodies } = html('<img src="https://images.example.com/a.png">')
    const { onTrust } = open([message], {}, bodies)
    fireEvent.click(await screen.findByRole('button', { name: 'Show' }))
    expect(screen.queryByText(/Images are off/)).toBeNull()
    expect(framed(frame())).not.toContain(NO_REMOTE)
    expect(onTrust).not.toHaveBeenCalled()
  })

  it('shows the images in a new frame, free of the policy that blocked them', async () => {
    const { message, bodies } = html('<img src="https://images.example.com/a.png">')
    open([message], {}, bodies)
    await screen.findByRole('button', { name: 'Show' })
    const blocked = frame()
    fireEvent.click(screen.getByRole('button', { name: 'Show' }))
    expect(frame()).not.toBe(blocked)
  })

  it('never loads trackers, even with images shown', async () => {
    const pixel = '<img src="https://u1.ct.sendgrid.net/wf/open?upn=a" width="1" height="1">'
    const { message, bodies } = html(`<img src="https://images.example.com/a.png">${pixel}<img src="https://github.com/notifications/beacon/A.gif">`)
    open([message], {}, bodies)
    const count = await screen.findByRole('button', { name: '2 trackers blocked' })
    expect(count).toHaveAttribute('title', 'SendGrid, GitHub')
    expect(screen.getByText('Images are off to prevent tracking.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Show' }))
    const doc = framed(frame())
    expect(doc).toContain('https://images.example.com/a.png')
    expect(doc).not.toContain('sendgrid')
    expect(doc).not.toContain('beacon')
    expect(screen.getByRole('button', { name: '2 trackers blocked' })).toBeInTheDocument()
  })

  it('marks blocked trackers with an icon, not a strip, when images show', async () => {
    const { message, bodies } = html('<p>Hi</p><img src="https://shop.us1.list-manage.com/track/open.php?u=1" width="1" height="1">')
    open([message], { imagesFrom: ['@shop.example'] }, bodies)
    expect(await screen.findByRole('button', { name: '1 tracker blocked' })).toHaveAttribute('title', 'Mailchimp')
    expect(document.querySelector('.strip')).toBeNull()
    expect(screen.queryByText(/Images are off/)).toBeNull()
    expect(framed(frame())).not.toContain('list-manage')
  })

  it('shows every sender’s images when Privacy says always, and still blocks trackers', async () => {
    const { message, bodies } = html('<img src="https://images.example.com/a.png"><img src="https://u1.ct.sendgrid.net/wf/open?upn=a" width="1" height="1">')
    open([message], { always: true }, bodies)
    expect(await screen.findByRole('button', { name: '1 tracker blocked' })).toBeInTheDocument()
    expect(screen.queryByText(/Images are off/)).toBeNull()
    const doc = framed(frame())
    expect(doc).toContain(WEB_ONLY)
    expect(doc).not.toContain('sendgrid')
  })

  it('lists who would have counted the open, and from where, when the count is clicked', async () => {
    const { message, bodies } = html('<p>Hi</p><img src="https://url8792.mail.shop.example/wf/open?upn=u001.a" width="1" height="1">')
    open([message], {}, bodies)
    const count = await screen.findByRole('button', { name: '1 tracker blocked' })
    expect(count).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(count)
    expect(count).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('listitem')).toHaveTextContent('SendGridurl8792.mail.shop.example')
    fireEvent.click(count)
    expect(screen.queryByRole('listitem')).toBeNull()
  })

  it('keeps images left off as boxes without their addresses', async () => {
    const { message, bodies } = html('<img src="https://images.example.com/a.png">')
    open([message], {}, bodies)
    await screen.findByText(/Images are off/)
    expect(framed(frame())).toContain('<img data-blocked-src="https://images.example.com/a.png">')
  })

  it('shows a picture larger when clicked, if it loaded and is not a link', async () => {
    const picture = vi.fn()
    const dot = 'data:image/png;base64,iVBORw0KGgo='
    const { message, bodies } = html(`<img src="${dot}" alt="Chart"><a href="https://shop.example/"><img src="${dot}" alt="Shop"></a>`)
    open([message], { quickLook: { shows: () => true, open: vi.fn(), picture } }, bodies)
    await waitFor(() => expect(frame().contentDocument!.images).toHaveLength(2))
    const [chart, shop] = frame().contentDocument!.images
    fireEvent.click(chart)
    expect(picture).not.toHaveBeenCalled()
    for (const img of [chart, shop]) Object.defineProperty(img, 'naturalWidth', { value: 1 })
    fireEvent.click(shop)
    expect(picture).not.toHaveBeenCalled()
    fireEvent.click(chart)
    expect(picture).toHaveBeenCalledWith(dot, 'Chart')
  })

  it('trusts the sender for good when asked', async () => {
    const { message, bodies } = html('<img src="https://images.example.com/a.png">')
    const { onTrust } = open([message], {}, bodies)
    fireEvent.click(await screen.findByRole('button', { name: 'Allow sender' }))
    expect(onTrust).toHaveBeenCalledWith('news@shop.example')
  })

  it("trusts the sender's whole domain for good when asked", async () => {
    const { message, bodies } = html('<img src="https://images.example.com/a.png">')
    const { onTrust } = open([message], {}, bodies)
    fireEvent.click(await screen.findByRole('button', { name: 'Allow domain' }))
    expect(onTrust).toHaveBeenCalledWith('@shop.example')
  })

  it('shows images from the user’s own organisation, at any of its subdomains, but not from others at their mail provider', async () => {
    const colleague = mail({ from: { name: 'Jan', address: 'jan@eu.firma.de' }, messageId: '<html@test>' })
    const body = { '<html@test>': { html: '<html><body><img src="https://images.example.com/a.png"></body></html>' } }
    open([colleague], { own: ['me@firma.de', 'me@gmail.com'] }, body)
    await waitFor(() => expect(frame()).toBeInTheDocument())
    expect(screen.queryByText(/Images are off/)).toBeNull()
    cleanup()
    open([mail({ from: { name: 'Lea', address: 'lea@gmail.com' }, messageId: '<html@test>' })], { own: ['me@firma.de', 'me@gmail.com'] }, body)
    expect(await screen.findByText('Images are off to prevent tracking.')).toBeInTheDocument()
  })

  it('asks about a forwarded mail’s sender', async () => {
    const forward = mail({ from: { name: 'Jan', address: 'jan@firma.de' }, origin: { name: 'Lukas', address: 'lukas@club.example' }, subject: 'WG: Einladung', messageId: '<html@test>' })
    const { onTrust } = open([forward], { own: ['me@firma.de'] }, { '<html@test>': { html: '<html><body><img src="https://images.example.com/a.png"></body></html>' } })
    expect(await screen.findByText('Images in the forwarded mail are off to prevent tracking.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Allow sender' })).toHaveAttribute('title', 'Always show images from lukas@club.example')
    fireEvent.click(screen.getByRole('button', { name: 'Allow domain' }))
    expect(onTrust).toHaveBeenCalledWith('@club.example')
  })

  it('keeps the colours mail was sent with in the light scheme', async () => {
    const { message, bodies } = html('<table bgcolor="#ffffff"><tr><td style="color: #000">Sale</td></tr></table>')
    open([message], {}, bodies)
    await waitFor(() => expect(frame()).toBeInTheDocument())
    expect(framed(frame())).toContain('<table bgcolor="#ffffff">')
    expect(framed(frame())).toContain('color-scheme: light')
    expect(screen.queryByRole('button', { name: 'Original colors' })).toBeNull()
  })

  it('turns mail dark in the dark scheme, and shows it as sent when asked', async () => {
    prefersDark(true)
    const { message, bodies } = html('<table bgcolor="#ffffff"><tr><td style="color: #000">Sale</td></tr></table>')
    open([message], {}, bodies)
    await waitFor(() => expect(frame()).toBeInTheDocument())
    expect(framed(frame())).toContain('<table bgcolor="#12171b">')
    expect(framed(frame())).toContain('style="color: #e6ebee"')
    expect(framed(frame())).toContain('color-scheme: dark')
    fireEvent.click(screen.getByRole('button', { name: 'Original colors' }))
    expect(framed(frame())).toContain('<table bgcolor="#ffffff">')
    expect(framed(frame())).toContain('color-scheme: light')
    fireEvent.click(screen.getByRole('button', { name: 'Dark colors' }))
    expect(framed(frame())).toContain('<table bgcolor="#12171b">')
  })

  it('shows mail as sent without its own dark styles in the dark scheme', async () => {
    prefersDark(true)
    const { message, bodies } = html('<style>@media (prefers-color-scheme: dark) { .page { background: #262626 !important } }</style><p class="page">Booking reference</p>')
    open([message], {}, bodies)
    await waitFor(() => expect(frame()).toBeInTheDocument())
    expect(frame().style.colorScheme).toBe('dark')
    fireEvent.click(screen.getByRole('button', { name: 'Original colors' }))
    expect(frame().style.colorScheme).toBe('light')
  })

  it('follows the system from light to dark', async () => {
    const scheme = prefersDark(false)
    const { message, bodies } = html('<p style="background: white">Sale</p>')
    open([message], {}, bodies)
    await waitFor(() => expect(frame()).toBeInTheDocument())
    expect(framed(frame())).toContain('background: white')
    act(() => scheme.set(true))
    expect(framed(frame())).toContain('background: #12171b')
  })

  it('shows mail dark in the dark theme set in Dispatch, whatever the system shows', async () => {
    const scheme = prefersDark(true)
    act(() => applyAppearance({ ...DEFAULT_SETTINGS.appearance, theme: 'light' }))
    const { message, bodies } = html('<p style="background: white">Sale</p>')
    open([message], {}, bodies)
    await waitFor(() => expect(frame()).toBeInTheDocument())
    expect(framed(frame())).toContain('background: white')
    act(() => (scheme.set(false), applyAppearance({ ...DEFAULT_SETTINGS.appearance, theme: 'dark' })))
    expect(framed(frame())).toContain('background: #12171b')
  })

  it('shows mail as sent in the dark scheme when set to', async () => {
    prefersDark(true)
    applyAppearance({ ...DEFAULT_SETTINGS.appearance, darkMail: false })
    const { message, bodies } = html('<table bgcolor="#ffffff"><tr><td>Sale</td></tr></table>')
    open([message], {}, bodies)
    await waitFor(() => expect(frame()).toBeInTheDocument())
    expect(framed(frame())).toContain('<table bgcolor="#ffffff">')
    fireEvent.click(screen.getByRole('button', { name: 'Dark colors' }))
    expect(framed(frame())).toContain('<table bgcolor="#12171b">')
  })

  it('shows text-only mail dark without a choice of colors', async () => {
    prefersDark(true)
    applyAppearance({ ...DEFAULT_SETTINGS.appearance, darkMail: false })
    const { message, bodies } = html('<div dir="ltr">Hi Mila,<div><br></div><div>see you tonight.</div></div>')
    open([message], {}, bodies)
    await waitFor(() => expect(frame()).toBeInTheDocument())
    expect(framed(frame())).toContain('color-scheme: dark')
    expect(screen.queryByRole('button', { name: /colors/ })).toBeNull()
  })

  it("sizes mail's text with the app's", async () => {
    applyAppearance({ ...DEFAULT_SETTINGS.appearance, textSize: 'large' })
    const { message, bodies } = html('<p>Sale</p>')
    open([message], {}, bodies)
    await waitFor(() => expect(frame()).toBeInTheDocument())
    expect(framed(frame())).toContain('font: 15px/1.65')
  })

  it('shows the images of a trusted sender at once', async () => {
    const { message, bodies } = html('<img src="https://images.example.com/a.png">')
    open([message], { imagesFrom: ['news@shop.example'] }, bodies)
    await waitFor(() => expect(frame()).toBeInTheDocument())
    expect(screen.queryByText(/Images are off/)).toBeNull()
    expect(framed(frame())).not.toContain(NO_REMOTE)
  })

  it('shows the images of anyone at a trusted domain at once', async () => {
    const { message, bodies } = html('<img src="https://images.example.com/a.png">')
    open([message], { imagesFrom: ['@shop.example'] }, bodies)
    await waitFor(() => expect(frame()).toBeInTheDocument())
    expect(screen.queryByText(/Images are off/)).toBeNull()
    expect(framed(frame())).not.toContain(NO_REMOTE)
  })

  it('keeps images off for another domain that ends the same', async () => {
    const { message, bodies } = html('<img src="https://images.example.com/a.png">')
    open([message], { imagesFrom: ['@op.example', 'shop.example'] }, bodies)
    expect(await screen.findByText(/Images are off/)).toBeInTheDocument()
  })
  it('hides an HTML reply’s quote until asked', async () => {
    open([mail({ messageId: '<re@test>' })], {}, { '<re@test>': { html: '<p>Yes, at noon.</p><p>On Tue, Anna wrote:</p><blockquote type="cite">Lunch?</blockquote>' } })
    await waitFor(() => expect(framed(frame())).toContain('Yes, at noon.'))
    expect(framed(frame())).not.toContain('Lunch?')
    const own = frame()
    const written = own.contentDocument!.body.firstChild
    const button = screen.getByRole('button', { name: 'Show quoted text' })
    fireEvent.click(button)
    const [reply, quote] = screen.getAllByTitle<HTMLIFrameElement>('Message')
    expect(framed(quote)).toContain('Lunch?')
    expect(reply).toBe(own)
    expect(reply.contentDocument!.body.firstChild).toBe(written)
    expect(button).toHaveAccessibleName('Hide quoted text')
    expect(button.compareDocumentPosition(reply)).toBe(Node.DOCUMENT_POSITION_PRECEDING)
    expect(button.compareDocumentPosition(quote)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('keeps the height of an image sized by its height alone, and lets one with a width keep its shape', () => {
    const doc = new DOMParser().parseFromString(
      '<img id="avatar" width="60" height="60" style="width: auto; max-width: 100%"><img id="plus" height="60"><img id="banner" width="600" height="300"><img id="set" height="60" style="height: 20px"><img id="share" height="50%">',
      'text/html',
    )
    keepSizes(doc)
    const height = (id: string) => doc.getElementById(id)!.style.height
    expect([height('avatar'), height('plus'), height('banner'), height('set'), height('share')]).toEqual(['60px', '60px', '', '20px', ''])
  })

  it('keeps an image in the shape its width and height give, not its file’s', () => {
    const doc = new DOMParser().parseFromString('<img id="divider" src="https://x.example/divider_12.png" width="396" height="1"><img id="wide" width="100%" height="1">', 'text/html')
    keepSizes(doc)
    const style = (id: string) => doc.getElementById(id)!.style
    expect([style('divider').aspectRatio, style('divider').height, style('wide').aspectRatio]).toEqual(['396 / 1', '', ''])
  })

  it('fits a wide article video to the reader without shrinking the text', () => {
    const host = document.createElement('div')
    host.innerHTML = `${frameStyle(false, 16)}<video width="1920" height="1080"></video>`
    document.body.append(host)
    const video = host.querySelector('video')!
    expect(getComputedStyle(video).maxWidth).toBe('100%')
    expect(getComputedStyle(video).height).toBe('auto')
    host.remove()
  })

  it('hides buttons that no form takes, as the script-free frame leaves them doing nothing', () => {
    const host = document.createElement('div')
    host.innerHTML = `${frameStyle(false, 16)}<button id="loose" type="button">Enlarge</button><form><button id="inside">Subscribe</button></form><button id="named" form="f">Send</button>`
    document.body.append(host)
    const display = (id: string) => getComputedStyle(host.querySelector(`#${id}`)!).display
    expect([display('loose'), display('inside'), display('named')]).toEqual(['none', 'inline-block', 'inline-block'])
    host.remove()
  })

  it('never scrolls up and down in the frame, as scrolling up and down is the reader’s', () => {
    const host = document.createElement('div')
    host.innerHTML = frameStyle(false, 16)
    document.body.append(host)
    expect(getComputedStyle(document.documentElement).overflowY).toBe('hidden')
    host.remove()
  })

  it('has every link open in a window of its own, whatever target the mail names, but leaves places in the mail alone', () => {
    const doc = new DOMParser().parseFromString('<a id="self" href="https://example.com/" target="_self">a</a><a id="top" href="https://example.com/" target="_top">b</a><a id="plain" href="https://example.com/">c</a><a id="note" href="#n" target="_self">d</a><svg><a id="drawn" xlink:href="https://example.com/" target="_self"><text>e</text></a></svg>', 'text/html')
    opensOutside(doc)
    const target = (id: string) => doc.getElementById(id)!.getAttribute('target')
    expect([target('self'), target('top'), target('plain'), target('note'), target('drawn')]).toEqual(['_blank', '_blank', '_blank', '_self', '_blank'])
  })

  it('looks up no address a mail’s links name', () => {
    const doc = new DOMParser().parseFromString(frameStyle(false, 16), 'text/html')
    expect(doc.querySelector('meta[http-equiv="x-dns-prefetch-control"]')?.getAttribute('content')).toBe('off')
  })

  it('leaves no part of a mail editable', () => {
    const doc = new DOMParser().parseFromString('<body contenteditable="true"><a href="https://example.com/">a</a><div contenteditable>b</div></body>', 'text/html')
    readOnly(doc)
    expect(doc.querySelector('[contenteditable]')).toBeNull()
  })

  it('makes a web address written as text a link, but not one in a link, a style or a field', () => {
    const doc = new DOMParser().parseFromString(
      '<body>Please visit https://esta.cbp.dhs.gov/esta\r\n\tto check your application. <a href="https://x.test/">https://x.test/</a><style>a{background:url(https://y.test/a.png)}</style><textarea>https://z.test/</textarea></body>',
      'text/html',
    )
    linkText(doc)
    expect([...doc.querySelectorAll('a')].map((a) => [a.getAttribute('href'), a.textContent])).toEqual([
      ['https://esta.cbp.dhs.gov/esta', 'https://esta.cbp.dhs.gov/esta'],
      ['https://x.test/', 'https://x.test/'],
    ])
    expect(doc.body.textContent).toContain('Please visit https://esta.cbp.dhs.gov/esta\n\tto check your application.')
  })
})

describe('links in mail', () => {
  const ELSTER = 'https://www.dojoshubukan.com/de/ELSTER-Zahlungsportal/info.php'
  async function inFrame(body: string, message: Partial<Message> = {}, props: Partial<ComponentProps<typeof Reader>> = {}, { item = {}, prepare }: { item?: Partial<Summary>; prepare?: (server: FakeServer) => void } = {}) {
    vi.stubGlobal('open', vi.fn())
    const { server } = open([mail({ messageId: '<links@test>', ...item })], props, { '<links@test>': { html: body, ...message } }, prepare)
    await waitFor(() => expect(frame()).toBeInTheDocument())
    const doc = frame().contentDocument!
    const click = (link: Element) => {
      let opens = true
      act(() => void (opens = link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))))
      return opens
    }
    const point = (link: Element) => act(() => void link.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 100, clientY: 50 })))
    return { doc, click, point, server }
  }

  const RHINE = 'https://en.wikipedia.org/wiki/Rhine'
  const rhine = { title: 'Rhine', description: 'A river that begins in the Swiss Alps and flows into the North Sea.', image: null, site: 'Wikipedia', icon: null }

  const answering = (s: FakeServer) => s.on('GET feeds/preview', () => ({ preview: rhine }))

  it('shows what a feed item’s link page says of itself', async () => {
    const { doc, point, server } = await inFrame(`<a href="${RHINE}">the Rhine</a>`, {}, {}, { item: { feed: 'rivers', link: 'https://rivers.example.org/1' }, prepare: answering })
    point(doc.querySelector('a')!)
    expect(document.querySelector('.link-card')).toBeNull()
    await waitFor(() => expect(document.querySelector('.link-card')).toBeInTheDocument())
    const card = document.querySelector<HTMLElement>('.link-card')!
    expect(card.querySelector('.link-card-title')).toHaveTextContent('Rhine')
    expect(card.querySelector('.link-card-site')).toHaveTextContent('Wikipedia')
    expect(card.querySelector('.link-card-description')).toHaveTextContent('Swiss Alps')
    expect(card.querySelector('.site')).toHaveTextContent('en.wikipedia.org')
    expect(server.requests('GET feeds/preview').map((r) => r.params.get('url'))).toEqual([RHINE])
  })

  it('asks for no page of a link in mail, whose links may sign in or unsubscribe whoever loads them', async () => {
    const { doc, point, server } = await inFrame(`<a href="${RHINE}">the Rhine</a>`, {}, {}, { prepare: answering })
    point(doc.querySelector('a')!)
    await new Promise((r) => setTimeout(r, 600))
    expect(server.requests('GET feeds/preview')).toEqual([])
    expect(document.querySelector('.link-tip .site')).toHaveTextContent('en.wikipedia.org')
  })

  it('opens no link that has only the mail’s own base to go by', async () => {
    const { doc, click } = await inFrame('<base href="https://evil.example/"><a href="/login">Sign in</a>')
    expect(doc.querySelector('a')!.href).toBe('http://nowhere.invalid/login')
    expect(click(doc.querySelector('a')!)).toBe(false)
    expect(window.open).not.toHaveBeenCalled()
  })

  it('asks before opening a link in a doubtful message', async () => {
    const hints = ["This says it's from Elster, but it was sent from usac.edu.gt."]
    const { doc, click } = await inFrame(`<a href="${ELSTER}">Zum ELSTER-Zahlungsportal</a>`, { hints })
    expect(click(doc.querySelector('a')!)).toBe(false)
    const ask = screen.getByRole('alertdialog', { name: 'Open this link?' })
    expect(within(ask).getByTitle(ELSTER)).toHaveTextContent('www.dojoshubukan.com/de/ELSTER-Zahlungsportal/info.php')
    expect(ask.querySelector('.site')).toHaveTextContent(/^www\.dojoshubukan\.com$/)
    expect(ask).toHaveTextContent(hints[0])
    expect(within(ask).getByRole('button', { name: /Don’t open/ })).toHaveFocus()
    fireEvent.click(within(ask).getByRole('button', { name: /Don’t open/ }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(window.open).not.toHaveBeenCalled()
    click(doc.querySelector('a')!)
    fireEvent.click(screen.getByRole('button', { name: 'Open anyway' }))
    expect(window.open).toHaveBeenCalledWith(ELSTER, '_blank', 'noopener,noreferrer')
  })

  it('asks before a link whose text is another site’s address', async () => {
    const deceptive = [{ href: 'https://paypal-verify.ru/login', says: 'paypal.com', goes: 'paypal-verify.ru' }]
    const { doc, click } = await inFrame('<a href="https://paypal-verify.ru/login">www.paypal.com</a> <a href="https://example.org/">Our shop</a>', { deceptive })
    expect(screen.getByRole('note', { name: 'Reasons to be careful' })).toHaveTextContent('A link says paypal.com, but goes to paypal-verify.ru.')
    expect(click(doc.querySelectorAll('a')[0])).toBe(false)
    expect(screen.getByRole('alertdialog')).toHaveTextContent('The link says paypal.com, but goes to paypal-verify.ru.')
    fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' })
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('offers the site the link’s text names instead', async () => {
    const deceptive = [{ href: 'https://paypal-verify.ru/login', says: 'paypal.com', goes: 'paypal-verify.ru' }]
    const { doc, click } = await inFrame('<a href="https://paypal-verify.ru/login">www.paypal.com</a>', { deceptive })
    click(doc.querySelector('a')!)
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Open paypal.com' }))
    expect(window.open).toHaveBeenCalledWith('https://paypal.com/', '_blank', 'noopener,noreferrer')
  })

  it('asks before a middle click opens such a link', async () => {
    const deceptive = [{ href: 'https://paypal-verify.ru/login', says: 'paypal.com', goes: 'paypal-verify.ru' }]
    const { doc } = await inFrame('<a href="https://paypal-verify.ru/login">www.paypal.com</a>', { deceptive })
    const middle = new (doc.defaultView as Window & typeof globalThis).MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 })
    let opens = true
    act(() => void (opens = doc.querySelector('a')!.dispatchEvent(middle)))
    expect(opens).toBe(false)
    expect(screen.getByRole('alertdialog')).toHaveTextContent('The link says paypal.com, but goes to paypal-verify.ru.')
  })

  it.each([
    ['in a drawing', '<svg><a xlink:href="https://paypal-verify.example/login"><text class="target">www.paypal.com</text></a></svg>'],
    ['in a drawing, as SVG 2 writes it', '<svg><a href="https://paypal-verify.example/login"><text class="target">www.paypal.com</text></a></svg>'],
    ['around a drawing with an anchor of its own', '<a href="https://paypal-verify.example/login"><svg><a><text class="target">www.paypal.com</text></a></svg></a>'],
    ['on an image map', '<img usemap="#m"><map name="m"><area class="target" shape="default" href="https://paypal-verify.example/login"></map>'],
  ])('shows where a link %s goes, and asks before it opens', async (_, html) => {
    const address = 'https://paypal-verify.example/login'
    const { doc, click, point } = await inFrame(html, { deceptive: [{ href: address, says: 'paypal.com', goes: 'paypal-verify.example' }] })
    const target = doc.querySelector('.target')!
    point(target)
    expect(document.querySelector('.link-tip')).toHaveTextContent('paypal-verify.example/login')
    const asks = (open: () => boolean) => {
      expect(open()).toBe(false)
      expect(screen.getByRole('alertdialog', { name: 'Open this link?' })).toHaveTextContent('The link says paypal.com, but goes to paypal-verify.example.')
      fireEvent.click(screen.getByRole('button', { name: /Don’t open/ }))
    }
    asks(() => click(target))
    asks(() => {
      let opens = true
      act(() => void (opens = target.dispatchEvent(new (doc.defaultView as Window & typeof globalThis).MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 }))))
      return opens
    })
    asks(() => {
      act(() => void target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 20, clientY: 20 })))
      return fireEvent.click(screen.getByRole('menuitem', { name: 'Open link' })) && !screen.queryByRole('alertdialog')
    })
  })

  it('also guards a listed link opened through its context menu', async () => {
    const url = 'https://example.org/bad'
    const { doc } = await inFrame(`<a href="${url}">Open account</a>`, { unsafeLinks: [{ href: url, url, source: 'PhishTank', checked: Date.now(), expires: Date.now() + 3600_000 }] })
    act(() => void doc.querySelector('a')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 20, clientY: 20 })))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open link' }))
    expect(window.open).not.toHaveBeenCalled()
    expect(screen.getByRole('alertdialog', { name: 'Open this link?' })).toHaveTextContent('PhishTank')
  })
  it('keeps opening behind Dispatch behind the same explicit warning', async () => {
    const url = 'https://example.org/bad', onOpenAs = vi.fn()
    const { doc } = await inFrame(`<a href="${url}">Open account</a>`, { unsafeLinks: [{ href: url, url, source: 'PhishTank', checked: Date.now(), expires: Date.now() + 3600_000 }] }, { onOpenAs })
    act(() => void doc.querySelector('a')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 20, clientY: 20 })))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open behind Dispatch' }))
    expect(onOpenAs).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Open anyway' }))
    expect(onOpenAs).toHaveBeenCalledWith(url, true)
  })
  it('hides a dismissed reputation note', async () => {
    const url = 'https://example.org/bad'
    const { doc, click } = await inFrame(`<a href="${url}">Open account</a>`, { unsafeLinks: [{ href: url, url, source: 'PhishTank', checked: Date.now(), expires: Date.now() + 3600_000 }] }, { dismissed: ['<links@test>'], trustedSenders: ['anna@example.com'] })
    expect(screen.queryByRole('note', { name: 'Reasons to be careful' })).toBeNull()
    expect(click(doc.querySelector('a')!)).toBe(false)
    expect(screen.getByRole('alertdialog', { name: 'Open this link?' })).toHaveTextContent('PhishTank')
    expect(window.open).not.toHaveBeenCalled()
  })

  it('lets links in other mail open as they are', async () => {
    const { doc, click } = await inFrame('<a href="https://example.org/">Our shop</a>')
    expect(click(doc.querySelector('a')!)).toBe(true)
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('shows where the link under the pointer goes, beside the pointer, its site apart from the rest', async () => {
    const { doc } = await inFrame(`<a href="${ELSTER}">Zum ELSTER-Zahlungsportal</a>`)
    act(() => void doc.querySelector('a')!.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 100, clientY: 50 })))
    const tip = document.querySelector<HTMLElement>('.link-tip')!
    expect(tip.style.left).toBe('114px')
    expect(tip.style.top).toBe('70px')
    expect(tip.querySelector('.site')).toHaveTextContent(/^www\.dojoshubukan\.com$/)
    expect(tip.querySelector('.rest')).toHaveTextContent('/de/ELSTER-Zahlungsportal/info.php')
    act(() => void doc.body.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 100, clientY: 90 })))
    expect(document.querySelector('.link-tip')).toBeNull()
  })

  it('shows a footnote on hover and follows it within the message', async () => {
    const { doc, click } = await inFrame('<p>Text<sup id="fnref:1"><a href="#fn:1" role="doc-noteref">1</a></sup></p><ol><li id="fn:1"><p>A note. <a href="#fnref:1" role="doc-backlink">↩</a></p></li></ol>')
    const mark = doc.querySelector('[role="doc-noteref"]')!
    const note = doc.getElementById('fn:1')!
    note.scrollIntoView = vi.fn()
    act(() => void mark.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 100, clientY: 50 })))
    expect(document.querySelector('.link-tip')).toHaveTextContent('A note.')
    expect(document.querySelector('.link-tip')).not.toHaveTextContent('↩')
    expect(click(mark)).toBe(false)
    expect(note.scrollIntoView).toHaveBeenCalled()
  })
})

describe('dismissing a warning', () => {
  it('offers a per-message dismissal for a listed link even when the sender is trusted', async () => {
    const onDismiss = vi.fn()
    open([mail({ messageId: '<listed@test>', from: anna })], { trustedSenders: ['anna@example.com'], onDismiss }, {
      '<listed@test>': { messageId: '<listed@test>', from: anna, unsafeLinks: [{ href: 'https://example.org/bad', url: 'https://example.org/bad', source: 'PhishTank', checked: Date.now(), expires: Date.now() + 3600_000 }] },
    })
    const note = await screen.findByRole('note', { name: 'Reasons to be careful' })
    expect(note).toHaveTextContent('PhishTank lists https://example.org/bad as a phishing link.')
    fireEvent.click(within(note).getByRole('button', { name: 'Dismiss' }))
    const ask = screen.getByRole('alertdialog', { name: 'Dismiss this warning for good?' })
    expect(ask).toHaveTextContent('Listed links will still ask before opening.')
    expect(within(ask).queryByRole('button', { name: /Always trust/ })).toBeNull()
    fireEvent.click(within(ask).getByRole('button', { name: 'This message only' }))
    expect(onDismiss).toHaveBeenCalledWith({ messageId: '<listed@test>' })
  })
  it('does not present expired URL evidence as a current match', async () => {
    open([mail({ messageId: '<expired@test>' })], {}, { '<expired@test>': { unsafeLinks: [{ href: 'https://example.org/bad', url: 'https://example.org/bad', source: 'PhishTank', checked: 1, expires: 2 }] } })
    await screen.findByText(/^Text of/)
    expect(screen.queryByRole('note')).toBeNull()
  })
  const hints = ["The message forwarded here says it's from Elster, but it was sent from usac.edu.gt.", "This says it's from Elster, but it was sent from usac.edu.gt."]
  const whenTrusted = [hints[0]]
  const warned = (props: Partial<ComponentProps<typeof Reader>> = {}) => {
    const onDismiss = vi.fn()
    open([mail({ messageId: '<warned@test>', from: anna })], { onDismiss, ...props }, { '<warned@test>': { messageId: '<warned@test>', from: anna, hints, whenTrusted } })
    return onDismiss
  }

  it('asks whether for this message or all the sender’s mail', async () => {
    const onDismiss = warned()
    fireEvent.click(await screen.findByRole('button', { name: 'Dismiss' }))
    const ask = screen.getByRole('alertdialog', { name: 'Dismiss this warning for good?' })
    expect(within(ask).getByRole('button', { name: /Keep warning/ })).toHaveFocus()
    fireEvent.keyDown(ask, { key: 'Escape' })
    expect(screen.queryByRole('alertdialog')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    fireEvent.click(screen.getByRole('button', { name: 'This message only' }))
    expect(onDismiss).toHaveBeenCalledWith({ messageId: '<warned@test>' })
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    fireEvent.click(screen.getByRole('button', { name: 'Always trust anna@example.com' }))
    expect(onDismiss).toHaveBeenLastCalledWith({ sender: 'anna@example.com' })
  })

  it('shows no warning on a message dismissed', async () => {
    warned({ dismissed: ['<warned@test>'] })
    await screen.findByText(/^Text of/)
    expect(screen.queryByRole('note')).toBeNull()
  })

  it('shows only what holds still of a trusted sender’s mail', async () => {
    warned({ trustedSenders: ['anna@example.com'] })
    const note = await screen.findByRole('note', { name: 'Reasons to be careful' })
    expect(note).toHaveTextContent(hints[0])
    expect(note).not.toHaveTextContent(hints[1])
    fireEvent.click(within(note).getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByRole('button', { name: /Always trust/ })).toBeNull()
  })
})

describe('keys in HTML mail', () => {
  const heard: KeyboardEvent[] = []
  const hear = (e: Event) => heard.push(e as KeyboardEvent)
  beforeEach(() => (heard.length = 0, window.addEventListener('keydown', hear)))
  afterEach(() => window.removeEventListener('keydown', hear))

  async function survey() {
    open([mail({ messageId: '<survey@test>' })], {}, { '<survey@test>': { html: '<p id="text">Quick survey</p><input id="answer">' } })
    await waitFor(() => expect(frame()).toBeInTheDocument())
    const doc = frame().contentDocument!
    const type = (id: string, key: string) =>
      doc.getElementById(id)!.dispatchEvent(new (doc.defaultView as typeof globalThis).KeyboardEvent('keydown', { key, code: `Key${key.toUpperCase()}`, bubbles: true, cancelable: true }))
    return type
  }

  it('keeps typing in a mail field from the app’s shortcuts', async () => {
    const type = await survey()
    type('answer', 'e')
    expect(heard).toEqual([])
  })

  it('gives the app a key typed in the mail’s text', async () => {
    const type = await survey()
    type('text', 'e')
    expect(heard.map((e) => e.key)).toEqual(['e'])
  })

  it('tells the app Caps Lock is on, as the key pressed in the mail did', async () => {
    await survey()
    const text = frame().contentDocument!.getElementById('text')!
    text.dispatchEvent(new (frame().contentWindow as unknown as typeof globalThis).KeyboardEvent('keydown', { key: 'J', code: 'KeyJ', modifierCapsLock: true, bubbles: true }))
    expect(heard.map((e) => keyOf(e))).toEqual(['J'])
  })
})

describe('a message in another language', () => {
  const french = mail({ from: anna, seen: true, messageId: '<fr@test>' })
  const said = 'Bonjour, merci pour ton message.'
  const bodies = (language: string) => ({ '<fr@test>': { text: said, language } })
  const translator = { by: 'apple' as const, translates: () => true }
  const answering = (words: Record<string, string>) => (call: Call) =>
    new Response((call.body.texts as string[]).map((text, index) => `${JSON.stringify({ index, text: words[text] ?? text })}\n`).join(''))

  it('offers to translate it from its language', async () => {
    const { server } = open([french], { translator }, bodies('fr'), (s) => s.on('POST translate', answering({ [said]: 'Hello, thanks for your message.' })))
    fireEvent.click(await screen.findByRole('button', { name: 'Translate' }))
    expect(await screen.findByText('Hello, thanks for your message.')).toBeInTheDocument()
    expect(screen.getByText('Translated from French')).toBeInTheDocument()
    expect(server.requests('POST translate').map((call) => call.body)).toContainEqual(expect.objectContaining({ texts: [said], language: 'en', from: 'fr' }))
  })

  it('translates the whole conversation except the user’s own messages', async () => {
    const first = mail({ from: anna, seen: true, threadId: 'fr', subject: 'Réunion', snippet: 'On se voit lundi ?', messageId: '<fr-1@test>', date: '2026-11-01T10:00:00Z' })
    const mine = mail({ from: { name: 'Me', address: 'me@example.com' }, seen: true, threadId: 'fr', subject: 'Réunion', snippet: 'Yes, Monday works.', messageId: '<fr-2@test>', date: '2026-11-02T10:00:00Z' })
    const last = mail({ from: anna, seen: true, threadId: 'fr', subject: 'Réunion', messageId: '<fr-3@test>', date: '2026-11-03T10:00:00Z' })
    const words = { Réunion: 'Meeting', 'On se voit lundi ?': 'See you Monday?', 'À demain.': 'See you tomorrow.' }
    open([first, mine, last], { translator }, { '<fr-2@test>': { text: 'Yes, Monday works.', language: 'en' }, '<fr-3@test>': { text: 'À demain.', language: 'fr' } }, (s) => s.on('POST translate', answering(words)))
    fireEvent.click(await screen.findByRole('button', { name: 'Translate' }))
    expect(await screen.findByText('See you tomorrow.')).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: /Meeting/ })).toBeInTheDocument()
    expect(screen.getByText('See you Monday?')).toBeInTheDocument()
    expect(screen.getByText('Yes, Monday works.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Show original' }))
    expect(await screen.findByRole('heading', { name: /Réunion/ })).toBeInTheDocument()
    expect(screen.getByText('À demain.')).toBeInTheDocument()
  })

  it('keeps the text showing until the translation arrives', async () => {
    const another = mail({ from: anna, seen: true, messageId: '<fr-slow@test>' })
    let answer = (_: string) => {}
    open([another], { translator }, { '<fr-slow@test>': { text: 'Bonjour.', language: 'fr' } }, (s) =>
      s.on('POST translate', (call) =>
        call.body.texts.includes('Bonjour.')
          ? new Response(new ReadableStream({ start: (stream) => void (answer = (line) => (stream.enqueue(new TextEncoder().encode(line)), stream.close())) }))
          : answering({})(call),
      ),
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Translate' }))
    expect(await screen.findByText('Bonjour.')).toHaveAttribute('data-dispatch-pending')
    expect(screen.queryByRole('button', { name: 'Show original' })).toBeNull()
    answer(`${JSON.stringify({ index: 0, text: 'Hello, thanks for your message.' })}\n`)
    expect(await screen.findByText('Hello, thanks for your message.')).not.toHaveAttribute('data-dispatch-pending')
    expect(screen.getByRole('button', { name: 'Show original' })).toBeInTheDocument()
  })

  it('cancels a translation still on its way, back to the text as written', async () => {
    const another = mail({ from: anna, seen: true, messageId: '<fr-cancel@test>' })
    open([another], { translator }, { '<fr-cancel@test>': { text: 'Au revoir.', language: 'fr' } }, (s) => s.on('POST translate', () => new Response(new ReadableStream())))
    fireEvent.click(await screen.findByRole('button', { name: 'Translate' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(screen.getByText('Au revoir.')).not.toHaveAttribute('data-dispatch-pending')
    expect(screen.getByRole('button', { name: 'Translate' })).toBeInTheDocument()
  })

  it.each([
    ['translates it once its language is downloaded', true],
    ['offers the download again when Apple’s prompt is cancelled', false],
  ])('%s', async (_, agrees) => {
    const another = mail({ from: anna, seen: true, messageId: `<fr-${agrees}@test>` })
    let downloaded = false
    const text = `${said} ${agrees}`
    const missing = new Response(`${JSON.stringify({ error: 'This language isn’t downloaded for translating yet.', download: 'fr' })}\n`)
    const { server } = open([another], { translator }, { [`<fr-${agrees}@test>`]: { text, language: 'fr' } }, (s) => {
      s.on('POST translate', (call) => (downloaded ? answering({ [text]: 'Hello, thanks for your message.' })(call) : missing.clone()))
      s.on('POST translate/download', () => ((downloaded = agrees), { installed: agrees }))
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Translate' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Download French' }))
    await waitFor(() => expect(server.requests('POST translate/download')[0]?.body).toEqual({ from: 'fr', to: 'en' }))
    if (agrees) expect(await screen.findByText('Hello, thanks for your message.')).toBeInTheDocument()
    else expect(await screen.findByRole('button', { name: 'Download French' })).toBeInTheDocument()
    expect(server.requests('POST translate').filter((call) => call.body.texts.includes(text))).toHaveLength(agrees ? 2 : 1)
  })

  it('translates HTML mail in place', async () => {
    const html = mail({ from: anna, seen: true, messageId: '<fr-html@test>' })
    const body = '<table><tr><td>Payez <a href="https://pay.example.com">ici</a>.</td></tr></table>'
    const pieces = ['Pay', 'here', '.']
    const { server } = open([html], { translator }, { '<fr-html@test>': { html: body, language: 'fr' } }, (s) =>
      s.on('POST translate', () => new Response(pieces.map((text, index) => `${JSON.stringify({ index, text })}\n`).join(''))),
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Translate' }))
    await waitFor(() => expect(frame().contentDocument!.querySelector('td')!.innerHTML).toBe('Pay <a href="https://pay.example.com" target="_blank">here</a>.'))
    expect(server.requests('POST translate')[0].body).toMatchObject({ texts: ['Payez ', 'ici', '.'] })
    fireEvent.click(screen.getByRole('button', { name: 'Show original' }))
    expect(frame().contentDocument!.querySelector('td')!.textContent).toBe('Payez ici.')
  })

  it('translates a quote on opening it, leaving the reply translated', async () => {
    const reply = mail({ from: anna, seen: true, messageId: '<fr-quote@test>' })
    const text = 'Oui, à midi.\n\nOn Tue, Ben wrote:\n> On déjeune ?'
    const { server } = open([reply], { translator }, { '<fr-quote@test>': { text, language: 'fr' } }, (s) =>
      s.on('POST translate', answering({ 'Oui, à midi.': 'Yes, at noon.', 'On Tue, Ben wrote:\n> On déjeune ?': 'On Tue, Ben wrote:\n> Shall we have lunch?' })),
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Translate' }))
    await screen.findByText('Yes, at noon.')
    fireEvent.click(screen.getByRole('button', { name: 'Show quoted text' }))
    expect(screen.getByText('Yes, at noon.')).toBeInTheDocument()
    expect(await screen.findByText(/Shall we have lunch/)).toBeInTheDocument()
    expect(server.requests('POST translate').filter((call) => call.body.texts.includes('Oui, à midi.'))).toHaveLength(1)
  })

  it('opens translated in an always-translated language', async () => {
    const always = mail({ from: anna, seen: true, messageId: '<fr-always@test>' })
    open([always], { translator, alwaysTranslated: ['fr'] }, { '<fr-always@test>': { text: 'Salut !', language: 'fr' } }, (s) => s.on('POST translate', answering({ 'Salut !': 'Hi!' })))
    expect(await screen.findByText('Hi!')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Show original' }))
    expect(await screen.findByText('Salut !')).toBeInTheDocument()
    expect(screen.queryByText('Translated from French')).toBeNull()
  })

  it('translates now and from then on, for a language the reader always wants translated', async () => {
    const onAlwaysTranslated = vi.fn()
    open([french], { translator, onAlwaysTranslated }, bodies('fr'), (s) => s.on('POST translate', answering({})))
    fireEvent.click(await screen.findByRole('button', { name: 'Always for French' }))
    expect(onAlwaysTranslated).toHaveBeenCalledWith('fr')
    expect(await screen.findByText('Translated from French')).toBeInTheDocument()
  })

  it('translates selected text in a note beside it, from a right-click', async () => {
    const mixed = mail({ from: anna, seen: true, messageId: '<mixed@test>' })
    open([mixed], { translator }, { '<mixed@test>': { text: 'See you there.\n\nBis morgen!', language: 'en' } }, (s) => s.on('POST translate', answering({ 'Bis morgen!': 'See you tomorrow!' })))
    const german = (await screen.findByText(/Bis morgen!/)).firstChild!
    const range = document.createRange()
    range.setStart(german, german.textContent!.indexOf('Bis'))
    range.setEnd(german, german.textContent!.length)
    getSelection()!.removeAllRanges()
    getSelection()!.addRange(range)
    fireEvent.contextMenu(german.parentElement!, { clientX: 40, clientY: 40 })
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Translate' }))
    expect(await screen.findByText('See you tomorrow!')).toBeInTheDocument()
    const appKeys = vi.fn()
    window.addEventListener('keydown', appKeys)
    fireEvent.keyDown(document.body, { key: 'Escape' })
    window.removeEventListener('keydown', appKeys)
    await waitFor(() => expect(screen.queryByText('See you tomorrow!')).toBeNull())
    expect(appKeys).not.toHaveBeenCalled()
  })

  it('stops offering it for a language the reader turns off', async () => {
    const { onUntranslated } = open([french], { translator }, bodies('fr'))
    fireEvent.click(await screen.findByRole('button', { name: 'Never for French' }))
    expect(onUntranslated).toHaveBeenCalledWith('fr')
  })

  it.each([
    ['the language read', { translator }, 'en-GB'],
    ['a language turned off', { translator, untranslated: ['fr'] }, 'fr'],
    ['a language nothing here translates', { translator: { by: 'apple' as const, translates: (from?: string) => from !== 'fr' } }, 'fr'],
  ])('offers nothing for %s', async (_, props, language) => {
    open([french], props, bodies(language))
    await screen.findByText(said)
    expect(screen.queryByText(/Written in/)).toBeNull()
  })
})
