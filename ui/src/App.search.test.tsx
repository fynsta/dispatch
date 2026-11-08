import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { account, day, mail } from '../../test/fake-backend'
import { me, anna, ben, shop, inbox, files, twoAccounts, start, go, subjects, selected, picked, title, press, reading, field, inSentence, header, searchField, palette, item, command, typeInPalette, sidebarRow, sheet, sidebar, folderItems, runCommand, toasted, railItem, paletteItems, firstShown, dragTo } from '../../test/app'

// Searching: the field and the palette, saved searches, the split inbox, and completing what is typed.

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('search and the palette', () => {
  it('closes the search field left empty with Esc once it has lost the focus, and leaves it behind going to another section', async () => {
    await start()
    press('/')
    searchField()!.blur()
    press('Escape')
    expect(searchField()).toBeNull()
    // Opened and left empty, it doesn't follow to the calendar, where Esc closes it too.
    press('/')
    go('c')
    await waitFor(() => expect(firstShown('.calendar')).toBeTruthy())
    expect(searchField()).toBeNull()
    press('/')
    expect(searchField()).toHaveAttribute('placeholder', 'Search events and mail')
    searchField()!.blur()
    press('Escape')
    expect(searchField()).toBeNull()
  })

  it('finds tasks and people by the search’s words too, over the mail, each opening where it is', async () => {
    const server = inbox()
    server.taskLists = [{ id: 'local', source: 'local', kind: 'local', name: 'On this Mac', color: null, writable: true, hidden: false, keeps: { time: true, important: true, steps: true, reminder: true, repeat: true, files: true }, error: null }]
    server.tasks = [{ id: 't1', list: 'local', title: 'Book lunch with Anna', notes: '', due: null, remind: null, repeat: null, important: false, done: null, parent: null, created: '2026-10-01T09:00:00.000Z', attachments: [], mail: null }]
    server.on('GET people', () => [{ name: 'Anna Lunchtime', address: 'anna@lunch.example', organization: null, title: null, domain: 'lunch.example', saved: true, count: 1, fromYou: 0, fromThem: 1, last: null }])
    await start(server)
    press('/')
    await userEvent.type(searchField()!, 'lunch{Enter}')
    const tasks = await screen.findByRole('region', { name: 'Tasks' })
    expect(tasks).toHaveTextContent('Book lunch with Anna')
    const people = await screen.findByRole('region', { name: 'People' })
    expect(people).toHaveTextContent('Anna Lunchtime')
    fireEvent.click(within(people).getByRole('button', { name: /Anna Lunchtime/ }))
    await waitFor(() => expect(firstShown('.contacts')).toBeTruthy())
    expect(screen.getByRole('textbox', { name: 'Search people' })).toHaveValue('anna@lunch.example')
  })

  it('gives the calendar a search field of its own, whose search shows in Mail with its words', async () => {
    await start()
    press('/')
    await userEvent.type(searchField()!, 'lunch{Enter}')
    await waitFor(() => expect(title()).toBe('Search'))
    go('c')
    await waitFor(() => expect(firstShown('.calendar')).toBeTruthy())
    expect(searchField()).toBeNull()
    press('/')
    expect(searchField()).toHaveValue('')
    await userEvent.type(searchField()!, 'sale{Enter}')
    await waitFor(() => expect(subjects()).toEqual(['Autumn sale']))
    expect(searchField()).toHaveValue('sale')
  })

  it('goes to the rail’s sections with ⌘1 and on, in its order', async () => {
    await start()
    press('2', { metaKey: true, code: 'Digit2' })
    await waitFor(() => expect(firstShown('.calendar')).toBeTruthy())
    press('3', { metaKey: true, code: 'Digit3' })
    await waitFor(() => expect(firstShown('.tasks-view')).toBeTruthy())
    press('1', { metaKey: true, code: 'Digit1' })
    await waitFor(() => expect(title()).toBe('Inbox'))
  })

  it('keeps the order the rail’s sections are dragged into, which ⌘1 and on follow', async () => {
    const server = await start()
    const dataTransfer = { types: ['text/plain'], setData: () => {}, effectAllowed: '', dropEffect: '' }
    const names = () => [...document.querySelectorAll('.section-rail-label')].map((n) => n.textContent)
    expect(names()).toEqual(['Mail', 'Calendar', 'Tasks', 'People', 'Settings'])
    fireEvent.dragStart(railItem(/^Tasks/), { dataTransfer })
    fireEvent.dragOver(railItem(/^Mail/), { dataTransfer })
    expect(railItem(/^Mail/)).toHaveClass('drop-before')
    fireEvent.drop(railItem(/^Mail/), { dataTransfer })
    await waitFor(() => expect(names()).toEqual(['Tasks', 'Mail', 'Calendar', 'People', 'Settings']))
    expect(server.requests('POST settings').at(-1)?.body).toEqual({ sectionOrder: ['tasks', 'mail', 'calendar', 'people', 'feeds'] })
    press('1', { metaKey: true, code: 'Digit1' })
    await waitFor(() => expect(firstShown('.tasks-view')).toBeTruthy())
  })

  it('comes back to the conversation left open in Mail, which nothing reaches while the calendar shows', async () => {
    await start()
    press('o')
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Quarterly numbers' })).toBeInTheDocument())
    go('c')
    await waitFor(() => expect(firstShown('.calendar')).toBeTruthy())
    expect(reading()).toBeNull()
    press('k', { metaKey: true })
    typeInPalette('Type a command or folder…', 'Find in the conversation')
    expect(paletteItems()).not.toContain('Find in the conversation')
    press('Escape')
    go('m')
    expect(reading()).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Quarterly numbers' })).toBeInTheDocument()
  })

  it('hides a section from its menu on the rail, as Settings does', async () => {
    const server = await start()
    fireEvent.contextMenu(railItem(/^People/))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Hide' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: /^People/ })).toBeNull())
    expect(server.requests('POST settings').at(-1)?.body).toEqual({ people: false })
    fireEvent.contextMenu(railItem(/^Mail/))
    expect(screen.queryByRole('menuitem', { name: 'Hide' })).toBeNull()
  })

  it('searches with /, and Escape ends the search', async () => {
    const server = await start()
    press('/')
    const input = searchField()!
    expect(input).toHaveFocus()
    await userEvent.type(input, 'lunch{Enter}')
    await waitFor(() => expect(title()).toBe('Search'))
    expect(input).toHaveValue('lunch')
    expect(server.requests('GET messages').at(-1)!.params.get('q')).toBe('lunch')
    await waitFor(() => expect(subjects()).toEqual(['Lunch on Friday?']))
    press('Escape')
    await waitFor(() => expect(title()).toBe('Inbox'))
    expect(searchField()).toBeNull()
    await waitFor(() => expect(subjects()).toHaveLength(3))
  })

  it('keeps a conversation found open as × closes the search, which ends as it is left', async () => {
    await start()
    press('/')
    await userEvent.type(searchField()!, 'numbers{Enter}')
    await waitFor(() => expect(subjects()).toEqual(['Quarterly numbers']))
    press('Enter')
    await screen.findByText('Text of Quarterly numbers')
    fireEvent.click(within(document.querySelector('.search-field') as HTMLElement).getByTitle(/^Close/))
    expect(searchField()).toBeNull()
    expect(reading()).toHaveTextContent('Text of Quarterly numbers')
    expect(header().getByRole('button', { name: 'Back to Inbox' })).toBeInTheDocument()
    press('u')
    await waitFor(() => expect(subjects()).toHaveLength(3))
    expect(title()).toBe('Inbox')
  })

  it('keeps it open beside the list too, where the list it goes back to has it', async () => {
    const server = inbox()
    server.settings = { appearance: { readingPane: 'right' } }
    await start(server)
    press('/')
    await userEvent.type(searchField()!, 'numbers{Enter}')
    await waitFor(() => expect(subjects()).toEqual(['Quarterly numbers']))
    press('Enter')
    await screen.findByText('Text of Quarterly numbers')
    fireEvent.click(within(document.querySelector('.search-field') as HTMLElement).getByTitle(/^Close/))
    await waitFor(() => expect(subjects()).toHaveLength(3))
    expect(await screen.findByText('Text of Quarterly numbers')).toBeInTheDocument()
    expect(selected()).toBe('Quarterly numbers')
  })

  it('adds what the servers find in older mail to what the copy on this Mac found', async () => {
    const server = await start()
    const old = mail({ subject: 'Lunch in 2024', date: '2024-05-01T09:00:00.000Z' })
    server.on('GET messages', ({ params }) => {
      if (params.get('deep')) return { messages: [old, server.mail.find((m) => m.subject === 'Lunch on Friday?')], cursor: null, errors: [] }
      return { messages: server.mail.filter((m) => m.subject === 'Lunch on Friday?'), cursor: null, errors: [], deeper: true }
    })
    press('/')
    await userEvent.type(searchField()!, 'lunch{Enter}')
    // A message both found shows once.
    await waitFor(() => expect(subjects()).toEqual(['Lunch on Friday?', 'Lunch in 2024']))
    expect(server.requests('GET messages').at(-1)!.params.get('deep')).toBe('1')
  })

  it('pages what the servers find in older mail, as far as it goes', async () => {
    const server = await start()
    const older = mail({ subject: 'Lunch in 2024', date: '2024-05-01T09:00:00.000Z' })
    const oldest = mail({ subject: 'Lunch in 2023', date: '2023-05-01T09:00:00.000Z' })
    server.on('GET messages', ({ params }) => {
      if (params.get('deep') && params.get('cursor')) return { messages: [oldest], cursor: null, errors: [], left: 0 }
      if (params.get('deep')) return { messages: [older], cursor: { [older.accountId]: 'imap:{"INBOX":2}' }, errors: [], left: 1 }
      return { messages: server.mail.filter((m) => m.subject === 'Lunch on Friday?'), cursor: null, errors: [], deeper: true, left: 0 }
    })
    press('/')
    await userEvent.type(searchField()!, 'lunch{Enter}')
    await waitFor(() => expect(subjects()).toEqual(['Lunch on Friday?', 'Lunch in 2024']))
    press('j')
    await waitFor(() => expect(subjects()).toEqual(['Lunch on Friday?', 'Lunch in 2024', 'Lunch in 2023']))
    expect(JSON.parse(server.requests('GET messages').at(-1)!.params.get('cursor')!)).toEqual({ [older.accountId]: 'imap:{"INBOX":2}' })
  })

  it('shows a message once that the servers find in two folders on different pages', async () => {
    const server = await start()
    // Sent to oneself: the copy in Sent is on a later page than the one in the inbox, as each folder pages by itself.
    const note = mail({ subject: 'Note to self', messageId: '<note@test>', date: '2026-10-02T09:00:00.000Z' })
    const copy = mail({ subject: 'Note to self', messageId: '<note@test>', folder: 'Sent', date: '2026-10-02T09:00:00.000Z' })
    const other = mail({ subject: 'Lunch in 2024', date: '2024-05-01T09:00:00.000Z' })
    server.on('GET messages', ({ params }) => {
      if (params.get('cursor')) return { messages: [copy, other], cursor: null, errors: [], left: 0 }
      return { messages: [note], cursor: { [note.accountId]: 'imap:{"INBOX":1,"Sent":9}' }, errors: [], left: 2 }
    })
    press('/')
    await userEvent.type(searchField()!, 'note{Enter}')
    await waitFor(() => expect(subjects()).toEqual(['Note to self']))
    press('j')
    await waitFor(() => expect(subjects()).toEqual(['Note to self', 'Lunch in 2024']))
  })

  it('says when nothing matches', async () => {
    await start()
    press('/')
    await userEvent.type(searchField()!, 'zebra{Enter}')
    expect(await screen.findByText('Nothing matches.')).toBeInTheDocument()
  })

  it("suggests Gmail's syntax, and ? and words", async () => {
    await start()
    press('/')
    // ? and words work with AI off too.
    expect(searchField()).toHaveAttribute('placeholder', 'Search mail, as in Gmail: from:, is:unread… or ? and words')
  })

  it('ignores keys typed in a field', async () => {
    const server = await start()
    press('/')
    const input = searchField()!
    await userEvent.type(input, 'ejx#')
    fireEvent.keyDown(input, { key: 'e' })
    expect(input).toHaveValue('ejx#')
    expect(server.requests('POST move')).toHaveLength(0)
    expect(selected()).toBe('Quarterly numbers')
    expect(picked()).toBe(0)
  })

  it('toggles the palette with ⌘K', async () => {
    await start()
    press('k', { metaKey: true })
    expect(screen.getByPlaceholderText('Type a command or folder…')).toBeInTheDocument()
    press('k', { metaKey: true })
    expect(screen.queryByPlaceholderText('Type a command or folder…')).toBeNull()
    // On a Mac, as the tests run, Ctrl+K is the text field's own.
    press('k', { ctrlKey: true })
    expect(screen.queryByPlaceholderText('Type a command or folder…')).toBeNull()
  })

  it.each([
    ['compose', () => screen.getByText('New message')],
    ['accounts', () => screen.getByRole('heading', { name: 'Accounts' })],
    ['signatures', () => screen.getByRole('heading', { name: 'Writing' })],
    ['send-as', () => screen.getByRole('heading', { name: 'Send-as addresses' })],
    ['keyboard', () => screen.getByRole('heading', { name: 'Keyboard shortcuts' })],
  ])('runs %s from the palette', async (text, shown) => {
    await start()
    press('k', { metaKey: true })
    await userEvent.type(screen.getByPlaceholderText('Type a command or folder…'), `${text}{Enter}`)
    await waitFor(() => expect(shown()).toBeInTheDocument())
  })

  it('goes to a folder from the palette', async () => {
    const server = await start()
    press('k', { metaKey: true })
    await userEvent.type(screen.getByPlaceholderText('Type a command or folder…'), 'projects{Enter}')
    await waitFor(() => expect(title()).toBe('Projects'))
    expect(server.requests('GET messages').at(-1)!.params.get('folder')).toBe('Projects')
  })

  it('takes a scheduled message back to the composer from the palette', async () => {
    const server = inbox()
    server.scheduled.sends = [{ id: 's1', at: day(30), accountId: 'a1', to: 'ben@example.com, ', subject: 'Plans', error: null }]
    server.scheduledDrafts.set('s1', { accountId: 'a1', to: 'ben@example.com, ', cc: '', bcc: '', subject: 'Plans', text: 'See you', attachments: [] })
    await start(server)
    press('k', { metaKey: true })
    fireEvent.click(await screen.findByText(item('Edit Plans to ben@example.com')))
    await waitFor(() => expect(field('Subject')).toHaveValue('Plans'))
    expect(server.requests('POST unschedule')[0].body).toEqual({ id: 's1' })
    await toasted('No longer scheduled')
  })

  it('says in the palette why a scheduled message has not gone yet', async () => {
    const server = inbox()
    server.scheduled.sends = [
      { id: 's1', at: day(1), accountId: 'a1', to: 'ben@example.com', subject: '', error: 'Connection refused' },
      { id: 's2', at: day(30), accountId: 'a1', to: 'anna@example.com', subject: 'Plans', error: null },
    ]
    await start(server)
    press('k', { metaKey: true })
    const late = (await screen.findByText(item('Edit (no subject) to ben@example.com'))).closest('.palette-item')!
    expect(late).toHaveTextContent('Not sent yet: Connection refused')
    expect(screen.getByText(item('Edit Plans to anna@example.com')).closest('.palette-item')).toHaveTextContent(`Scheduled for ${inSentence(new Date(day(30)))}`)
  })

  it('shows the shortcuts with ?, and Escape closes them', async () => {
    await start()
    press('?')
    expect(screen.getByRole('heading', { name: 'Keyboard shortcuts' })).toBeInTheDocument()
    press('e')
    expect(screen.getByRole('heading', { name: 'Keyboard shortcuts' })).toBeInTheDocument()
    press('Escape')
    expect(screen.queryByRole('heading', { name: 'Keyboard shortcuts' })).toBeNull()
  })
})

