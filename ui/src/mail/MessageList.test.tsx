import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MessageList, shortDate } from './MessageList'
import { clock } from '../times'
import { threadsOf, type Thread } from './threads'
import { applyAppearance } from './appearance'
import type { Person, Summary } from '../../../server/api/mail.js'

const me = { name: 'Me', address: 'me@example.com' }
const anna = { name: 'Anna Schmidt', address: 'anna@example.com' }
const ben = { name: 'Ben Okafor', address: 'ben@example.com' }
const carla = { name: '', address: 'carla@example.com' }

let uid = 0
const message = (fields: Partial<Summary> = {}): Summary => {
  uid += 1
  return {
    id: `a:INBOX:${uid}`,
    accountId: 'a',
    folder: 'INBOX',
    uid,
    messageId: `<m${uid}@x>`,
    parents: [],
    threadId: null,
    from: anna,
    to: [me],
    subject: 'Hello',
    date: new Date(2026, 9, 1, 10, uid).toISOString(),
    woke: null,
    seen: true,
    starred: false,
    draft: false,
    snippet: `Snippet ${uid}`,
    ...fields,
  }
}
/** A conversation of messages from these people, oldest first. */
const conversation = (...from: Person[]) => {
  const first = message({ from: from[0] })
  return [first, ...from.slice(1).map((person) => message({ from: person, parents: [first.messageId!] }))]
}

type Props = Parameters<typeof MessageList>[0]

