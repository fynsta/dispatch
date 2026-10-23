import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { account, day, emit, FakeServer, FOLDERS, mail, Refusal } from '../../test/fake-backend'
import { applyAppearance } from './appearance'
import { me, anna, ben, shop, inbox, files, twoAccounts, start, rows, subjects, selected, picked, toast, title, press, go, reading, paletteItems, field, body, header, searchField, palette, item, command, sheet, sidebar, folderItems, dragTo, openFolder, runCommand, toasted } from '../../test/app'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('starting', () => {
  it('welcomes a first run without accounts', async () => {
    await start(new FakeServer({ accounts: [] }))
    expect(screen.getByRole('textbox', { name: 'Your email address' })).toBeInTheDocument()
  })

  it('tours the window once the first account is added, each step going on once done', async () => {
    const server = new FakeServer({ accounts: [], mail: [mail({ subject: 'Hello there', from: anna }), mail({ subject: 'Second one', from: anna, date: day(1) })] })
    server.desktop.mailApp = 'other'
    await start(server)
    fireEvent.change(screen.getByPlaceholderText('you@example.com'), { target: { value: 'me@example.com' } })
    fireEvent.submit(screen.getByPlaceholderText('you@example.com'))
    fireEvent.change(await screen.findByLabelText('Password'), { target: { value: 'secret' } })
    fireEvent.submit(screen.getByLabelText('Password'))
    const card = () => screen.getByRole('dialog')
    expect(await screen.findByRole('dialog', { name: 'Your inbox' })).toHaveTextContent('1 of 7')
    expect(card()).toHaveTextContent('Press J and K to go down and up the list.')
    await screen.findByText('Hello there')
    press('j')
    expect(await screen.findByRole('dialog', { name: 'Open a conversation' })).toBeInTheDocument()
    press('o')
    expect(await screen.findByRole('dialog', { name: 'Back to the list' })).toBeInTheDocument()
    press('u')
    expect(await screen.findByRole('dialog', { name: 'Done with it' })).toHaveTextContent('Nothing is deleted')
    fireEvent.click(within(card()).getByRole('button', { name: 'Continue' }))
    expect(screen.getByRole('dialog', { name: 'Write' })).toHaveTextContent('C starts a new message')
    fireEvent.click(within(card()).getByRole('button', { name: 'Continue' }))
    fireEvent.click(within(card()).getByRole('button', { name: 'Continue' }))
    expect(screen.getByRole('dialog', { name: 'Keys at hand' })).toHaveTextContent('7 of 7')
    fireEvent.click(within(card()).getByRole('button', { name: 'Open mail links in Dispatch' }))
    await waitFor(() => expect(server.requests('POST desktop/mail-app')).toHaveLength(1))
    fireEvent.click(within(card()).getByRole('button', { name: 'Finish' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('tours nobody who has an account already, until asked in the palette, and Skip tour ends it', async () => {
    await start()
    expect(screen.queryByRole('dialog')).toBeNull()
    press('k', { metaKey: true })
    fireEvent.click(screen.getByText('Tour: General'))
    expect(await screen.findByRole('dialog', { name: 'Your inbox' })).toBeInTheDocument()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Skip tour' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('loads the inbox, its messages grouped into conversations, newest first', async () => {
    const server = await start()
    expect(title()).toBe('Inbox')
    expect(subjects()).toEqual(['Quarterly numbers', 'Lunch on Friday?', 'Autumn sale'])
    expect(rows()[1].querySelector('.number')).toHaveTextContent('2')
    // Then with the answer from Sent, which the inbox doesn't list.
    await waitFor(() => expect(rows()[1].querySelector('.number')).toHaveTextContent('3'))
    expect(server.requests('POST sizes')[0].body.conversations[1]).toMatchObject({ accountId: 'a1', folder: 'INBOX', ids: expect.arrayContaining(['<lunch-1@test>', '<lunch-3@test>']) })
    expect(rows()[0]).toHaveClass('unread')
    expect(rows()[2]).not.toHaveClass('unread')
    expect(selected()).toBe('Quarterly numbers')
    expect(server.requests('GET messages')[0].params.get('folder')).toBeNull()
  })

  it('says when the inbox is empty', async () => {
    await start(new FakeServer({ accounts: [me] }))
    expect(screen.getByText('All done. Inbox is empty.')).toBeInTheDocument()
    expect(document.querySelector('.empty-art')).toHaveAttribute('data-kind', 'inbox')
  })

  it('says only of the inbox that all is done, and plainly of another folder that it is empty', async () => {
    await start(new FakeServer({ accounts: [me] }))
    go('t')
    await waitFor(() => expect(title()).toBe('Sent'))
    expect(screen.getByText('Sent is empty.')).toBeInTheDocument()
    expect(screen.queryByText(/All done/)).toBeNull()
    expect(document.querySelector('.empty-art')).toHaveAttribute('data-kind', 'sent')
  })

  it('shows an account that could not be read', async () => {
    const server = twoAccounts()
    server.errors = [{ email: 'me@work.org', error: 'Login failed' }]
    await start(server)
    await toasted('me@work.org: Login failed')
  })
})

describe('sidebar', () => {
  it('counts the drafts beside Drafts, in each account and in all of them', async () => {
    const server = twoAccounts()
    server.mail.push(mail({ subject: 'Unsent', folder: 'Drafts', draft: true, seen: true, from: me, to: [anna], date: day(9) }))
    server.mail.push(mail({ accountId: 'a2', subject: 'Unsent too', folder: 'Drafts', draft: true, seen: true, from: me, to: [anna], date: day(8) }))
    server.mail.push(mail({ accountId: 'a2', subject: 'Unsent three', folder: 'Drafts', draft: true, seen: true, from: me, to: [anna], date: day(7) }))
    await start(server)
    await waitFor(() => expect(folderItems('All accounts').map((item) => item.textContent)).toContain('Drafts3'))
    expect(folderItems('me@example.com').map((item) => item.textContent)).toContain('Drafts1')
    expect(folderItems('me@work.org').map((item) => item.textContent)).toContain('Drafts2')
  })

  it('lists all accounts together, then each account with its folders, with unread counts', async () => {
    await start(twoAccounts())
    const all = folderItems('All accounts')[0]
    expect(all).toHaveAttribute('aria-current')
    await waitFor(() => expect(all).toHaveTextContent('Inbox3'))
    expect(folderItems('All accounts').map((item) => item.textContent)).toEqual(['Inbox3', 'Drafts', 'Sent', 'Snoozed', 'Done', 'Spam', 'Trash'])
    // Nothing is being dragged, so no row is lit as where it would go.
    expect(sidebar()!.querySelector('.drop-into')).toBeNull()
    // The feeds come last, to subscribe to one from.
    expect([...sidebar()!.querySelectorAll('.sidebar-account:not(.sidebar-together) .account-head .name')].map((n) => n.textContent)).toEqual(['me@example.com', 'me@work.org'])
    expect(folderItems('me@example.com').map((item) => item.textContent)).toEqual(['Inbox2', 'Snoozed', 'Drafts', 'Sent', 'Done', 'Spam', 'Trash', 'Projects'])
    expect(folderItems('me@work.org')[0]).toHaveTextContent('Inbox1')
    expect(rows().map((r) => r.querySelector('.tag')?.textContent)).toEqual(['work.org', 'example.com', 'example.com'])
  })

  it("goes from the inbox of all accounts to each account's with Tab, and back with ⇧Tab", async () => {
    const server = await start(twoAccounts())
    press('Tab')
    await waitFor(() => expect(server.requests('GET messages').at(-1)!.params.get('account')).toBe('a1'))
    expect(folderItems('me@example.com')[0]).toHaveAttribute('aria-current')
    press('Tab')
    await waitFor(() => expect(subjects()).toEqual(['Work news']))
    press('Tab')
    await waitFor(() => expect(folderItems('All accounts')[0]).toHaveAttribute('aria-current'))
    press('Tab', { shiftKey: true })
    await waitFor(() => expect(subjects()).toEqual(['Work news']))
  })

  it('marks where the list is with one account too', async () => {
    await start()
    expect(folderItems('me@example.com')[0]).toHaveAttribute('aria-current')
    go('t')
    await waitFor(() => expect(folderItems('me@example.com').find((item) => item.textContent === 'Sent')).toHaveAttribute('aria-current'))
  })

  it('tags mail by address when the accounts share a domain', async () => {
    await start(twoAccounts(account('a2', 'two@example.com')))
    expect(new Set(rows().map((r) => r.querySelector('.tag')?.textContent))).toEqual(new Set(['me@example.com', 'two@example.com']))
  })

  it("shows one account's inbox, and its folders", async () => {
    const server = await start(twoAccounts())
    openFolder('me@work.org')
    await waitFor(() => expect(subjects()).toEqual(['Work news']))
    expect(server.requests('GET messages').at(-1)!.params.get('account')).toBe('a2')
    expect(document.querySelector('.row .tag')).toBeNull()
    expect(title()).toBe('Inbox')
    expect(folderItems('me@work.org')[0]).toHaveAttribute('aria-current')

    openFolder('me@work.org', 'Sent')
    await waitFor(() => expect(title()).toBe('Sent'))
    expect(server.requests('GET messages').at(-1)!.params.get('folder')).toBe('Sent')
    expect(server.requests('GET messages').at(-1)!.params.get('account')).toBe('a2')
  })

  it('shows the spinner, not the last folder, while a folder loads', async () => {
    const server = await start(twoAccounts())
    let answer = () => {}
    server.on('GET messages', () => new Promise((resolve) => (answer = () => resolve({ messages: server.in('Sent', 'a2'), cursor: null, errors: [] }))))
    openFolder('me@work.org', 'Sent')
    await waitFor(() => expect(document.querySelector('.spinner')).not.toBeNull())
    expect(rows()).toEqual([])
    answer()
    await waitFor(() => expect(document.querySelector('.spinner')).toBeNull())
  })

  it('indents folders under the folder they are in', async () => {
    const server = inbox()
    server.folders.a1 = [
      ...FOLDERS,
      { path: 'Projects/Pitch Night', name: 'Pitch Night', role: null, parent: 'Projects' },
      { path: 'Clients/Acme', name: 'Acme', role: null, parent: 'Clients' },
    ]
    await start(server)
    const own = folderItems('me@example.com').slice(-3)
    expect(own.map((item) => [item.textContent, item.style.getPropertyValue('--depth') || '0'])).toEqual([
      ['Acme', '0'],
      ['Projects', '0'],
      ['Pitch Night', '1'],
    ])
  })

  it('ends a search when a folder is picked', async () => {
    const server = await start(twoAccounts())
    press('/')
    fireEvent.change(searchField()!, { target: { value: 'news' } })
    fireEvent.submit(searchField()!)
    await waitFor(() => expect(title()).toBe('Search'))
    openFolder('me@example.com')
    await waitFor(() => expect(title()).toBe('Inbox'))
    expect(server.requests('GET messages').at(-1)!.params.get('q')).toBeNull()
  })

  it("folds an account's folders away, keeping its unread count in sight, and remembers it", async () => {
    const server = await start(twoAccounts())
    const toggle = within(sidebar()!).getByRole('button', { name: /me@example\.com/, expanded: true })
    fireEvent.click(toggle)
    expect(folderItems('me@example.com')).toEqual([])
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(toggle).toHaveTextContent('me@example.com2')
    expect(server.requests('POST settings').at(-1)!.body).toEqual({ sidebar: { collapsed: ['a1'] } })
    fireEvent.click(toggle)
    expect(folderItems('me@example.com')).toHaveLength(8)
    expect(server.requests('POST settings').at(-1)!.body).toEqual({ sidebar: { collapsed: [] } })
  })

  it('reorders accounts by dragging them, and goes through them in that order with Tab', async () => {
    const server = await start(twoAccounts())
    const [home, work] = sidebar()!.querySelectorAll<HTMLElement>('.sidebar-account:not(.sidebar-together)')
    fireEvent.dragStart(work.querySelector('.account-head')!)
    dragTo('dragover', home, 0)
    expect(home).toHaveClass('drop-before')
    dragTo('drop', home, 0)
    expect([...sidebar()!.querySelectorAll('.sidebar-account:not(.sidebar-together) .account-head .name')].map((n) => n.textContent)).toEqual(['me@work.org', 'me@example.com'])
    expect(sidebar()!.querySelector('.drop-before, .drop-after, .dragged')).toBeNull()
    expect(server.requests('POST settings').at(-1)!.body).toEqual({ sidebar: { accounts: ['a2', 'a1'] } })
    press('Tab')
    await waitFor(() => expect(subjects()).toEqual(['Work news']))
  })

  it('reorders folders among those beside them by dragging, and not into another account', async () => {
    const server = await start(twoAccounts())
    const named = (account: string, name: string) => folderItems(account).find((item) => item.querySelector('.name')?.textContent === name)!
    fireEvent.dragStart(named('me@example.com', 'Projects'))
    dragTo('dragover', named('me@work.org', 'Sent'), 0)
    expect(named('me@work.org', 'Sent')).not.toHaveClass('drop-before')
    dragTo('dragover', named('me@example.com', 'Snoozed'), 1)
    expect(named('me@example.com', 'Snoozed')).toHaveClass('drop-after')
    // On to where it doesn't go, the line goes rather than stay where it last went.
    dragTo('dragover', named('me@work.org', 'Sent'), 0)
    expect(named('me@example.com', 'Snoozed')).not.toHaveClass('drop-after')
    dragTo('dragover', named('me@example.com', 'Snoozed'), 1)
    dragTo('drop', named('me@example.com', 'Snoozed'), 1)
    expect(folderItems('me@example.com').map((item) => item.querySelector('.name')!.textContent)).toEqual(['Inbox', 'Snoozed', 'Projects', 'Drafts', 'Sent', 'Done', 'Spam', 'Trash'])
    expect(folderItems('me@work.org')[1]).toHaveTextContent('Snoozed')
    expect(server.requests('POST settings').at(-1)!.body).toEqual({
      sidebar: { folders: { a1: ['INBOX', 'Snoozed', 'Projects', 'Drafts', 'Sent', 'Archive', 'Junk', 'Trash'] } },
    })
  })

  it('lists accounts and folders in the order they were dragged into before', async () => {
    const server = twoAccounts()
    server.settings = { sidebar: { accounts: ['a2'], folders: { a1: ['Trash', 'INBOX'] } } }
    await start(server)
    await waitFor(() => expect([...sidebar()!.querySelectorAll('.sidebar-account:not(.sidebar-together) .account-head .name')].map((n) => n.textContent)).toEqual(['me@work.org', 'me@example.com']))
    expect(folderItems('me@example.com').map((item) => item.querySelector('.name')!.textContent)).toEqual(['Trash', 'Inbox', 'Snoozed', 'Drafts', 'Sent', 'Done', 'Spam', 'Projects'])
  })

  it('opens the settings with ⌘, and closes them with it again', async () => {
    await start(twoAccounts())
    press(',', { metaKey: true })
    expect(screen.getByRole('heading', { name: 'General' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'General' })).toHaveFocus()
    press(',', { metaKey: true })
    expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull()
  })

  it('hides with ⌃⌘S, and the toolbar then says where the list is', async () => {
    const server = await start(twoAccounts())
    expect(header().getByRole('heading', { name: 'Inbox' })).toHaveClass('visually-hidden')
    press('s', { metaKey: true, ctrlKey: true })
    expect(sidebar()).toBeNull()
    expect(server.requests('POST settings').at(-1)!.body).toEqual({ sidebar: { hidden: true } })
    expect(server.requests('POST flag')).toHaveLength(0)
    expect(header().getByRole('heading', { name: 'Inbox' })).toHaveClass('where')
    press('Tab')
    press('Tab')
    await waitFor(() => expect(subjects()).toEqual(['Work news']))
    expect(header().getByText('me@work.org')).toHaveClass('where-in')

    fireEvent.click(header().getByRole('button', { name: 'Show sidebar' }))
    expect(folderItems('me@work.org')[0]).toHaveAttribute('aria-current')
    expect(header().queryByText('me@work.org')).toBeNull()
  })

  it('stays hidden when it was hidden last time', async () => {
    const server = twoAccounts()
    server.settings = { sidebar: { hidden: true } }
    await start(server)
    await waitFor(() => expect(sidebar()).toBeNull())
    expect(header().getByRole('button', { name: 'Show sidebar' })).toBeInTheDocument()
  })

  it('names accounts and tags their mail as set for them', async () => {
    await start(twoAccounts({ ...account('a2', 'me@work.org'), label: 'LAUNCH', color: 145 }))
    expect(folderItems('LAUNCH')[0]).toHaveTextContent('Inbox1')
    const tag = rows()[0].querySelector<HTMLElement>('.tag')!
    expect(tag).toHaveTextContent('LAUNCH')
    expect(tag.style.getPropertyValue('--hue')).toBe('145')
  })
})

describe('account settings', () => {
  it('opens from the sidebar and saves what changed as it closes, without reloading the list', async () => {
    const server = await start(twoAccounts())
    press('j')
    fireEvent.click(within(sidebar()!).getByRole('button', { name: 'Settings for me@work.org' }))
    fireEvent.change(screen.getByLabelText('Name in Dispatch'), { target: { value: ' Work ' } })
    fireEvent.click(screen.getByRole('radio', { name: 'Green' }))
    fireEvent.change(screen.getByLabelText('Signature'), { target: { value: 'Me\nWork Inc.' } })
    const pages = server.requests('GET messages').length
    fireEvent.click(sheet().getByTitle('Close Esc'))

    expect(screen.queryByLabelText('Name in Dispatch')).toBeNull()
    expect(server.requests('PATCH accounts/a2').map((r) => r.body)).toEqual([{ label: 'Work', color: 145 }])
    expect(server.requests('POST settings').at(-1)!.body).toEqual({ signatures: { a2: 'Me\nWork Inc.' } })
    expect(folderItems('Work')[0]).toHaveTextContent('Inbox1')
    expect(rows()[0].querySelector('.tag')).toHaveTextContent('Work')
    expect(selected()).toBe('Home again')
    expect(server.requests('GET messages')).toHaveLength(pages)

    openFolder('Work')
    await waitFor(() => expect(subjects()).toEqual(['Work news']))
    press('c')
    expect(body()).toHaveValue('\n\n-- \nMe\nWork Inc.')
  })

  it('saves nothing when nothing changed, and closes with Esc', async () => {
    const server = await start(twoAccounts())
    fireEvent.click(within(sidebar()!).getByRole('button', { name: 'Settings for me@example.com' }))
    press('Escape')
    expect(screen.queryByLabelText('Name in Dispatch')).toBeNull()
    expect(server.requests('PATCH accounts/a1')).toHaveLength(0)
    expect(server.requests('POST settings')).toHaveLength(0)
  })

  it('opens from the palette, which asks for which account next', async () => {
    await start(twoAccounts())
    runCommand('Account settings')
    expect(screen.getByPlaceholderText('Settings for…')).toHaveValue('')
    expect(paletteItems()).toEqual(['me@example.com', 'me@work.org'])
    fireEvent.click(palette().getByText('me@work.org'))
    expect(screen.getByRole('heading', { name: 'me@work.org' })).toBeInTheDocument()
  })

  it('says why a change could not be saved, and shows the account as it is', async () => {
    const server = await start(twoAccounts())
    server.on('PATCH accounts/a2', () => {
      throw new Refusal('That account no longer exists.')
    })
    fireEvent.click(within(sidebar()!).getByRole('button', { name: 'Settings for me@work.org' }))
    fireEvent.change(screen.getByLabelText('Name in Dispatch'), { target: { value: 'Work' } })
    fireEvent.click(sheet().getByTitle('Close Esc'))
    await toasted('That account no longer exists.')
    await waitFor(() => expect(folderItems('me@work.org')).not.toEqual([]))
  })

  it('leaves the view of an account that was removed', async () => {
    const server = await start(twoAccounts())
    server.on('DELETE accounts/a2', () => {
      server.accounts = server.accounts.filter((a) => a.id !== 'a2')
      return {}
    })
    openFolder('me@work.org')
    await waitFor(() => expect(subjects()).toEqual(['Work news']))
    fireEvent.click(within(sidebar()!).getByRole('button', { name: 'Settings for me@work.org' }))
    fireEvent.click(screen.getByRole('button', { name: 'Remove account' }))
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: /Remove account/ }))
    await waitFor(() => expect(screen.queryByLabelText('Name in Dispatch')).toBeNull())
    await waitFor(() => expect(server.requests('GET messages').at(-1)!.params.get('account')).toBeNull())
    expect(folderItems('me@work.org')).toEqual([])
  })

  it('adds an account from the sidebar', async () => {
    await start(twoAccounts())
    fireEvent.click(within(sidebar()!).getByRole('button', { name: 'Add account' }))
    expect(screen.getByRole('heading', { name: 'Add an account' })).toBeInTheDocument()
  })
})

describe('moving around', () => {
  it('moves the selection with J and K and the arrows', async () => {
    await start()
    press('j')
    expect(selected()).toBe('Lunch on Friday?')
    press('ArrowDown')
    expect(selected()).toBe('Autumn sale')
    press('j')
    expect(selected()).toBe('Autumn sale')
    press('k')
    expect(selected()).toBe('Lunch on Friday?')
    press('ArrowUp')
    press('ArrowUp')
    expect(selected()).toBe('Quarterly numbers')
  })

  it('opens a conversation with Enter, its replies from Sent too, and goes back with U', async () => {
    const server = await start()
    press('j')
    press('Enter')
    await waitFor(() => expect(reading()).toBeInTheDocument())
    expect(screen.getByRole('heading', { name: 'Lunch on Friday?' })).toBeInTheDocument()
    expect(screen.getByText('2 of 3')).toBeInTheDocument()
    expect(server.requests('POST conversation')[0].body).toEqual({
      accountId: 'a1',
      folder: 'INBOX',
      threadId: null,
      ids: ['<lunch-1@test>', '<lunch-3@test>', '<lunch-2@test>'],
    })
    // The reply from Sent sits between the two messages, folded, as mine.
    await waitFor(() => expect(document.querySelectorAll('.conversation .message')).toHaveLength(3))
    expect(document.querySelectorAll('.conversation .message')[1]).toHaveTextContent('Me')
    await screen.findByText('Text of Re: Lunch on Friday?')
    press('u')
    expect(reading()).toBeNull()
    expect(selected()).toBe('Lunch on Friday?')
  })

  it('opens with O and goes back with Escape', async () => {
    await start()
    press('o')
    await waitFor(() => expect(reading()).toBeInTheDocument())
    expect(screen.getByText('1 of 3')).toBeInTheDocument()
    await screen.findByText('Text of Quarterly numbers')
    press('Escape')
    expect(reading()).toBeNull()
  })

  it('opens mail to the right of the list where set to, with the list kept beside it', async () => {
    const server = inbox()
    server.settings = { appearance: { readingPane: 'right' } }
    await start(server)
    const rows = () => [...document.querySelectorAll('.listed .row .subject')].map((r) => r.textContent)
    expect(screen.getByText(/Open the selected conversation here/)).toBeInTheDocument()
    press('j')
    press('Enter')
    await screen.findByText('Text of Re: Lunch on Friday?')
    expect(rows()).toEqual(['Quarterly numbers', 'Lunch on Friday?', 'Autumn sale'])
    fireEvent.click(screen.getByText('Autumn sale', { selector: '.listed .subject' }))
    await screen.findByText('Text of Autumn sale')
    press('Escape')
    expect(reading()).toBeNull()
    expect(rows()).toHaveLength(3)
    expect(selected()).toBe('Autumn sale')
    emit({ type: 'command', id: 'reading-pane-below' })
    await waitFor(() => expect(server.requests('POST settings').at(-1)!.body).toEqual({ appearance: { readingPane: 'below' } }))
    expect(document.querySelector('.beside.split.below .listed')).toBeTruthy()
    emit({ type: 'command', id: 'reading-pane-off' })
    await waitFor(() => expect(server.requests('POST settings').at(-1)!.body).toEqual({ appearance: { readingPane: 'off' } }))
    expect(document.querySelector('.listed')).toBeNull()
  })

  it('gives an open conversation the list’s place when the list’s edge is dragged past its narrowest', async () => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(380)
    const server = inbox()
    server.settings = { appearance: { readingPane: 'right' } }
    await start(server)
    const edge = () => screen.getByRole('separator', { name: 'Resize the list' })
    const hiding = () => document.querySelector('.beside')!.classList.contains('list-hiding')
    // With nothing open, there is nothing to give the place to.
    fireEvent.pointerDown(edge(), { button: 0, clientX: 600 })
    fireEvent.pointerMove(edge(), { clientX: 300 })
    expect(hiding()).toBe(false)
    fireEvent.pointerUp(edge())
    press('Enter')
    await screen.findByText('Text of Quarterly numbers')
    fireEvent.pointerDown(edge(), { button: 0, clientX: 600 })
    fireEvent.pointerMove(edge(), { clientX: 300 })
    expect(hiding()).toBe(true)
    fireEvent.pointerMove(edge(), { clientX: 560 })
    expect(hiding()).toBe(false)
    fireEvent.pointerMove(edge(), { clientX: 300 })
    fireEvent.pointerUp(edge())
    await waitFor(() => expect(server.requests('POST settings').at(-1)!.body).toEqual({ appearance: { readingPane: 'off' } }))
    expect(document.querySelector('.listed')).toBeNull()
    expect(screen.getByText('Text of Quarterly numbers')).toBeInTheDocument()
  })

  it('sizes the sidebar by its edge, keeping the size, and gives it back on a double-click', async () => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(232)
    const server = await start()
    const edge = screen.getByRole('separator', { name: 'Resize the sidebar' })
    const width = () => document.querySelector<HTMLElement>('.app')!.style.getPropertyValue('--sidebar-width')
    fireEvent.pointerEnter(edge)
    expect(edge).toHaveClass('hovered')
    fireEvent.pointerDown(edge, { button: 0, clientX: 232 })
    fireEvent.pointerMove(edge, { clientX: 300 })
    // The pointer leaves the edge as it drags, and the edge stays lit until it is let go.
    fireEvent.pointerLeave(edge)
    expect(edge).toHaveClass('dragged')
    expect(width()).toBe('300px')
    fireEvent.pointerMove(edge, { clientX: 900 })
    expect(width()).toBe('400px')
    fireEvent.pointerMove(edge, { clientX: 292 })
    fireEvent.pointerUp(edge)
    // Let go, the edge is under the pointer still, having moved with it: it stays plain until the pointer leaves it.
    expect(edge).not.toHaveClass('dragged')
    expect(edge).not.toHaveClass('hovered')
    fireEvent.pointerEnter(edge)
    expect(edge).not.toHaveClass('hovered')
    fireEvent.pointerLeave(edge)
    fireEvent.pointerEnter(edge)
    expect(edge).toHaveClass('hovered')
    expect(server.requests('POST settings').at(-1)!.body).toEqual({ sizes: { sidebar: 292 } })
    expect(width()).toBe('292px')
    fireEvent.doubleClick(edge)
    expect(server.requests('POST settings').at(-1)!.body).toEqual({ sizes: {} })
    expect(width()).toBe('232px')
  })

  it('snaps the sidebar to its icons when dragged narrow, and out again', async () => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(232)
    const server = await start(twoAccounts())
    const edge = screen.getByRole('separator', { name: 'Resize the sidebar' })
    const nav = () => screen.getByRole('navigation', { name: 'Accounts' })
    fireEvent.pointerDown(edge, { button: 0, clientX: 232 })
    fireEvent.pointerMove(edge, { clientX: 140 })
    expect(nav()).not.toHaveClass('rail')
    fireEvent.pointerMove(edge, { clientX: 100 })
    expect(nav()).toHaveClass('rail')
    fireEvent.pointerUp(edge)
    expect(server.requests('POST settings').at(-1)!.body).toEqual({ sizes: { sidebar: 60 } })
    // Each row is its icon, named for the pointer and for VoiceOver, with what is unread on it.
    expect(folderItems('All accounts')[0]).toHaveAttribute('title', 'Inbox, all accounts')
    expect(within(nav()).getByRole('button', { name: /^People/ })).toHaveAttribute('title', expect.stringMatching(/^People/))
    emit({ type: 'command', id: 'sidebar-rail' })
    await waitFor(() => expect(nav()).not.toHaveClass('rail'))
    expect(server.requests('POST settings').at(-1)!.body).toEqual({ sidebar: { hidden: false }, sizes: {} })
  })

  it('hides the sidebar when dragged past its icons to the window’s edge, unless dragged back before letting go', async () => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(232)
    const server = await start()
    const edge = screen.getByRole('separator', { name: 'Resize the sidebar' })
    const hiding = () => document.querySelector('.app')!.classList.contains('sidebar-hiding')
    fireEvent.pointerDown(edge, { button: 0, clientX: 232 })
    fireEvent.pointerMove(edge, { clientX: 100 })
    expect(hiding()).toBe(false)
    fireEvent.pointerMove(edge, { clientX: 10 })
    expect(hiding()).toBe(true)
    fireEvent.pointerMove(edge, { clientX: 200 })
    expect(hiding()).toBe(false)
    fireEvent.pointerMove(edge, { clientX: 10 })
    fireEvent.pointerUp(edge)
    expect(screen.queryByRole('navigation', { name: 'Accounts' })).toBeNull()
    expect(server.requests('POST settings').at(-1)!.body).toEqual({ sidebar: { hidden: true } })
    // Shown again, it has the size it had.
    fireEvent.click(screen.getByRole('button', { name: /Show sidebar/ }))
    expect(document.querySelector<HTMLElement>('.app')!.style.getPropertyValue('--sidebar-width')).toBe('232px')
  })

  it('starts a message with files dropped on the window, saying so while they are over it', async () => {
    await start()
    const app = document.querySelector('.app')!
    const files = { dataTransfer: { types: ['Files'], files: [new File(['x'], 'plan.pdf', { type: 'application/pdf' })] } }
    fireEvent.dragOver(app, files)
    expect(document.querySelector('.files-over')).toHaveTextContent('Drop to write a message with them')
    fireEvent.dragLeave(app, { relatedTarget: null })
    expect(document.querySelector('.files-over')).toBeNull()
    fireEvent.dragOver(app, files)
    fireEvent.drop(app, files)
    expect(document.querySelector('.files-over')).toBeNull()
    expect(await screen.findByText('plan.pdf')).toBeInTheDocument()
    expect(document.querySelector('.composer')).toBeTruthy()
  })

  it('reads only the next conversation after J, not again the one it left', async () => {
    const server = await start()
    press('j')
    press('Enter')
    await waitFor(() => expect(document.querySelectorAll('.conversation .message')).toHaveLength(3))
    await screen.findByText('Text of Re: Lunch on Friday?')
    const before = server.requests('GET message').length
    press('j')
    await screen.findByText('Text of Autumn sale')
    const left = server.mail.filter((m) => m.subject.endsWith('Lunch on Friday?')).map((m) => `${m.folder}:${m.uid}`)
    const fetched = server.requests('GET message').slice(before).map((r) => `${r.params.get('folder')}:${r.params.get('uid')}`)
    expect(fetched.filter((m) => left.includes(m))).toEqual([])
  })

  it('marks what it opens as read three seconds later, or never, as General says', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const server = inbox()
    server.settings = { markRead: 'later' }
    await start(server)
    press('Enter')
    await screen.findByText('Text of Quarterly numbers')
    expect(server.requests('POST flag')).toHaveLength(0)
    await act(() => vi.advanceTimersByTimeAsync(3000))
    expect(server.requests('POST flag')[0].body).toMatchObject({ flag: 'seen', value: true })

    // Left before three seconds, it stays unread.
    press('j')
    await act(() => vi.advanceTimersByTimeAsync(1000))
    press('Escape')
    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(server.requests('POST flag')).toHaveLength(1)

    press(',', { metaKey: true })
    fireEvent.click(screen.getByRole('radio', { name: 'Only with ⇧U' }))
    expect(server.requests('POST settings').at(-1)!.body).toEqual({ markRead: 'never' })
    press('Escape')
    press('j')
    press('Enter')
    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(server.requests('POST flag')).toHaveLength(1)
  })

  it('marks what it opens as read', async () => {
    const server = await start()
    press('Enter')
    await screen.findByText('Text of Quarterly numbers')
    press('u')
    expect(rows()[0]).not.toHaveClass('unread')
    expect(server.requests('POST flag')[0].body).toEqual({ items: [expect.objectContaining({ messageId: '<numbers@test>' })], flag: 'seen', value: true })
    expect(server.requests('GET unread').length).toBeGreaterThan(1)
  })

  it('fetches the top of the list ahead, unread, and shows it at once when opened', async () => {
    const server = await start()
    const numbers = server.mail.find((m) => m.messageId === '<numbers@test>')!
    await waitFor(() => expect(server.requests('GET message').find((r) => r.params.get('uid') === String(numbers.uid))?.result).toBeDefined())
    await act(async () => {})
    expect(server.requests('GET message').every((r) => r.params.get('peek') === '1')).toBe(true)
    expect(server.requests('POST flag')).toHaveLength(0)
    expect(rows()[0]).toHaveClass('unread')
    const before = server.requests('GET message').length
    press('Enter')
    expect(screen.getByText('Text of Quarterly numbers')).toBeInTheDocument()
    expect(server.requests('GET message').slice(before).map((r) => r.params.get('uid'))).not.toContain(String(numbers.uid))
  })

  it('fetches ahead the conversation the pointer is on', async () => {
    const server = await start()
    const sale = server.mail.find((m) => m.messageId === '<sale@test>')!
    await waitFor(() => expect(server.requests('GET message').length).toBeGreaterThan(0))
    fireEvent.mouseEnter(rows()[2])
    await waitFor(() => expect(server.requests('GET message').map((r) => r.params.get('uid'))).toContain(String(sale.uid)))
  })
})

