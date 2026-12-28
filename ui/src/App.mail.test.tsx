import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { day, emit, FakeServer, FOLDERS, mail, Refusal, account } from '../../test/fake-backend'
import { describe as describeTime } from './times'
import { parse } from './typedTimes'
import { anna, ben, shop, inbox, twoAccounts, start, rows, subjects, selected, picked, toast, title, press, go, reading, focusedAsShown, paletteItems, field, itemsOf, inSentence, header, palette, searchField, paletteLabel, pickCommand, openFolder, runCommand, toasted, typeInPalette, sidebarRow, railItem, sidebar, folderItems, dragTo, chipNames, firstShown, opensAboveItsRow } from '../../test/app'
import { recipientsIn } from '../../test/recipients.ts'
import { listedId } from '../../server/mail/listed.ts'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('triage', () => {
  it('marks done with E and Z undoes it', async () => {
    const server = await start()
    press('e')
    expect(subjects()).toEqual(['Lunch on Friday?', 'Autumn sale'])
    expect(selected()).toBe('Lunch on Friday?')
    const items = server.requests('POST move')[0].body.items
    expect(server.requests('POST move')[0].body).toEqual({ items, conversations: [{ items, ids: ['<numbers@test>'], threadId: null }], to: 'archive' })
    expect(items).toEqual([expect.objectContaining({ accountId: 'a1', folder: 'INBOX', messageId: '<numbers@test>' })])
    await toasted('Marked done')
    expect(within(toast()).getByRole('button', { name: /Undo/ })).toBeInTheDocument()
    await waitFor(() => expect(server.in('Archive')).toHaveLength(1))

    press('z')
    await waitFor(() => expect(subjects()).toEqual(['Quarterly numbers', 'Lunch on Friday?', 'Autumn sale']))
    expect(selected()).toBe('Quarterly numbers')
    expect(server.requests('POST restore')[0].body).toEqual({ moves: server.requests('POST move')[0].result.undo })
    await toasted('Moved back')
  })

  it('moves to the newer conversation once one is done', async () => {
    await start()
    press('j')
    press('e')
    expect(selected()).toBe('Quarterly numbers')
    cleanup()

    const server = inbox()
    server.settings.listOrder = 'oldest'
    await start(server)
    expect(subjects()).toEqual(['Autumn sale', 'Lunch on Friday?', 'Quarterly numbers'])
    press('j')
    press('e')
    expect(selected()).toBe('Quarterly numbers')
  })

  it('shows what the keys do on a right-click', async () => {
    const server = await start()
    fireEvent.contextMenu(rows()[2])
    expect(selected()).toBe('Autumn sale')
    const items = screen.getAllByRole('menuitem')
    expect(items.map((b) => b.firstChild?.textContent)).toEqual(['Open', 'Mark unread', 'Star', 'Done', 'Move to folder…', 'Snooze…', 'Mute', 'Task from this conversation…', 'Unsubscribe', 'Mark as spam', 'Delete'])
    expect(within(screen.getByRole('menuitem', { name: /^Star/ })).getByText('S').tagName).toBe('KBD')
    expect(within(screen.getByRole('menuitem', { name: /^Delete/ })).getByText('#').tagName).toBe('KBD')
    fireEvent.click(screen.getByRole('menuitem', { name: /^Star/ }))
    expect(screen.queryByRole('menu')).toBeNull()
    expect(server.requests('POST flag')[0].body).toEqual({ items: [expect.objectContaining({ messageId: '<sale@test>' })], flag: 'starred', value: true })
  })

  it('opens that menu with .', async () => {
    await start()
    press('j')
    press('.')
    expect(screen.getAllByRole('menuitem')[0].firstChild?.textContent).toBe('Open')
    fireEvent.click(screen.getByRole('menuitem', { name: /^Star/ }))
    expect(selected()).toBe('Lunch on Friday?')
    press('o')
    await waitFor(() => expect(reading()).toBeTruthy())
    press('.')
    expect(screen.getByRole('menuitem', { name: /^Mark unread/ })).toBeInTheDocument()
  })

  it('opens that menu above a row near the window’s bottom', async () => {
    await start()
    press('j')
    await opensAboveItsRow(() => press('.'))
  })

  it('acts on all picked conversations on a right-click', async () => {
    const server = await start()
    press('x')
    press('j', { shiftKey: true })
    expect(picked()).toBe(2)
    fireEvent.contextMenu(rows()[1])
    expect(screen.queryByRole('menuitem', { name: /^Open/ })).toBeNull()
    fireEvent.click(screen.getByRole('menuitem', { name: /^Delete/ }))
    expect(server.requests('POST move')[0].body.items.map((i: { messageId: string }) => i.messageId)).toEqual(expect.arrayContaining(['<numbers@test>', '<lunch-1@test>']))
    await toasted('2 deleted')
    expect(subjects()).toEqual(['Autumn sale'])
    fireEvent.contextMenu(rows()[0])
    expect(picked()).toBe(0)
    fireEvent.click(screen.getByRole('menuitem', { name: /^Delete/ }))
    expect(server.requests('POST move')[1].body.items).toHaveLength(1)
  })

  it('deletes the conversation under the pointer from its row', async () => {
    const server = await start()
    const remove = within(rows()[2]).getByRole('button', { name: 'Delete' })
    expect(remove).toHaveAttribute('title', 'Delete  #')
    fireEvent.click(remove)
    expect(subjects()).toEqual(['Quarterly numbers', 'Lunch on Friday?'])
    expect(selected()).toBe('Quarterly numbers')
    expect(server.requests('POST move')[0].body).toEqual({ items: [expect.objectContaining({ messageId: '<sale@test>' })], conversations: [expect.objectContaining({ ids: ['<sale@test>'] })], to: 'trash' })
    await toasted('Deleted')
    press('z')
    await waitFor(() => expect(subjects()).toEqual(['Quarterly numbers', 'Lunch on Friday?', 'Autumn sale']))
  })

  it('runs the keys Settings → Shortcuts gave', async () => {
    const server = inbox()
    server.settings = { keys: { done: ['Y'] } }
    await start(server)
    press('e')
    expect(server.requests('POST move')).toHaveLength(0)
    expect(header().getByRole('button', { name: 'Done' })).toHaveAttribute('title', 'Done  Y')
    press('y')
    expect(server.requests('POST move')[0].body.to).toBe('archive')
  })

  it('keeps the list under the conversation read', async () => {
    await start()
    const row = rows()[1]
    press('j')
    press('o')
    await waitFor(() => expect(reading()).toBeInTheDocument())
    expect(rows()).toEqual([])
    press('Escape')
    await waitFor(() => expect(reading()).toBeNull())
    expect(rows()[1]).toBe(row)
  })

  it('marks a whole conversation done', async () => {
    const server = await start()
    press('j')
    press('e')
    expect(server.requests('POST move')[0].body.items.map((i: { messageId: string }) => i.messageId)).toEqual(['<lunch-1@test>', '<lunch-3@test>'])
  })

  it('undoes from the toast too', async () => {
    const server = await start()
    press('e')
    await toasted('Marked done')
    fireEvent.click(within(toast()).getByRole('button', { name: /Undo/ }))
    await waitFor(() => expect(server.requests('POST restore')).toHaveLength(1))
  })

  it('says when there is nothing to undo', async () => {
    await start()
    press('z')
    await toasted('Nothing to undo')
  })

  it('deletes with #', async () => {
    const server = await start()
    press('#')
    expect(server.requests('POST move')[0].body.to).toBe('trash')
    await toasted('Deleted')
    press('z')
    await waitFor(() => expect(server.requests('POST restore')).toHaveLength(1))
  })

  it('marks spam with !, and in Spam moves it back to the inbox', async () => {
    const server = inbox()
    server.mail.push(mail({ folder: 'Junk', subject: 'You won', from: shop, date: day(9) }))
    await start(server)
    press('!')
    expect(server.requests('POST move')[0].body.to).toBe('spam')
    await toasted('Marked spam')

    go('!')
    await waitFor(() => expect(title()).toBe('Spam'))
    await waitFor(() => expect(subjects()).toEqual(['Quarterly numbers', 'You won']))
    press('Enter')
    expect(await screen.findByRole('button', { name: 'Not spam' })).toBeInTheDocument()
    press('!')
    expect(server.requests('POST move')[1].body.to).toBe('inbox')
    await toasted('Moved to Inbox')
  })

  it("stars the newest message with S", async () => {
    const server = inbox()
    server.mail = server.mail.map((m) => (m.messageId === '<lunch-1@test>' ? { ...m, starred: true } : m))
    await start(server)
    press('s')
    expect(server.requests('POST flag')[0].body).toEqual({ items: itemsOf(server, 'Quarterly numbers'), flag: 'starred', value: true })
    expect(rows()[0].querySelector('.star')).toBeInTheDocument()
    await toasted('Starred')

    press('j')
    press('s')
    expect(server.requests('POST flag')[1].body).toEqual({ items: [expect.objectContaining({ messageId: '<lunch-1@test>' })], flag: 'starred', value: false })
    await toasted('Unstarred')
    press('z')
    await toasted('Undone')
    expect(server.requests('POST flag')[2].body).toEqual({ items: [expect.objectContaining({ messageId: '<lunch-1@test>' })], flag: 'starred', value: true })
  })

  it('marks read and unread with ⇧U', async () => {
    const server = await start()
    press('u', { shiftKey: true })
    expect(server.requests('POST flag')[0].body).toMatchObject({ flag: 'seen', value: true })
    expect(rows()[0]).not.toHaveClass('unread')
    await toasted('Marked read')
    press('U')
    expect(server.requests('POST flag')[1].body).toMatchObject({ flag: 'seen', value: false })
    expect(rows()[0]).toHaveClass('unread')
    await toasted('Marked unread')
    press('z')
    await toasted('Undone')
    expect(server.requests('POST flag')[2].body).toMatchObject({ flag: 'seen', value: true })
  })

  it('marks only the newest message unread, and leaves the reader', async () => {
    const server = await start()
    press('j')
    press('Enter')
    await screen.findByText('Text of Re: Lunch on Friday?')
    press('u', { shiftKey: true })
    await waitFor(() => expect(reading()).toBeNull())
    expect(server.requests('POST flag').at(-1)!.body).toEqual({ items: [expect.objectContaining({ messageId: '<lunch-3@test>' })], flag: 'seen', value: false })
  })

  it('acts on the open conversation from the reader', async () => {
    const server = await start()
    press('j')
    press('Enter')
    await screen.findByText('Text of Re: Lunch on Friday?')
    fireEvent.click(header().getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(reading()).toBeInTheDocument())
    expect(screen.getByRole('heading', { name: 'Quarterly numbers' })).toBeInTheDocument()
    expect(server.requests('POST move')[0].body.items).toHaveLength(2)
  })

  it('reloads the list when a move fails', async () => {
    const server = await start()
    server.on('POST move', () => {
      throw new Refusal('me@example.com has no archive folder.')
    })
    const before = server.requests('GET messages').length
    press('e')
    await toasted('me@example.com has no archive folder.')
    await waitFor(() => expect(server.requests('GET messages').length).toBe(before + 1))
    await waitFor(() => expect(subjects()).toContain('Quarterly numbers'))
  })
})

