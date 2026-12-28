import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MessageList } from './MessageList'
import { shortDate } from '../times'
import { threadsOf, type Thread } from './threads'
import { mailId } from '../list/entries'
import { applyAppearance } from '../appearance'
import { DEFAULT_SETTINGS } from '../../../server/api/settings.ts'
import { MINUTE_MS } from '../../../server/text/dates.ts'
import type { Person } from '../../../server/api/person.ts'
import type { Summary } from '../../../server/api/mail.ts'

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
const conversation = (...from: Person[]) => {
  const first = message({ from: from[0] })
  return [first, ...from.slice(1).map((person) => message({ from: person, parents: [first.messageId!] }))]
}

type Props = Parameters<typeof MessageList>[0]

const quickOf = (acted: (label: string, thread: Thread) => void = () => {}) => (thread: Thread) => {
  const button = (label: string) => ({ label, available: true, run: () => acted(label, thread) })
  return { done: button('Done'), read: button('Mark read'), delete: button('Delete'), star: button('Star') }
}

function setup(threads: Thread[], props: Partial<Props> = {}) {
  const acted = vi.fn()
  const handlers = { onOpen: vi.fn(), onCheck: vi.fn(), onMore: vi.fn(), onOpenFile: vi.fn(), quick: quickOf(acted) }
  const list = (shown: Thread[], changed: Partial<Props>) => (
    <MessageList
      threads={shown}
      selectedId={shown[0] ? mailId(shown[0]) : null}
      checked={() => false}
      selecting={false}
      isOwn={(p) => p.address === me.address}
      loading={false}
      hasMore={false}
      empty="All done. Inbox is empty."
      {...handlers}
      {...props}
      {...changed}
    />
  )
  const view = render(list(threads, {}))
  const rows = () => [...view.container.querySelectorAll<HTMLElement>('.list-row')]
  const again = (shown: Thread[], changed: Partial<Props> = {}) => view.rerender(list(shown, changed))
  return { ...handlers, acted, view, rows, again, user: userEvent.setup() }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('MessageList', () => {
  it('shows a message by sender, subject and snippet', () => {
    const { rows } = setup(threadsOf([message({ subject: 'Lunch?', snippet: 'Are you free?' })]))
    const row = within(rows()[0])
    expect(rows()[0].querySelector('.sender')?.textContent).toBe('Anna Schmidt')
    expect(row.getByText('Lunch?')).toHaveClass('subject')
    expect(row.getByText('Are you free?')).toHaveClass('snippet')
  })

  it('says whom a forwarded mail is from, after the subject', () => {
    const { rows } = setup(threadsOf([message({ subject: 'Fwd: Rooms', snippet: 'Can you take this one?', origin: { name: 'Lea Schubert', address: 'lea@example.org' } })]))
    expect(rows()[0].querySelector('.list-origin')).toHaveTextContent('Lea Schubert')
    expect(rows()[0].querySelector('.list-origin')).toHaveAttribute('title', 'Forwarded from Lea Schubert')
    expect(rows()[0].getAttribute('aria-label')).toContain('Fwd: Rooms, Forwarded from Lea Schubert')
  })

  it('shows a conversation’s newest file and how many more', () => {
    const pdf = { name: 'Q3 Board Pack.pdf', size: 1000, type: 'application/pdf' }
    const sheet = { name: 'Budget.xlsx', size: 1000, type: 'application/vnd.ms-excel' }
    const photo = { name: 'IMG_4821.jpg', size: 1000, type: 'image/jpeg' }
    const first = message({ files: [pdf, sheet] })
    const reply = message({ parents: [first.messageId!], files: [pdf, photo] })
    const { rows } = setup(threadsOf([first, reply]))
    const files = rows()[0].querySelector('.row-files')!
    expect([...files.querySelectorAll('.row-file')].map((f) => f.textContent)).toEqual(['PDFQ3 Board Pack.pdf'])
    expect(files.querySelector('.row-files-more')).toHaveTextContent('+2')
    expect(rows()[0]).toHaveAccessibleName(expect.stringContaining('3 attachments'))
  })

  it('opens a row’s file from the message holding it, without opening the row', async () => {
    const pdf = { name: 'Q3 Board Pack.pdf', size: 1000, type: 'application/pdf' }
    const photo = { name: 'IMG_4821.jpg', size: 1000, type: 'image/jpeg' }
    const first = message({ files: [photo] })
    const reply = message({ parents: [first.messageId!], files: [pdf] })
    const { rows, user, onOpen, onOpenFile } = setup(threadsOf([first, reply]))
    await user.click(within(rows()[0]).getByRole('button', { name: 'Q3 Board Pack.pdf' }))
    expect(onOpenFile).toHaveBeenLastCalledWith(reply, 'Q3 Board Pack.pdf')
    await user.click(within(rows()[0]).getByRole('button', { name: 'IMG_4821.jpg' }))
    expect(onOpenFile).toHaveBeenLastCalledWith(first, 'IMG_4821.jpg')
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('opens the row between its files', async () => {
    const { rows, user, onOpen, onOpenFile } = setup(threadsOf([message({ files: [{ name: 'Q3 Board Pack.pdf', size: 1000, type: 'application/pdf' }] })]))
    await user.click(rows()[0].querySelector('.row-files')!)
    expect(onOpen).toHaveBeenCalledOnce()
    expect(onOpenFile).not.toHaveBeenCalled()
  })

  it('names the file a search found its words in, before the passage', async () => {
    const pdf = { name: 'Lease.pdf', size: 1000, type: 'application/pdf' }
    const photo = { name: 'IMG_4821.jpg', size: 1000, type: 'image/jpeg' }
    const found = message({ files: [pdf, photo], foundIn: { name: pdf.name, type: pdf.type }, snippet: 'The notice period is three months.' })
    const { rows, user, onOpen, onOpenFile } = setup(threadsOf([found]))
    const line = rows()[0].querySelector('.line')!
    expect([...line.querySelectorAll('.row-file, .snippet')].map((e) => e.textContent)).toEqual(['PDFLease.pdf', 'The notice period is three months.', 'JPGIMG_4821.jpg'])
    expect(rows()[0]).toHaveAccessibleName(expect.stringContaining('Found in Lease.pdf'))
    await user.click(within(rows()[0]).getByRole('button', { name: 'Lease.pdf' }))
    expect(onOpenFile).toHaveBeenLastCalledWith(found, 'Lease.pdf')
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('shows no files on a conversation without', () => {
    const { rows } = setup(threadsOf([message()]))
    expect(rows()[0].querySelector('.row-files')).toBeNull()
    expect(rows()[0]).not.toHaveAccessibleName(expect.stringContaining('attachment'))
  })

  it('marks a conversation with files by a paperclip', () => {
    applyAppearance({ ...DEFAULT_SETTINGS.appearance, density: 'compact' })
    const { rows } = setup(threadsOf([message({ files: [{ name: 'a.pdf', size: 1, type: 'application/pdf' }] })]))
    expect(rows()[0].querySelector('.row-files')).toBeNull()
    expect(rows()[0].querySelector('.has-files')).toHaveAttribute('aria-label', '1 attachment')
    applyAppearance()
  })

  it('shows a conversation by first names and message count', () => {
    const { rows } = setup(threadsOf(conversation(anna, me, anna)))
    expect(rows()[0].querySelector('.sender')?.textContent).toBe('Anna, me3')
    expect(rows()[0].querySelector('.number')?.textContent).toBe('3')
  })

  it('counts messages a conversation has elsewhere', () => {
    const threads = threadsOf([...conversation(anna, anna), message({ from: ben })])
    const { rows } = setup(threads, { size: (thread) => (thread.messages.length === 2 ? 4 : undefined) })
    expect(rows().map((r) => r.querySelector('.number')?.textContent ?? null).sort()).toEqual(['4', null])
  })

  it('marks a forwarded conversation with an arrow', () => {
    const { rows } = setup(threadsOf([message()]), { forwarded: () => true })
    expect(rows()[0].querySelector('.sender > .answered')).toHaveAccessibleName('Forwarded')
  })

  it('shows the first and the last of more than two people', () => {
    const { rows } = setup(threadsOf(conversation(anna, ben, carla)))
    expect(rows()[0].querySelector('.sender')?.textContent).toBe('Anna … Carla3')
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
    const threads = threadsOf([message(), message({ seen: false })])
    const { rows } = setup(threads, { selectedId: mailId(threads[1]), checked: (t) => t === threads[0], selecting: true })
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

  it('is a list of conversations to a screen reader', () => {
    const threads = threadsOf([message({ subject: 'Lunch?', seen: false, starred: true }), ...conversation(anna, me, ben)])
    const { rows } = setup(threads, { selectedId: mailId(threads[1]) })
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
      <MessageList threads={threads} selectedId={mailId(threads[1])} checked={() => false} selecting={false} isOwn={() => false} loading={false} hasMore={false} empty="" onOpen={vi.fn()} onCheck={vi.fn()} onMore={vi.fn()} onOpenFile={vi.fn()} quick={quickOf()} />,
    )
    expect(said()).toHaveTextContent(/^Anna Schmidt, Older, /)
  })

  it('draws only the rows a new selection changes', () => {
    const threads = threadsOf([message({ from: anna }), message({ from: ben }), message({ from: carla })])
    const isOwn = vi.fn((p: Person) => p.address === me.address)
    const { again } = setup(threads, { isOwn })
    isOwn.mockClear()
    again(threads, { selectedId: mailId(threads[1]) })
    expect(isOwn.mock.calls.flat()).not.toContain(threads[2].latest.from)
  })

  it('runs the list’s newest handlers from a row drawn before them', async () => {
    const threads = threadsOf([message(), message()])
    const { rows, again, user } = setup(threads, { selectedId: null })
    const onOpen = vi.fn()
    again(threads.slice(1), { onOpen })
    await user.click(rows()[0])
    expect(onOpen).toHaveBeenCalledWith(0)
  })

  it('keeps a row’s date current as the day turns', () => {
    vi.useFakeTimers({ now: new Date(2026, 9, 1, 23, 59, 30) })
    const [thread] = threadsOf([message()])
    const { rows } = setup([thread])
    const today = shortDate(thread.date)
    act(() => void vi.advanceTimersByTime(MINUTE_MS))
    expect(shortDate(thread.date)).not.toBe(today)
    expect(rows()[0].querySelector('.date')).toHaveTextContent(shortDate(thread.date))
  })

  it('says which conversations are picked while picking', () => {
    const threads = threadsOf([message(), message()])
    setup(threads, { checked: (t) => t === threads[1], selecting: true })
    expect(screen.getByRole('listbox')).toHaveAttribute('aria-multiselectable', 'true')
    expect(screen.getAllByRole('option').map((o) => o.getAttribute('aria-checked'))).toEqual(['false', 'true'])
  })

  it('tags conversations with their account', () => {
    const account = { id: 'a', kind: 'password' as const, name: '', email: 'me@example.com', pictogram: 'leaf' as const }
    const { rows } = setup(threadsOf([message()]), { accountTag: (id) => ({ label: `label ${id}`, account }) })
    const tag = rows()[0].querySelector('.list-row-account') as HTMLElement
    expect(tag.textContent).toBe('label a')
    expect(tag.querySelector('.account-mark svg')).toBeInTheDocument()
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

  it('shows no account tag where accountTag knows none', () => {
    const { rows } = setup(threadsOf([message()]), { accountTag: () => undefined })
    expect(rows()).toHaveLength(1)
    expect(rows()[0].querySelector('.list-row-account')).toBeNull()
  })

  it('draws no tags box for a conversation with nothing to tag', () => {
    const { rows } = setup(threadsOf([message()]), { folderLabel: () => undefined })
    expect(rows()[0].querySelector('.tags')).toBeNull()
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

  it('shows a Sent conversation by everyone written to, each once', () => {
    const first = message({ from: me, to: [anna, ben] })
    const answer = message({ from: me, to: [anna], parents: [first.messageId!] })
    const { rows } = setup(threadsOf([first, answer]), { sent: true })
    expect(rows()[0].querySelector('.sender')?.textContent).toBe('To Anna, Ben2')
  })

  it('shows mail sent only to oneself as theirs', () => {
    const { rows } = setup(threadsOf([message({ from: me, to: [me] })]), { sent: true })
    expect(rows()[0].querySelector('.sender')?.textContent).toBe('me')
  })

  it('marks a conversation a draft answers with Draft', () => {
    const [first, second] = [message({ from: ben }), message({ from: carla })]
    const { rows } = setup(threadsOf([first, second]), { drafted: (thread) => thread.latest.id === first.id })
    const marked = rows().find((r) => r.textContent?.includes('Ben Okafor'))!
    expect(marked.querySelector('.sender')?.textContent).toBe('Ben OkaforDraft')
    expect(within(marked).getByText('Draft')).toHaveClass('draft-tag')
    expect(rows().filter((r) => r.querySelector('.draft-tag'))).toHaveLength(1)
  })

  it('marks an answered conversation with an arrow', () => {
    const first = message({ id: 'a', subject: 'Lunch' })
    const second = message({ id: 'b', subject: 'Invoice' })
    const { rows } = setup(threadsOf([first, second]), { answered: (thread) => thread.latest.id === first.id })
    const marked = rows().find((r) => within(r).queryByText('Lunch'))!
    expect(marked.querySelector('.sender > .answered:first-child')).toHaveAccessibleName('Answered')
    expect(rows().filter((r) => r.querySelector('.answered'))).toHaveLength(1)
  })

  it('links to the page the newest message names, without opening the conversation', async () => {
    const github = { name: 'GitHub', address: 'notifications@github.com' }
    const pr = { name: 'View Pull Request', url: 'https://github.com/o/r/pull/7' }
    const review = message({ from: github, action: pr })
    const answer = message({ from: me, parents: [review.messageId!] })
    const plain = message({ from: github, action: { name: '', url: 'https://github.com/o/r' } })
    const { rows, onOpen, user } = setup(threadsOf([review, answer, plain]))
    const [newest, older] = rows()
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

  it('picks a conversation on ⌘-click or ⇧-click, without opening it', () => {
    const { rows, onOpen, onCheck } = setup(threadsOf([message(), message()]))
    fireEvent.click(rows()[1], { metaKey: true })
    fireEvent.click(rows()[0], { shiftKey: true })
    expect(onCheck.mock.calls).toEqual([
      [1, false],
      [0, true],
    ])
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('picks a conversation with its box, without opening it', async () => {
    const { rows, onOpen, onCheck, user } = setup(threadsOf([message(), message()]))
    await user.click(within(rows()[1]).getByRole('button', { name: 'Select' }))
    expect(onCheck).toHaveBeenCalledWith(1, false)
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('stars, marks done and deletes from the row without opening it', async () => {
    const threads = threadsOf([message(), message()])
    const { rows, onOpen, acted, user } = setup(threads)
    await user.click(within(rows()[0]).getByTitle('Star S'))
    await user.click(within(rows()[1]).getByTitle('Done E'))
    await user.click(within(rows()[1]).getByTitle('Delete #'))
    expect(acted.mock.calls).toEqual([['Star', threads[0]], ['Done', threads[1]], ['Delete', threads[1]]])
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('says the list is empty, or spins while it loads', () => {
    const { view } = setup([])
    expect(screen.getByText('All done. Inbox is empty.')).toBeInTheDocument()
    view.rerender(
      <MessageList
        threads={[]}
        selectedId={null}
        checked={() => false}
        selecting={false}
        isOwn={() => false}
        loading
        hasMore={false}
        empty="All done. Inbox is empty."
        onOpen={() => {}}
        onCheck={() => {}}
        onMore={() => {}}
        onOpenFile={() => {}}
        quick={quickOf()}
      />,
    )
    expect(screen.queryByText('All done. Inbox is empty.')).toBeNull()
    expect(document.querySelector('.empty .spinner')).not.toBeNull()
  })

  it('spins at the end while there is more', () => {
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

  it('loads the next page before the end is in sight', () => {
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
    main.style.overflowY = 'auto'
    try {
      render(
        <MessageList threads={threadsOf([message()])} selectedId={null} checked={() => false} selecting={false} isOwn={() => false} loading={false} hasMore empty="" onOpen={vi.fn()} onCheck={vi.fn()} onMore={vi.fn()} onOpenFile={vi.fn()} quick={quickOf()} />,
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
  const serve = () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify([{ address: 'team@example.com', name: 'Team', kind: 'microsoft365', size: null }]))),
    )
  }
  afterEach(() => vi.unstubAllGlobals())

  it('says “to Team” only where it went to a group and not to you', async () => {
    serve()
    vi.resetModules()
    const { MessageList: List } = await import('./MessageList')
    const view = render(
      <List
        threads={threadsOf([message({ to: [team, carla], subject: 'Offsite' }), message({ subject: 'Lunch', to: [me, team] })])}
        selectedId={null}
        checked={() => false}
        selecting={false}
        isOwn={(p) => p.address === me.address}
        loading={false}
        hasMore={false}
        empty=""
        onOpen={vi.fn()}
        onCheck={vi.fn()}
        onMore={vi.fn()}
        onOpenFile={vi.fn()}
        quick={quickOf()}
      />,
    )
    await waitFor(() => expect(view.container.querySelectorAll('.to-group')).toHaveLength(1))
    const row = [...view.container.querySelectorAll('.list-row')].find((r) => r.textContent?.includes('Offsite'))!
    expect(row.querySelector('.to-group')).toHaveTextContent('to Team')
  })
})