describe('the toolbar', () => {
  /** Opens the conversation about lunch, the second in the list. */
  async function readLunch() {
    press('j')
    press('Enter')
    await screen.findByText('Text of Re: Lunch on Friday?')
  }

  it('acts on the selected conversation, or else on those picked', async () => {
    const server = await start()
    press('j')
    fireEvent.click(header().getByRole('button', { name: /^Star/ }))
    expect(server.requests('POST flag')[0].body).toEqual({ items: [expect.objectContaining({ messageId: '<lunch-3@test>' })], flag: 'starred', value: true })
    press('a', { metaKey: true })
    fireEvent.click(header().getByRole('button', { name: /^Delete/ }))
    expect(server.requests('POST move')[0].body.to).toBe('trash')
    expect(server.requests('POST move')[0].body.items).toHaveLength(4)
    await toasted('3 deleted')
  })

  it('picks all with its box, and clears what is picked with it', async () => {
    await start()
    const box = header().getByRole('checkbox', { name: 'Select all' })
    expect(box).toHaveAttribute('aria-checked', 'false')
    fireEvent.click(box)
    expect(box).toHaveAttribute('aria-checked', 'true')
    expect(header().getByText('3 selected')).toBeInTheDocument()
    fireEvent.click(box)
    expect(picked()).toBe(0)
    press('x')
    expect(box).toHaveAttribute('aria-checked', 'mixed')
    fireEvent.click(box)
    expect(picked()).toBe(0)
    expect(box).toHaveAttribute('aria-checked', 'false')
  })

  it('marks read what has unread mail, else unread', async () => {
    await start()
    expect(header().getByRole('button', { name: 'Mark read' })).toBeInTheDocument()
    press('j')
    press('j')
    expect(header().getByRole('button', { name: 'Mark unread' })).toBeInTheDocument()
  })

  it('has nothing to act on in an empty list', async () => {
    await start(new FakeServer({ accounts: [me] }))
    expect(header().getByRole('button', { name: 'Done' })).toBeDisabled()
    expect(header().getByRole('checkbox', { name: 'Select all' })).toBeDisabled()
  })

  it('reading, says where in the list the conversation is, goes up and down it, and back', async () => {
    await start()
    await readLunch()
    expect(header().getByText('2 of 3')).toBeInTheDocument()
    expect(header().queryByRole('checkbox')).toBeNull()
    fireEvent.click(header().getByRole('button', { name: 'Next' }))
    expect(await screen.findByRole('heading', { name: 'Autumn sale' })).toBeInTheDocument()
    expect(header().getByRole('button', { name: 'Next' })).toBeDisabled()
    fireEvent.click(header().getByRole('button', { name: 'Previous' }))
    expect(await screen.findByRole('heading', { name: 'Lunch on Friday?' })).toBeInTheDocument()
    fireEvent.click(header().getByRole('button', { name: 'Back to Inbox' }))
    expect(reading()).toBeNull()
    expect(selected()).toBe('Lunch on Friday?')
  })

  it.each([
    ['Done', (s: FakeServer) => expect(s.requests('POST move')[0].body.to).toBe('archive')],
    ['Delete', (s: FakeServer) => expect(s.requests('POST move')[0].body.to).toBe('trash')],
    ['Spam', (s: FakeServer) => expect(s.requests('POST move')[0].body.to).toBe('spam')],
    ['Star', (s: FakeServer) => expect(s.requests('POST flag').at(-1)!.body).toMatchObject({ flag: 'starred', value: true })],
    ['Mark unread', (s: FakeServer) => expect(s.requests('POST flag').at(-1)!.body).toMatchObject({ flag: 'seen', value: false })],
    ['Mute', (s: FakeServer) => expect(s.requests('POST mute')).toHaveLength(1)],
    ['Snooze', () => expect(screen.getByPlaceholderText(/^Snooze until…/)).toBeInTheDocument()],
    ['Move to folder', () => expect(screen.getByPlaceholderText('Move to folder…')).toBeInTheDocument()],
    ['Reply', () => expect(body()).toBeInTheDocument()],
    ['Reply all', () => expect(body()).toBeInTheDocument()],
    ['Forward', () => expect(body()).toBeInTheDocument()],
  ] as const)('reading, %s acts on the conversation', async (label, check) => {
    const server = await start()
    await readLunch()
    fireEvent.click(header().getByRole('button', { name: label }))
    await waitFor(() => check(server))
  })

  it('reading, fills the star of a starred conversation, and names spam as Spam has it', async () => {
    const server = inbox()
    server.mail.push(mail({ folder: 'Junk', subject: 'You won', starred: true, date: day(15) }))
    await start(server)
    go('!')
    await waitFor(() => expect(subjects()).toEqual(['You won']))
    press('Enter')
    expect(header().getByRole('button', { name: 'Star' }).querySelector('.star')).toBeInTheDocument()
    expect(header().getByRole('button', { name: 'Not spam' })).toBeInTheDocument()
  })

  it('reading, offers to unsubscribe beside the sender once a message that came through a list has loaded', async () => {
    const server = inbox()
    server.bodies.set('<sale@test>', { unsubscribe: true })
    await start(server)
    await readLunch()
    const reader = () => within(document.querySelector('.reader') as HTMLElement)
    await waitFor(() => expect(document.querySelector('.reader')).toBeInTheDocument())
    expect(reader().queryByRole('button', { name: 'Unsubscribe' })).toBeNull()
    press('j')
    fireEvent.click(await reader().findByRole('button', { name: 'Unsubscribe' }))
    expect(header().queryByRole('button', { name: 'Unsubscribe' })).toBeNull()
    await waitFor(() => expect(server.requests('POST unsubscribe')).toHaveLength(1))
  })
})