describe('not losing mail by accident', () => {
  it('asks before # deletes for good what is in Trash, with no Undo', async () => {
    const server = inbox()
    server.mail.push(mail({ folder: 'Trash', subject: 'Old offer', messageId: '<old@test>', from: shop, seen: true, date: day(3) }))
    await start(server)
    press('k', { metaKey: true })
    await userEvent.type(screen.getByPlaceholderText('Type a command or folder…'), 'trash{Enter}')
    await waitFor(() => expect(subjects()).toEqual(['Old offer']))
    press('#')
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete 1 message for good?' })
    expect(server.requests('POST move')).toHaveLength(0)
    fireEvent.click(within(dialog).getByRole('button', { name: /Delete for good/ }))
    await toasted('Deleted 1 message for good')
    expect(within(toast()).queryByRole('button', { name: /Undo/ })).toBeNull()
    expect(server.requests('POST move')[0].body).toMatchObject({ to: 'trash', forGood: true, items: [{ folder: 'Trash' }] })
  })

  it('asks before # deletes for good what is in a Trash another user shares', async () => {
    const server = inbox()
    const theirs = { path: 'Shared/team@example.com/Papierkorb', name: 'Papierkorb', role: null, parent: 'Shared/team@example.com', shared: { owner: 'team@example.com', inbox: false, role: 'trash' }, rights: 'lrswite' }
    server.folders.a1 = [{ path: 'INBOX', name: 'INBOX', role: 'inbox' }, { path: 'Trash', name: 'Trash', role: 'trash' }, theirs]
    server.mail.push(mail({ folder: theirs.path, subject: 'Old offer', messageId: '<old@test>', from: shop, seen: true, date: day(3) }))
    await start(server)
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Accounts' })).getByRole('button', { name: /Papierkorb/ }))
    await waitFor(() => expect(subjects()).toEqual(['Old offer']))
    press('j')
    press('#')
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete 1 message for good?' })
    expect(server.requests('POST move')).toHaveLength(0)
    fireEvent.click(within(dialog).getByRole('button', { name: /Delete for good/ }))
    await toasted('Deleted 1 message for good')
    expect(server.requests('POST move')[0].body).toMatchObject({ to: 'trash', forGood: true })
  })

  it('asks before # deletes for good what is in Spam, with no Undo', async () => {
    const server = inbox()
    server.mail.push(mail({ folder: 'Junk', subject: 'You won', messageId: '<won@test>', from: shop, seen: true, date: day(3) }))
    await start(server)
    press('k', { metaKey: true })
    await userEvent.type(screen.getByPlaceholderText('Type a command or folder…'), 'spam{Enter}')
    await waitFor(() => expect(subjects()).toEqual(['You won']))
    press('#')
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete 1 message for good?' })
    expect(within(dialog).getByText('Mail deleted in Spam goes for good. This can’t be undone.')).toBeInTheDocument()
    expect(server.requests('POST move')).toHaveLength(0)
    fireEvent.click(within(dialog).getByRole('button', { name: /Delete for good/ }))
    await toasted('Deleted 1 message for good')
    expect(within(toast()).queryByRole('button', { name: /Undo/ })).toBeNull()
    expect(server.requests('POST move')[0].body).toMatchObject({ to: 'trash', items: [{ folder: 'Junk' }] })
  })

  it('does an action once for a key held down', async () => {
    const server = await start()
    press('e')
    press('e', { repeat: true })
    press('e', { repeat: true })
    await waitFor(() => expect(server.requests('POST move')).toHaveLength(1))
    expect(subjects()).toEqual(['Lunch on Friday?', 'Autumn sale'])
  })

  it('keeps the selection on its conversation as new mail comes in', async () => {
    const server = await start()
    expect(selected()).toBe('Quarterly numbers')
    server.mail.push(mail({ subject: 'Just in', messageId: '<new@test>', from: anna, date: day(15) }))
    emit({ type: 'mail', accountId: 'a1' })
    await waitFor(() => expect(subjects()[0]).toBe('Just in'))
    expect(selected()).toBe('Quarterly numbers')
    press('e')
    await waitFor(() => expect(server.requests('POST move')).toHaveLength(1))
    expect(server.requests('POST move')[0].body.items.map((i: { messageId: string }) => i.messageId)).toEqual(['<numbers@test>'])
  })

  it('counts a message once when the one being read comes back with a new uid', async () => {
    const server = await start()
    press('Enter')
    await waitFor(() => expect(reading()).toBeTruthy())
    const asked = server.requests('GET messages').length
    server.mail = server.mail.map((m) => (m.messageId === '<numbers@test>' ? { ...m, uid: 900, id: listedId({ ...m, uid: 900 }) } : m))
    emit({ type: 'mail', accountId: 'a1' })
    await waitFor(() => expect(server.requests('GET messages').length).toBeGreaterThan(asked))
    press('Escape')
    await waitFor(() => expect(subjects()).toEqual(['Quarterly numbers', 'Lunch on Friday?', 'Autumn sale']))
    expect(rows()[0].querySelector('.number')).toBeNull()
  })

  it('lets a moment pass before a key acts on a moved selection', async () => {
    let now = Date.now()
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    const server = await start()
    press('j')
    await waitFor(() => expect(selected()).toBe('Lunch on Friday?'))
    server.mail = server.mail.filter((m) => !m.subject.includes('Lunch'))
    emit({ type: 'mail', accountId: 'a1' })
    await waitFor(() => expect(subjects()).toEqual(['Quarterly numbers', 'Autumn sale']))
    expect(selected()).toBe('Autumn sale')
    await act(async () => {})
    press('e')
    expect(server.requests('POST move')).toHaveLength(0)
    now += 700
    press('e')
    await waitFor(() => expect(server.requests('POST move')).toHaveLength(1))
    expect(server.requests('POST move')[0].body.items.map((i: { messageId: string }) => i.messageId)).toEqual(['<sale@test>'])
  })
})