describe('saved searches', () => {
  const suggestions = () => [...document.querySelectorAll('.search-saved [role=option] .name')].map((o) => o.textContent)

  it('saves a search by a name with ⌘S, kept with the list it searched', async () => {
    const server = await start(twoAccounts())
    fireEvent.click(folderItems('me@work.org')[0])
    await waitFor(() => expect(subjects()).toEqual(['Work news']))
    press('/')
    await userEvent.type(searchField()!, 'news{Enter}')
    await waitFor(() => expect(title()).toBe('Search'))
    fireEvent.keyDown(searchField()!, { key: 's', metaKey: true })
    expect(screen.getByPlaceholderText('Name of the saved search…')).toHaveValue('news')
    typeInPalette('Name of the saved search…', 'Work news')
    fireEvent.keyDown(screen.getByPlaceholderText('Name of the saved search…'), { key: 'Enter' })
    await toasted('Saved the search Work news')
    expect(server.settings.searches).toEqual([{ id: 's1', name: 'Work news', query: 'news', account: 'a2' }])
    expect(screen.queryByRole('button', { name: 'Save this search' })).toBeNull()
    // Not in the sidebar.
    expect(within(sidebar()!).queryByText('Work news')).toBeNull()
  })

  it('suggests saved searches below the field as it is typed in, and opens one in the list it was saved in', async () => {
    const server = twoAccounts()
    server.settings.searches = [
      { id: 's1', name: 'Home', query: 'home', account: 'a1' },
      { id: 's2', name: 'Anything from Ben', query: 'from:ben' },
    ]
    await start(server)
    press('/')
    expect(suggestions()).toEqual(['Home', 'Anything from Ben'])
    await userEvent.type(searchField()!, 'ben')
    expect(suggestions()).toEqual(['Anything from Ben'])
    await userEvent.clear(searchField()!)
    await userEvent.type(searchField()!, 'ho')
    expect(suggestions()).toEqual(['Home'])
    await userEvent.keyboard('{ArrowDown}')
    expect(searchField()).toHaveAttribute('aria-activedescendant')
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(subjects()).toEqual(['Home again', 'Home news']))
    expect(searchField()).toHaveValue('home')
    const last = server.requests('GET messages').at(-1)!.params
    expect([last.get('q'), last.get('account')]).toEqual(['home', 'a1'])
    expect(suggestions()).toEqual([])
  })

  it('searches for what is typed with ↵ when no saved search is picked', async () => {
    const server = inbox()
    server.settings.searches = [{ id: 's1', name: 'Lunch', query: 'lunch' }]
    await start(server)
    press('/')
    await userEvent.type(searchField()!, 'lun{Enter}')
    await waitFor(() => expect(server.requests('GET messages').at(-1)!.params.get('q')).toBe('lun'))
  })

  it('opens a saved search from ⌘K by its name', async () => {
    const server = inbox()
    server.settings.searches = [{ id: 's1', name: 'Lunch', query: 'lunch' }]
    await start(server)
    command('Lunch')
    await waitFor(() => expect(subjects()).toEqual(['Lunch on Friday?']))
    expect(searchField()).toHaveValue('lunch')
  })

  it('changes, renames and removes saved searches in Settings → Searches', async () => {
    const server = inbox()
    server.settings.searches = [
      { id: 's1', name: 'Lunch', query: 'lunch' },
      { id: 's2', name: 'Ben', query: 'from:ben' },
    ]
    await start(server)
    runCommand('Saved searches')
    expect(await screen.findByRole('heading', { name: 'Saved searches' })).toBeInTheDocument()
    expect(screen.getAllByText('In All accounts')).toHaveLength(2)
    fireEvent.change(screen.getAllByLabelText('Name')[0], { target: { value: 'Food' } })
    fireEvent.change(screen.getAllByLabelText('Search for')[0], { target: { value: 'lunch OR dinner' } })
    fireEvent.click(screen.getByRole('button', { name: 'Remove Ben' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add search' }))
    fireEvent.change(screen.getAllByLabelText('Search for')[1], { target: { value: 'is:starred' } })
    fireEvent.click(document.querySelector('.settings .close')!)
    await waitFor(() =>
      expect(server.settings.searches).toEqual([
        { id: 's1', name: 'Food', query: 'lunch OR dinner' },
        // Without a name, its words are its name.
        { id: 's2', name: 'is:starred', query: 'is:starred' },
      ]),
    )
  })

  it('makes a filter from the search shown, saying what of it a filter can’t be for', async () => {
    const server = await start()
    press('/')
    await userEvent.type(searchField()!, 'from:shop.example has:attachment sale is:unread{Enter}')
    await waitFor(() => expect(title()).toBe('Search'))
    runCommand('Make a filter from this search')
    expect(await screen.findByLabelText('From')).toHaveValue('shop.example')
    expect(screen.getByLabelText('Has the words')).toHaveValue('sale')
    expect(screen.getByLabelText('Has attachments')).toBeChecked()
    expect(screen.getByText(/A filter can’t be for is:unread/)).toBeInTheDocument()
    fireEvent.click(screen.getByLabelText('Archive it'))
    fireEvent.click(screen.getByRole('button', { name: 'Add filter' }))
    await toasted('Filter added')
    expect(server.requests('POST filters')[0].body).toEqual({ accountId: 'a1', rule: { when: { from: 'shop.example', attachment: true, words: 'sale' }, then: { archive: true } } })
  })

  it('starts a new filter from a saved search picked at its top', async () => {
    const server = inbox()
    server.settings.searches = [{ id: 's1', name: 'Invoices', query: 'subject:invoice' }]
    await start(server)
    runCommand('New filter')
    fireEvent.change(await screen.findByLabelText('Start from a saved search'), { target: { value: 's1' } })
    expect(screen.getByLabelText('Subject has')).toHaveValue('invoice')
    expect(screen.getByText('From the search “subject:invoice”.')).toBeInTheDocument()
  })
})

describe('a split inbox', () => {
  const tabs = () => [...document.querySelectorAll('.splits [role=tab]')].map((t) => t.textContent)
  const tab = (name: string | RegExp) => within(document.querySelector('.splits') as HTMLElement).getByRole('tab', { name })
  /** The inbox with Ben's and the shop's mail split off, Ben's first, which tells of new mail. */
  function splitInbox() {
    const server = inbox()
    server.settings.searches = [
      { id: 's1', name: 'Ben', query: 'from:ben', split: true, notify: true },
      { id: 's2', name: 'Shopping', query: 'from:shop.example', split: true },
      { id: 's3', name: 'Lunch', query: 'lunch' },
    ]
    return server
  }

  it('shows the splits as tabs over the inbox, which keeps what none of them finds', async () => {
    const server = await start(splitInbox())
    await waitFor(() => expect(tabs()).toEqual(['Inbox1', 'Ben1', 'Shopping']))
    expect(subjects()).toEqual(['Lunch on Friday?'])
    expect(tab(/^Ben/)).toHaveAttribute('aria-selected', 'false')
    fireEvent.click(tab(/^Shopping/))
    await waitFor(() => expect(subjects()).toEqual(['Autumn sale']))
    expect(title()).toBe('Shopping')
    expect(server.requests('GET messages').at(-1)!.params.get('split')).toBe('s2')
    expect(document.querySelector('.split-banner code')).toHaveTextContent('from:shop.example')
    // The sidebar's Inbox stays picked, counting what the inbox's own list has.
    expect(sidebarRow(/^Inbox/)).toHaveAttribute('aria-current', 'true')
    expect(sidebarRow(/^Inbox/)).toHaveTextContent('Inbox1')
  })

  it('orders the splits by dragging their tabs, left or right of another, and so in the sidebar', async () => {
    const server = await start(splitInbox())
    await waitFor(() => expect(tabs()).toEqual(['Inbox1', 'Ben1', 'Shopping']))
    const across = (type: 'dragover' | 'drop', target: HTMLElement, clientX: number) => fireEvent(target, new MouseEvent(type, { bubbles: true, cancelable: true, clientX }))
    fireEvent.dragStart(tab(/^Ben/))
    expect(tab('Inbox1')).not.toHaveAttribute('draggable')
    across('dragover', tab('Shopping'), 1)
    expect(tab('Shopping')).toHaveClass('drop-after')
    across('drop', tab('Shopping'), 1)
    expect(tabs()).toEqual(['Inbox1', 'Shopping', 'Ben1'])
    expect(server.requests('POST settings').at(-1)!.body.searches.map((s: { id: string }) => s.id)).toEqual(['s2', 's1', 's3'])

    server.settings.splitsShown = 'sidebar'
    cleanup()
    await start(server)
    const split = (name: string) => [...sidebar()!.querySelectorAll<HTMLElement>('.item')].find((row) => row.querySelector('.name')?.textContent === name)!
    await waitFor(() => expect(split('Shopping')).toBeTruthy())
    fireEvent.dragStart(split('Ben'))
    dragTo('dragover', split('Shopping'), 0)
    dragTo('drop', split('Shopping'), 0)
    expect(server.requests('POST settings').at(-1)!.body.searches.map((s: { id: string }) => s.id)).toEqual(['s1', 's2', 's3'])
  })

  it('goes between them with ⇧⌘1, ⇧⌘2 and on, as each section goes through its views', async () => {
    await start(splitInbox())
    await waitFor(() => expect(subjects()).toEqual(['Lunch on Friday?']))
    // A real keyboard sends the key's code, Digit2 for ⇧⌘2 where the key is @; fireEvent sends what it is given.
    press('@', { metaKey: true, shiftKey: true, code: 'Digit2' })
    await waitFor(() => expect(subjects()).toEqual(['Quarterly numbers']))
    press('!', { metaKey: true, shiftKey: true, code: 'Digit1' })
    await waitFor(() => expect(subjects()).toEqual(['Lunch on Friday?']))
    // No fourth tab: nothing happens.
    press('$', { metaKey: true, shiftKey: true, code: 'Digit4' })
    expect(title()).toBe('Inbox')
  })

  it('marks all of a split done from its banner, which Z takes back', async () => {
    const server = await start(splitInbox())
    fireEvent.click(await waitFor(() => tab(/^Shopping/)))
    await waitFor(() => expect(subjects()).toEqual(['Autumn sale']))
    fireEvent.click(screen.getByRole('button', { name: 'Done with all' }))
    await waitFor(() => expect(subjects()).toEqual([]))
    expect(server.in('Archive').map((m) => m.subject)).toEqual(['Autumn sale'])
    press('z')
    await waitFor(() => expect(server.in('INBOX').map((m) => m.subject)).toContain('Autumn sale'))
  })

  it('splits off a search from the search field, showing first what it would take', async () => {
    const server = await start()
    press('/')
    await userEvent.type(searchField()!, 'lunch{Enter}')
    await waitFor(() => expect(title()).toBe('Search'))
    fireEvent.click(screen.getByRole('button', { name: 'Split the inbox by this search' }))
    expect(sheet().getByLabelText('Search for')).toHaveValue('lunch')
    expect(await sheet().findByText('1 conversation in the inbox now, 1 unread')).toBeInTheDocument()
    fireEvent.change(sheet().getByLabelText('Name'), { target: { value: 'Lunches' } })
    fireEvent.click(sheet().getByRole('button', { name: /Split off/ }))
    await toasted('Split off Lunches')
    expect(server.settings.searches).toEqual([{ id: 's1', name: 'Lunches', query: 'lunch', split: true, notify: false }])
    await waitFor(() => expect(tabs()).toEqual(['Inbox1', 'Lunches1']))
    expect(tab(/^Lunches/)).toHaveAttribute('aria-selected', 'true')
    expect(subjects()).toEqual(['Lunch on Friday?'])
  })

  it('opens a split from ⌘K by its name', async () => {
    await start(splitInbox())
    command('Shopping')
    await waitFor(() => expect(subjects()).toEqual(['Autumn sale']))
    expect(tab(/^Shopping/)).toHaveAttribute('aria-selected', 'true')
    expect(searchField()).toBeNull()
  })

  it('shows them under Inbox in the sidebar instead, as Settings → Searches says', async () => {
    const server = await start(splitInbox())
    runCommand('Saved searches')
    fireEvent.click(await screen.findByRole('radio', { name: 'In the sidebar' }))
    expect(server.settings.splitsShown).toBe('sidebar')
    press('Escape')
    await waitFor(() => expect(document.querySelector('.splits')).toBeNull())
    fireEvent.click(sidebarRow(/^Ben/))
    await waitFor(() => expect(subjects()).toEqual(['Quarterly numbers']))
    expect(sidebarRow(/^Ben/)).toHaveAttribute('aria-current', 'true')
    expect(sidebarRow(/^Inbox/)).not.toHaveAttribute('aria-current')
  })

  it('turns a saved search into a split, and orders and quiets the splits, in Settings → Searches', async () => {
    const server = await start(splitInbox())
    runCommand('Saved searches')
    const lunch = await screen.findByDisplayValue('Lunch')
    fireEvent.click(within(lunch.closest('.saved-search-edit') as HTMLElement).getByRole('switch'))
    fireEvent.keyDown(screen.getByRole('button', { name: 'Move Shopping' }), { key: 'ArrowUp', altKey: true })
    fireEvent.click(screen.getByRole('button', { name: 'Notify of new mail in Ben' }))
    press('Escape')
    await waitFor(() => expect(server.settings.searches?.map((s) => [s.id, s.split, s.notify])).toEqual([
      ['s2', true, undefined],
      ['s1', true, false],
      ['s3', true, undefined],
    ]))
    await waitFor(() => expect(tabs()).toEqual(['Inbox', 'Shopping', 'Ben1', 'Lunch1']))
  })
})

describe('completing a search', () => {
  const options = () => [...document.querySelectorAll('.search-saved [role=option]')].map((o) => o.textContent)
  const heads = () => [...document.querySelectorAll('.search-saved .search-head')].map((h) => h.textContent)

  it('completes an operator as it is typed, with Tab or ↵', async () => {
    const server = await start()
    press('/')
    await userEvent.type(searchField()!, 'lunch ha')
    expect(options()).toEqual(['has:attachmentMail with files', 'has:taskMail with a task not yet done'])
    await userEvent.keyboard('{Tab}')
    expect(searchField()).toHaveValue('lunch has:attachment ')
    expect(searchField()).toHaveFocus()
    await userEvent.type(searchField()!, '-is:u')
    expect(options()).toEqual(['-is:unreadUnread mail'])
    await userEvent.keyboard('{ArrowDown}{Enter}')
    expect(searchField()).toHaveValue('lunch has:attachment -is:unread ')
    // Completing doesn't search; ↵ then does.
    expect(server.requests('GET messages').every((r) => !r.params.get('q'))).toBe(true)
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(server.requests('GET messages').at(-1)!.params.get('q')).toBe('lunch has:attachment -is:unread'))
  })

  it('completes a person after from:, to:, cc: and with:, by their address', async () => {
    const server = inbox()
    server.contacts = [
      { name: 'Anna Schmidt', address: 'anna@example.com', weight: 5 },
      { name: 'Ben Okafor', address: 'ben@example.com', weight: 9 },
    ]
    await start(server)
    press('/')
    await userEvent.type(searchField()!, 'from:')
    // Those written to most first, while no name is typed.
    await waitFor(() => expect(options()).toEqual(['from:ben@example.comBen Okafor', 'from:anna@example.comAnna Schmidt']))
    await userEvent.type(searchField()!, 'schm')
    expect(options()).toEqual(['from:anna@example.comAnna Schmidt'])
    await userEvent.keyboard('{Tab}')
    expect(searchField()).toHaveValue('from:anna@example.com ')
    await userEvent.type(searchField()!, 'with:b')
    expect(options()).toEqual(['with:ben@example.comBen Okafor'])
  })

  it('keeps the searches typed, newest first, shows them below the saved ones, and clears them', async () => {
    const server = inbox()
    server.settings.searches = [{ id: 's1', name: 'Lunch', query: 'lunch' }]
    await start(server)
    for (const query of ['numbers', 'sale', 'numbers']) {
      press('/')
      await userEvent.clear(searchField()!)
      await userEvent.type(searchField()!, `${query}{Enter}`)
      await waitFor(() => expect(server.requests('GET messages').at(-1)!.params.get('q')).toBe(query))
    }
    expect(server.settings.recentSearches).toEqual(['numbers', 'sale'])
    press('Escape')
    press('/')
    expect(heads()).toEqual(['Saved', 'Recent'])
    expect(options()).toEqual(['Lunchlunch', 'numbers', 'sale'])
    await userEvent.type(searchField()!, 'sa')
    expect(options()).toEqual(['sale'])
    fireEvent.click(document.querySelector('.search-saved .recent')!)
    await waitFor(() => expect(server.requests('GET messages').at(-1)!.params.get('q')).toBe('sale'))
    expect(searchField()).toHaveValue('sale')
    expect(server.settings.recentSearches).toEqual(['sale', 'numbers'])
    runCommand('Clear recent searches')
    await toasted('Cleared recent searches')
    expect(server.settings.recentSearches).toEqual([])
  })
})