describe('settings', () => {
  afterEach(() => applyAppearance())
  const root = () => document.documentElement.dataset

  it('goes through its sections with ↑ and ↓, saving one as it is left', async () => {
    const server = await start(twoAccounts())
    press(',', { metaKey: true })
    fireEvent.keyDown(screen.getByRole('tab', { name: 'General' }), { key: 'ArrowDown' })
    expect(screen.getByRole('heading', { name: 'Notifications' })).toBeInTheDocument()
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Notifications' }), { key: 'ArrowUp' })
    fireEvent.keyDown(screen.getByRole('tab', { name: 'General' }), { key: 'ArrowUp' })
    expect(screen.getByRole('heading', { name: 'Advanced' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('tab', { name: 'Writing' }))
    fireEvent.change(screen.getByLabelText('me@work.org'), { target: { value: 'Me at work' } })
    expect(server.requests('POST settings')).toHaveLength(0)
    fireEvent.click(screen.getByRole('tab', { name: 'Accounts' }))
    expect(server.requests('POST settings').at(-1)!.body).toEqual({ signatures: { a2: 'Me at work' }, snippets: [] })
    expect(within(screen.getByRole('dialog', { name: 'Settings' })).getByRole('button', { name: /me@work\.org/ })).toBeInTheDocument()
  })

  it('says which mail notifies, from whom, with a sound or not, and in which accounts', async () => {
    const server = await start(twoAccounts())
    press(',', { metaKey: true })
    fireEvent.click(screen.getByRole('tab', { name: 'Notifications' }))
    fireEvent.click(screen.getByRole('radio', { name: 'People you’ve written to' }))
    fireEvent.click(screen.getByRole('switch', { name: 'Play a sound' }))
    fireEvent.click(screen.getByRole('switch', { name: 'me@work.org' }))
    expect(server.requests('POST settings').at(-1)!.body).toEqual({ notifications: { from: 'people', sound: false, left: ['a2'] } })
    fireEvent.click(screen.getByRole('switch', { name: 'Notify of new mail' }))
    expect(screen.queryByRole('switch', { name: 'Play a sound' })).toBeNull()
    expect(server.requests('POST settings').at(-1)!.body).toEqual({ notifications: { from: 'people', sound: false, left: ['a2'], on: false } })
  })

  it('closes on a click beside it, not in it', async () => {
    await start()
    press(',', { metaKey: true })
    fireEvent.mouseDown(screen.getByRole('dialog', { name: 'Settings' }))
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument()
    fireEvent.mouseDown(document.querySelector('.scrim')!)
    expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull()
  })

  it('opens on the section a command, the menu or the sidebar names', async () => {
    const server = twoAccounts()
    server.settings.feeds = true
    await start(server)
    fireEvent.click(within(sidebar()!).getByRole('button', { name: 'Feed settings' }))
    expect(screen.getByRole('tab', { name: 'Feeds' })).toHaveAttribute('aria-selected', 'true')
    press('Escape')
    emit({ type: 'command', id: 'appearance' })
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Appearance' })).toBeInTheDocument())
  })

  it('shows the theme, text size and rows as they are picked, and keeps them', async () => {
    const server = await start()
    press(',', { metaKey: true })
    fireEvent.click(screen.getByRole('tab', { name: 'Appearance' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Dark' }))
    expect(root().theme).toBe('dark')
    expect(server.requests('POST settings').at(-1)!.body).toEqual({ appearance: { theme: 'dark' } })
    fireEvent.click(screen.getByRole('radio', { name: 'Large' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Compact' }))
    expect(root()).toMatchObject({ theme: 'dark', text: 'large', density: 'compact' })
    fireEvent.click(screen.getByRole('switch', { name: 'Turn HTML mail dark in the dark theme' }))
    fireEvent.click(screen.getByRole('radio', { name: 'System' }))
    expect(root().theme).toBeUndefined()
    expect(server.requests('POST settings').at(-1)!.body).toEqual({ appearance: { theme: 'system', textSize: 'large', density: 'compact', darkMail: false } })
  })

  it('turns All accounts off and on, which one account has nothing to show of', async () => {
    const server = await start(twoAccounts())
    press(',', { metaKey: true })
    fireEvent.click(screen.getByRole('tab', { name: 'Appearance' }))
    const all = screen.getByRole('switch', { name: 'All accounts in the sidebar' })
    expect(all).toBeChecked()
    fireEvent.click(all)
    expect(server.requests('POST settings').at(-1)!.body).toEqual({ appearance: { allAccounts: false } })
    await waitFor(() => expect(folderItems('All accounts')).toEqual([]))
    fireEvent.click(all)
    await waitFor(() => expect(folderItems('All accounts')[0]).toHaveTextContent('Inbox'))
  })

  it('greys out All accounts with one account', async () => {
    await start()
    press(',', { metaKey: true })
    fireEvent.click(screen.getByRole('tab', { name: 'Appearance' }))
    expect(screen.getByRole('switch', { name: 'All accounts in the sidebar' })).toBeDisabled()
    expect(screen.getByRole('switch', { name: 'All accounts in the sidebar' })).not.toBeChecked()
  })

  it('starts in the theme kept', async () => {
    const server = inbox()
    server.settings = { appearance: { theme: 'light', textSize: 'small' } }
    await start(server)
    await waitFor(() => expect(root()).toMatchObject({ theme: 'light', text: 'small' }))
  })

  it('keeps the text and HTML of mail as long as Settings → Advanced says', async () => {
    const server = await start()
    press(',', { metaKey: true })
    fireEvent.click(screen.getByRole('tab', { name: 'Advanced' }))
    expect(screen.getByRole('radio', { name: '12 months' })).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(screen.getByRole('radio', { name: '2 years' }))
    expect(server.requests('POST settings').at(-1)!.body).toEqual({ keepMail: 730 })
    fireEvent.click(screen.getByRole('radio', { name: 'All' }))
    expect(server.requests('POST settings').at(-1)!.body).toEqual({ keepMail: 0 })
  })

  it('gives Undo as long for a send as set', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const server = await start()
    press(',', { metaKey: true })
    expect(screen.getByRole('radio', { name: '5 seconds' })).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(screen.getByRole('radio', { name: '20 seconds' }))
    expect(server.requests('POST settings').at(-1)!.body).toEqual({ undoSend: 20 })
    press('Escape')
    press('r')
    await waitFor(() => expect(field('Subject')).toHaveValue('Re: Quarterly numbers'))
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await act(() => vi.advanceTimersByTimeAsync(15000))
    expect(server.requests('POST send')).toHaveLength(0)
    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(server.requests('POST send')).toHaveLength(1)
  })
})

describe('news from the server', () => {
  it('shows new mail as it arrives', async () => {
    const server = await start()
    const unread = server.requests('GET unread').length
    server.mail.push(mail({ subject: 'Are you free tomorrow?', from: ben, date: day(20) }))
    emit({ type: 'mail', accountId: 'a1' })
    await waitFor(() => expect(subjects()).toEqual(['Are you free tomorrow?', 'Quarterly numbers', 'Lunch on Friday?', 'Autumn sale']))
    expect(server.requests('GET unread').length).toBe(unread + 1)
  })

  it('opens the message of a notification that was clicked', async () => {
    const server = await start()
    const numbers = server.mail.find((m) => m.messageId === '<numbers@test>')!
    press('j')
    press('j')
    emit({ type: 'open', id: numbers.id })
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Quarterly numbers' })).toBeInTheDocument())
    expect(reading()).toBeInTheDocument()
  })

  it('goes back to the inbox to open a notification clicked elsewhere', async () => {
    const server = await start()
    const numbers = server.mail.find((m) => m.messageId === '<numbers@test>')!
    go('t')
    await waitFor(() => expect(title()).toBe('Sent'))
    emit({ type: 'open', id: numbers.id })
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Quarterly numbers' })).toBeInTheDocument())
  })

  it('shows notices', async () => {
    await start()
    emit({ type: 'notice', text: 'Sent “Plans”' })
    expect(toast()).toHaveTextContent('Sent “Plans”')
  })

  it('looks again at what is scheduled when it changes', async () => {
    const server = await start()
    await waitFor(() => expect(server.requests('GET scheduled')).toHaveLength(1))
    emit({ type: 'scheduled' })
    await waitFor(() => expect(server.requests('GET scheduled')).toHaveLength(2))
  })
})

describe('mailbox settings', () => {
  it('lists every account’s filters under Filters, each under its name', async () => {
    const server = twoAccounts()
    server.filters = { a2: [{ id: 'f1', when: { from: 'shop.com' }, then: { archive: true } }] }
    await start(server)
    runCommand('Filters')
    expect(await screen.findByText('Mail from shop.com → archive')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Filters' })).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['me@example.com', 'me@work.org'])
  })

  it('makes a new filter for all accounts at once', async () => {
    const server = await start(twoAccounts())
    runCommand('New filter')
    expect(paletteItems()).toEqual(['All accounts', 'me@example.com', 'me@work.org'])
    fireEvent.click(palette().getByText('All accounts'))
    expect(await screen.findByRole('heading', { name: 'New filter for all accounts' })).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('From'), { target: { value: 'newsletter@' } })
    fireEvent.click(screen.getByLabelText('Archive it'))
    fireEvent.click(screen.getByRole('button', { name: 'Add to 2 accounts' }))
    await toasted('Filter added to 2 accounts')
    expect(server.requests('POST filters').map((r) => r.body)).toEqual([
      { accountId: 'a1', rule: { when: { from: 'newsletter@' }, then: { archive: true } } },
      { accountId: 'a2', rule: { when: { from: 'newsletter@' }, then: { archive: true } } },
    ])
  })

  it('sets the auto-reply of the one account there is without asking which', async () => {
    const server = await start()
    runCommand('Auto-reply')
    expect(screen.getByRole('heading', { name: /^Auto-reply for / })).toBeInTheDocument()
    fireEvent.click(await screen.findByLabelText('Send an auto-reply'))
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Away.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await toasted('Auto-reply on')
    expect(server.requests('PUT autoreply')).toHaveLength(1)
  })
})

describe('AI', () => {
  const lines = (...parts: object[]) => new Response(parts.map((p) => `${JSON.stringify(p)}\n`).join(''))
  const ready = (server: FakeServer) => {
    server.settings.ai = { on: true, provider: 'anthropic', model: 'claude-opus-5-5', quick: 'claude-haiku-5-5', url: null, style: '', left: [], key: '4f2a', ready: true, resolved: { model: null, quick: null }, usage: { input: 0, output: 0, cost: 0, priced: true, models: [] } }
    return server
  }

  it('does nothing on ⌘J while off, and the palette offers to turn it on', async () => {
    await start()
    press('j', { metaKey: true })
    expect(screen.queryByRole('dialog', { name: 'Ask your mail' })).toBeNull()
    press('k', { metaKey: true })
    expect(await screen.findByText('Turn on AI')).toBeInTheDocument()
    expect(screen.queryByText('Ask your mail')).toBeNull()
  })

  it('tours AI from the palette before it is set up, saying what it would do and offering to set it up', async () => {
    await start()
    press('k', { metaKey: true })
    fireEvent.click(screen.getByText('Tour: AI'))
    const card = () => screen.getByRole('dialog')
    expect(await screen.findByRole('dialog', { name: 'Ask your mail' })).toHaveTextContent('1 of 6')
    expect(card()).toHaveTextContent('In the list, ⌘J asks all your mail a question')
    fireEvent.click(within(card()).getByRole('button', { name: 'Continue' }))
    expect(card()).toHaveTextContent('Click any mail to read it.')
    fireEvent.click(document.querySelector('.list .row')!)
    expect(await screen.findByRole('dialog', { name: 'Sum it up' })).toBeInTheDocument()
    fireEvent.click(within(card()).getByRole('button', { name: 'Set up AI' }))
    expect(await screen.findByRole('switch', { name: /Enable AI features/ })).toBeInTheDocument()
  })

  it('tours AI before it is set up, going on past the summary with Continue', async () => {
    await start()
    press('k', { metaKey: true })
    fireEvent.click(screen.getByText('Tour: AI'))
    const card = () => screen.getByRole('dialog')
    expect(await screen.findByRole('dialog', { name: 'Ask your mail' })).toBeInTheDocument()
    fireEvent.click(within(card()).getByRole('button', { name: 'Continue' }))
    fireEvent.click(within(card()).getByRole('button', { name: 'Continue' }))
    fireEvent.click(within(card()).getByRole('button', { name: 'Continue' }))
    expect(screen.getByRole('dialog', { name: 'Write with AI' })).toBeInTheDocument()
    fireEvent.click(within(card()).getByRole('button', { name: 'Continue' }))
    fireEvent.click(within(card()).getByRole('button', { name: 'Continue' }))
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Settings → AI' })).getByRole('button', { name: 'Set up AI' }))
    expect(await screen.findByRole('switch', { name: /Enable AI features/ })).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'Settings → AI' })).toBeNull()
  })

  it('offers the AI tour in Settings → AI until it is taken once', async () => {
    const server = ready(inbox())
    await start(server)
    press(',', { metaKey: true })
    fireEvent.click(screen.getByRole('tab', { name: 'AI' }))
    fireEvent.click(await screen.findByRole('button', { name: /Take the AI tour/ }))
    expect(await screen.findByRole('dialog', { name: 'Ask your mail' })).toBeInTheDocument()
    await waitFor(() => expect(server.requests('POST settings').at(-1)!.body).toEqual({ toursTaken: ['ai'] }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Skip tour' }))

    press(',', { metaKey: true })
    fireEvent.click(screen.getByRole('tab', { name: 'AI' }))
    expect(await screen.findByRole('switch', { name: /Enable AI features/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Take the AI tour/ })).toBeNull()
  })

  it('tours AI once it is ready, each step that asks for a key going on once pressed', async () => {
    const server = ready(inbox())
    await start(server)
    server.on('POST ai/summary', () => lines({ text: 'Lunch on Friday.' }))
    press('k', { metaKey: true })
    fireEvent.click(screen.getByText('Tour: AI'))
    expect(await screen.findByRole('dialog', { name: 'Ask your mail' })).toHaveTextContent('1 of 7')
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Continue' }))
    expect(screen.getByRole('dialog', { name: 'Click any mail' })).toBeInTheDocument()
    press('o')
    expect(await screen.findByRole('dialog', { name: 'Sum it up' })).toBeInTheDocument()
    press('j', { metaKey: true })
    expect(await screen.findByRole('dialog', { name: 'Ask about it' })).toBeInTheDocument()
  })

  it('asks all the mail from the list, and opens a message the answer names', async () => {
    const server = ready(inbox())
    await start(server)
    const numbers = server.mail.find((m) => m.subject === 'Quarterly numbers')!
    server.on('POST ai/ask', () => lines({ queries: ['quarterly numbers'], sources: [{ summary: numbers, query: 'quarterly' }] }, { text: 'Ben sent them on Monday ' }, { text: '[1].' }))
    press('j', { metaKey: true })
    const sheet = await screen.findByRole('dialog', { name: 'Ask your mail' })
    const field = within(sheet).getByRole('textbox', { name: 'Ask your mail' })
    fireEvent.change(field, { target: { value: 'who sent the numbers?' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(await within(sheet).findByText(/Ben sent them on Monday/)).toBeInTheDocument()
    expect(server.requests('POST ai/ask')[0].body).toEqual({ question: 'who sent the numbers?' })
    expect(within(sheet).getByText('quarterly numbers')).toBeInTheDocument()

    fireEvent.click(within(sheet).getByRole('button', { name: '1' }))
    await waitFor(() => expect(reading()).not.toBeNull())
    expect(screen.queryByRole('dialog', { name: 'Ask your mail' })).toBeNull()
    expect(screen.getByRole('heading', { level: 1, name: 'Quarterly numbers' })).toBeInTheDocument()
    expect(server.requests('GET messages').at(-1)!.params.get('q')).toBe('quarterly')
  })

  it('summarizes the conversation read, then answers questions about it', async () => {
    const server = ready(inbox())
    await start(server)
    server.on('POST ai/summary', ({ body }) =>
      (body as { question: string }).question ? lines({ text: 'At 1pm.' }) : lines({ text: 'Lunch on Friday. ' }, { text: 'Anna asks if you can make it.' }),
    )
    fireEvent.click(rows().find((r) => r.textContent?.includes('Lunch on Friday?'))!)
    await waitFor(() => expect(reading()).not.toBeNull())
    press('j', { metaKey: true })
    const panel = await screen.findByRole('region', { name: 'AI about this conversation' })
    expect(await within(panel).findByText('Lunch on Friday. Anna asks if you can make it.')).toBeInTheDocument()
    const asked = server.requests('POST ai/summary')[0].body as { items: { subject: string }[]; question: string }
    expect(asked.question).toBe('')
    expect(asked.items.length).toBeGreaterThan(0)

    const field = within(panel).getByRole('textbox', { name: 'Ask about this conversation' })
    expect(field).toHaveFocus()
    fireEvent.change(field, { target: { value: 'what time?' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(await within(panel).findByText('At 1pm.')).toBeInTheDocument()
    expect(server.requests('POST ai/summary')[1].body).toMatchObject({ question: 'what time?', before: [{ question: 'Summarize the conversation.', answer: 'Lunch on Friday. Anna asks if you can make it.' }] })

    fireEvent.keyDown(field, { key: 'Escape' })
    expect(screen.queryByRole('region', { name: 'AI about this conversation' })).toBeNull()
    expect(reading()).not.toBeNull()
  })

  it('turns ? and words in search into a search in Dispatch’s words', async () => {
    const server = ready(inbox())
    await start(server)
    server.on('POST ai/query', () => ({ query: 'from:ben numbers' }))
    press('/')
    const field = screen.getByRole('combobox', { name: 'Search' })
    expect(field).toHaveAttribute('placeholder', 'Search, as in Gmail: from:, is:unread… or ? and words')
    fireEvent.change(field, { target: { value: '? the numbers Ben sent' } })
    fireEvent.submit(field.closest('form')!)
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Search' })).toHaveValue('from:ben numbers'))
    expect(server.requests('POST ai/query')[0].body).toEqual({ text: 'the numbers Ben sent' })
    await waitFor(() => expect(server.requests('GET messages').at(-1)!.params.get('q')).toBe('from:ben numbers'))
  })
})