describe('a conversation with messages in Trash', () => {
  const messages = () => [...reading()!.querySelectorAll('.reader-message')].map((m) => m.textContent)
  const line = (name: string) => screen.findByRole('button', { name })

  async function openLunch() {
    const server = inbox()
    server.mail.push(mail({ folder: 'Trash', subject: 'Re: Lunch on Friday?', messageId: '<lunch-0@test>', parents: ['<lunch-1@test>'], from: ben, snippet: 'Thrown away', seen: true, date: day(11) }))
    await start(server)
    press('j')
    press('Enter')
    await waitFor(() => expect(messages()).toHaveLength(3))
    return server
  }

  it('says so, and shows them when asked', async () => {
    await openLunch()
    const show = await line('1 message in Trash · Show')
    expect(messages().join()).not.toContain('Thrown away')
    fireEvent.click(show)
    expect(messages()).toHaveLength(4)
    expect(messages().find((m) => m?.includes('Thrown away'))).toContain('Trash')
    fireEvent.click(await line('1 message in Trash · Hide'))
    expect(messages()).toHaveLength(3)
  })

  it('shows and hides them from ⌘K', async () => {
    await openLunch()
    await line('1 message in Trash · Show')
    pickCommand('Show messages in Trash')
    expect(messages()).toHaveLength(4)
    pickCommand('Hide messages in Trash')
    expect(messages()).toHaveLength(3)
  })

  it('leaves them in Trash when it is marked done', async () => {
    const server = await openLunch()
    fireEvent.click(await line('1 message in Trash · Show'))
    press('e')
    await waitFor(() => expect(server.requests('POST move')).toHaveLength(1))
    expect(JSON.stringify(server.requests('POST move')[0].body.items)).not.toContain('lunch-0')
    expect(server.in('Trash')).toHaveLength(1)
  })

  it('says nothing when none are', async () => {
    const server = await start()
    press('Enter')
    await waitFor(() => expect(server.requests('POST conversation/trashed').at(-1)?.result).toEqual([]))
    expect(screen.queryByRole('button', { name: /in Trash ·/ })).toBeNull()
  })
})

describe('picking several', () => {
  it('picks with X, extends with ⇧J and ⇧K, and clears with Escape', async () => {
    await start()
    press('x')
    expect(picked()).toBe(1)
    expect(rows()[0]).toHaveAttribute('data-checked')
    press('j', { shiftKey: true })
    expect(picked()).toBe(2)
    expect(selected()).toBe('Lunch on Friday?')
    press('J')
    expect(picked()).toBe(3)
    press('Escape')
    expect(picked()).toBe(0)
    press('k', { shiftKey: true })
    expect(picked()).toBe(2)
    expect(selected()).toBe('Lunch on Friday?')
  })

  it('picks all with ⌘A and acts on all of them from the bar', async () => {
    const server = await start()
    press('a', { metaKey: true })
    expect(picked()).toBe(3)
    fireEvent.click(header().getByRole('button', { name: 'Done' }))
    expect(server.requests('POST move')[0].body.items).toHaveLength(4)
    await toasted('3 marked done')
    expect(screen.getByText('All done. Inbox is empty.')).toBeInTheDocument()
    expect(document.querySelector('.empty-art')).toHaveClass('emptied')
  })

  function longInbox() {
    const server = inbox()
    server.pageSize = 20
    for (let i = 1; i <= 45; i++) server.mail.push(mail({ subject: `Notice ${i}`, date: new Date(Date.UTC(2026, 9, 1, i)).toISOString() }))
    return server
  }

  it('picks every conversation of the folder with ⌘A, not only the pages loaded', async () => {
    const server = await start(longInbox())
    const unread = server.in('INBOX').filter((m) => !m.seen).length
    press('a', { metaKey: true })
    await waitFor(() => expect(picked()).toBe(48))
    expect(rows().length).toBeLessThan(48)
    press('U', { shiftKey: true })
    const dialog = await screen.findByRole('alertdialog', { name: 'Mark 48 conversations read?' })
    expect(server.requests('POST flag')).toHaveLength(0)
    fireEvent.click(within(dialog).getByRole('button', { name: /^Mark read/ }))
    await waitFor(() => expect(server.requests('POST flag')).toHaveLength(1))
    expect(server.requests('POST flag')[0].body).toMatchObject({ flag: 'seen', value: true })
    expect(server.requests('POST flag')[0].body.items).toHaveLength(unread)
  })

  it('keeps everything picked with ⌘A as further pages load', async () => {
    const server = await start(longInbox())
    press('a', { metaKey: true })
    await waitFor(() => expect(picked()).toBe(48))
    const loaded = rows().length
    const total = server.in('INBOX').length
    for (let i = 0; i < loaded; i++) press('j')
    await waitFor(() => expect(rows().length).toBeGreaterThan(loaded))
    await waitFor(() => expect(picked()).toBe(48))
    press('e')
    const dialog = await screen.findByRole('alertdialog', { name: 'Mark 48 conversations done?' })
    fireEvent.click(within(dialog).getByRole('button', { name: /^Mark done/ }))
    await waitFor(() => expect(server.requests('POST move')).toHaveLength(1))
    expect(server.requests('POST move')[0].body.items).toHaveLength(total)
  })

  it('asks what it would do to everything picked with ⌘A', async () => {
    const server = await start(longInbox())
    press('a', { metaKey: true })
    await waitFor(() => expect(picked()).toBe(48))
    press('#')
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete 48 conversations?' })
    fireEvent.click(within(dialog).getByRole('button', { name: /^Delete/ }))
    await waitFor(() => expect(server.requests('POST move')[0].body.to).toBe('trash'))
  })

  it('asks nothing for conversations picked one by one', async () => {
    const server = await start()
    press('x')
    press('j')
    press('x')
    press('#')
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(server.requests('POST move')).toHaveLength(1)
  })

  it('picks with ⌘A none of a search’s conversations just marked done', async () => {
    const server = await start(longInbox())
    press('/')
    await userEvent.type(searchField()!, 'notice{Enter}')
    await waitFor(() => expect(subjects()[0]).toBe('Notice 45'))
    server.on('POST move', () => new Promise(() => {}))
    press('e')
    await waitFor(() => expect(subjects()[0]).toBe('Notice 44'))
    press('a', { metaKey: true })
    await waitFor(() => expect(server.requests('GET every')).toHaveLength(1))
    await waitFor(() => expect(picked()).toBe(44))
  })

  it('picks all a search finds with the bar’s box', async () => {
    const server = await start(longInbox())
    press('/')
    await userEvent.type(searchField()!, 'notice{Enter}')
    await waitFor(() => expect(subjects()[0]).toBe('Notice 45'))
    fireEvent.click(header().getByRole('checkbox', { name: 'Select all' }))
    await waitFor(() => expect(picked()).toBe(45))
    expect(server.requests('GET every')[0].params.get('q')).toBe('notice')
    press('x')
    const left = rows().length - 1
    expect(picked()).toBe(left)
    fireEvent.click(header().getByRole('button', { name: 'Done' }))
    expect(server.requests('POST move')[0].body.items).toHaveLength(left)
  })

  it('acts on what is picked with keys too', async () => {
    const server = await start()
    press('x')
    press('j')
    press('j')
    press('x')
    press('#')
    expect(server.requests('POST move')[0].body.items.map((i: { messageId: string }) => i.messageId)).toEqual(['<numbers@test>', '<sale@test>'])
    await toasted('2 deleted')
    expect(subjects()).toEqual(['Lunch on Friday?'])
  })

  it('picks with a click on the box, and a range with ⇧-click', async () => {
    await start()
    fireEvent.click(rows()[0].querySelector('.pick')!)
    fireEvent.click(rows()[2].querySelector('.pick')!, { shiftKey: true })
    expect(picked()).toBe(3)
  })
})

