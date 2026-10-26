// Folders, as the window has them: made, renamed, moved into, sized, emptied and deleted, and their menus.
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { account, day, emit, FOLDERS, mail } from '../../test/fake-backend'
import { anna, ben, shop, inbox, twoAccounts, start, rows, subjects, title, press, go, paletteItems, palette, item, command, typeInPalette, sidebarRow, sidebar, folderItems, dragTo, openFolder, toasted } from '../../test/app'

// Acting on mail: done, deleted, picked, snoozed, mailing lists replied to and muted, unsubscribed from, moved into folders, printed, imported and exported.

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('folders', () => {
  it("moves to one of the account's folders with V, Snoozed left to H", async () => {
    const server = await start()
    press('v')
    expect(screen.getByPlaceholderText('Move to folder…')).toBeInTheDocument()
    expect(paletteItems()).toEqual(['Sent', 'Done', 'Spam', 'Trash', 'Projects'])
    fireEvent.click(palette().getByText('Projects'))
    expect(server.requests('POST move')[0].body.to).toEqual({ path: 'Projects' })
    await toasted('Moved to Projects')
    expect(subjects()).not.toContain('Quarterly numbers')
  })

  it('makes a folder with ⌘K → New folder, among the account’s own, and shows it', async () => {
    const server = await start()
    command('New folder')
    typeInPalette('Name of the new folder in me@example.com…', 'Receipts')
    expect(paletteItems()).toEqual(['New folder Receipts in me@example.com'])
    fireEvent.keyDown(screen.getByPlaceholderText('Name of the new folder in me@example.com…'), { key: 'Enter' })
    await toasted('Made the folder Receipts')
    expect(server.requests('POST folders')[0].body).toEqual({ accountId: 'a1', name: 'Receipts', parent: null })
    expect(sidebarRow('Receipts')).toHaveAttribute('aria-current')
  })

  it('takes no name for a folder that its server would refuse, saying why while it is typed', async () => {
    const gmail = { ...account('g1', 'me@gmail.com', 'Me at Gmail'), kind: 'google' as const }
    const server = twoAccounts(gmail)
    server.folders.g1 = [
      { path: 'INBOX', name: 'Inbox', role: 'inbox' },
      { path: 'Work', name: 'Work', role: null },
      { path: 'Work/Clients', name: 'Clients', role: null, parent: 'Work' },
    ]
    await start(server)
    command('New folder')
    fireEvent.click(palette().getByText('me@gmail.com'))
    const field = screen.getByPlaceholderText('Name of the new folder in me@gmail.com…')
    const typed = (name: string) => {
      fireEvent.change(field, { target: { value: name } })
      return paletteItems()
    }
    expect(typed('Receipts  2026')).toEqual(['Gmail takes no two spaces in a row in a label’s name.'])
    // ↵ takes nothing, and the palette stays for the name to be put right.
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(server.requests('POST folders')).toEqual([])
    expect(typed('x'.repeat(226))).toEqual(['Gmail takes labels of up to 225 characters.'])
    expect(typed('a/b')).toEqual(['A folder’s name can’t have “/” in it.'])
    expect(typed('work')).toEqual(['There is a folder “work” already.'])
    expect(typed('Receipts 2026')).toEqual(['New folder Receipts 2026 in me@gmail.com'])
    fireEvent.keyDown(field, { key: 'Enter' })
    await waitFor(() => expect(server.requests('POST folders')[0].body).toEqual({ accountId: 'g1', name: 'Receipts 2026', parent: null }))
  })

  it('takes the name a folder has already, in another case, when renaming it', async () => {
    const server = await start()
    fireEvent.contextMenu(sidebarRow('Projects'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename…' }))
    const field = screen.getByPlaceholderText('New name for Projects…')
    fireEvent.change(field, { target: { value: 'projects' } })
    expect(paletteItems()).toEqual(['Rename Projects to projects'])
    // Two spaces in a row are another host's to take.
    fireEvent.change(field, { target: { value: 'Old  projects' } })
    expect(paletteItems()).toEqual(['Rename Projects to Old  projects'])
    expect(server.requests('POST folders/rename')).toEqual([])
  })

  it('shows a folder made in another window as soon as the server tells', async () => {
    const server = await start()
    expect(screen.queryByText('Receipts')).toBeNull()
    server.folders.a1 = [...FOLDERS, { path: 'Receipts', name: 'Receipts', role: null }]
    emit({ type: 'folders', accountId: 'a1' })
    await waitFor(() => expect(sidebarRow('Receipts')).toBeInTheDocument())
  })

  it('makes a folder inside another from its menu in the sidebar', async () => {
    const server = await start()
    fireEvent.contextMenu(sidebarRow('Projects'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'New folder inside…' }))
    typeInPalette('Name of the new folder in Projects…', 'Acme')
    fireEvent.keyDown(screen.getByPlaceholderText('Name of the new folder in Projects…'), { key: 'Enter' })
    await toasted('Made the folder Acme')
    expect(server.requests('POST folders')[0].body).toEqual({ accountId: 'a1', name: 'Acme', parent: 'Projects' })
  })

  it('renames a folder from its menu in the sidebar, and the view follows it', async () => {
    const server = inbox()
    server.mail.push(mail({ folder: 'Projects', subject: 'Plan', date: day(9) }))
    await start(server)
    fireEvent.click(sidebarRow('Projects'))
    await waitFor(() => expect(subjects()).toEqual(['Plan']))
    fireEvent.contextMenu(sidebarRow('Projects'))
    expect(screen.getAllByRole('menuitem').map((b) => b.textContent)).toEqual(['New folder inside…', 'Rename…', 'Move to…', 'Color…', 'Delete…', 'Import mail…', 'Export as mbox'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename…' }))
    expect(screen.getByPlaceholderText('New name for Projects…')).toHaveValue('Projects')
    typeInPalette('New name for Projects…', 'Clients')
    fireEvent.keyDown(screen.getByPlaceholderText('New name for Projects…'), { key: 'Enter' })
    await toasted('Renamed Projects to Clients')
    expect(server.requests('POST folders/rename')[0].body).toEqual({ accountId: 'a1', path: 'Projects', name: 'Clients' })
    expect(sidebarRow('Clients')).toHaveAttribute('aria-current')
    await waitFor(() => expect(subjects()).toEqual(['Plan']))
  })

  it('offers a new folder and mail out for the inbox, and only mail out for Sent, mail in only for the folder shown', async () => {
    await start()
    fireEvent.contextMenu(sidebarRow('Sent'))
    expect(screen.getAllByRole('menuitem').map((b) => b.textContent)).toEqual(['Export as mbox'])
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    fireEvent.contextMenu(sidebarRow(/^Inbox/))
    expect(screen.getAllByRole('menuitem').map((b) => b.textContent)).toEqual(['New folder inside…', 'Export as mbox'])
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('moves a folder into another with ⌘K → Move folder, and out of it again', async () => {
    const server = inbox()
    server.folders.a1 = [...FOLDERS, { path: 'Clients', name: 'Clients', role: null }]
    await start(server)
    command('Move folder')
    fireEvent.click(palette().getByText('Projects'))
    expect(paletteItems()).toEqual(['Inbox', 'Clients'])
    fireEvent.click(palette().getByText('Clients'))
    await toasted('Moved Projects into Clients')
    expect(server.requests('POST folders/rename')[0].body).toEqual({ accountId: 'a1', path: 'Projects', parent: 'Clients' })
    command('Move folder')
    fireEvent.click(palette().getByText('Clients/Projects'))
    expect(paletteItems()).toEqual(['Out of Clients', 'Inbox'])
    fireEvent.click(palette().getByText(item('Out of Clients')))
    await toasted('Moved Projects out of Clients')
    expect(server.requests('POST folders/rename')[1].body).toEqual({ accountId: 'a1', path: 'Clients/Projects', parent: null })
  })

  it('asks before deleting a folder, saying how many messages go, and keeps it on Esc', async () => {
    const server = inbox()
    server.mail.push(mail({ folder: 'Projects', subject: 'Plan' }), mail({ folder: 'Projects', subject: 'Budget' }))
    await start(server)
    command('Delete folder')
    fireEvent.click(palette().getByText('Projects'))
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete Projects?' })
    await waitFor(() => expect(within(dialog).getByText('2 messages will be deleted.')).toBeInTheDocument())
    expect(within(dialog).getByRole('button', { name: /Delete Projects/ })).toHaveFocus()
    fireEvent.keyDown(dialog, { key: 'Escape' })
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(server.requests('POST folders/delete')).toHaveLength(0)
    command('Delete folder')
    fireEvent.click(palette().getByText('Projects'))
    fireEvent.click(await screen.findByRole('button', { name: /Delete Projects/ }))
    await toasted('Deleted Projects')
    expect(server.requests('POST folders/delete')[0].body).toEqual({ accountId: 'a1', path: 'Projects' })
    expect(screen.queryByRole('button', { name: 'Projects' })).toBeNull()
  })

  it('offers Clear Trash over Trash, asks first, keeps the mail on Esc and deletes it for good on ↵', async () => {
    const server = inbox()
    server.mail.push(mail({ folder: 'Trash', subject: 'Old plan' }), mail({ folder: 'Trash', subject: 'Older plan' }))
    await start(server)
    expect(document.querySelector('.list-banner')).toBeNull()
    fireEvent.click(sidebarRow('Trash'))
    fireEvent.click(await screen.findByRole('button', { name: 'Clear Trash' }))
    const dialog = () => within(screen.getByRole('alertdialog'))
    await waitFor(() => expect(dialog().getByText('Its 2 messages are deleted for good. This can’t be undone.')).toBeInTheDocument())
    fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' })
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(server.requests('POST folders/empty')).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: 'Clear Trash' }))
    fireEvent.click(await within(await screen.findByRole('alertdialog')).findByRole('button', { name: /Delete for good/ }))
    await toasted('Deleted 2 messages in Trash for good')
    expect(server.requests('POST folders/empty')[0].body).toEqual({ accountId: 'a1', path: 'Trash' })
    await waitFor(() => expect(document.querySelector('.row')).toBeNull())
  })

  it('clears every account’s Trash from All accounts, warning in red first', async () => {
    const server = twoAccounts()
    server.mail.push(mail({ folder: 'Trash', subject: 'Old plan' }), mail({ folder: 'Trash', subject: 'Older plan' }), mail({ accountId: 'a2', folder: 'Trash', subject: 'Old memo' }))
    await start(server)
    fireEvent.click(folderItems('All accounts').find((item) => item.textContent === 'Trash')!)
    await waitFor(() => expect(rows()).toHaveLength(3))
    fireEvent.click(screen.getByRole('button', { name: 'Clear Trash of all accounts' }))
    const dialog = () => within(screen.getByRole('alertdialog'))
    await waitFor(() => expect(dialog().getByText('Everything in each account’s Trash is deleted for good: 2 in me@example.com, 1 in me@work.org.')).toBeInTheDocument())
    expect(dialog().getByText('All 3 messages go at once, from every account, and can’t be brought back.')).toHaveClass('warning')
    // ↵ deletes, as in every dialog; Esc keeps them.
    expect(dialog().getByRole('button', { name: /Delete 3 messages for good/ })).toHaveFocus()
    fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' })
    expect(server.requests('POST folders/empty')).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: 'Clear Trash of all accounts' }))
    fireEvent.click(await within(await screen.findByRole('alertdialog')).findByRole('button', { name: /Delete 3 messages for good/ }))
    await toasted('Deleted 3 messages in Trash for good')
    expect(server.requests('POST folders/empty').map((r) => r.body)).toEqual([
      { accountId: 'a1', path: 'Trash' },
      { accountId: 'a2', path: 'Trash' },
    ])
    await waitFor(() => expect(rows()).toEqual([]))
  })

  it('makes the folder a name typed after V names, and moves the conversation there', async () => {
    const server = await start()
    press('v')
    typeInPalette('Move to folder…', 'Receipts')
    expect(paletteItems()).toEqual(['New folder Receipts'])
    fireEvent.keyDown(screen.getByPlaceholderText('Move to folder…'), { key: 'Enter' })
    await toasted('Moved to the new folder Receipts')
    expect(server.requests('POST folders')[0].body).toEqual({ accountId: 'a1', name: 'Receipts', parent: null })
    expect(server.requests('POST move')[0].body.to).toEqual({ path: 'Receipts' })
    // A name a folder has already is that folder.
    press('v')
    typeInPalette('Move to folder…', 'projects')
    expect(paletteItems()).toEqual(['Projects'])
  })

  it('lists the folders afresh when ⌘K → Move to folder opens them', async () => {
    await start()
    press('k', { metaKey: true })
    fireEvent.change(screen.getByPlaceholderText('Type a command or folder…'), { target: { value: 'move to folder' } })
    fireEvent.keyDown(screen.getByPlaceholderText('Type a command or folder…'), { key: 'Enter' })
    expect(screen.getByPlaceholderText('Move to folder…')).toHaveValue('')
    expect(paletteItems()).toEqual(['Sent', 'Done', 'Spam', 'Trash', 'Projects'])
  })

  it('moves conversations dragged onto a folder of their account, those picked together', async () => {
    const server = await start(twoAccounts())
    const named = (account: string, name: string) => folderItems(account).find((item) => item.querySelector('.name')?.textContent === name)!
    const row = (subject: string) => screen.getByText(subject, { selector: '.subject' }).closest<HTMLElement>('.row')!
    const carrying = () => ({ dataTransfer: { setData: vi.fn(), setDragImage: vi.fn(), effectAllowed: '' } })
    fireEvent.dragStart(row('Home news'), carrying())
    // Not into another account's folder, nor the one it is in.
    dragTo('dragover', named('me@work.org', 'Sent'), 0)
    expect(named('me@work.org', 'Sent')).not.toHaveClass('drop-into')
    dragTo('dragover', named('me@example.com', 'Inbox'), 0)
    expect(named('me@example.com', 'Inbox')).not.toHaveClass('drop-into')
    dragTo('dragover', named('me@example.com', 'Projects'), 0)
    expect(named('me@example.com', 'Projects')).toHaveClass('drop-into')
    dragTo('drop', named('me@example.com', 'Projects'), 0)
    expect(named('me@example.com', 'Projects')).not.toHaveClass('drop-into')
    await toasted('Moved to Projects')
    expect(server.requests('POST move')[0].body.to).toEqual({ path: 'Projects' })
    expect(screen.queryByText('Home news', { selector: '.subject' })).toBeNull()
    // Dragging one of those picked takes them all.
    fireEvent.click(row('Home again'), { metaKey: true })
    fireEvent.click(row('Work news'), { metaKey: true })
    const dragged = carrying()
    fireEvent.dragStart(row('Home again'), dragged)
    expect(dragged.dataTransfer.setDragImage).toHaveBeenCalled()
    // Of two accounts, no one folder takes them.
    dragTo('dragover', named('me@example.com', 'Projects'), 0)
    expect(named('me@example.com', 'Projects')).not.toHaveClass('drop-into')
    fireEvent.dragEnd(row('Home again'))
    expect(server.requests('POST move')).toHaveLength(1)
  })

  it('moves conversations of one account only', async () => {
    const server = await start(twoAccounts())
    press('a', { metaKey: true })
    press('v')
    await toasted('Pick conversations from one account to move them to a folder.')
    expect(server.requests('POST move')).toHaveLength(0)
  })

  it('goes to each folder by its role with G and a key', async () => {
    const server = inbox()
    server.folders.a1 = [...FOLDERS, { path: 'Starred', name: 'Starred', role: 'starred' }, { path: 'All Mail', name: 'All Mail', role: 'all' }]
    await start(server)
    const keys: [string, string, string | null][] = [
      ['s', 'Starred', 'Starred'],
      ['t', 'Sent', 'Sent'],
      ['d', 'Drafts', 'Drafts'],
      ['h', 'Snoozed', 'Snoozed'],
      ['e', 'Done', 'Archive'],
      ['a', 'All mail', 'All Mail'],
      ['!', 'Spam', 'Junk'],
      ['#', 'Trash', 'Trash'],
      ['i', 'Inbox', null],
    ]
    for (const [key, name, path] of keys) {
      go(key)
      await waitFor(() => expect(title()).toBe(name))
      await waitFor(() => expect(server.requests('GET messages').at(-1)!.params.get('folder')).toBe(path))
    }
    expect(server.requests('POST move')).toHaveLength(0)
    expect(server.requests('POST flag')).toHaveLength(0)
  })

  it('shows starred mail with G S on a host with no Starred folder, from every folder but Spam and Trash', async () => {
    const server = inbox()
    server.mail.push(
      mail({ folder: 'Archive', subject: 'Boarding pass', from: anna, starred: true, seen: true, date: day(3) }),
      mail({ folder: 'Trash', subject: 'Old coupon', from: shop, starred: true, seen: true, date: day(2) }),
    )
    server.mail = server.mail.map((m) => (m.subject === 'Autumn sale' ? { ...m, starred: true } : m))
    await start(server)
    go('s')
    await waitFor(() => expect(title()).toBe('Starred'))
    expect(screen.queryByRole('status')).toBeNull()
    await waitFor(() => expect(subjects()).toEqual(['Autumn sale', 'Boarding pass']))
    expect(server.requests('GET messages').at(-1)!.params.get('role')).toBe('starred')
    // ⌘K finds it among the account's folders too.
    go('i')
    await waitFor(() => expect(title()).toBe('Inbox'))
    command('Starred')
    await waitFor(() => expect(title()).toBe('Starred'))
  })

  it('shows every account’s starred mail with G S in All accounts, Gmail’s Starred and the others’ starred mail together', async () => {
    const gmail = { ...account('g1', 'me@gmail.com', 'Me at Gmail'), kind: 'google' as const }
    const server = twoAccounts(gmail)
    server.folders.g1 = [
      { path: 'INBOX', name: 'Inbox', role: 'inbox' },
      { path: '[Gmail]/Starred', name: 'Starred', role: 'starred' },
      { path: '[Gmail]/All Mail', name: 'All Mail', role: 'all' },
    ]
    server.mail.push(
      mail({ accountId: 'g1', folder: '[Gmail]/Starred', subject: 'Gmail star', from: ben, starred: true, seen: true, date: day(9) }),
      mail({ folder: 'Archive', subject: 'Dovecot star', from: anna, starred: true, seen: true, date: day(8) }),
    )
    await start(server)
    // All accounts' inbox, which the list starts with.
    expect(server.requests('GET messages')[0].params.get('account')).toBeNull()
    go('s')
    await waitFor(() => expect(subjects()).toEqual(['Gmail star', 'Dovecot star']))
    expect(title()).toBe('Starred')
    const asked = server.requests('GET messages').at(-1)!.params
    expect([asked.get('role'), asked.get('account')]).toEqual(['starred', null])
  })

  it('shows an empty Snoozed with G H before anything was snoozed', async () => {
    const server = inbox()
    server.folders.a1 = FOLDERS.filter((f) => f.role !== 'snoozed')
    await start(server)
    go('h')
    await waitFor(() => expect(title()).toBe('Snoozed'))
    expect(screen.queryByRole('status')).toBeNull()
    await waitFor(() => expect(document.querySelector('.empty')).toHaveTextContent('Snoozed is empty.'))
    expect(subjects()).toEqual([])
  })

  it('says when there is no such folder', async () => {
    await start()
    go('a')
    await toasted('There is no All mail folder.')
    expect(title()).toBe('Inbox')
  })

  it("goes to every account's folder together from All accounts", async () => {
    const server = await start(twoAccounts())
    go('t')
    await waitFor(() => expect(title()).toBe('Sent'))
    const asked = server.requests('GET messages').at(-1)!.params
    expect([asked.get('role'), asked.get('account'), asked.get('folder')]).toEqual(['sent', null, null])
    expect(folderItems('All accounts').find((item) => item.textContent === 'Sent')).toHaveAttribute('aria-current')
    go('i')
    await waitFor(() => expect(folderItems('All accounts')[0]).toHaveAttribute('aria-current'))
  })

  it("opens on the first account's inbox without All accounts, where Add account heads the sidebar until dismissed", async () => {
    const server = twoAccounts()
    server.settings = { appearance: { allAccounts: false } }
    await start(server)
    await waitFor(() => expect(folderItems('me@example.com')[0]).toHaveAttribute('aria-current'))
    expect(folderItems('All accounts')).toEqual([])
    const line = () => sidebar()!.querySelector<HTMLElement>('.sidebar-list > .sidebar-add')
    expect(line()).toHaveTextContent('Add account')
    fireEvent.click(within(line()!).getByRole('button', { name: 'Hide Add account' }))
    expect(line()).toBeNull()
    expect(server.requests('POST settings').at(-1)!.body).toEqual({ sidebar: { addDismissed: true } })
    go('t')
    await waitFor(() => expect(title()).toBe('Sent'))
    expect(server.requests('GET messages').at(-1)!.params.get('account')).toBe('a1')
    // Tab goes from account to account, with no inbox of them all between.
    go('i')
    await waitFor(() => expect(folderItems('me@example.com')[0]).toHaveAttribute('aria-current'))
    press('Tab')
    await waitFor(() => expect(subjects()).toEqual(['Work news']))
    press('Tab')
    await waitFor(() => expect(folderItems('me@example.com')[0]).toHaveAttribute('aria-current'))
  })

  it('lets the palette pick the account when several have the folder, from People without All accounts', async () => {
    const server = twoAccounts()
    server.settings = { appearance: { allAccounts: false } }
    await start(server)
    fireEvent.click(sidebarRow(/^People/))
    go('t')
    expect(screen.getByPlaceholderText('Type a command or folder…')).toHaveValue('Sent')
    expect(palette().getAllByText('Sent')).toHaveLength(2)
    fireEvent.click(palette().getAllByText('Sent')[1])
    await waitFor(() => expect(title()).toBe('Sent'))
    expect(folderItems('me@work.org').find((item) => item.textContent === 'Sent')).toHaveAttribute('aria-current')
  })

  it("goes only to the shown account's folder", async () => {
    const server = await start(twoAccounts())
    openFolder('me@work.org')
    await waitFor(() => expect(subjects()).toEqual(['Work news']))
    go('t')
    await waitFor(() => expect(title()).toBe('Sent'))
    expect(server.requests('GET messages').at(-1)!.params.get('account')).toBe('a2')
    go('i')
    await waitFor(() => expect(title()).toBe('Inbox'))
    expect(server.requests('GET messages').at(-1)!.params.get('account')).toBe('a2')
  })
})
