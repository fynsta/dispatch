import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { account, day, mail, Refusal } from '../../test/fake-backend'
import { me, anna, ben, shop, inbox, files, twoAccounts, start, go, subjects, selected, picked, title, press, reading, field, inSentence, header, searchField, palette, paletteLabel, pickCommand, typeInPalette, sidebarRow, sheet, sidebar, folderItems, openFolder, runCommand, toasted, railItem, paletteItems, firstShown, onScreen, dragTo, opensAboveItsRow } from '../../test/app'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('search and the palette', () => {
  it('closes the search field left empty with Esc, and does not carry it to another section', async () => {
    await start()
    press('/')
    searchField()!.blur()
    press('Escape')
    expect(searchField()).toBeNull()
    press('/')
    go('c')
    await waitFor(() => expect(firstShown('.calendar')).toBeTruthy())
    expect(searchField()).toBeNull()
    press('/')
    expect(searchField()).toHaveAttribute('placeholder', 'Mail, events, tasks and people: from:, is:unread… or ? and words')
    searchField()!.blur()
    press('Escape')
    expect(searchField()).toBeNull()
  })

  describe('tasks and people found', () => {
    function withLunch() {
      const server = inbox()
      server.taskLists = [{ id: 'local', source: 'local', kind: 'local', name: 'Tasks', color: null, writable: true, hidden: false, keeps: { time: true, important: true, steps: true, reminder: true, repeat: true, files: true }, error: null }]
      server.tasks = [{ id: 't1', list: 'local', title: 'Book lunch with Anna', notes: '', due: null, remind: null, repeat: null, important: false, done: null, parent: null, created: '2026-10-01T09:00:00.000Z', attachments: [], mail: null }]
      server.on('GET people', () => [{ name: 'Anna Lunchtime', address: 'anna@lunch.example', organization: null, title: null, domain: 'lunch.example', saved: true, count: 1, fromYou: 0, fromThem: 1, last: null }])
      return server
    }
    const rowNames = () => onScreen('.rows [role=option]').map((r) => r.getAttribute('aria-label') ?? '')
    const lunch = async () => {
      press('/')
      await userEvent.type(searchField()!, 'lunch{Enter}')
      await waitFor(() => expect(rowNames().some((n) => n.startsWith('Book lunch with Anna'))).toBe(true))
    }

    it('lists them among the mail, a row each', async () => {
      await start(withLunch())
      await lunch()
      await waitFor(() => expect(rowNames().some((n) => n.startsWith('Anna Lunchtime'))).toBe(true))
      expect(subjects()).toContain('Lunch on Friday?')
      fireEvent.click(screen.getByRole('option', { name: /^Anna Lunchtime/ }))
      await waitFor(() => expect(firstShown('.contacts')).toBeTruthy())
      await waitFor(() => expect(screen.getByRole('option', { selected: true })).toHaveTextContent('Anna Lunchtime'))
    })

    it('finds those who only wrote to you, as People does not list them', async () => {
      const server = inbox()
      const sender = { name: 'Lunch Club News', address: 'news@lunch.example', organization: null, title: null, domain: null, saved: false, count: 3, fromYou: 0, fromThem: 3, last: null }
      server.on('GET people', (c) => (c.params.get('senders') === '1' ? [sender] : []))
      await start(server)
      press('/')
      await userEvent.type(searchField()!, 'lunch club')
      await waitFor(() => expect(firstShown('.search-saved .found .name')).toHaveTextContent('Lunch Club News'))
    })

    it('shows one kind with its chip', async () => {
      await start(withLunch())
      await lunch()
      const tasksChip = screen.getByRole('button', { name: /^1 Tasks$/ })
      fireEvent.click(tasksChip)
      expect(tasksChip).toHaveAttribute('aria-pressed', 'true')
      await waitFor(() => expect(rowNames()).toEqual([expect.stringMatching(/^Book lunch with Anna/)]))
      fireEvent.click(screen.getByRole('button', { name: /All$/ }))
      await waitFor(() => expect(subjects()).toContain('Lunch on Friday?'))
    })

    it('steps onto them with J, where E does to a task what it means for one, and opens one with O', async () => {
      const server = withLunch()
      await start(server)
      await lunch()
      const task = () => screen.getByRole('option', { name: /^Book lunch with Anna/ })
      for (let i = 0; i < rowNames().length && task().getAttribute('aria-selected') !== 'true'; i++) press('j')
      expect(task()).toHaveAttribute('aria-selected', 'true')
      expect(onScreen('.rows [aria-selected=true]')).toHaveLength(1)
      press('e')
      await waitFor(() => expect(server.calls.filter((c) => c.method === 'PATCH' && c.path === 'tasks/t1').map((c) => c.body)).toEqual([{ done: true }]))
      expect(server.requests('POST move')).toEqual([])
      press('o')
      await waitFor(() => expect(firstShown('.tasks-view')).toBeTruthy())
    })

    it('marks a conversation and a task checked together done with E', async () => {
      const server = withLunch()
      await start(server)
      await lunch()
      const row = (name: RegExp) => screen.getByRole('option', { name })
      fireEvent.click(row(/^Book lunch with Anna/), { metaKey: true })
      fireEvent.click(row(/Lunch on Friday\?/), { metaKey: true })
      press('e')
      await waitFor(() => expect(server.calls.filter((c) => c.method === 'PATCH' && c.path === 'tasks/t1').map((c) => c.body)).toEqual([{ done: true }]))
      await waitFor(() => expect(server.requests('POST move')).toHaveLength(1))
    })

    it('previews a task beside the list', async () => {
      const server = withLunch()
      server.settings = { appearance: { readingPane: 'right' } }
      await start(server)
      await lunch()
      fireEvent.click(screen.getByRole('option', { name: /^Book lunch with Anna/ }))
      expect(await screen.findByDisplayValue('Book lunch with Anna')).toBeInTheDocument()
      expect(firstShown('.result-preview')).toBeTruthy()
      expect(subjects()).toContain('Lunch on Friday?')
      press('o')
      await waitFor(() => expect(firstShown('.tasks-view')).toBeTruthy())
    })

    it('previews a person beside the list', async () => {
      const server = withLunch()
      server.settings = { appearance: { readingPane: 'right' } }
      await start(server)
      await lunch()
      fireEvent.click(await screen.findByRole('option', { name: /^Anna Lunchtime/ }))
      await waitFor(() => expect(firstShown('.result-preview')).toBeTruthy())
      expect(within(firstShown('.result-preview')!).getByRole('complementary', { name: 'Anna Lunchtime' })).toBeInTheDocument()
      await waitFor(() => expect(server.requests('GET person').map((r) => r.params.get('address'))).toContain('anna@lunch.example'))
      expect(subjects()).toContain('Lunch on Friday?')
      expect(onScreen('aside.person')).toHaveLength(1)
    })

    it('closes a preview with Esc, keeping the search', async () => {
      const server = withLunch()
      server.settings = { appearance: { readingPane: 'right' } }
      await start(server)
      await lunch()
      fireEvent.click(await screen.findByRole('option', { name: /^Anna Lunchtime/ }))
      await waitFor(() => expect(firstShown('.result-preview')).toBeTruthy())
      press('Escape')
      await waitFor(() => expect(firstShown('.result-preview')).toBeNull())
      expect(await screen.findByRole('heading', { name: 'Lunch on Friday?' })).toBeInTheDocument()
      expect(title()).toBe('Search')
      expect(screen.getByRole('option', { selected: true })).toHaveAccessibleName(/Lunch on Friday\?/)
    })

    it('shows what the words find under the field as they are typed, and opens one from there', async () => {
      const server = withLunch()
      await start(server)
      press('/')
      fireEvent.change(searchField()!, { target: { value: 'lunch' } })
      const suggestion = (name: RegExp) => within(document.querySelector('.search-saved') as HTMLElement).queryByRole('option', { name })
      await waitFor(() => expect(suggestion(/Book lunch with Anna/)).toBeInTheDocument())
      await waitFor(() => expect(suggestion(/Lunch on Friday\?/)).toBeInTheDocument())
      expect(title()).not.toBe('Search')
      fireEvent.click(suggestion(/Book lunch with Anna/)!)
      await waitFor(() => expect(firstShown('.tasks-view')).toBeTruthy())
    })

    it('searches the scope Tab picks in an empty field', async () => {
      await start(withLunch())
      press('/')
      const scope = () => screen.getByRole('button', { name: /^Search in/ })
      expect(scope()).toHaveTextContent('All')
      fireEvent.keyDown(searchField()!, { key: 'Tab' })
      expect(scope()).toHaveTextContent('Mail')
      fireEvent.keyDown(searchField()!, { key: 'Tab' })
      fireEvent.keyDown(searchField()!, { key: 'Tab' })
      expect(scope()).toHaveTextContent('Tasks')
      fireEvent.keyDown(searchField()!, { key: 'Tab', shiftKey: true })
      fireEvent.keyDown(searchField()!, { key: 'Tab' })
      await userEvent.type(searchField()!, 'lunch{Enter}')
      await waitFor(() => expect(rowNames()).toEqual([expect.stringMatching(/^Book lunch with Anna/)]))
      expect(screen.getByRole('button', { name: /^1 Tasks$/ })).toHaveAttribute('aria-pressed', 'true')
    })

    it('lists saved and recent searches beside the results, each opening as it was saved', async () => {
      const server = withLunch()
      server.settings = { searches: [{ id: 's1', name: 'Lunch to do', query: 'lunch', scope: 'tasks' }], recentSearches: ['numbers'] }
      await start(server)
      await lunch()
      const searches = within(screen.getByRole('navigation', { name: 'Searches' }))
      expect(searches.getByRole('button', { name: /numbers/ })).toBeInTheDocument()
      fireEvent.click(searches.getByRole('button', { name: /Lunch to do/ }))
      await waitFor(() => expect(screen.getByRole('button', { name: /^1 Tasks$/ })).toHaveAttribute('aria-pressed', 'true'))
      expect(rowNames()).toEqual([expect.stringMatching(/^Book lunch with Anna/)])
    })

    it('orders them as the menu says, and keeps the choice', async () => {
      const server = withLunch()
      await start(server)
      await lunch()
      fireEvent.click(screen.getByRole('button', { name: /Best match/ }))
      fireEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Newest' }))
      await waitFor(() => expect(server.settings.searchOrder).toBe('newest'))
      expect(screen.getByRole('button', { name: /Newest/ })).toBeInTheDocument()
    })
  })

  describe('large attachments', () => {
    const GiB = 1024 ** 3
    const pdf = (name: string, size: number) => ({ name, size, type: 'application/pdf' })
    function withLargeFiles() {
      const server = twoAccounts()
      server.mail = [
        mail({ subject: 'Small and new', from: anna, date: day(12), files: [pdf('note.pdf', 20_000)] }),
        mail({ subject: 'Holiday pictures', from: anna, date: day(10), files: [pdf('one.pdf', 20_000_000), pdf('two.pdf', 4_000_000)] }),
        mail({ accountId: 'a2', subject: 'Site plans', from: ben, date: day(9), files: [pdf('plans.pdf', 31_000_000)] }),
        mail({ subject: 'No files', from: ben, date: day(13) }),
      ]
      server.storage = { a1: { used: 12.34 * GiB, limit: 15 * GiB } }
      return server
    }
    const listedFiles = () => onScreen('.list-row .sender').map((s) => s.textContent)
    async function findLarge() {
      runCommand('Large attachments')
      await waitFor(() => expect(listedFiles()).toEqual(['plans.pdf', 'one.pdf', 'two.pdf']))
    }

    it('have a view of their own, a row each, the largest first', async () => {
      const server = await start(withLargeFiles())
      await findLarge()
      expect(title()).toMatch(/^Large attachments/)
      expect(onScreen('.row-bytes').map((s) => s.textContent)).toEqual(['31 MB', '20 MB', '4 MB'])
      expect(server.requests('GET messages').at(-1)!.params.get('order')).toBe('largest')
      expect(screen.getByRole('option', { name: /one\.pdf.*20 MB.*Holiday pictures/ })).toBeInTheDocument()
    })

    it('open their menu above a row near the window’s bottom', async () => {
      await start(withLargeFiles())
      await findLarge()
      await opensAboveItsRow(() => press('.'))
    })

    const passSettling = () => vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 1000)

    it('deletes one after the other, keeping their messages', async () => {
      const server = await start(withLargeFiles())
      await findLarge()
      passSettling()
      press('j')
      press('#')
      await toasted('File deleted. Clear Trash to free its space.')
      expect(listedFiles()).toEqual(['plans.pdf', 'two.pdf'])
      press('#')
      await waitFor(() => expect(listedFiles()).toEqual(['plans.pdf']))
      await waitFor(() => expect(server.requests('POST files/delete').map((r) => r.body.files)).toEqual([[0], [1]]))
      expect(server.requests('POST move')).toHaveLength(0)
      expect(server.mail.filter((m) => m.subject === 'Holiday pictures' && m.folder === 'INBOX')).toHaveLength(1)
    })

    it('deletes a file from one folder, leaving its copy in another', async () => {
      const server = twoAccounts()
      const inInbox = mail({ subject: 'To myself', from: anna, date: day(10), files: [pdf('one.pdf', 20_000_000)] })
      server.mail = [inInbox, mail({ ...inInbox, id: undefined, uid: 900, folder: 'Sent' })]
      await start(server)
      runCommand('Large attachments')
      await waitFor(() => expect(listedFiles()).toEqual(['one.pdf', 'one.pdf']))
      passSettling()
      press('#')
      await waitFor(() => expect(server.requests('POST files/delete')).toHaveLength(1))
      expect(listedFiles()).toEqual(['one.pdf'])
    })

    it('deletes several of a message at once, and brings them back', async () => {
      const server = await start(withLargeFiles())
      await findLarge()
      passSettling()
      press('j')
      press('x')
      press('j')
      press('x')
      press('#')
      await waitFor(() => expect(listedFiles()).toEqual(['plans.pdf']))
      await waitFor(() => expect(server.requests('POST files/delete').map((r) => r.body.files)).toEqual([[0, 1]]))
      press('z')
      await waitFor(() => expect(listedFiles()).toEqual(['plans.pdf', 'one.pdf', 'two.pdf']))
      expect(server.requests('POST files/undelete')).toHaveLength(1)
    })

    it('brings back what it can when one can’t be undone', async () => {
      const server = withLargeFiles()
      await start(server)
      await findLarge()
      passSettling()
      press('x')
      press('j')
      press('x')
      press('#')
      await waitFor(() => expect(server.requests('POST files/delete')).toHaveLength(2))
      server.on('POST files/undelete', ({ body }) => {
        if (body.copy.accountId === 'a2') throw new Refusal('No room')
        return {}
      })
      press('z')
      await toasted('No room')
      await waitFor(() => expect(listedFiles()).toEqual(['one.pdf', 'two.pdf']))
    })

    it('shows a file again when it can’t be deleted', async () => {
      const server = withLargeFiles()
      server.on('POST files/delete', () => {
        throw new Refusal('This message is signed or encrypted, so its files can’t be deleted.')
      })
      await start(server)
      await findLarge()
      passSettling()
      press('#')
      await toasted(/signed or encrypted/)
      expect(listedFiles()).toEqual(['plans.pdf', 'one.pdf', 'two.pdf'])
    })

    it('opens a file, or its conversation from the menu', async () => {
      const server = withLargeFiles()
      const plans = server.mail.find((m) => m.subject === 'Site plans')!
      server.bodies.set(plans.messageId!, { text: 'The plans', attachments: [{ index: 0, filename: 'plans.pdf', contentType: 'application/pdf', size: 31_000_000 }] })
      await start(server)
      await findLarge()
      press('Enter')
      expect(await screen.findByRole('dialog', { name: 'plans.pdf' })).toBeInTheDocument()
      press('Escape')
      fireEvent.contextMenu(onScreen('.list-row')[0])
      fireEvent.click(await screen.findByRole('menuitem', { name: /Open the conversation/ }))
      expect(await screen.findByText('The plans')).toBeInTheDocument()
    })

    it('are not taken for the inbox of the only account', async () => {
      await start()
      expect(sidebarRow(/^Inbox/)).toHaveAttribute('aria-current')
      runCommand('Large attachments')
      await waitFor(() => expect(title()).toBe('Large attachments'))
      expect(sidebarRow(/^Inbox/)).not.toHaveAttribute('aria-current')
      expect(header().queryByText('All accounts')).toBeNull()
    })

    it('go back to the list before', async () => {
      await start(withLargeFiles())
      await findLarge()
      fireEvent.click(screen.getByRole('button', { name: 'Go back' }))
      await waitFor(() => expect(title()).toMatch(/^Inbox/))
      expect(screen.queryByText(/of 15 GB/)).toBeNull()
    })

    it('says how full an account is where its server tells', async () => {
      await start(withLargeFiles())
      await findLarge()
      expect(await screen.findByRole('progressbar', { name: /12\.3 of 15 GB/ })).toBeInTheDocument()
      expect(screen.getAllByRole('progressbar')).toHaveLength(1)
    })

    it('adds up what is selected', async () => {
      await start(withLargeFiles())
      await findLarge()
      press('x')
      press('j')
      press('x')
      await waitFor(() => expect(picked()).toBe(2))
      expect(document.querySelector('.picked')).toHaveTextContent('2 selected · 51 MB')
    })

    it('come first in a search ordered by size', async () => {
      await start(withLargeFiles())
      press('/')
      await userEvent.type(searchField()!, 'has:attachment{Enter}')
      fireEvent.click(await screen.findByRole('button', { name: /Best match/ }))
      fireEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Largest' }))
      await waitFor(() => expect(subjects()).toEqual(['Site plans', 'Holiday pictures', 'Small and new']))
      expect(onScreen('.row-bytes')).toHaveLength(3)
    })
  })

  it('gives the calendar a search field of its own', async () => {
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

  it('keeps the order the rail’s sections are dragged into', async () => {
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

  it('comes back to the conversation left open in Mail', async () => {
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

  it('keeps a conversation found open as × closes the search', async () => {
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

  it('keeps it open beside the list too', async () => {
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

  it('adds what the servers find in older mail to the local results', async () => {
    const server = await start()
    const old = mail({ subject: 'Lunch in 2024', date: '2024-05-01T09:00:00.000Z' })
    server.on('GET messages', ({ params }) => {
      if (params.get('deep')) return { messages: [old, server.mail.find((m) => m.subject === 'Lunch on Friday?')], cursor: null, errors: [] }
      return { messages: server.mail.filter((m) => m.subject === 'Lunch on Friday?'), cursor: null, errors: [], deeper: true }
    })
    press('/')
    await userEvent.type(searchField()!, 'lunch{Enter}')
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

  it('shows a message once that the servers find in two folders', async () => {
    const server = await start()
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
    expect(searchField()).toHaveAttribute('placeholder', 'Mail, events, tasks and people: from:, is:unread… or ? and words')
    fireEvent.keyDown(searchField()!, { key: 'Tab' })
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

  it('takes a scheduled message back to the composer', async () => {
    const server = inbox()
    server.scheduled.sends = [{ id: 's1', at: day(30), accountId: 'a1', to: 'ben@example.com, ', subject: 'Plans', error: null }]
    server.scheduledDrafts.set('s1', { accountId: 'a1', to: 'ben@example.com, ', cc: '', bcc: '', subject: 'Plans', text: 'See you', attachments: [] })
    await start(server)
    press('k', { metaKey: true })
    fireEvent.click(await screen.findByText(paletteLabel('Edit Plans to ben@example.com')))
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
    const late = (await screen.findByText(paletteLabel('Edit (no subject) to ben@example.com'))).closest('.palette-item')!
    expect(late).toHaveTextContent('Not sent yet: Connection refused')
    expect(screen.getByText(paletteLabel('Edit Plans to anna@example.com')).closest('.palette-item')).toHaveTextContent(`Scheduled for ${inSentence(new Date(day(30)))}`)
  })

  it('shows the shortcuts with ?, and Escape or ? closes them', async () => {
    await start()
    press('?')
    expect(screen.getByRole('heading', { name: 'Keyboard shortcuts' })).toBeInTheDocument()
    press('e')
    expect(screen.getByRole('heading', { name: 'Keyboard shortcuts' })).toBeInTheDocument()
    press('Escape')
    expect(screen.queryByRole('heading', { name: 'Keyboard shortcuts' })).toBeNull()
    press('?')
    press('?')
    expect(screen.queryByRole('heading', { name: 'Keyboard shortcuts' })).toBeNull()
  })
})

describe('saved searches', () => {
  const suggestions = () => [...document.querySelectorAll('.search-saved [role=option] .name')].map((o) => o.textContent)

  it('saves a search by a name with ⌘S', async () => {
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
    expect(within(sidebar()!).getByRole('button', { name: /Work news/ })).toHaveAttribute('aria-current', 'true')
  })

  it('suggests saved searches below the field', async () => {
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

  it('marks the suggestion the pointer moves on, though it was already under it', async () => {
    const server = inbox()
    server.settings.searches = [{ id: 's1', name: 'Lunch', query: 'lunch' }]
    await start(server)
    press('/')
    const first = document.querySelector('.search-saved [role="option"]')!
    fireEvent.mouseMove(first)
    expect(first).toHaveAttribute('aria-selected', 'true')
  })

  it('searches for what is typed with ↵, not a saved search', async () => {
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
    pickCommand('Lunch')
    await waitFor(() => expect(subjects()).toEqual(['Lunch on Friday?']))
    expect(searchField()).toHaveValue('lunch')
  })

  it('changes, renames and removes saved searches', async () => {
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
        { id: 's2', name: 'is:starred', query: 'is:starred' },
      ]),
    )
  })

  it('makes a filter from the search shown', async () => {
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
  function splitInbox() {
    const server = inbox()
    server.settings.searches = [
      { id: 's1', name: 'Ben', query: 'from:ben', split: true, notify: true },
      { id: 's2', name: 'Shopping', query: 'from:shop.example', split: true },
      { id: 's3', name: 'Lunch', query: 'lunch' },
    ]
    return server
  }

  it('shows the splits as tabs over the inbox', async () => {
    const server = await start(splitInbox())
    await waitFor(() => expect(tabs()).toEqual(['Inbox1', 'Ben1', 'Shopping']))
    expect(subjects()).toEqual(['Lunch on Friday?'])
    expect(tab(/^Ben/)).toHaveAttribute('aria-selected', 'false')
    fireEvent.click(tab(/^Shopping/))
    await waitFor(() => expect(subjects()).toEqual(['Autumn sale']))
    expect(title()).toBe('Shopping')
    expect(server.requests('GET messages').at(-1)!.params.get('split')).toBe('s2')
    expect(document.querySelector('.split-banner code')).toHaveTextContent('from:shop.example')
    expect(sidebarRow(/^Inbox/)).toHaveAttribute('aria-current', 'true')
    expect(sidebarRow(/^Inbox/)).toHaveTextContent('Inbox1')
  })

  it('orders the splits by dragging their tabs', async () => {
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

  it('lights only the split a conversation is dragged onto', async () => {
    const server = splitInbox()
    server.settings.splitsShown = 'sidebar'
    await start(server)
    const named = (name: string) => [...sidebar()!.querySelectorAll<HTMLElement>('.item')].find((row) => row.querySelector('.name')?.textContent === name)!
    await waitFor(() => expect(named('Ben')).toBeTruthy())
    openFolder('me@example.com', 'Sent')
    const sent = await screen.findByText('Re: Lunch on Friday?', { selector: '.subject' })
    fireEvent.dragStart(sent.closest('.list-row')!, { dataTransfer: { setData: vi.fn(), setDragImage: vi.fn(), effectAllowed: '' } })
    dragTo('dragover', named('Ben'), 0)
    expect(named('Ben')).toHaveClass('drop-into')
    expect(named('Inbox')).not.toHaveClass('drop-into')
  })

  it('goes between splits with ⇧⌘1, ⇧⌘2 and on', async () => {
    await start(splitInbox())
    await waitFor(() => expect(subjects()).toEqual(['Lunch on Friday?']))
    press('@', { metaKey: true, shiftKey: true, code: 'Digit2' })
    await waitFor(() => expect(subjects()).toEqual(['Quarterly numbers']))
    press('!', { metaKey: true, shiftKey: true, code: 'Digit1' })
    await waitFor(() => expect(subjects()).toEqual(['Lunch on Friday?']))
    press('$', { metaKey: true, shiftKey: true, code: 'Digit4' })
    expect(title()).toBe('Inbox')
  })

  it('marks all of a split done from its banner', async () => {
    const server = await start(splitInbox())
    fireEvent.click(await waitFor(() => tab(/^Shopping/)))
    await waitFor(() => expect(subjects()).toEqual(['Autumn sale']))
    fireEvent.click(screen.getByRole('button', { name: 'Done with all' }))
    await waitFor(() => expect(subjects()).toEqual([]))
    expect(server.in('Archive').map((m) => m.subject)).toEqual(['Autumn sale'])
    press('z')
    await waitFor(() => expect(server.in('INBOX').map((m) => m.subject)).toContain('Autumn sale'))
  })

  it('splits off a search from the search field', async () => {
    const server = await start()
    press('/')
    await userEvent.type(searchField()!, 'lunch{Enter}')
    await waitFor(() => expect(title()).toBe('Search'))
    fireEvent.click(screen.getByRole('button', { name: 'Split the inbox by this search…' }))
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
    pickCommand('Shopping')
    await waitFor(() => expect(subjects()).toEqual(['Autumn sale']))
    expect(tab(/^Shopping/)).toHaveAttribute('aria-selected', 'true')
    expect(searchField()).toBeNull()
  })

  it('shows splits under Inbox in the sidebar instead', async () => {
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

  it('turns a saved search into a split', async () => {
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
    expect(title()).not.toBe('Search')
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(server.requests('GET messages').at(-1)!.params.get('q')).toBe('lunch has:attachment -is:unread'))
  })

  it('completes a person after from:, to:, cc: and with:', async () => {
    const server = inbox()
    server.contacts = [
      { name: 'Anna Schmidt', address: 'anna@example.com', weight: 5, yours: [] },
      { name: 'Ben Okafor', address: 'ben@example.com', weight: 9, yours: [] },
    ]
    await start(server)
    press('/')
    await userEvent.type(searchField()!, 'from:')
    await waitFor(() => expect(options()).toEqual(['from:ben@example.comBen Okafor', 'from:anna@example.comAnna Schmidt']))
    await userEvent.type(searchField()!, 'schm')
    expect(options()).toEqual(['from:anna@example.comAnna Schmidt'])
    await userEvent.keyboard('{Tab}')
    expect(searchField()).toHaveValue('from:anna@example.com ')
    await userEvent.type(searchField()!, 'with:b')
    expect(options()).toEqual(['with:ben@example.comBen Okafor'])
  })

  it('keeps the searches typed, newest first', async () => {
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

  it('forgets a recent search with ⇧⌫ or from its menu in the sidebar', async () => {
    const server = inbox()
    server.settings.recentSearches = ['numbers', 'sale', 'lunch']
    await start(server)
    press('/')
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{Shift>}{Backspace}{/Shift}')
    await waitFor(() => expect(server.settings.recentSearches).toEqual(['numbers', 'lunch']))
    expect(options()).toEqual(['numbers', 'lunch'])
    expect(searchField()).toHaveValue('')
    await userEvent.type(searchField()!, 'lunch{Enter}')
    fireEvent.contextMenu(sidebarRow('numbers'))
    fireEvent.click(screen.getByRole('menuitem', { name: /Remove from recent/ }))
    await waitFor(() => expect(server.settings.recentSearches).toEqual(['lunch']))
    fireEvent.contextMenu(sidebarRow('lunch'))
    fireEvent.click(screen.getByRole('menuitem', { name: /Remove from recent/ }))
    await waitFor(() => expect(sidebar()).toHaveTextContent('RecentNo recent searches'))
  })

  it('removes saved and recent searches with their × in the sidebar and the search field', async () => {
    const server = inbox()
    server.settings.searches = [
      { id: 's1', name: 'Lunch', query: 'lunch' },
      { id: 's2', name: 'Sales', query: 'sale' },
    ]
    server.settings.recentSearches = ['numbers', 'invoice']
    await start(server)
    press('/')
    await userEvent.type(searchField()!, 'numbers{Enter}')
    fireEvent.click(within(sidebarRow('Lunch')).getByRole('button', { name: 'Remove' }))
    await toasted('Removed Lunch')
    expect(server.settings.searches!.map((s) => s.id)).toEqual(['s2'])
    fireEvent.click(within(sidebarRow('invoice')).getByRole('button', { name: 'Remove from recent' }))
    await waitFor(() => expect(server.settings.recentSearches).toEqual(['numbers']))
    press('Escape')
    press('/')
    expect(options()).toEqual(['Salessale', 'numbers'])
    fireEvent.click(within(document.querySelector('.search-saved')!).getAllByRole('button', { name: 'Remove' })[0])
    await toasted('Removed Sales')
    fireEvent.click(within(document.querySelector('.search-saved')!).getByRole('button', { name: 'Remove from recent' }))
    await waitFor(() => expect(server.settings.recentSearches).toEqual([]))
    expect(searchField()).toHaveFocus()
  })

  it('renames and removes a saved search from its menu in the sidebar', async () => {
    const server = inbox()
    server.settings.searches = [{ id: 's1', name: 'Lunch', query: 'lunch' }]
    server.settings.recentSearches = ['sale']
    await start(server)
    press('/')
    await userEvent.type(searchField()!, 'sale{Enter}')
    fireEvent.contextMenu(sidebarRow('Lunch'))
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Open', 'Rename…', 'Make a filter from this search…', 'Split the inbox by this search…', 'Copy', 'Add to favorites', 'Remove'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename…' }))
    typeInPalette('New name for Lunch…', 'Team lunch')
    fireEvent.keyDown(screen.getByPlaceholderText('New name for Lunch…'), { key: 'Enter' })
    await toasted('Renamed Lunch to Team lunch')
    expect(server.settings.searches).toEqual([{ id: 's1', name: 'Team lunch', query: 'lunch' }])
    fireEvent.contextMenu(sidebarRow('Team lunch'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove' }))
    await toasted('Removed Team lunch')
    expect(server.settings.searches).toEqual([])
  })
})