describe('snoozing', () => {
  it('snoozes until a time typed in the picker', async () => {
    const server = await start()
    press('j')
    press('h')
    const input = screen.getByPlaceholderText(/^Snooze until…/)
    await userEvent.type(input, 'tomorrow 9am{Enter}')
    const at = parse('tomorrow 9am')!
    expect(server.requests('POST snooze')[0].body).toEqual({
      threads: [{ items: expect.any(Array), ids: ['<lunch-1@test>', '<lunch-3@test>', '<lunch-2@test>'], threadId: null }],
      at: at.toISOString(),
    })
    expect(server.requests('POST snooze')[0].body.threads[0].items.map((i: { messageId: string }) => i.messageId)).toEqual(['<lunch-1@test>', '<lunch-3@test>'])
    await toasted(`Snoozed until ${inSentence(at)}`)
    expect(subjects()).toEqual(['Quarterly numbers', 'Autumn sale'])
    await waitFor(() => expect(server.in('Snoozed')).toHaveLength(2))
    press('z')
    await waitFor(() => expect(subjects()).toContain('Lunch on Friday?'))
  })

  it('picks one of the usual times', async () => {
    const server = await start()
    press('h')
    fireEvent.click(screen.getByText('Next week'))
    await waitFor(() => expect(server.requests('POST snooze')).toHaveLength(1))
    expect(new Date(server.requests('POST snooze')[0].body.at).getDay()).toBe(1)
  })

  it('shows in Snoozed when each conversation comes back, and H there only changes the time', async () => {
    const server = inbox()
    const later = mail({ folder: 'Snoozed', subject: 'Call me back', from: ben, seen: true, date: day(5) })
    server.mail.push(later)
    const at = new Date(Date.now() + 3 * 24 * 3600_000)
    server.scheduled.snoozed = [{ id: 'z1', at: at.toISOString(), accountId: 'a1', folder: 'Snoozed', messages: [{ uid: later.uid, messageId: later.messageId }] }]
    await start(server)
    go('h')
    await waitFor(() => expect(subjects()).toEqual(['Call me back']))
    expect(document.querySelector('.list-row .wakes')).toHaveTextContent(describeTime(at))

    press('h')
    await userEvent.type(screen.getByPlaceholderText(/^Snooze until…/), 'tomorrow 9am{Enter}')
    await waitFor(() => expect(server.requests('POST snooze')).toHaveLength(1))
    await toasted(`Snoozed until ${inSentence(parse('tomorrow 9am')!)}`)
    expect(subjects()).toEqual(['Call me back'])
    expect(server.requests('POST move')).toHaveLength(0)
  })

  it('puts back the time H changed in Snoozed with Z', async () => {
    const server = inbox()
    const later = mail({ folder: 'Snoozed', subject: 'Call me back', from: ben, seen: true, date: day(5) })
    server.mail.push(later)
    const at = new Date(Date.now() + 3 * 24 * 3600_000)
    server.scheduled.snoozed = [{ id: 'z1', at: at.toISOString(), accountId: 'a1', folder: 'Snoozed', messages: [{ uid: later.uid, messageId: later.messageId }] }]
    await start(server)
    go('h')
    await waitFor(() => expect(subjects()).toEqual(['Call me back']))
    press('h')
    await userEvent.type(screen.getByPlaceholderText(/^Snooze until…/), 'tomorrow 9am{Enter}')
    await toasted(`Snoozed until ${inSentence(parse('tomorrow 9am')!)}`)
    press('z')
    await waitFor(() => expect(server.requests('POST snooze')).toHaveLength(2))
    expect(server.requests('POST snooze')[1].body).toEqual({ threads: [expect.objectContaining({ items: [expect.objectContaining({ uid: later.uid })] })], at: at.toISOString() })
    await toasted('Undone')
  })

  it('unsnoozes from the palette', async () => {
    const server = inbox()
    server.mail.push(mail({ folder: 'Snoozed', subject: 'Call me back', from: ben, seen: true, date: day(5) }))
    await start(server)
    go('h')
    await waitFor(() => expect(subjects()).toEqual(['Call me back']))
    press('k', { metaKey: true })
    fireEvent.click(screen.getByText('Unsnooze'))
    expect(server.requests('POST move')[0].body.to).toBe('inbox')
    await toasted('Moved to Inbox')
  })
})

describe('mailing lists', () => {
  const talk = { id: 'talk.shop.example', name: 'Shop Talk', post: 'talk@shop.example' }

  async function readSale(server: FakeServer, list: Partial<typeof talk> | null = talk) {
    if (list) server.bodies.set('<sale@test>', { list: list as typeof talk })
    await start(server)
    press('j')
    press('j')
    press('Enter')
    await screen.findByText('Text of Autumn sale')
  }

  it('replies to the list with ⇧L, at the address it takes mail at', async () => {
    await readSale(inbox())
    press('L', { shiftKey: true })
    await waitFor(() => expect(recipientsIn('To')).toBe('Shop Talk <talk@shop.example>'))
    expect(field('Subject')?.value).toBe('Re: Autumn sale')
  })

  it('says so where there is no list to reply to', async () => {
    await readSale(inbox(), null)
    press('L', { shiftKey: true })
    await toasted('This conversation didn’t come through a mailing list or a group.')
    cleanup()
    await readSale(inbox(), { id: talk.id, name: talk.name })
    press('L', { shiftKey: true })
    await toasted('Shop Talk doesn’t accept replies.')
    expect(field('To')).toBeUndefined()
  })

  it('mutes the list from ⌘K', async () => {
    const server = inbox()
    await readSale(server)
    pickCommand('Mute the list Shop Talk')
    await toasted('Muted Shop Talk and marked its mail done')
    expect(server.requests('POST mute-list')[0].body.list).toEqual({ accountId: 'a1', id: 'talk.shop.example', name: 'Shop Talk' })
    expect(subjects()).not.toContain('Autumn sale')

    press('z')
    await toasted('Moved back')
    expect(server.requests('POST unmute-list')[0].body).toEqual({ list: { accountId: 'a1', id: 'talk.shop.example', name: 'Shop Talk' } })
    expect(server.muted).toEqual([])
  })
})

describe('unsubscribing', () => {
  async function markSpam(unsubscribe: 'offered' | 'one-click', answer = () => ({ how: 'one-click' })) {
    const server = inbox()
    server.bodies.set('<sale@test>', { unsubscribe })
    server.unsubscribe = answer
    await start(server)
    press('j')
    press('j')
    press('Enter')
    await screen.findByText('Text of Autumn sale')
    const sale = itemsOf(server, 'Autumn sale')[0]
    press('!')
    await waitFor(() => expect(server.requests('POST move')[0]?.body.to).toBe('spam'))
    return { server, sale }
  }

  it('unsubscribes too when marking a confirmed sender spam', async () => {
    const { server, sale } = await markSpam('one-click')
    await toasted('Marked spam and unsubscribed')
    expect(server.requests('POST unsubscribe').map((c) => c.body)).toEqual([sale])
  })

  it('says when it marked spam but couldn’t unsubscribe', async () => {
    await markSpam('one-click', () => {
      throw new Refusal('The sender refused the unsubscribe (500).')
    })
    await toasted('Marked spam, but couldn’t unsubscribe')
  })

  it('only marks spam where the sender isn’t confirmed', async () => {
    const { server } = await markSpam('offered')
    await toasted('Marked spam')
    expect(server.requests('POST unsubscribe')).toHaveLength(0)
  })

  it('unsubscribes with ⌘U and marks it done', async () => {
    const server = await start()
    press('j')
    press('j')
    press('u', { metaKey: true })
    expect(screen.getByRole('status')).toHaveTextContent('Unsubscribing…')
    expect(server.requests('POST unsubscribe')[0].body).toEqual(itemsOf(server, 'Autumn sale')[0])
    await toasted('Unsubscribed from Shop News, marked done')
    expect(server.requests('POST move')[0].body.to).toBe('archive')
    expect(subjects()).not.toContain('Autumn sale')
  })

  it('keeps the selection where it went while unsubscribing', async () => {
    const server = await start()
    let answer = () => {}
    server.on('POST unsubscribe', () => new Promise((resolve) => (answer = () => resolve({ how: 'one-click' }))))
    press('u', { metaKey: true })
    press('j')
    press('j')
    expect(selected()).toBe('Autumn sale')
    answer()
    await toasted('Unsubscribed from Ben Okafor, marked done')
    expect(subjects()).not.toContain('Quarterly numbers')
    expect(selected()).toBe('Autumn sale')
  })

  it('says when it unsubscribed by mail', async () => {
    const server = inbox()
    server.unsubscribe = () => ({ how: 'mail' })
    await start(server)
    press('u', { metaKey: true })
    await toasted('Unsubscribed from Ben Okafor by mail, marked done')
  })

  it('opens the page of a sender who offers only that', async () => {
    const server = inbox()
    server.unsubscribe = () => ({ how: 'page', url: 'https://shop.example/unsubscribe' })
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    await start(server)
    press('u', { metaKey: true })
    await toasted('Opened Ben Okafor’s unsubscribe page, marked done')
    expect(open).toHaveBeenCalledWith('https://shop.example/unsubscribe', '_blank', 'noopener,noreferrer')
  })

  it('keeps a conversation whose sender offers no way to unsubscribe', async () => {
    const server = inbox()
    server.unsubscribe = () => ({ how: 'none' })
    await start(server)
    press('u', { metaKey: true })
    await toasted('Ben Okafor offers no way to unsubscribe')
    expect(server.requests('POST move')).toHaveLength(0)
  })

  it('says why it could not unsubscribe', async () => {
    const server = inbox()
    server.unsubscribe = () => {
      throw new Refusal('The sender refused the unsubscribe (500).')
    }
    await start(server)
    press('u', { metaKey: true })
    await toasted('Couldn’t unsubscribe: The sender refused the unsubscribe (500).')
  })

  it('unsubscribes through the newest message that offers a way', async () => {
    const server = inbox()
    server.bodies.set('<lunch-1@test>', { unsubscribe: 'offered' })
    await start(server)
    press('j')
    press('o')
    const folded = await waitFor(() => {
      const [first] = [...document.querySelectorAll<HTMLElement>('button.reader-message.folded')]
      expect(first).toBeTruthy()
      return first
    })
    fireEvent.click(folded)
    await waitFor(() => expect(document.querySelector('.unsubscribe')).toBeTruthy())
    press('u', { metaKey: true })
    await waitFor(() => expect(server.requests('POST unsubscribe')).toHaveLength(1))
    expect(server.requests('POST unsubscribe').map((c) => c.body.messageId)).toEqual(['<lunch-1@test>'])
  })

  it('unsubscribes from several at once, and says how many could not be', async () => {
    const server = inbox()
    server.unsubscribe = (item) => ({ how: item.messageId === '<numbers@test>' ? 'none' : 'one-click' })
    await start(server)
    press('a', { metaKey: true })
    press('u', { metaKey: true })
    await toasted('Unsubscribed from 2 and marked them done; 1 could not be unsubscribed from')
    expect(server.requests('POST unsubscribe')).toHaveLength(3)
    expect(server.requests('POST unsubscribe').map((c) => c.body.messageId)).toEqual(['<numbers@test>', '<lunch-3@test>', '<sale@test>'])
    expect(subjects()).toEqual(['Quarterly numbers'])
  })
})