function setup(threads: Thread[], props: Partial<Props> = {}) {
  const handlers = { onOpen: vi.fn(), onCheck: vi.fn(), onMore: vi.fn(), onDone: vi.fn(), onStar: vi.fn(), onDelete: vi.fn() }
  const view = render(
    <MessageList
      threads={threads}
      index={0}
      checked={() => false}
      selecting={false}
      isOwn={(p) => p.address === me.address}
      loading={false}
      hasMore={false}
      empty="All done. Inbox is empty."
      {...handlers}
      {...props}
    />,
  )
  const rows = () => [...view.container.querySelectorAll<HTMLElement>('.list-row')]
  return { ...handlers, view, rows, user: userEvent.setup() }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('MessageList', () => {
  it('says to assistive technology whether a conversation is starred, on a button named Star', () => {
    const { rows } = setup(threadsOf([message({ subject: 'Other' }), message({ starred: true })]))
    const [starred, plain] = rows().map((row) => within(row).getByRole('button', { name: 'Star', hidden: true }))
    expect(starred).toHaveAttribute('aria-pressed', 'true')
    expect(plain).toHaveAttribute('aria-pressed', 'false')
  })

  it('shows a message by its sender’s full name, its subject and snippet', () => {
    const { rows } = setup(threadsOf([message({ subject: 'Lunch?', snippet: 'Are you free?' })]))
    const row = within(rows()[0])
    expect(rows()[0].querySelector('.sender')?.textContent).toBe('Anna Schmidt')
    expect(row.getByText('Lunch?')).toHaveClass('subject')
    expect(row.getByText('Are you free?')).toHaveClass('snippet')
  })

  it('says after the subject whom the mail a forward passes on is from, and reads it out', () => {
    const { rows } = setup(threadsOf([message({ subject: 'Fwd: Rooms', snippet: 'Can you take this one?', origin: { name: 'Lea Schubert', address: 'lea@example.org' } })]))
    expect(rows()[0].querySelector('.list-origin')).toHaveTextContent('Lea Schubert')
    expect(rows()[0].querySelector('.list-origin')).toHaveAttribute('title', 'Forwarded from Lea Schubert')
    expect(rows()[0].getAttribute('aria-label')).toContain('Fwd: Rooms, Forwarded from Lea Schubert')
  })

  it('shows a conversation’s newest file after its preview, and how many more', () => {
    const pdf = { name: 'Q3 Board Pack.pdf', size: 1000, type: 'application/pdf' }
    const sheet = { name: 'Budget.xlsx', size: 1000, type: 'application/vnd.ms-excel' }
    const photo = { name: 'IMG_4821.jpg', size: 1000, type: 'image/jpeg' }
    const first = message({ files: [pdf, sheet] })
    // The reply carries the PDF again: it counts once.
    const reply = message({ parents: [first.messageId!], files: [pdf, photo] })
    const { rows } = setup(threadsOf([first, reply]))
    const files = rows()[0].querySelector('.row-files')!
    expect([...files.querySelectorAll('.row-file')].map((f) => f.textContent)).toEqual(['PDFQ3 Board Pack.pdf'])
    expect(files.querySelector('.row-files-more')).toHaveTextContent('+2')
    expect(rows()[0]).toHaveAccessibleName(expect.stringContaining('3 attachments'))
  })

  it('shows no files on a conversation without', () => {
    const { rows } = setup(threadsOf([message()]))
    expect(rows()[0].querySelector('.row-files')).toBeNull()
    expect(rows()[0]).not.toHaveAccessibleName(expect.stringContaining('attachment'))
  })

  it('marks a conversation with files by a paperclip in compact rows', () => {
    applyAppearance({ density: 'compact' })
    const { rows } = setup(threadsOf([message({ files: [{ name: 'a.pdf', size: 1, type: 'application/pdf' }] })]))
    expect(rows()[0].querySelector('.row-files')).toBeNull()
    expect(rows()[0].querySelector('.has-files')).toHaveAttribute('aria-label', '1 attachment')
    applyAppearance()
  })

  it('shows a conversation by first names, you as me, with how many messages', () => {
    const { rows } = setup(threadsOf(conversation(anna, me, anna)))
    expect(rows()[0].querySelector('.sender')?.textContent).toBe('Anna, me3')
    expect(rows()[0].querySelector('.number')?.textContent).toBe('3')
  })

  it('counts the messages a conversation has elsewhere too, where that is known', () => {
    const threads = threadsOf([...conversation(anna, anna), message({ from: ben })])
    const { rows } = setup(threads, { size: (thread) => (thread.messages.length === 2 ? 4 : undefined) })
    expect(rows().map((r) => r.querySelector('.number')?.textContent ?? null).sort()).toEqual(['4', null])
  })

  it('marks a conversation the user has forwarded with an arrow the other way', () => {
    const { rows } = setup(threadsOf([message()]), { forwarded: () => true })
    expect(rows()[0].querySelector('.sender > .answered')).toHaveAccessibleName('Forwarded')
  })

  it('shows the first and the last of more than two people', () => {
    const { rows } = setup(threadsOf(conversation(anna, ben, carla)))
    expect(rows()[0].querySelector('.sender')?.textContent).toBe('Anna … carla3')
  })

  it('shows the snippet of the newest message and the subject of the first', () => {
    const list = conversation(anna, ben)
    list[1].subject = 'Re: Hello'
    const { rows } = setup(threadsOf(list))
    expect(within(rows()[0]).getByText(list[1].snippet)).toBeInTheDocument()
    expect(within(rows()[0]).getByText('Hello')).toBeInTheDocument()
  })

  it('stands in for a missing subject', () => {
    const { rows } = setup(threadsOf([message({ subject: '' })]))
    expect(within(rows()[0]).getByText('(no subject)')).toBeInTheDocument()
  })

  it('marks unread, selected and checked conversations', () => {
    // Newest first: the unread message is the newer one.
    const threads = threadsOf([message(), message({ seen: false })])
    const { rows } = setup(threads, { index: 1, checked: (t) => t === threads[0], selecting: true })
    const [first, second] = rows()
    expect(first).toHaveClass('unread')
    expect(second).not.toHaveClass('unread')
    expect(first).not.toHaveAttribute('data-selected')
    expect(second).toHaveAttribute('data-selected')
    expect(first).toHaveAttribute('data-checked')
    expect(second).not.toHaveAttribute('data-checked')
    expect(first.querySelector('.box svg')).not.toBeNull()
    expect(document.querySelector('.list')).toHaveClass('selecting')
  })

  it('is a list of conversations to a screen reader, each said in words, the selected one selected', () => {
    const threads = threadsOf([message({ subject: 'Lunch?', seen: false, starred: true }), ...conversation(anna, me, ben)])
    const { rows } = setup(threads, { index: 1 })
    expect(screen.getByRole('listbox', { name: 'Conversations' })).toBeInTheDocument()
    const options = screen.getAllByRole('option')
    expect(options).toEqual(rows())
    const lunch = options.find((o) => o.textContent?.includes('Lunch?'))!
    expect(lunch).toHaveAccessibleName(`Unread, Anna Schmidt, Lunch?, Starred, ${shortDate(threads.find((t) => t.subject === 'Lunch?')!.date)}`)
    const hello = options.find((o) => o !== lunch)!
    expect(hello.getAttribute('aria-label')).toMatch(/^Anna, me, Ben, 3 messages, Hello, /)
    expect(options[1]).toHaveAttribute('aria-selected', 'true')
    expect(options[0]).toHaveAttribute('aria-selected', 'false')
  })

  it('reads out the conversation J and K move to, as focus stays on the page', () => {
    const threads = threadsOf([message({ subject: 'Older' }), message({ subject: 'Newer' })])
    const { view } = setup(threads)
    const said = () => document.querySelector('.list [aria-live="polite"]')
    expect(said()).toHaveTextContent(/^Anna Schmidt, Newer, /)
    view.rerender(
      <MessageList threads={threads} index={1} checked={() => false} selecting={false} isOwn={() => false} loading={false} hasMore={false} empty="" onOpen={vi.fn()} onCheck={vi.fn()} onMore={vi.fn()} onDone={vi.fn()} onStar={vi.fn()} onDelete={vi.fn()} />,
    )
    expect(said()).toHaveTextContent(/^Anna Schmidt, Older, /)
  })

  it('says which conversations are picked while picking', () => {
    const threads = threadsOf([message(), message()])
    setup(threads, { checked: (t) => t === threads[1], selecting: true })
    expect(screen.getByRole('listbox')).toHaveAttribute('aria-multiselectable', 'true')
    expect(screen.getAllByRole('option').map((o) => o.getAttribute('aria-checked'))).toEqual(['false', 'true'])
  })

  it('tags conversations with their account where several show together', () => {
    const { rows } = setup(threadsOf([message()]), { accountTag: (id) => ({ label: `label ${id}`, hue: 145 }) })
    const tag = rows()[0].querySelector('.tag') as HTMLElement
    expect(tag.textContent).toBe('label a')
    expect(tag.style.getPropertyValue('--hue')).toBe('145')
  })

  it('stars starred conversations', () => {
    const { rows } = setup(threadsOf([message(), message({ starred: true })]))
    expect(rows().map((row) => row.querySelectorAll('svg.star').length)).toEqual([2, 0])
  })

  it('shows when a snoozed conversation comes back in place of its date', () => {
    const threads = threadsOf([message(), message()])
    const { rows } = setup(threads, { wake: (t) => (t === threads[0] ? 'Tomorrow, 08:00' : undefined) })
    const wakes = rows()[0].querySelector('.date.wakes')
    expect(wakes?.textContent?.trim()).toBe('Tomorrow, 08:00')
    expect(wakes).toHaveAttribute('title', 'Comes back Tomorrow, 08:00')
    expect(rows()[1].querySelector('.date')?.textContent).toBe(shortDate(threads[1].date))
  })

  it('marks a conversation back from snoozing, dated by when it came back', () => {
    const threads = threadsOf([message({ woke: new Date(2026, 9, 2, 8, 0).toISOString() }), message()])
    const { rows } = setup(threads)
    const woke = rows()[0].querySelector('.date.wakes')
    expect(woke?.textContent?.trim()).toBe(`Snoozed · ${shortDate(threads[0].date)}`)
    expect(woke).toHaveAttribute('title', 'Back from snoozing')
    expect(rows()[0]).toHaveAccessibleName(expect.stringContaining('Back from snoozing'))
    expect(rows()[1].querySelector('.date.wakes')).toBeNull()
  })

  it('shows a row with no account tag where accountTag knows none', () => {
    const { rows } = setup(threadsOf([message()]), { accountTag: () => undefined })
    expect(rows()).toHaveLength(1)
    expect(rows()[0].querySelector('.tag.account')).toBeNull()
  })

  it('shows a draft by whom it is to', () => {
    const { rows } = setup(threadsOf([message({ draft: true, from: me, to: [ben, carla] })]))
    expect(rows()[0].querySelector('.sender')?.textContent).toBe('Draft Ben Okafor, carla@example.com')
    expect(within(rows()[0]).getByText('Draft')).toHaveClass('draft-tag')
  })

  it('shows mail the user sent by whom it went to, in Sent', () => {
    const { rows } = setup(threadsOf([message({ from: me, to: [anna] })]), { sent: true })
    expect(rows()[0].querySelector('.sender')?.textContent).toBe('To Anna Schmidt')
    expect(rows()[0]).toHaveAccessibleName(expect.stringContaining('To Anna Schmidt'))
  })

  it('shows a conversation in Sent by everyone the user wrote to, each once, by first name', () => {
    const first = message({ from: me, to: [anna, ben] })
    const answer = message({ from: me, to: [anna], parents: [first.messageId!] })
    const { rows } = setup(threadsOf([first, answer]), { sent: true })
    expect(rows()[0].querySelector('.sender')?.textContent).toBe('To Anna, Ben2')
  })

  it('shows mail the user sent only to themself as theirs, in Sent', () => {
    const { rows } = setup(threadsOf([message({ from: me, to: [me] })]), { sent: true })
    expect(rows()[0].querySelector('.sender')?.textContent).toBe('me')
  })

  it('marks a conversation one of the user’s drafts answers with Draft after who is in it', () => {
    const [first, second] = [message({ from: ben }), message({ from: carla })]
    const { rows } = setup(threadsOf([first, second]), { drafted: (thread) => thread.latest.id === first.id })
    const marked = rows().find((r) => r.textContent?.includes('Ben Okafor'))!
    expect(marked.querySelector('.sender')?.textContent).toBe('Ben OkaforDraft')
    expect(within(marked).getByText('Draft')).toHaveClass('draft-tag')
    expect(rows().filter((r) => r.querySelector('.draft-tag'))).toHaveLength(1)
  })

  it('marks a conversation the user has answered with an arrow before who is in it', () => {
    const first = message({ id: 'a', subject: 'Lunch' })
    const second = message({ id: 'b', subject: 'Invoice' })
    const { rows } = setup(threadsOf([first, second]), { answered: (thread) => thread.latest.id === first.id })
    const marked = rows().find((r) => within(r).queryByText('Lunch'))!
    expect(marked.querySelector('.sender > .answered:first-child')).toHaveAccessibleName('Answered')
    expect(rows().filter((r) => r.querySelector('.answered'))).toHaveLength(1)
  })

  it('links to the page a conversation’s newest message that names one points to, without opening it', async () => {
    const github = { name: 'GitHub', address: 'notifications@github.com' }
    const pr = { name: 'View Pull Request', url: 'https://github.com/o/r/pull/7' }
    const review = message({ from: github, action: pr })
    // The answer after it names none, so the conversation keeps the review's.
    const answer = message({ from: me, parents: [review.messageId!] })
    const plain = message({ from: github, action: { name: '', url: 'https://github.com/o/r' } })
    const { rows, onOpen, user } = setup(threadsOf([review, answer, plain]))
    const [newest, older] = rows()
    // Named nothing by its sender, it says what it is.
    expect(within(newest).getByRole('link', { name: 'View page' })).toHaveAttribute('href', 'https://github.com/o/r')
    const link = within(older).getByRole('link', { name: 'View Pull Request' })
    expect(link).toHaveAttribute('href', pr.url)
    expect(link).toHaveAttribute('target', '_blank')
    vi.spyOn(window, 'open').mockReturnValue(null)
    await user.click(link)
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('shows no page for mail that names none', () => {
    const { rows } = setup(threadsOf([message()]))
    expect(within(rows()[0]).queryByRole('link')).toBeNull()
  })

  it('opens a conversation clicked', async () => {
    const { rows, onOpen, onCheck, user } = setup(threadsOf([message(), message()]))
    await user.click(rows()[1])
    expect(onOpen).toHaveBeenCalledWith(1)
    expect(onCheck).not.toHaveBeenCalled()
  })

  it('picks a conversation ⌘-clicked or ⇧-clicked instead of opening it', () => {
    const { rows, onOpen, onCheck } = setup(threadsOf([message(), message()]))
    fireEvent.click(rows()[1], { metaKey: true })
    fireEvent.click(rows()[0], { shiftKey: true })
    expect(onCheck.mock.calls.map(([index, event]) => [index, event.metaKey, event.shiftKey])).toEqual([
      [1, true, false],
      [0, false, true],
    ])
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('picks a conversation with its box without opening it', async () => {
    const { rows, onOpen, onCheck, user } = setup(threadsOf([message(), message()]))
    await user.click(within(rows()[1]).getByRole('button', { name: 'Select' }))
    expect(onCheck).toHaveBeenCalledWith(1, expect.anything())
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('stars, marks done and deletes from the row without opening it', async () => {
    const threads = threadsOf([message(), message()])
    const { rows, onOpen, onStar, onDone, onDelete, user } = setup(threads)
    await user.click(within(rows()[0]).getByTitle('Star S'))
    await user.click(within(rows()[1]).getByTitle('Done E'))
    await user.click(within(rows()[1]).getByTitle('Delete #'))
    expect(onStar).toHaveBeenCalledWith(threads[0])
    expect(onDone).toHaveBeenCalledWith(threads[1])
    expect(onDelete).toHaveBeenCalledWith(threads[1])
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('says the list is empty, or spins while it loads', () => {
    const { view } = setup([])
    expect(screen.getByText('All done. Inbox is empty.')).toBeInTheDocument()
    view.rerender(
      <MessageList
        threads={[]}
        index={0}
        checked={() => false}
        selecting={false}
        isOwn={() => false}
        loading
        hasMore={false}
        empty="All done. Inbox is empty."
        onOpen={() => {}}
        onCheck={() => {}}
        onMore={() => {}}
        onDone={() => {}}
        onStar={() => {}}
        onDelete={() => {}}
      />,
    )
    expect(screen.queryByText('All done. Inbox is empty.')).toBeNull()
    expect(document.querySelector('.empty .spinner')).not.toBeNull()
  })

  it('spins at the end while there is more, and loads it as the end comes into view', () => {
    const observed: Element[] = []
    const original = globalThis.IntersectionObserver
    globalThis.IntersectionObserver = class {
      constructor(private callback: IntersectionObserverCallback) {}
      observe(element: Element) {
        observed.push(element)
        this.callback([{ isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver)
      }
      disconnect() {}
    } as unknown as typeof IntersectionObserver
    try {
      const { view, onMore } = setup(threadsOf([message()]), { hasMore: true })
      expect(view.container.querySelector('.end .spinner')).not.toBeNull()
      expect(observed).toEqual([view.container.querySelector('.end')])
      expect(onMore).toHaveBeenCalledOnce()
    } finally {
      globalThis.IntersectionObserver = original
    }
  })

  // The list scrolls inside the window, in `main`: a head start measured from the window's edge never reached past
  // main's, so the next page only loaded once its spinner showed.
  it('loads the next page while the end is still screens below the part of the list in sight', () => {
    const options: (IntersectionObserverInit | undefined)[] = []
    const original = globalThis.IntersectionObserver
    globalThis.IntersectionObserver = class {
      constructor(_: IntersectionObserverCallback, init?: IntersectionObserverInit) {
        options.push(init)
      }
      observe() {}
      disconnect() {}
    } as unknown as typeof IntersectionObserver
    const main = document.body.appendChild(document.createElement('main'))
    // As `overflow: auto` in styles.css, which jsdom doesn't spread to overflowY as Chromium does.
    main.style.overflowY = 'auto'
    try {
      render(
        <MessageList threads={threadsOf([message()])} index={0} checked={() => false} selecting={false} isOwn={() => false} loading={false} hasMore empty="" onOpen={vi.fn()} onCheck={vi.fn()} onMore={vi.fn()} onDone={vi.fn()} onStar={vi.fn()} onDelete={vi.fn()} />,
        { container: main },
      )
      expect(options.at(-1)?.root).toBe(main)
      expect(options.at(-1)?.rootMargin).toBe('0px 0px 300% 0px')
    } finally {
      globalThis.IntersectionObserver = original
      main.remove()
    }
  })

  it('has no spinner at the end when everything is loaded', () => {
    const { view } = setup(threadsOf([message()]))
    expect(view.container.querySelector('.end .spinner')).toBeNull()
  })
})

describe('mail that came through a group', () => {
  const team = { name: 'Team', address: 'team@example.com' }
  // The server knows team@ as a group address; the list asks for them once.
  const serve = () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify([{ address: 'team@example.com', name: 'Team', kind: 'microsoft365', size: null }]))),
    )
  }
  afterEach(() => vi.unstubAllGlobals())

  it('says “to Team” after whom it is with, where it went to the group and not to you', async () => {
    serve()
    vi.resetModules()
    const { MessageList: List } = await import('./MessageList')
    const view = render(
      <List
        threads={threadsOf([message({ to: [team, carla], subject: 'Offsite' }), message({ subject: 'Lunch', to: [me, team] })])}
        index={0}
        checked={() => false}
        selecting={false}
        isOwn={(p) => p.address === me.address}
        loading={false}
        hasMore={false}
        empty=""
        onOpen={vi.fn()}
        onCheck={vi.fn()}
        onMore={vi.fn()}
        onDone={vi.fn()}
        onStar={vi.fn()}
        onDelete={vi.fn()}
      />,
    )
    await waitFor(() => expect(view.container.querySelectorAll('.to-group')).toHaveLength(1))
    const row = [...view.container.querySelectorAll('.list-row')].find((r) => r.textContent?.includes('Offsite'))!
    expect(row.querySelector('.to-group')).toHaveTextContent('to Team')
  })
})

describe('shortDate', () => {
  it('gives the time for today, the day and month for this year, and the full date before', () => {
    vi.useFakeTimers({ now: new Date(2026, 9, 21, 15), toFake: ['Date'] })
    const today = new Date(2026, 9, 21, 9, 30)
    expect(shortDate(today.toISOString())).toBe(clock(today))
    const march = new Date(2026, 2, 5, 9)
    expect(shortDate(march.toISOString())).toBe(march.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }))
    const old = new Date(2025, 11, 31, 9)
    expect(shortDate(old.toISOString())).toBe(old.toLocaleDateString(undefined, { day: 'numeric', month: 'numeric', year: '2-digit' }))
    expect(shortDate(old.toISOString())).toContain('25')
  })
})
