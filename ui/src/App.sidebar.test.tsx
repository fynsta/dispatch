// The sidebar: the accounts and their folders, All accounts, hiding it and its rail.
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { account, day, FOLDERS, mail } from '../../test/fake-backend'
import { me, anna, inbox, twoAccounts, start, rows, subjects, title, press, go, reading, header, searchField, item, sidebar, folderItems, dragTo, openFolder } from '../../test/app'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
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

  it('leaves Tab to move the focus in an open conversation, where it goes through no inboxes', async () => {
    await start(twoAccounts())
    press('j')
    press('Enter')
    await waitFor(() => expect(reading()).toBeInTheDocument())
    // fireEvent's keyDown says whether the default went ahead, as the browser's focus moving would.
    expect(press('Tab')).toBe(true)
    expect(press('Tab', { shiftKey: true })).toBe(true)
    expect(folderItems('All accounts')[0]).toHaveAttribute('aria-current')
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