describe('printing', () => {
  async function reading(desktop: { print?: boolean; pdf?: boolean }, settings: object = {}) {
    const server = inbox()
    server.settings = settings
    server.desktop = { quickLook: false, mailApp: null, ...desktop }
    server.bodies.set('<numbers@test>', { text: 'The numbers are in.', attachments: [{ index: 0, filename: 'q3.pdf', contentType: 'application/pdf', size: 900 }] })
    await start(server)
    await waitFor(() => expect(server.requests('GET desktop')[0]?.result).toBeDefined())
    press('Enter')
    await screen.findByText('The numbers are in.')
    return server
  }

  it('prints the conversation being read with ⌘P', async () => {
    const server = await reading({ print: true, pdf: true })
    press('p', { metaKey: true })
    await waitFor(() => expect(server.requests('POST print')).toHaveLength(1))
    const { html, allowed, title } = server.requests('POST print')[0].body as { html: string; allowed: string[]; title: string }
    expect(title).toBe('Quarterly numbers')
    expect(allowed).toEqual([])
    expect(html).toContain('<h1>Quarterly numbers</h1>')
    expect(html).toContain('The numbers are in.')
    expect(html).toContain('q3.pdf')
  })

  it('saves it as a PDF named after its subject, from the palette', async () => {
    const server = await reading({ print: true, pdf: true })
    const clicked: { download: string; href: string }[] = []
    vi.stubGlobal('URL', class extends URL {
      static createObjectURL = () => 'blob:pdf'
      static revokeObjectURL = () => {}
    })
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push({ download: this.download, href: this.href })
    })
    press('k', { metaKey: true })
    fireEvent.click(palette().getByText('Save as PDF…'))
    await waitFor(() => expect(clicked).toEqual([{ download: 'Quarterly numbers.pdf', href: 'blob:pdf' }]))
    expect((server.requests('POST pdf')[0].body as { html: string }).html).toContain('The numbers are in.')
  })

  it('shows the key Save as PDF is given in the palette', async () => {
    await reading({ print: true, pdf: true }, { keys: { 'save-pdf': ['⌥P'] } })
    press('k', { metaKey: true })
    expect(palette().getByText('Save as PDF…').closest('.palette-item')!.querySelector('kbd')).toHaveTextContent('⌥P')
  })

  it('shows the keys of Show original and Refresh in the palette', async () => {
    await reading({})
    press('k', { metaKey: true })
    const keyOf = (name: string) => palette().getByText(name).closest('.palette-item')!.querySelector('kbd')
    expect(keyOf('Show original')).toHaveTextContent('⌥⌘U')
    expect(keyOf('Refresh')).toHaveTextContent('⌘R')
  })

  it('offers Reply, Reply all and Forward in the palette', async () => {
    await reading({})
    press('k', { metaKey: true })
    const keyOf = (name: string) => palette().getByText(name).closest('.palette-item')!.querySelector('kbd')
    expect(keyOf('Reply')).toHaveTextContent('R')
    expect(keyOf('Reply all')).toHaveTextContent('A')
    expect(keyOf('Forward')).toHaveTextContent('F')
    fireEvent.click(palette().getByText('Reply'))
    await waitFor(() => expect(document.querySelector('.composer')).not.toBeNull())
  })

  it('offers neither in a browser', async () => {
    const server = await reading({})
    press('p', { metaKey: true })
    press('k', { metaKey: true })
    expect(palette().queryByText('Print…')).toBeNull()
    expect(palette().queryByText('Save as PDF…')).toBeNull()
    expect(server.requests('POST print')).toHaveLength(0)
  })
})

describe('import and export', () => {
  const downloads = () => {
    const clicked: string[] = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(decodeURIComponent(this.getAttribute('href')!))
    })
    return clicked
  }

  it('saves the message read as .eml and its conversation as mbox', async () => {
    const server = await start()
    const clicked = downloads()
    press('j')
    press('Enter')
    await waitFor(() => expect(document.querySelectorAll('.conversation .reader-message')).toHaveLength(3))
    server.on('GET eml', () => new Response('Subject: Re: Lunch on Friday?\r\n\r\nSee you.\r\n', { headers: { 'content-disposition': `attachment; filename="Re: Lunch.eml"; filename*=UTF-8''Re%20Lunch%20on%20Friday%3F.eml` } }))
    const saved: { download: string; href: string }[] = []
    vi.stubGlobal('URL', class extends URL {
      static createObjectURL = () => 'blob:eml'
      static revokeObjectURL = () => {}
    })
    vi.mocked(HTMLAnchorElement.prototype.click).mockImplementationOnce(function (this: HTMLAnchorElement) {
      saved.push({ download: this.download, href: this.href })
    })
    runCommand('Save this message as .eml')
    const last = server.mail.find((m) => m.messageId === '<lunch-3@test>')!
    await waitFor(() => expect(saved).toEqual([{ download: 'Re Lunch on Friday?.eml', href: 'blob:eml' }]))
    expect(server.requests('GET eml')[0].params.get('uid')).toBe(String(last.uid))
    runCommand('Save conversation as mbox')
    await waitFor(() => expect(clicked).toHaveLength(1))
    const [{ body: chosen }] = server.requests('POST mbox')
    expect(chosen.items.map((i: { folder: string }) => i.folder).sort()).toEqual(['INBOX', 'INBOX', 'Sent'])
    const url = new URL(clicked[0], 'http://localhost')
    expect(url.pathname).toBe('/api/mbox')
    expect([url.searchParams.get('selection'), url.searchParams.get('name')]).toEqual([chosen.selection, 'Lunch on Friday?'])
  })

  it('says why a message could not be saved as .eml, and saves no file', async () => {
    const server = await start()
    const clicked = downloads()
    press('j')
    press('Enter')
    await waitFor(() => expect(document.querySelectorAll('.conversation .reader-message')).toHaveLength(3))
    server.on('GET eml', () => {
      throw new Error('This message is gone; it may have been moved.')
    })
    runCommand('Save this message as .eml')
    expect(await screen.findByText('This message is gone; it may have been moved.')).toBeInTheDocument()
    expect(clicked).toEqual([])
  })

  it('exports the folder shown and imports files into it', async () => {
    const server = twoAccounts()
    server.on('POST import', (call) => ({ imported: call.params.get('folder') === 'Archive' ? 1240 : 0, skipped: 3, failed: 0 }))
    await start(server)
    const clicked = downloads()
    openFolder('me@example.com', 'Done')
    runCommand('Export Done as mbox')
    expect(clicked).toEqual(['/api/mbox?account=a1&folder=Archive&name=Done'])
    runCommand('Import mail into Done')
    const input = screen.getByLabelText('Mail to import') as HTMLInputElement
    const file = new File(['From x Tue Oct 20 07:30:00 2026\n'], 'Inbox.mbox')
    fireEvent.change(input, { target: { files: [file] } })
    await waitFor(() => expect(toast()).toHaveTextContent('1,240 messages imported into Done (3 already there)'))
    const [call] = server.requests('POST import')
    expect([call.params.get('account'), call.params.get('folder'), call.body]).toEqual(['a1', 'Archive', file])
  })

  it('imports mail files dropped on the window', async () => {
    const server = twoAccounts()
    server.on('POST import', () => ({ imported: 1, skipped: 0, failed: 0 }))
    await start(server)
    openFolder('me@example.com', 'Done')
    const app = document.querySelector('.app')!
    const eml = new File(['Subject: Hi\n\nHello'], 'Hello.eml', { type: 'message/rfc822' })
    const dropped = (file: File) => ({ dataTransfer: { types: ['Files'], items: [{ kind: 'file', type: file.type }], files: [file] } })
    fireEvent.dragOver(app, dropped(eml))
    expect(document.querySelector('.files-over')).toHaveTextContent('Drop to import into Done')
    fireEvent.drop(app, dropped(eml))
    await waitFor(() => expect(toast()).toHaveTextContent('1 message imported into Done'))
    expect(server.requests('POST import')[0].body).toBe(eml)
    expect(document.querySelector('.composer')).toBeNull()

    const pdf = new File(['x'], 'plan.pdf', { type: 'application/pdf' })
    fireEvent.dragOver(app, dropped(pdf))
    expect(document.querySelector('.files-over')).toHaveTextContent('Drop to attach to a new message')
    fireEvent.drop(app, dropped(pdf))
    await waitFor(() => expect(chipNames()).toEqual(['plan.pdf']))
    expect(server.requests('POST import')).toHaveLength(1)
  })

  it('names the folder an Outlook archive was imported into', async () => {
    const server = twoAccounts()
    server.on('POST import', () => {
      server.folders.a1 = [...FOLDERS, { path: 'Outlook', name: 'Outlook', role: null }, { path: 'Outlook/Personal', name: 'Personal', role: null, parent: 'Outlook' }]
      return { imported: 71, skipped: 0, failed: 0, folder: 'Outlook', shown: 'Outlook/Personal' }
    })
    await start(server)
    openFolder('me@example.com', 'Done')
    runCommand('Import mail into Done')
    const archive = new File(['!BDN'], 'Outlook.pst')
    fireEvent.change(screen.getByLabelText('Mail to import') as HTMLInputElement, { target: { files: [archive] } })
    await waitFor(() => expect(toast()).toHaveTextContent('71 messages imported into Outlook'))
    expect(server.requests('POST import')[0].params.get('name')).toBe('Outlook.pst')
    await waitFor(() => expect(title()).toBe('Personal'))
  })

  it('gives a conversation dragged out to the Finder as .eml, or as mbox for several', async () => {
    const server = inbox()
    await start(server)
    const dragged = (subject: string) => {
      const data: Record<string, string> = {}
      const row = screen.getByText(subject, { selector: '.subject' }).closest<HTMLElement>('.list-row')!
      fireEvent.dragStart(row, { dataTransfer: { setData: (type: string, value: string) => (data[type] = value), setDragImage: vi.fn(), effectAllowed: '' } })
      const [type, name, ...address] = data.DownloadURL.split(':')
      return { type, name, url: new URL(address.join(':')), handed: server.requests('POST mbox').at(-1)!.body }
    }
    const numbers = server.mail.find((m) => m.subject === 'Quarterly numbers')!
    const one = dragged('Quarterly numbers')
    expect([one.type, one.name, one.url.origin, one.url.pathname]).toEqual(['message/rfc822', 'Quarterly numbers.eml', 'http://localhost:3000', '/api/eml'])
    expect([...one.url.searchParams]).toEqual([['selection', one.handed.selection]])
    expect(one.handed.items).toEqual([{ accountId: 'a1', folder: 'INBOX', uid: numbers.uid }])
    const more = dragged('Lunch on Friday?')
    expect([more.type, more.name, more.url.pathname]).toEqual(['application/mbox', 'Lunch on Friday.mbox', '/api/mbox'])
    expect([more.url.searchParams.get('selection'), more.url.searchParams.get('token'), more.handed.items.length]).toEqual([more.handed.selection, null, 2])
  })

  it('imports into an account’s inbox', async () => {
    const server = twoAccounts()
    server.on('POST import', () => ({ imported: 2, skipped: 0, failed: 0 }))
    await start(server)
    openFolder('me@example.com')
    runCommand('Import mail into Inbox')
    fireEvent.change(screen.getByLabelText('Mail to import') as HTMLInputElement, { target: { files: [new File(['From: a'], 'a.eml')] } })
    await waitFor(() => expect(toast()).toHaveTextContent('2 messages imported into Inbox'))
    expect(server.requests('POST import')[0].params.get('folder')).toBe('INBOX')
  })

  it('offers no import where mail has no one folder', async () => {
    await start(twoAccounts())
    press('k', { metaKey: true })
    fireEvent.change(screen.getByPlaceholderText('Type a command or folder…'), { target: { value: 'Import' } })
    expect(paletteItems().filter((i) => i?.startsWith('Import mail'))).toEqual([])
  })
})

describe('folders', () => {
  it("moves to a folder with V", async () => {
    const server = await start()
    press('v')
    expect(screen.getByPlaceholderText('Move to folder…')).toBeInTheDocument()
    expect(paletteItems()).toEqual(['Sent', 'Done', 'Spam', 'Trash', 'Projects'])
    fireEvent.click(palette().getByText('Projects'))
    expect(server.requests('POST move')[0].body.to).toEqual({ accountId: 'a1', path: 'Projects' })
    await toasted('Moved to Projects')
    expect(subjects()).not.toContain('Quarterly numbers')
  })

  it('offers with V no new folder its server would refuse', async () => {
    const server = inbox()
    server.folders.a1 = [...server.foldersOf('a1'), { path: 'Projects/2026', name: '2026', role: null, parent: 'Projects' }]
    await start(server)
    press('v')
    fireEvent.change(screen.getByPlaceholderText('Move to folder…'), { target: { value: 'Clients/Acme' } })
    expect(paletteItems()).toEqual(['A folder’s name can’t have “/” in it.'])
  })

  it('makes a folder with ⌘K → New folder', async () => {
    const server = await start()
    pickCommand('New folder…')
    typeInPalette('Name of the new folder in me@example.com…', 'Receipts')
    expect(paletteItems()).toEqual(['New folder Receipts in me@example.com'])
    fireEvent.keyDown(screen.getByPlaceholderText('Name of the new folder in me@example.com…'), { key: 'Enter' })
    await toasted('Made the folder Receipts')
    expect(server.requests('POST folders')[0].body).toEqual({ accountId: 'a1', name: 'Receipts', parent: null })
    expect(sidebarRow('Receipts')).toHaveAttribute('aria-current')
  })

  it('takes no name for a folder its server would refuse', async () => {
    const gmail = { ...account('g1', 'me@gmail.com', 'Me at Gmail'), kind: 'google' as const }
    const server = twoAccounts(gmail)
    server.folders.g1 = [
      { path: 'INBOX', name: 'Inbox', role: 'inbox' },
      { path: 'Work', name: 'Work', role: null },
      { path: 'Work/Clients', name: 'Clients', role: null, parent: 'Work' },
    ]
    await start(server)
    pickCommand('New folder…')
    fireEvent.click(palette().getByText('me@gmail.com'))
    const field = screen.getByPlaceholderText('Name of the new folder in me@gmail.com…')
    const typed = (name: string) => {
      fireEvent.change(field, { target: { value: name } })
      return paletteItems()
    }
    expect(typed('Receipts  2026')).toEqual(['A Gmail label can’t have two spaces in a row.'])
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(server.requests('POST folders')).toEqual([])
    expect(typed('x'.repeat(226))).toEqual(['Gmail takes labels of up to 225 characters.'])
    expect(typed('a/b')).toEqual(['A folder’s name can’t have “/” in it.'])
    expect(typed('work')).toEqual(['There is a folder “work” already.'])
    expect(typed('Receipts 2026')).toEqual(['New folder Receipts 2026 in me@gmail.com'])
    fireEvent.keyDown(field, { key: 'Enter' })
    await waitFor(() => expect(server.requests('POST folders')[0].body).toEqual({ accountId: 'g1', name: 'Receipts 2026', parent: null }))
  })

  it('takes the name a folder has already, in another case', async () => {
    const server = await start()
    fireEvent.contextMenu(sidebarRow('Projects'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename…' }))
    const field = screen.getByPlaceholderText('New name for Projects…')
    fireEvent.change(field, { target: { value: 'projects' } })
    expect(paletteItems()).toEqual(['Rename Projects to projects'])
    fireEvent.change(field, { target: { value: 'Old  projects' } })
    expect(paletteItems()).toEqual(['Rename Projects to Old  projects'])
    expect(server.requests('POST folders/rename')).toEqual([])
  })

  it('shows a folder made in another window', async () => {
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

  it('renames a folder from its menu in the sidebar', async () => {
    const server = inbox()
    server.mail.push(mail({ folder: 'Projects', subject: 'Plan', date: day(9) }))
    await start(server)
    fireEvent.click(sidebarRow('Projects'))
    await waitFor(() => expect(subjects()).toEqual(['Plan']))
    fireEvent.contextMenu(sidebarRow('Projects'))
    expect(screen.getAllByRole('menuitem').map((b) => b.textContent)).toEqual(['Mark all read', 'New folder inside…', 'Rename…', 'Move to…', 'Color…', 'Import mail…', 'Export as mbox…', 'Add to favorites', 'Delete…'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename…' }))
    expect(screen.getByPlaceholderText('New name for Projects…')).toHaveValue('Projects')
    typeInPalette('New name for Projects…', 'Clients')
    fireEvent.keyDown(screen.getByPlaceholderText('New name for Projects…'), { key: 'Enter' })
    await toasted('Renamed Projects to Clients')
    expect(server.requests('POST folders/rename')[0].body).toEqual({ accountId: 'a1', path: 'Projects', name: 'Clients' })
    expect(sidebarRow('Clients')).toHaveAttribute('aria-current')
    await waitFor(() => expect(subjects()).toEqual(['Plan']))
  })

  it('offers a new folder and mail in or out by folder', async () => {
    await start()
    fireEvent.contextMenu(sidebarRow('Sent'))
    expect(screen.getAllByRole('menuitem').map((b) => b.textContent)).toEqual(['Mark all read', 'Export as mbox…', 'Add to favorites'])
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    fireEvent.contextMenu(sidebarRow(/^Inbox/))
    expect(screen.getAllByRole('menuitem').map((b) => b.textContent)).toEqual(['Mark all read', 'New folder inside…', 'Export as mbox…', 'Add to favorites'])
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('moves a folder into another with ⌘K → Move folder', async () => {
    const server = inbox()
    server.folders.a1 = [...FOLDERS, { path: 'Clients', name: 'Clients', role: null }]
    await start(server)
    pickCommand('Move folder…')
    fireEvent.click(palette().getByText('Projects'))
    expect(paletteItems()).toEqual(['Inbox', 'Clients'])
    fireEvent.click(palette().getByText('Clients'))
    await toasted('Moved Projects into Clients')
    expect(server.requests('POST folders/rename')[0].body).toEqual({ accountId: 'a1', path: 'Projects', parent: 'Clients' })
    pickCommand('Move folder…')
    fireEvent.click(palette().getByText('Clients/Projects'))
    expect(paletteItems()).toEqual(['Out of Clients', 'Inbox'])
    fireEvent.click(palette().getByText(paletteLabel('Out of Clients')))
    await toasted('Moved Projects out of Clients')
    expect(server.requests('POST folders/rename')[1].body).toEqual({ accountId: 'a1', path: 'Clients/Projects', parent: null })
  })

  it('asks before deleting a folder', async () => {
    const server = inbox()
    server.mail.push(mail({ folder: 'Projects', subject: 'Plan' }), mail({ folder: 'Projects', subject: 'Budget' }))
    await start(server)
    pickCommand('Delete folder…')
    fireEvent.click(palette().getByText('Projects'))
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete Projects?' })
    await waitFor(() => expect(within(dialog).getByText('2 messages will be deleted.')).toBeInTheDocument())
    expect(within(dialog).getByRole('button', { name: /Delete Projects/ })).toHaveFocus()
    fireEvent.keyDown(dialog, { key: 'Escape' })
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(server.requests('POST folders/delete')).toHaveLength(0)
    pickCommand('Delete folder…')
    fireEvent.click(palette().getByText('Projects'))
    fireEvent.click(await screen.findByRole('button', { name: /Delete Projects/ }))
    await toasted('Deleted Projects')
    expect(server.requests('POST folders/delete')[0].body).toEqual({ accountId: 'a1', path: 'Projects' })
    expect(screen.queryByRole('button', { name: 'Projects' })).toBeNull()
  })

  it('offers Clear Trash over Trash', async () => {
    const server = inbox()
    server.mail.push(mail({ folder: 'Trash', subject: 'Old plan' }), mail({ folder: 'Trash', subject: 'Older plan' }))
    await start(server)
    expect(document.querySelector('.list-banner')).toBeNull()
    fireEvent.click(sidebarRow('Trash'))
    fireEvent.click(await screen.findByRole('button', { name: 'Clear Trash…' }))
    const dialog = () => within(screen.getByRole('alertdialog'))
    await waitFor(() => expect(dialog().getByText('Its 2 messages are deleted for good. This can’t be undone.')).toBeInTheDocument())
    fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' })
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(server.requests('POST folders/empty')).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: 'Clear Trash…' }))
    fireEvent.click(await within(await screen.findByRole('alertdialog')).findByRole('button', { name: /Delete for good/ }))
    await toasted('Deleted 2 messages in Trash for good')
    expect(server.requests('POST folders/empty')[0].body).toEqual({ accountId: 'a1', path: 'Trash' })
    await waitFor(() => expect(firstShown('.list-row')).toBeNull())
  })

  it('clears every account’s Trash from All accounts', async () => {
    const server = twoAccounts()
    server.mail.push(mail({ folder: 'Trash', subject: 'Old plan' }), mail({ folder: 'Trash', subject: 'Older plan' }), mail({ accountId: 'a2', folder: 'Trash', subject: 'Old memo' }))
    await start(server)
    fireEvent.click(folderItems('All accounts').find((item) => item.textContent === 'Trash')!)
    await waitFor(() => expect(rows()).toHaveLength(3))
    const focused = focusedAsShown(() => screen.queryByRole('button', { name: /Delete 3 messages for good/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Clear Trash of all accounts…' }))
    expect(await focused).toBe(true)
    const dialog = () => within(screen.getByRole('alertdialog'))
    await waitFor(() => expect(dialog().getByText('Everything in each account’s Trash is deleted for good: 2 in me@example.com, 1 in me@work.org.')).toBeInTheDocument())
    expect(dialog().getByText('All 3 messages go at once, from every account, and can’t be brought back.')).toHaveClass('warning')
    expect(dialog().getByRole('button', { name: /Delete 3 messages for good/ })).toHaveFocus()
    fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' })
    expect(server.requests('POST folders/empty')).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: 'Clear Trash of all accounts…' }))
    fireEvent.click(await within(await screen.findByRole('alertdialog')).findByRole('button', { name: /Delete 3 messages for good/ }))
    await toasted('Deleted 3 messages in Trash for good')
    expect(server.requests('POST folders/empty').map((r) => r.body)).toEqual([
      { accountId: 'a1', path: 'Trash' },
      { accountId: 'a2', path: 'Trash' },
    ])
    await waitFor(() => expect(rows()).toEqual([]))
  })

  it('makes the folder a name typed after V names', async () => {
    const server = await start()
    press('v')
    typeInPalette('Move to folder…', 'Receipts')
    expect(paletteItems()).toEqual(['New folder Receipts'])
    fireEvent.keyDown(screen.getByPlaceholderText('Move to folder…'), { key: 'Enter' })
    await toasted('Moved to the new folder Receipts')
    expect(server.requests('POST folders')[0].body).toEqual({ accountId: 'a1', name: 'Receipts', parent: null })
    expect(server.requests('POST move')[0].body.to).toEqual({ accountId: 'a1', path: 'Receipts' })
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

  it('moves conversations dragged onto a folder', async () => {
    const server = await start(twoAccounts())
    const named = (account: string, name: string) => folderItems(account).find((item) => item.querySelector('.name')?.textContent === name)!
    const row = (subject: string) => screen.getByText(subject, { selector: '.subject' }).closest<HTMLElement>('.list-row')!
    const carrying = () => ({ dataTransfer: { setData: vi.fn(), setDragImage: vi.fn(), effectAllowed: '' } })
    fireEvent.dragStart(row('Home news'), carrying())
    dragTo('dragover', named('me@work.org', 'Trash'), 0)
    expect(named('me@work.org', 'Trash')).not.toHaveClass('drop-into')
    dragTo('dragover', named('me@example.com', 'Inbox'), 0)
    expect(named('me@example.com', 'Inbox')).not.toHaveClass('drop-into')
    dragTo('dragover', named('me@example.com', 'Projects'), 0)
    expect(named('me@example.com', 'Projects')).toHaveClass('drop-into')
    dragTo('drop', named('me@example.com', 'Projects'), 0)
    expect(named('me@example.com', 'Projects')).not.toHaveClass('drop-into')
    await toasted('Moved to Projects')
    expect(server.requests('POST move')[0].body.to).toEqual({ accountId: 'a1', path: 'Projects' })
    expect(screen.queryByText('Home news', { selector: '.subject' })).toBeNull()
    fireEvent.click(row('Home again'), { metaKey: true })
    fireEvent.click(row('Work news'), { metaKey: true })
    const dragged = carrying()
    fireEvent.dragStart(row('Home again'), dragged)
    expect(dragged.dataTransfer.setDragImage).toHaveBeenCalled()
    dragTo('drop', named('me@example.com', 'Projects'), 0)
    await waitFor(() => expect(server.requests('POST move')).toHaveLength(2))
    expect(server.requests('POST move')[1].body.items).toHaveLength(2)
  })

  it('copies conversations dragged with ⌥', async () => {
    const server = await start(twoAccounts())
    const work = () => folderItems('me@work.org').find((item) => item.querySelector('.name')?.textContent === 'Sent')!
    const row = screen.getByText('Home news', { selector: '.subject' }).closest<HTMLElement>('.list-row')!
    fireEvent.dragStart(row, { dataTransfer: { setData: vi.fn(), setDragImage: vi.fn(), effectAllowed: '' } })
    dragTo('dragover', work(), 0, { altKey: true })
    expect(work()).toHaveClass('drop-into')
    dragTo('drop', work(), 0, { altKey: true })
    await toasted('Copied to Sent in me@work.org')
    expect(server.requests('POST copy')[0].body.to).toEqual({ accountId: 'a2', path: 'Sent' })
    expect(server.requests('POST move')).toHaveLength(0)
    expect(subjects()).toContain('Home news')
  })

  it('moves to another account’s folder with V, and back with Z', async () => {
    const server = await start(twoAccounts())
    const first = subjects()[0]!
    press('v')
    const groups = () => [...document.querySelectorAll('.palette-item > .muted.small:last-child')].map((s) => s.textContent)
    expect(new Set(groups())).toEqual(new Set(['me@example.com', 'me@work.org']))
    const own = server.mail.find((m) => m.subject === first)!.accountId
    const other = own === 'a1' ? { id: 'a2', name: 'me@work.org' } : { id: 'a1', name: 'me@example.com' }
    typeInPalette('Move to folder…', 'Sent')
    const row = [...document.querySelectorAll<HTMLElement>('.palette-item')].find((r) => r.textContent?.includes(other.name))!
    fireEvent.click(row)
    await toasted(`Moved to Sent in ${other.name}`)
    expect(server.requests('POST move')[0].body.to).toEqual({ accountId: other.id, path: 'Sent' })
    expect(subjects()).not.toContain(first)
    press('z')
    await toasted('Moved back')
    expect(subjects()).toContain(first)
  })

  it('copies with ⌥↵, leaving the conversation listed', async () => {
    const server = await start(twoAccounts())
    const listed = subjects()
    press('v')
    typeInPalette('Move to folder…', 'Projects')
    expect(document.querySelector('.palette-item[data-selected]')).toHaveTextContent('Copy ⌥↵')
    fireEvent.keyDown(screen.getByPlaceholderText('Move to folder…'), { key: 'Enter', altKey: true })
    await toasted(/^Copied to Projects/)
    expect(server.requests('POST copy')).toHaveLength(1)
    expect(server.requests('POST move')).toHaveLength(0)
    expect(subjects()).toEqual(listed)
  })

  it('moves conversations of several accounts together', async () => {
    const server = await start(twoAccounts())
    press('a', { metaKey: true })
    press('v')
    typeInPalette('Move to folder…', 'Projects')
    fireEvent.keyDown(screen.getByPlaceholderText('Move to folder…'), { key: 'Enter' })
    await toasted('3 moved to Projects in me@work.org')
    await waitFor(() => expect(server.requests('POST move')).toHaveLength(1))
    expect(new Set(server.requests('POST move')[0].body.items.map((i: { accountId: string }) => i.accountId))).toEqual(new Set(['a1', 'a2']))
  })

  it('says what stayed when a move stops partway, keeping Undo', async () => {
    const server = await start(twoAccounts())
    server.on('POST move', ({ body: { items: [{ accountId, folder, uid }] } }) => ({ undo: [{ accountId, from: 'Trash', to: folder, messages: [{ was: uid, uid, messageId: null }] }], left: { messages: 2, error: 'Mailbox is full' } }))
    press('v')
    typeInPalette('Move to folder…', 'Projects')
    fireEvent.keyDown(screen.getByPlaceholderText('Move to folder…'), { key: 'Enter' })
    await toasted('2 messages were left out: Mailbox is full')
    expect(within(toast()).getByRole('button', { name: /Undo/ })).toBeInTheDocument()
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
      ['a', 'All Mail', 'All Mail'],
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

  it('shows starred mail with G S on a host with no Starred folder', async () => {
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
    go('i')
    await waitFor(() => expect(title()).toBe('Inbox'))
    pickCommand('Starred')
    await waitFor(() => expect(title()).toBe('Starred'))
  })

  it('shows every account’s starred mail with G S', async () => {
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
    expect(server.requests('GET messages')[0].params.get('account')).toBeNull()
    go('s')
    await waitFor(() => expect(subjects()).toEqual(['Gmail star', 'Dovecot star']))
    expect(title()).toBe('Starred')
    const asked = server.requests('GET messages').at(-1)!.params
    expect([asked.get('role'), asked.get('account')]).toEqual(['starred', null])
  })

  it('shows Gmail’s Done in All accounts with G E', async () => {
    const gmail = (id: string, email: string) => ({ ...account(id, email), kind: 'google' as const })
    const server = new FakeServer({ accounts: [gmail('g1', 'me@gmail.com'), gmail('g2', 'two@gmail.com')] })
    for (const id of ['g1', 'g2'])
      server.folders[id] = [
        { path: 'INBOX', name: 'Inbox', role: 'inbox' },
        { path: '[Gmail]/All Mail', name: 'All Mail', role: 'all' },
      ]
    server.mail.push(
      mail({ accountId: 'g1', folder: '[Gmail]/All Mail', subject: 'Done at home', from: ben, seen: true, date: day(9) }),
      mail({ accountId: 'g2', folder: '[Gmail]/All Mail', subject: 'Done at work', from: anna, seen: true, date: day(8) }),
    )
    await start(server)
    expect(sidebarRow(/^Done/)).toBeInTheDocument()
    go('e')
    await waitFor(() => expect(subjects()).toEqual(['Done at home', 'Done at work']))
    expect(title()).toBe('Done')
    const asked = server.requests('GET messages').at(-1)!.params
    expect([asked.get('role'), asked.get('account')]).toEqual(['archive', null])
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
    await toasted('There is no All Mail folder.')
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

  it("opens on the first account’s inbox without All accounts", async () => {
    const server = twoAccounts()
    server.settings = { appearance: { allAccounts: false } }
    await start(server)
    await waitFor(() => expect(folderItems('me@example.com')[0]).toHaveAttribute('aria-current'))
    expect(folderItems('All accounts')).toEqual([])
    const foot = sidebar()!.querySelector<HTMLElement>('.sidebar-foot')!
    expect([...foot.querySelectorAll('.item')].map((b) => b.textContent)).toEqual(['Add account…', 'Manage accounts'])
    go('t')
    await waitFor(() => expect(title()).toBe('Sent'))
    expect(server.requests('GET messages').at(-1)!.params.get('account')).toBe('a1')
    go('i')
    await waitFor(() => expect(folderItems('me@example.com')[0]).toHaveAttribute('aria-current'))
    press('Tab')
    await waitFor(() => expect(subjects()).toEqual(['Work news']))
    press('Tab')
    await waitFor(() => expect(folderItems('me@example.com')[0]).toHaveAttribute('aria-current'))
  })

  it('lets the palette pick the account when several have the folder', async () => {
    const server = twoAccounts()
    server.settings = { appearance: { allAccounts: false } }
    await start(server)
    fireEvent.click(railItem(/^People/))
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
