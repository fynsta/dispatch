import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { account, day, emit, FakeServer, FOLDERS, mail, Refusal } from '../../test/fake-backend'
import { App } from './App'
import type { RichText } from './Editor'
import { applyAppearance } from './appearance'
import { describe as describeTime, parse } from './times'

const me = account('a1', 'me@example.com', 'Me')
const anna = { name: 'Anna Schmidt', address: 'anna@example.com' }
const ben = { name: 'Ben Okafor', address: 'ben@example.com' }
const shop = { name: 'Shop News', address: 'news@shop.example' }
const self = { name: 'Me', address: 'me@example.com' }

/** One account's inbox: a newer message, a conversation answered from Sent, and an older newsletter. */
function inbox() {
  return new FakeServer({
    accounts: [me],
    mail: [
      mail({ subject: 'Lunch on Friday?', messageId: '<lunch-1@test>', from: anna, seen: true, date: day(11) }),
      mail({ folder: 'Sent', subject: 'Re: Lunch on Friday?', messageId: '<lunch-2@test>', parents: ['<lunch-1@test>'], from: self, to: [anna], seen: true, date: day(12) }),
      mail({ subject: 'Re: Lunch on Friday?', messageId: '<lunch-3@test>', parents: ['<lunch-1@test>', '<lunch-2@test>'], from: anna, date: day(13) }),
      mail({ subject: 'Quarterly numbers', messageId: '<numbers@test>', from: ben, date: day(14) }),
      mail({ subject: 'Autumn sale', messageId: '<sale@test>', from: shop, seen: true, date: day(10) }),
    ],
  })
}

/** The files Ben's quarterly numbers come with, as the reader lists them. */
const files = [
  { index: 0, filename: 'q3.pdf', contentType: 'application/pdf', size: 12 },
  { index: 2, filename: 'notes.txt', contentType: 'text/plain', size: 18 },
]

/** Two accounts with a message each, and one unread more in the first. */
function twoAccounts(second = account('a2', 'me@work.org', 'Me at work')) {
  return new FakeServer({
    accounts: [me, second],
    mail: [
      mail({ subject: 'Home news', from: anna, date: day(10) }),
      mail({ subject: 'Home again', from: anna, date: day(11) }),
      mail({ accountId: 'a2', subject: 'Work news', from: ben, to: [{ address: second.email }], date: day(12) }),
    ],
  })
}

async function start(server = inbox()) {
  server.install()
  render(<App />)
  // Loaded once the first page has been answered and shown, or with no accounts the welcome shows. A request only sent
  // is not enough: keys pressed before its answer is in would act on an empty list.
  await waitFor(() => {
    if (document.querySelector('.welcome-start')) return
    const [first] = server.requests('GET messages')
    expect(first?.result).toBeDefined()
    expect(document.querySelector('.spinner')).toBeNull()
    expect(first.result.messages.length ? document.querySelector('.row') : document.querySelector('.empty')).toBeTruthy()
  })
  return server
}

const rows = () => [...document.querySelectorAll<HTMLElement>('.row')]
const subjects = () => rows().map((r) => r.querySelector('.subject')!.textContent)
const selected = () => document.querySelector('.row[data-selected] .subject')?.textContent
const picked = () => parseInt(document.querySelector('.picked')?.textContent ?? '0')
const toast = () => screen.getByRole('status')
const title = () => document.querySelector('header h1')?.textContent
const press = (key: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(window, { key, ...init })
const go = (key: string) => (press('g'), press(key))
const reading = () => document.querySelector('.reader')
const paletteItems = () => [...document.querySelectorAll('.palette-item > span:first-child')].map((s) => s.textContent)
const field = (name: string) =>
  [...document.querySelectorAll('.composer .field')].find((f) => f.querySelector('span')?.textContent === name)?.querySelector('input, select') as HTMLInputElement | undefined
const body = () => screen.getByPlaceholderText(/Write your message/) as RichText
const chips = () => [...document.querySelectorAll<HTMLElement>('.composer .file')]
const itemsOf = (server: FakeServer, subject: string) =>
  server.mail.filter((m) => m.folder === 'INBOX' && m.subject.endsWith(subject)).map(({ accountId, folder, uid, messageId }) => ({ accountId, folder, uid, messageId }))
/** How a time reads in the middle of a sentence, as the app's toasts say it. */
const inSentence = (at: Date) => describeTime(at).replace(/^T(oday|omorrow)/, 't$1')
const header = () => within(document.querySelector('header') as HTMLElement)
const searchField = () => screen.queryByRole('combobox', { name: 'Search' }) as HTMLInputElement | null
const palette = () => within(document.querySelector('.palette') as HTMLElement)
/** A command in the palette by its label, whose names are drawn apart, in italics. */
const item = (label: string) => (_: string, el: Element | null) => Boolean(el?.matches('.palette-item > span:first-child') && el.textContent === label)
/** Runs a command from ⌘K by its name. */
const command = (name: string) => {
  press('k', { metaKey: true })
  fireEvent.change(screen.getByPlaceholderText('Type a command or folder…'), { target: { value: name } })
  fireEvent.click(palette().getByText(item(name)))
}
const typeInPalette = (placeholder: string, text: string) => fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value: text } })
const sidebarRow = (name: string | RegExp) => within(document.querySelector('.sidebar') as HTMLElement).getByRole('button', { name })
const sheet = () => within(document.querySelector('.sheet') as HTMLElement)
const sidebar = () => document.querySelector<HTMLElement>('nav.sidebar')
/** The folders the sidebar lists under an account, by its name there. */
function folderItems(name: string) {
  const section = [...document.querySelectorAll<HTMLElement>('.sidebar-account')].find((s) => s.querySelector('.account-head .name')?.textContent === name)
  return section ? [...section.querySelectorAll<HTMLElement>('.item')] : []
}
/** Drags over, or drops on, what is in the sidebar, as far down as `clientY`, which jsdom's drag events cannot carry. */
const dragTo = (type: 'dragover' | 'drop', target: HTMLElement, clientY: number) => fireEvent(target, new MouseEvent(type, { bubbles: true, cancelable: true, clientY }))
/** Clicks a folder in the sidebar, under the account named. */
const openFolder = (name: string, folder = 'Inbox') => fireEvent.click(folderItems(name).find((item) => item.querySelector('.name')?.textContent === folder)!)

/** ⌘K, the command's label, Enter: the first command it matches runs. */
function runCommand(label: string) {
  press('k', { metaKey: true })
  const input = screen.getByPlaceholderText('Type a command or folder…')
  fireEvent.change(input, { target: { value: label } })
  fireEvent.keyDown(input, { key: 'Enter' })
}

async function toasted(text: string | RegExp) {
  await waitFor(() => expect(toast()).toHaveTextContent(text))
}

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

describe('triage', () => {
  it('marks done with E, selects the next conversation, and Z undoes it', async () => {
    const server = await start()
    press('e')
    expect(subjects()).toEqual(['Lunch on Friday?', 'Autumn sale'])
    expect(selected()).toBe('Lunch on Friday?')
    const items = server.requests('POST move')[0].body.items
    expect(server.requests('POST move')[0].body).toEqual({ items, to: 'archive' })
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

  it('right-click on a conversation selects it and shows what the keys do, with their keys', async () => {
    const server = await start()
    fireEvent.contextMenu(rows()[2])
    expect(selected()).toBe('Autumn sale')
    const items = screen.getAllByRole('menuitem')
    expect(items.map((b) => b.firstChild?.textContent)).toEqual(['Open', 'Mark unread', 'Star', 'Done', 'Move to folder…', 'Snooze…', 'Mute', 'Task from this conversation', 'Unsubscribe', 'Mark as spam', 'Delete'])
    expect(within(screen.getByRole('menuitem', { name: /^Star/ })).getByText('S').tagName).toBe('KBD')
    expect(within(screen.getByRole('menuitem', { name: /^Delete/ })).getByText('#').tagName).toBe('KBD')
    fireEvent.click(screen.getByRole('menuitem', { name: /^Star/ }))
    expect(screen.queryByRole('menu')).toBeNull()
    expect(server.requests('POST flag')[0].body).toEqual({ items: [expect.objectContaining({ messageId: '<sale@test>' })], flag: 'starred', value: true })
  })

  it('right-click on one of the picked conversations acts on all of them, and on another, on it alone', async () => {
    const server = await start()
    press('x')
    press('j', { shiftKey: true })
    expect(picked()).toBe(2)
    fireEvent.contextMenu(rows()[1])
    expect(screen.queryByRole('menuitem', { name: /^Open/ })).toBeNull()
    fireEvent.click(screen.getByRole('menuitem', { name: /^Delete/ }))
    // Quarterly numbers and Lunch on Friday?, whose conversation has two messages in Inbox.
    expect(server.requests('POST move')[0].body.items.map((i: { messageId: string }) => i.messageId)).toEqual(expect.arrayContaining(['<numbers@test>', '<lunch-1@test>']))
    await toasted('Deleted')
    expect(subjects()).toEqual(['Autumn sale'])
    fireEvent.contextMenu(rows()[0])
    expect(picked()).toBe(0)
    fireEvent.click(screen.getByRole('menuitem', { name: /^Delete/ }))
    expect(server.requests('POST move')[1].body.items).toHaveLength(1)
  })

  it('deletes the conversation under the pointer from its row, leaving the selected one, and Z undoes it', async () => {
    const server = await start()
    const remove = within(rows()[2]).getByRole('button', { name: 'Delete' })
    expect(remove).toHaveAttribute('title', 'Delete  #')
    fireEvent.click(remove)
    expect(subjects()).toEqual(['Quarterly numbers', 'Lunch on Friday?'])
    expect(selected()).toBe('Quarterly numbers')
    expect(server.requests('POST move')[0].body).toEqual({ items: [expect.objectContaining({ messageId: '<sale@test>' })], to: 'trash' })
    await toasted('Deleted')
    press('z')
    await waitFor(() => expect(subjects()).toEqual(['Quarterly numbers', 'Lunch on Friday?', 'Autumn sale']))
  })

  it('runs the keys Settings → Shortcuts gave, and the hints say them', async () => {
    const server = inbox()
    server.settings = { keys: { done: ['Y'] } }
    await start(server)
    press('e')
    expect(server.requests('POST move')).toHaveLength(0)
    expect(header().getByRole('button', { name: 'Done' })).toHaveAttribute('title', 'Done  Y')
    press('y')
    expect(server.requests('POST move')[0].body.to).toBe('archive')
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

  it("stars the newest message with S, unstars every star, and Z sets them back", async () => {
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
    expect(server.requests('POST flag')[2].body).toEqual({ items: [expect.objectContaining({ messageId: '<lunch-1@test>' })], flag: 'starred', value: true })
    await toasted('Undone')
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
    expect(screen.getByRole('heading', { name: 'Autumn sale' })).toBeInTheDocument()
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
  it('asks before # deletes for good what is in Trash already, and offers no Undo', async () => {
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
    expect(server.requests('POST move')[0].body).toMatchObject({ to: 'trash', items: [{ folder: 'Trash' }] })
  })

  it('does an action once for a key held down', async () => {
    const server = await start()
    press('e')
    press('e', { repeat: true })
    press('e', { repeat: true })
    await waitFor(() => expect(server.requests('POST move')).toHaveLength(1))
    expect(subjects()).toEqual(['Lunch on Friday?', 'Autumn sale'])
  })

  it('keeps the selection on its conversation as new mail comes in above it', async () => {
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

  it('lets a moment pass before a key acts on the conversation the selection moved to by itself', async () => {
    // The page's clock held still, so that a busy machine can't let the moment pass by itself.
    let now = Date.now()
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    const server = await start()
    press('j')
    await waitFor(() => expect(selected()).toBe('Lunch on Friday?'))
    // Moved away on another device.
    server.mail = server.mail.filter((m) => !m.subject.includes('Lunch'))
    emit({ type: 'mail', accountId: 'a1' })
    await waitFor(() => expect(subjects()).toEqual(['Quarterly numbers', 'Autumn sale']))
    expect(selected()).toBe('Autumn sale')
    // The row shows selected a render before the effect that marks the moment has run, which a person's key never beats.
    await act(async () => {})
    press('e')
    expect(server.requests('POST move')).toHaveLength(0)
    now += 700
    press('e')
    await waitFor(() => expect(server.requests('POST move')).toHaveLength(1))
    expect(server.requests('POST move')[0].body.items.map((i: { messageId: string }) => i.messageId)).toEqual(['<sale@test>'])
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

  it('says when there is no such folder', async () => {
    await start()
    go('s')
    await toasted('There is no Starred folder.')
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

describe('snoozing', () => {
  it('snoozes until a time typed in the picker, and Z brings it back', async () => {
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
    expect(document.querySelector('.row .wakes')).toHaveTextContent(describeTime(at))

    press('h')
    await userEvent.type(screen.getByPlaceholderText(/^Snooze until…/), 'tomorrow 9am{Enter}')
    await waitFor(() => expect(server.requests('POST snooze')).toHaveLength(1))
    await toasted(`Snoozed until ${inSentence(parse('tomorrow 9am')!)}`)
    expect(subjects()).toEqual(['Call me back'])
    expect(server.requests('POST move')).toHaveLength(0)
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

describe('search and the palette', () => {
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
    fireEvent.click(within(document.querySelector('.search') as HTMLElement).getByTitle(/^Close/))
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
    fireEvent.click(within(document.querySelector('.search') as HTMLElement).getByTitle(/^Close/))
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

  it('says when nothing matches', async () => {
    await start()
    press('/')
    await userEvent.type(searchField()!, 'zebra{Enter}')
    expect(await screen.findByText('Nothing matches.')).toBeInTheDocument()
  })

  it("suggests Gmail's syntax, and Dispatch's own terms", async () => {
    await start()
    press('/')
    expect(searchField()).toHaveAttribute('placeholder', 'Search, as in Gmail: from:, is:unread, is:other…')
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
    expect(screen.getByPlaceholderText('Type a command or folder…')).toBeInTheDocument()
    press('Escape')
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

describe('writing', () => {
  it('composes from the first account with its signature', async () => {
    const server = inbox()
    server.settings = { signatures: { a1: 'Me\nExample Inc.' } }
    await start(server)
    await waitFor(() => expect(server.requests('GET settings')).toHaveLength(1))
    press('c')
    expect(screen.getByText('New message')).toBeInTheDocument()
    expect(body()).toHaveValue('\n\n-- \nMe\nExample Inc.')
  })

  it('composes from the shown account', async () => {
    await start(twoAccounts())
    openFolder('me@work.org')
    await waitFor(() => expect(subjects()).toEqual(['Work news']))
    press('c')
    expect(field('From')).toHaveValue('a2')
  })

  it('ignores the keys while the composer is open', async () => {
    const server = await start()
    press('c')
    press('e')
    press('j')
    press('#')
    expect(server.requests('POST move')).toHaveLength(0)
    expect(selected()).toBe('Quarterly numbers')
  })

  it('replies to the newest message of a conversation with R', async () => {
    const server = await start()
    press('j')
    press('r')
    await waitFor(() => expect(field('Subject')).toHaveValue('Re: Lunch on Friday?'))
    const lunch3 = server.mail.find((m) => m.messageId === '<lunch-3@test>')!
    expect(server.requests('GET message').map((r) => r.params.get('uid'))).toContain(String(lunch3.uid))
    expect(field('To')).toHaveValue('Anna Schmidt <anna@example.com>')
    expect(body().value).toMatch(/wrote:\n> Text of Re: Lunch on Friday\?$/)
  })

  it('replies to all with A, leaving me out', async () => {
    const server = inbox()
    server.bodies.set('<numbers@test>', { to: [self, { name: 'Carla Gomez', address: 'carla@example.com' }], cc: [{ name: 'David Lee', address: 'david@example.com' }] })
    await start(server)
    press('a')
    await waitFor(() => expect(field('Subject')).toHaveValue('Re: Quarterly numbers'))
    expect(field('To')).toHaveValue('Ben Okafor <ben@example.com>')
    expect(field('Cc')).toHaveValue('Carla Gomez <carla@example.com>, David Lee <david@example.com>')
  })

  it('forwards with F', async () => {
    const server = await start()
    press('f')
    await waitFor(() => expect(field('Subject')).toHaveValue('Fwd: Quarterly numbers'))
    expect(field('To')).toHaveValue('')
    expect(body().value).toContain('---------- Forwarded message ----------\nFrom: Ben Okafor <ben@example.com>')
    expect(server.requests('GET attachments')).toHaveLength(0)
  })

  it('forwards the attachments, and saves them to Drafts with the rest', async () => {
    const server = inbox()
    server.bodies.set('<numbers@test>', { attachments: files })
    await start(server)
    press('f')
    await waitFor(() => expect(chips().map((c) => c.textContent?.trim())).toEqual(['q3.pdf', 'notes.txt']))
    const numbers = itemsOf(server, 'Quarterly numbers')[0]
    expect(server.requests('GET attachments')[0].params.toString()).toBe(`account=a1&folder=INBOX&uid=${numbers.uid}`)
    fireEvent.change(field('To')!, { target: { value: 'carla@example.com' } })
    fireEvent.keyDown(body(), { key: 'Escape' })
    await toasted('Saved to Drafts')
    expect(server.requests('POST drafts')[0].body.attachments).toEqual([
      { filename: 'q3.pdf', contentType: 'application/pdf', size: 12, content: btoa('Content of q3.pdf') },
      { filename: 'notes.txt', contentType: 'text/plain', size: 18, content: btoa('Content of notes.txt') },
    ])
  })

  it('forwards without the attachments when they cannot be had, and says so', async () => {
    const server = inbox()
    server.bodies.set('<numbers@test>', { attachments: files })
    server.on('GET attachments', () => {
      throw new Refusal('This message is gone; it may have been moved.')
    })
    await start(server)
    press('f')
    await waitFor(() => expect(field('Subject')).toHaveValue('Fwd: Quarterly numbers'))
    expect(await screen.findByText('The attachments could not be added: This message is gone; it may have been moved.')).toBeInTheDocument()
    expect(chips()).toHaveLength(0)
  })

  // ProseMirror takes every Enter and Esc keydown as handled by its keyCode, which a real keyboard sends and fireEvent does not.
  it('closes a reply begun on an open mail with Escape typed in its text, back to the mail', async () => {
    await start()
    press('o')
    await screen.findByText('Text of Quarterly numbers')
    press('r')
    await waitFor(() => expect(field('Subject')).toHaveValue('Re: Quarterly numbers'))
    expect(body()).toHaveFocus()
    fireEvent.keyDown(document.activeElement!, { key: 'Escape', keyCode: 27 })
    await waitFor(() => expect(screen.queryByPlaceholderText(/Write your message/)).toBeNull())
    expect(reading()).toBeInTheDocument()
  })

  it('sends a reply with ⌘↵ typed in its text', async () => {
    const server = inbox()
    await start(server)
    press('o')
    await screen.findByText('Text of Quarterly numbers')
    press('r')
    await waitFor(() => expect(field('Subject')).toHaveValue('Re: Quarterly numbers'))
    fireEvent.keyDown(document.activeElement!, { key: 'Enter', keyCode: 13, metaKey: true })
    await waitFor(() => expect(screen.queryByPlaceholderText(/Write your message/)).toBeNull())
  })

  it('leaves the attachments out of a reply', async () => {
    const server = inbox()
    server.bodies.set('<numbers@test>', { attachments: files })
    await start(server)
    press('r')
    await waitFor(() => expect(field('Subject')).toHaveValue('Re: Quarterly numbers'))
    expect(chips()).toHaveLength(0)
    expect(server.requests('GET attachments')).toHaveLength(0)
  })

  it('replies to the newest message of the open conversation, found in Sent too', async () => {
    const server = inbox()
    server.mail.push(mail({ folder: 'Sent', subject: 'Re: Lunch on Friday?', messageId: '<lunch-4@test>', parents: ['<lunch-3@test>'], from: self, to: [anna], seen: true, date: day(15) }))
    server.bodies.set('<lunch-4@test>', { text: 'See you at noon.' })
    await start(server)
    press('j')
    press('Enter')
    await waitFor(() => expect(document.querySelectorAll('.conversation .message')).toHaveLength(4))
    press('r')
    await waitFor(() => expect(field('Subject')).toHaveValue('Re: Lunch on Friday?'))
    expect(body().value).toMatch(/wrote:\n> See you at noon\.$/)
    // Answering my own message writes again to whom it went to.
    expect(field('To')).toHaveValue('Anna Schmidt <anna@example.com>')
  })

  it('carries on with a draft from Drafts', async () => {
    const server = inbox()
    const draft = mail({ folder: 'Drafts', subject: 'Packing list', from: self, to: [{ name: 'Carla Gomez', address: 'carla@example.com' }], draft: true, seen: true })
    server.mail.push(draft)
    await start(server)
    go('d')
    await waitFor(() => expect(subjects()).toEqual(['Packing list']))
    expect(rows()[0]).toHaveTextContent('Draft')
    press('Enter')
    await waitFor(() => expect(field('Subject')).toHaveValue('Packing list'))
    expect(server.requests('GET draft')[0].params.toString()).toBe(`account=a1&folder=Drafts&uid=${draft.uid}`)
    expect(field('To')).toHaveValue('Carla Gomez <carla@example.com>')
    expect(reading()).toBeNull()
  })

  it('carries on with a draft found outside Drafts', async () => {
    const server = inbox()
    server.mail.push(mail({ subject: 'Half written', from: self, draft: true, seen: true, date: day(20) }))
    await start(server)
    expect(header().getByRole('button', { name: 'Done' })).toBeDisabled()
    press('Enter')
    await waitFor(() => expect(field('Subject')).toHaveValue('Half written'))
    expect(server.requests('GET draft')[0].params.get('folder')).toBe('INBOX')
  })

  it('marks a conversation with a draft among its messages, as Gmail’s All Mail has it, once', async () => {
    const server = inbox()
    server.mail.push(mail({ subject: 'Re: Lunch on Friday?', parents: ['<lunch-1@test>', '<lunch-2@test>'], from: self, to: [anna], draft: true, seen: true, date: day(12, 12) }))
    await start(server)
    await waitFor(() => expect(lunchRow().querySelector('.sender .draft-tag')).toHaveTextContent('Draft'))
    expect(lunchRow().querySelectorAll('.draft-tag')).toHaveLength(1)
  })

  /** The inbox, with the user's answer to the lunch conversation's message `id`. */
  function answering(id: string) {
    const server = inbox()
    server.mail = server.mail.map((m) => (m.messageId === id ? { ...m, answered: true } : m))
    return server
  }

  it('marks a conversation whose newest message from someone else the user has answered with an arrow', async () => {
    await start(answering('<lunch-3@test>'))
    await waitFor(() => expect(lunchRow().querySelector('.sender .answered')).toHaveAccessibleName('Answered'))
    expect(rows().filter((r) => r.querySelector('.answered'))).toHaveLength(1)
  })

  it('leaves the arrow off once someone has written again since the answer', async () => {
    await start(answering('<lunch-1@test>'))
    await waitFor(() => expect(lunchRow()).toBeDefined())
    expect(lunchRow().querySelector('.answered')).toBeNull()
  })

  /** The inbox, with a reply to the lunch conversation begun in Drafts. */
  function withReply() {
    const server = inbox()
    const reply = mail({ folder: 'Drafts', subject: 'Re: Lunch on Friday?', parents: ['<lunch-1@test>', '<lunch-3@test>'], from: self, to: [anna], draft: true, seen: true, date: day(15) })
    server.mail.push(reply)
    return { server, reply }
  }
  const lunchRow = () => rows().find((r) => r.textContent?.includes('Lunch on Friday?'))!

  it('marks the conversation a draft answers with Draft after who is in it, and deletes the draft from the conversation for good', async () => {
    const { server, reply } = withReply()
    await start(server)
    await waitFor(() => expect(lunchRow().querySelector('.sender .draft-tag')).toHaveTextContent('Draft'))
    expect(rows().filter((r) => r.querySelector('.draft-tag'))).toHaveLength(1)
    await openLunch()
    await userEvent.click(await screen.findByRole('button', { name: 'Delete draft' }))
    expect(server.requests('POST drafts/delete')[0].body).toEqual({ items: [expect.objectContaining({ accountId: 'a1', folder: 'Drafts', uid: reply.uid })] })
    expect(server.requests('POST move')).toHaveLength(0)
    await toasted('Draft deleted')
    await waitFor(() => expect(document.querySelectorAll('.conversation .message.is-draft')).toHaveLength(0))
    press('u')
    await waitFor(() => expect(lunchRow().querySelector('.draft-tag')).toBeNull())
    // Undo saves it to Drafts again, and the mark comes back.
    press('z')
    await toasted('Draft back in Drafts')
    expect(server.requests('POST drafts/undelete')[0].body).toEqual({ undo: expect.any(String) })
    await waitFor(() => expect(lunchRow().querySelector('.draft-tag')).toHaveTextContent('Draft'))
  })

  /** The open conversation's messages, as [folder, state] from their IDs and outlines. */
  const shown = () =>
    [...document.querySelectorAll('.conversation .message')].map((m) => [
      m.getAttribute('data-id')!.split(':')[1],
      m.classList.contains('is-sending') ? 'sending' : m.classList.contains('is-draft') ? 'draft' : 'message',
    ])

  it('shows a draft sent from the conversation as sending while Undo can call it back, then as the message sent', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { server } = withReply()
    await start(server)
    await openLunch()
    fireEvent.click(await screen.findByRole('button', { name: 'Send' }))
    await waitFor(() => expect(document.querySelector('.message.is-sending .draft-tag')).toHaveTextContent('Sending…'))
    expect(document.querySelector('.draft-actions')).toBeNull()
    // Undone, it is a draft again, with its buttons.
    press('z')
    await waitFor(() => expect(document.querySelector('.message.is-sending')).toBeNull())
    press('Escape')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    fireEvent.click(await screen.findByRole('button', { name: 'Send' }))
    await waitFor(() => expect(document.querySelector('.message.is-sending')).not.toBeNull())
    await act(() => vi.advanceTimersByTimeAsync(5000))
    await toasted('Sent')
    await waitFor(() => expect(shown()).toEqual([['INBOX', 'message'], ['Sent', 'message'], ['INBOX', 'message'], ['Sent', 'message']]))
  })

  it('shows a draft sent from the composer as sending, then as the message sent', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { server } = withReply()
    await start(server)
    await openLunch()
    fireEvent.click(await screen.findByRole('button', { name: 'Edit draft' }))
    await waitFor(() => expect(field('Subject')).toHaveValue('Re: Lunch on Friday?'))
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await toasted('Sending…')
    await waitFor(() => expect(shown().at(-1)).toEqual(['Drafts', 'sending']))
    await act(() => vi.advanceTimersByTimeAsync(5000))
    await toasted('Sent')
    await waitFor(() => expect(shown().at(-1)).toEqual(['Sent', 'message']))
    expect(shown().filter(([, state]) => state !== 'message')).toEqual([])
  })

  it('carries on with the reply begun when R answers its conversation, rather than starting another', async () => {
    const { server, reply } = withReply()
    await start(server)
    await openLunch()
    await screen.findByRole('button', { name: 'Delete draft' })
    press('r')
    await waitFor(() => expect(server.requests('GET draft')).toHaveLength(1))
    expect(server.requests('GET draft')[0].params.toString()).toBe(`account=a1&folder=Drafts&uid=${reply.uid}`)
  })

  it('deletes drafts in Drafts for good, not to Trash, and Z saves them there again', async () => {
    const { server } = withReply()
    await start(server)
    go('d')
    await waitFor(() => expect(subjects()).toEqual(['Re: Lunch on Friday?']))
    press('#')
    await toasted('Draft deleted')
    expect(server.requests('POST move')).toHaveLength(0)
    expect(server.mail.filter((m) => m.folder === 'Drafts' || m.folder === 'Trash')).toHaveLength(0)
    press('z')
    await toasted('Draft back in Drafts')
    await waitFor(() => expect(subjects()).toEqual(['Re: Lunch on Friday?']))
  })

  it('marks no draft done, which would lose it from sight', async () => {
    const { server } = withReply()
    await start(server)
    go('d')
    await waitFor(() => expect(subjects()).toEqual(['Re: Lunch on Friday?']))
    // Done shows greyed out over Drafts and on a draft's row, and not at all in its menu.
    expect(header().getByRole('button', { name: 'Done' })).toBeDisabled()
    expect(within(rows()[0]).getByRole('button', { name: /^Done/ })).toBeDisabled()
    fireEvent.contextMenu(rows()[0])
    expect(screen.queryByRole('menuitem', { name: /^Done/ })).toBeNull()
    expect(screen.getByRole('menuitem', { name: /^Delete/ })).toBeInTheDocument()
    press('Escape')
    press('e')
    await toasted('Drafts aren’t marked done: send them or delete them.')
    expect(server.requests('POST move')).toHaveLength(0)
    expect(subjects()).toEqual(['Re: Lunch on Friday?'])
  })

  it.each([
    ['Sent', 't', 'Sent', 'Mail in Sent, All mail, Spam or Trash isn’t marked done.'],
    ['Done', 'e', 'Archive', 'That’s done already.'],
    ['Spam', '!', 'Junk', 'Mail in Sent, All mail, Spam or Trash isn’t marked done.'],
    ['Trash', '#', 'Trash', 'Mail in Sent, All mail, Spam or Trash isn’t marked done.'],
    ['All mail', 'a', 'All Mail', 'Mail in Sent, All mail, Spam or Trash isn’t marked done.'],
  ])('marks nothing in %s done', async (name, key, folder, said) => {
    const server = inbox()
    if (folder === 'All Mail') server.folders.a1 = [...FOLDERS, { path: 'All Mail', name: 'All Mail', role: 'all' }]
    server.mail.push(mail({ folder, subject: 'Old thing', from: shop, seen: true, date: day(9) }))
    await start(server)
    go(key)
    await waitFor(() => expect(title()).toBe(name))
    await waitFor(() => expect(subjects()).toContain('Old thing'))
    // Done shows greyed out there, over the list and on a row, and not at all in its menu.
    expect(header().getByRole('button', { name: 'Done' })).toBeDisabled()
    expect(within(rows()[0]).getByRole('button', { name: /^Done/ })).toBeDisabled()
    fireEvent.contextMenu(rows()[0])
    expect(screen.queryByRole('menuitem', { name: /^Done/ })).toBeNull()
    press('Escape')
    press('e')
    await toasted(said)
    expect(server.requests('POST move')).toHaveLength(0)
  })

  /** Opens the conversation about lunch, the second in the list. */
  async function openLunch() {
    press('j')
    press('Enter')
    await screen.findByText('Text of Re: Lunch on Friday?')
  }

  it('saves the draft as the composer closes and says so', async () => {
    const server = await start()
    press('c')
    await userEvent.type(field('Subject')!, 'Hello')
    fireEvent.keyDown(body(), { key: 'Escape' })
    await toasted('Saved to Drafts')
    expect(server.requests('POST drafts')[0].body).toMatchObject({ accountId: 'a1', subject: 'Hello' })
    expect(screen.queryByText('Hello')).toBeNull()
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
    fireEvent.click(screen.getByRole('checkbox', { name: 'me@work.org' }))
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

describe('sending', () => {
  async function replyAndSend() {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const server = await start()
    press('r')
    await waitFor(() => expect(field('Subject')).toHaveValue('Re: Quarterly numbers'))
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await toasted('Sending…')
    return server
  }

  it('sends five seconds after ⌘↵', async () => {
    const server = await replyAndSend()
    expect(screen.queryByText('Re: Quarterly numbers')).toBeNull()
    expect(within(toast()).getByRole('button', { name: /Undo/ })).toBeInTheDocument()
    expect(server.requests('POST send')).toHaveLength(0)
    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(server.requests('POST send')).toHaveLength(1)
    expect(server.requests('POST send')[0].body).toMatchObject({ accountId: 'a1', to: 'Ben Okafor <ben@example.com>', subject: 'Re: Quarterly numbers', inReplyTo: '<numbers@test>' })
    await toasted('Sent')
  })

  it('marks the conversation answered once the reply has gone', async () => {
    await replyAndSend()
    const numbers = () => rows().find((r) => r.textContent?.includes('Quarterly numbers'))!
    expect(numbers().querySelector('.answered')).toBeNull()
    await act(() => vi.advanceTimersByTimeAsync(5000))
    await toasted('Sent')
    expect(numbers().querySelector('.sender .answered')).toHaveAccessibleName('Answered')
  })

  it('answers from the address the message was sent to, with its signature', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const server = new FakeServer({
      accounts: [me],
      mail: [mail({ subject: 'Order 42', messageId: '<order@test>', from: ben, to: [{ name: 'Help', address: 'help@example.com' }], date: day(14) })],
    })
    server.sendAs = { a1: [{ name: 'Me for Support', email: 'help@example.com', source: 'google' }] }
    server.settings = { signatures: { a1: 'Me', 'a1 help@example.com': 'Support' } }
    await start(server)
    await waitFor(() => expect(server.requests('GET identities')).toHaveLength(1))
    press('r')
    await waitFor(() => expect(field('From')).toHaveValue('a1 help@example.com'))
    expect(body().value).toMatch(/^\n\n-- \nSupport\n/)
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(server.requests('POST send')[0].body).toMatchObject({ accountId: 'a1', from: 'help@example.com', to: 'Ben Okafor <ben@example.com>' })
  })

  it('takes the message back to the composer with Z before it goes', async () => {
    const server = await replyAndSend()
    press('z')
    await waitFor(() => expect(field('Subject')).toHaveValue('Re: Quarterly numbers'))
    await toasted('Sending undone')
    await act(() => vi.advanceTimersByTimeAsync(6000))
    expect(server.requests('POST send')).toHaveLength(0)
  })

  it('opens the composer again with the error when sending fails', async () => {
    const server = await replyAndSend()
    server.on('POST send', () => {
      throw new Refusal('Mailbox full')
    })
    await act(() => vi.advanceTimersByTimeAsync(5000))
    await waitFor(() => expect(screen.getByText('Mailbox full')).toBeInTheDocument())
    expect(field('Subject')).toHaveValue('Re: Quarterly numbers')
  })

  it('keeps a message that failed while another is being written, rather than putting it in its place', async () => {
    const server = await replyAndSend()
    server.on('POST send', () => {
      throw new Refusal('Mailbox full')
    })
    press('c')
    await waitFor(() => expect(field('Subject')).toHaveValue(''))
    fireEvent.change(field('Subject')!, { target: { value: 'Something else' } })
    fireEvent.change(body(), { target: { value: 'Half a thought' } })
    await act(() => vi.advanceTimersByTimeAsync(5000))
    await toasted('“Re: Quarterly numbers” was not sent (Mailbox full), and goes to Drafts.')
    expect(field('Subject')).toHaveValue('Something else')
    expect((body() as RichText).value).toContain('Half a thought')
    expect([...server.kept.values()]).toContainEqual({ draft: expect.objectContaining({ subject: 'Re: Quarterly numbers' }), open: false })
  })

  it('opens a message that failed while another is being written in a window of its own, where there are some', async () => {
    const server = inbox()
    server.desktop.windows = true
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await start(server)
    press('r')
    await waitFor(() => expect(field('Subject')).toHaveValue('Re: Quarterly numbers'))
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await toasted('Sending…')
    server.on('POST send', () => {
      throw new Refusal('Mailbox full')
    })
    press('c')
    await waitFor(() => expect(field('Subject')).toHaveValue(''))
    await act(() => vi.advanceTimersByTimeAsync(5000))
    await waitFor(() => expect(server.requests('POST windows')).toHaveLength(1))
    expect(server.requests('POST windows')[0].body).toMatchObject({ draft: { subject: 'Re: Quarterly numbers' }, error: 'Mailbox full' })
    expect(field('Subject')).toHaveValue('')
  })

  it('sends a forward with the attachments left on it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const server = inbox()
    server.bodies.set('<numbers@test>', { attachments: files })
    await start(server)
    press('f')
    // The forward opens with the attachments still arriving, without a button to take one off until they are in.
    await waitFor(() => expect(chips().filter((c) => !c.classList.contains('arriving'))).toHaveLength(2))
    fireEvent.click(within(chips()[1]).getByRole('button'))
    fireEvent.change(field('To')!, { target: { value: 'carla@example.com' } })
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await toasted('Sending…')
    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(server.requests('POST send')[0].body).toMatchObject({
      to: 'carla@example.com',
      subject: 'Fwd: Quarterly numbers',
      forwarding: '<numbers@test>',
      attachments: [{ filename: 'q3.pdf', contentType: 'application/pdf', size: 12, content: btoa('Content of q3.pdf') }],
    })
    // And the conversation is marked forwarded, not answered.
    await toasted('Sent')
    const numbers = rows().find((r) => r.textContent?.includes('Quarterly numbers'))!
    expect(numbers.querySelector('.sender .answered')).toHaveAccessibleName('Forwarded')
    expect(numbers.querySelectorAll('.answered')).toHaveLength(1)
  })

  it('opens a forward before its attachments are in, and sends it once they are', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const server = inbox()
    server.bodies.set('<numbers@test>', { attachments: files })
    const contents = files.map(({ filename, contentType, size }) => ({ filename, contentType, size, content: btoa(`Content of ${filename}`) }))
    let arrive = () => {}
    server.on('GET attachments', () => new Promise((resolve) => (arrive = () => resolve(contents))))
    await start(server)
    press('f')
    await waitFor(() => expect(field('Subject')).toHaveValue('Fwd: Quarterly numbers'))
    expect(chips().map((c) => [c.textContent?.trim(), c.classList.contains('arriving')])).toEqual([
      ['q3.pdf', true],
      ['notes.txt', true],
    ])
    fireEvent.change(field('To')!, { target: { value: 'carla@example.com' } })
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    expect(await screen.findByText('Waiting for the attachments…')).toBeInTheDocument()
    expect(server.requests('POST drafts')).toHaveLength(0)

    await act(async () => arrive())
    await toasted('Sending…')
    expect(server.requests('POST drafts')[0].body.attachments).toEqual(contents)
    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(server.requests('POST send')[0].body).toMatchObject({ to: 'carla@example.com', attachments: contents })
  })

  it('sends later, and Z takes it off the schedule into the composer', async () => {
    const server = await start()
    press('c')
    fireEvent.change(field('To')!, { target: { value: 'ben@example.com' } })
    fireEvent.change(field('Subject')!, { target: { value: 'Plans' } })
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true, shiftKey: true })
    await userEvent.type(screen.getByPlaceholderText(/^Send later…/), 'tomorrow 9am{Enter}')
    const at = parse('tomorrow 9am')!
    await waitFor(() => expect(server.requests('POST schedule')).toHaveLength(1))
    const saved = server.requests('POST schedule')[0].body.draft.saved
    expect(saved).toEqual({ accountId: 'a1', folder: 'Drafts', uid: expect.any(Number) })
    expect(server.requests('POST schedule')[0].body).toMatchObject({ draft: { accountId: 'a1', to: 'ben@example.com', subject: 'Plans' }, at: at.toISOString() })
    await toasted(`Scheduled for ${inSentence(at)}`)
    expect(screen.queryByText('Plans')).toBeNull()

    press('z')
    await waitFor(() => expect(field('Subject')).toHaveValue('Plans'))
    expect(server.requests('POST unschedule')[0].body).toEqual({ id: server.requests('POST schedule')[0].result.id })
    await toasted('No longer scheduled')
  })
})

describe('mailing lists', () => {
  const talk = { id: 'talk.shop.example', name: 'Shop Talk', post: 'talk@shop.example' }

  /** Reads the newsletter, which came through Shop Talk. */
  async function readSale(server: FakeServer, list: Partial<typeof talk> | null = talk) {
    if (list) server.bodies.set('<sale@test>', { list: list as typeof talk })
    await start(server)
    press('j')
    press('j')
    press('Enter')
    await screen.findByText('Text of Autumn sale')
  }

  it('says after the sender which list a message came through', async () => {
    await readSale(inbox())
    expect(await within(reading() as HTMLElement).findByText('via Shop Talk')).toBeInTheDocument()
  })

  it('replies to the list with ⇧L, at the address it takes mail at', async () => {
    await readSale(inbox())
    await within(reading() as HTMLElement).findByText('via Shop Talk')
    press('L', { shiftKey: true })
    await waitFor(() => expect(field('To')?.value).toBe('Shop Talk <talk@shop.example>'))
    expect(field('Subject')?.value).toBe('Re: Autumn sale')
  })

  it('says so where there is no list to reply to, or it takes no mail', async () => {
    await readSale(inbox(), null)
    press('L', { shiftKey: true })
    await toasted('This conversation didn’t come through a mailing list.')
    cleanup()
    await readSale(inbox(), { id: talk.id, name: talk.name })
    press('L', { shiftKey: true })
    await toasted('Shop Talk takes no replies: only its owners write to it.')
    expect(field('To')).toBeUndefined()
  })

  it('mutes the list from ⌘K, which marks the conversation done, and unmutes it', async () => {
    const server = inbox()
    await readSale(server)
    await within(reading() as HTMLElement).findByText('via Shop Talk')
    command('Mute the list Shop Talk')
    await toasted('Muted Shop Talk and marked its mail done')
    expect(server.requests('POST mute')[0].body.list).toEqual({ accountId: 'a1', id: 'talk.shop.example', name: 'Shop Talk' })
    expect(subjects()).not.toContain('Autumn sale')

    press('z')
    await toasted('Moved back')
    expect(server.requests('POST unmute')[0].body).toEqual({ list: { accountId: 'a1', id: 'talk.shop.example', name: 'Shop Talk' } })
    expect(server.muted).toEqual([])
  })
})

describe('unsubscribing', () => {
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
    expect(open).toHaveBeenCalledWith('https://shop.example/unsubscribe', '_blank', 'noopener')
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
    await toasted('Could not unsubscribe: The sender refused the unsubscribe (500).')
  })

  it('unsubscribes from several at once, and says how many could not be', async () => {
    const server = inbox()
    server.unsubscribe = (item) => ({ how: item.messageId === '<numbers@test>' ? 'none' : 'one-click' })
    await start(server)
    press('a', { metaKey: true })
    press('u', { metaKey: true })
    await toasted('Unsubscribed from 2 and marked them done; 1 could not be unsubscribed from')
    expect(server.requests('POST unsubscribe')).toHaveLength(3)
    // The conversation's newest message from someone else stands for it.
    expect(server.requests('POST unsubscribe').map((c) => c.body.messageId)).toEqual(['<numbers@test>', '<lunch-3@test>', '<sale@test>'])
    expect(subjects()).toEqual(['Quarterly numbers'])
  })
})

describe('feeds', () => {
  const blog = { name: 'A Blog', address: 'https://blog.example/feed.xml' }

  /** The inbox, and a feed with two posts, one read. */
  function withFeed() {
    const server = inbox()
    server.feeds = [{ id: 'f1', url: blog.address, title: 'A Blog' }]
    server.mail.push(
      mail({ accountId: 'feeds', folder: 'f1', subject: 'New post', from: blog, to: [], feed: 'f1', link: 'https://blog.example/new', date: day(15) }),
      mail({ accountId: 'feeds', folder: 'f1', subject: 'Old post', from: blog, to: [], feed: 'f1', link: 'https://blog.example/old', seen: true, date: day(9) }),
    )
    server.bodies.set(server.mail.at(-2)!.messageId!, { html: '<p>The post</p>', link: 'https://blog.example/new' })
    return server
  }
  const feedItems = () => folderItems('Feeds').map((item) => item.textContent)
  /** The inbox, with feeds turned on in Settings, and none followed yet. */
  function feedsOn() {
    const server = inbox()
    server.settings.feeds = true
    return server
  }
  const accountHeads = () => [...sidebar()!.querySelectorAll('.sidebar-account:not(.sidebar-together) .account-head .name')].map((n) => n.textContent)

  it('has no feeds until Settings turns them on, and none again once turned off', async () => {
    const server = await start()
    expect(accountHeads()).toEqual(['me@example.com'])
    press('k', { metaKey: true })
    const palette = screen.getByPlaceholderText('Type a command or folder…')
    await userEvent.type(palette, 'feed')
    expect(screen.queryByText('Subscribe to a feed')).toBeNull()
    await userEvent.type(palette, '{Enter}')
    expect(screen.getByRole('tab', { name: 'Feeds' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.queryByRole('button', { name: /Import OPML/ })).toBeNull()

    fireEvent.click(screen.getByRole('switch', { name: 'Feeds' }))
    expect(server.requests('POST settings').at(-1)?.body).toEqual({ feeds: true })
    await waitFor(() => expect(accountHeads()).toEqual(['me@example.com', 'Feeds']))
    expect(screen.getByRole('button', { name: /Import OPML/ })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('switch', { name: 'Feeds' }))
    await waitFor(() => expect(accountHeads()).toEqual(['me@example.com']))
  })

  it('leaves the feed shown for the inbox when feeds are turned off', async () => {
    const server = withFeed()
    server.settings.feeds = true
    await start(server)
    openFolder('Feeds', 'A Blog')
    await waitFor(() => expect(title()).toBe('A Blog'))
    press(',', { metaKey: true })
    fireEvent.click(screen.getByRole('tab', { name: 'Feeds' }))
    fireEvent.click(screen.getByRole('switch', { name: 'Feeds' }))
    await waitFor(() => expect(title()).toBe('Inbox'))
    expect(accountHeads()).toEqual(['me@example.com'])
  })

  it('lists the feeds below the accounts, each with its unread items, apart from all inboxes', async () => {
    await start(withFeed())
    expect([...sidebar()!.querySelectorAll('.sidebar-account:not(.sidebar-together) .account-head .name')].map((n) => n.textContent)).toEqual(['me@example.com', 'Feeds'])
    await waitFor(() => expect(feedItems()).toEqual(['All feeds', 'Unread1', 'Starred', 'A Blog1']))
    // A line sets the views of every feed apart from the feeds.
    const divider = sidebar()!.querySelector('.sidebar-feeds .feeds-divider')!
    expect(divider.previousElementSibling).toHaveTextContent('Starred')
    expect(divider.nextElementSibling).toHaveTextContent('A Blog')
    expect(subjects()).not.toContain('New post')
    openFolder('Feeds', 'A Blog')
    await waitFor(() => expect(title()).toBe('A Blog'))
    expect(subjects()).toEqual(['New post', 'Old post'])
    openFolder('Feeds', 'All feeds')
    await waitFor(() => expect(title()).toBe('All feeds'))
    openFolder('Feeds', 'Unread')
    await waitFor(() => expect(title()).toBe('Unread'))
    expect(subjects()).toEqual(['New post'])
  })

  /** A feed of 68 unread posts, Post 1 the oldest, with the list paged 50 at a time, as the server pages it. */
  function longFeed() {
    const server = inbox()
    server.settings.feeds = true
    server.pageSize = 50
    server.feeds = [{ id: 'f1', url: blog.address, title: 'A Blog' }]
    for (let i = 1; i <= 68; i++) {
      const date = new Date(Date.UTC(2026, 0, 1, i)).toISOString()
      server.mail.push(mail({ accountId: 'feeds', folder: 'f1', subject: `Post ${i}`, from: blog, to: [], feed: 'f1', link: `https://blog.example/${i}`, date }))
    }
    return server
  }

  it('counts every item of a feed where it opens, and loads the rest as J goes down to them', async () => {
    const server = await start(longFeed())
    openFolder('Feeds', 'Unread')
    await waitFor(() => expect(subjects()[0]).toBe('Post 68'))
    expect(subjects()).toHaveLength(50)
    press('o')
    await waitFor(() => expect(reading()).toBeInTheDocument())
    expect(screen.getByText('1 of 68')).toBeInTheDocument()
    for (let n = 2; n <= 68; n++) {
      press('j')
      await waitFor(() => expect(document.querySelector('.position')).toHaveTextContent(`${n} of 68`))
    }
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Post 1' })).toBeInTheDocument())
    expect(server.requests('GET messages').filter((r) => r.params?.get('cursor'))).toHaveLength(1)
  })

  it('lists feeds oldest first, as Settings or ⌘K have it, and mail as it was', async () => {
    const server = longFeed()
    await start(server)
    openFolder('Feeds', 'A Blog')
    await waitFor(() => expect(subjects()[0]).toBe('Post 68'))
    press('k', { metaKey: true })
    await userEvent.type(screen.getByPlaceholderText('Type a command or folder…'), 'oldest first{Enter}')
    expect(server.requests('POST settings').at(-1)?.body).toEqual({ feedOrder: 'oldest' })
    await waitFor(() => expect(subjects()[0]).toBe('Post 1'))
    expect(server.requests('GET messages').at(-1)?.params?.get('order')).toBe('oldest')
    openFolder('me@example.com')
    await waitFor(() => expect(title()).toBe('Inbox'))
    expect(subjects()[0]).toBe('Quarterly numbers')
    press('k', { metaKey: true })
    await userEvent.type(screen.getByPlaceholderText('Type a command or folder…'), 'mail oldest')
    expect(paletteItems()).toContain('Show mail oldest first')
  })

  it('subscribes to a feed from the sidebar, and shows it', async () => {
    const server = await start(feedsOn())
    expect(feedItems()).toEqual([])
    fireEvent.click(within(sidebar()!).getByRole('button', { name: 'Subscribe to a feed' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Feed or site address' }), 'https://news.example/{Enter}')
    await toasted('Subscribed to news.example')
    expect(server.requests('POST feeds')[0].body).toEqual({ url: 'https://news.example/' })
    await waitFor(() => expect(title()).toBe('news.example'))
    expect(feedItems()).toEqual(['All feeds', 'Unread', 'Starred', 'news.example'])
  })

  it('says why a feed could not be subscribed to, and lets the address be changed', async () => {
    await start(feedsOn())
    press('k', { metaKey: true })
    await userEvent.type(screen.getByPlaceholderText('Type a command or folder…'), 'subscribe to a feed{Enter}')
    const field = screen.getByRole('textbox', { name: 'Feed or site address' })
    await userEvent.type(field, 'nothing.example{Enter}')
    expect(await screen.findByRole('alert')).toHaveTextContent('There is no feed at nothing.example.')
    expect(field).toHaveValue('nothing.example')
  })

  it('reads an item with a link to its page, and offers only what feeds can do', async () => {
    await start(withFeed())
    openFolder('Feeds', 'A Blog')
    await waitFor(() => expect(subjects()).toEqual(['New post', 'Old post']))
    expect(header().queryByRole('button', { name: 'Snooze' })).toBeNull()
    expect(header().queryByRole('button', { name: 'Move to folder' })).toBeNull()
    press('Enter')
    const link = await screen.findByRole('link', { name: /Read on blog\.example/ })
    expect(link).toHaveAttribute('href', 'https://blog.example/new')
    for (const name of ['Done', 'Snooze', 'Move to folder', 'Mute', 'Spam', 'Reply']) expect(header().queryByRole('button', { name })).toBeNull()
    expect(header().getByRole('button', { name: 'Mark unread' })).toBeInTheDocument()
    expect(screen.queryByText(/^Reply to/)).toBeNull()
    expect(screen.queryByText(/undisclosed recipients/)).toBeNull()
    // A feed is nobody to show beside it.
    expect(document.querySelector('aside.person')).toBeNull()
    press('r')
    await toasted('Feed items can’t be answered.')
    press('h')
    await toasted('Feed items can’t be snoozed.')
  })

  it('opens an item’s page with ⇧O, from the list or reading it, and behind Dispatch once Settings says so', async () => {
    const server = withFeed()
    server.desktop.open = true
    await start(server)
    openFolder('Feeds', 'A Blog')
    await waitFor(() => expect(subjects()).toEqual(['New post', 'Old post']))
    press('O', { shiftKey: true })
    await waitFor(() => expect(server.requests('POST open').map((r) => r.body)).toEqual([{ url: 'https://blog.example/new', behind: false }]))
    expect(screen.queryByText(/behind Dispatch/)).toBeNull()

    fireEvent.click(within(sidebar()!).getByRole('button', { name: 'Feed settings' }))
    fireEvent.click(await screen.findByRole('switch', { name: 'Open pages behind Dispatch' }))
    expect(server.requests('POST settings').at(-1)?.body).toEqual({ feedsBehind: true })
    press('Escape')

    press('j')
    press('O', { shiftKey: true })
    await toasted('Opened blog.example behind Dispatch')
    expect(server.requests('POST open').at(-1)?.body).toEqual({ url: 'https://blog.example/old', behind: true })
    press('k')
    press('Enter')
    fireEvent.click(await screen.findByRole('link', { name: /Read on blog\.example/ }))
    await waitFor(() => expect(server.requests('POST open')).toHaveLength(3))
    expect(server.requests('POST open').at(-1)?.body).toEqual({ url: 'https://blog.example/new', behind: true })
    // Its title links to the page too, as in a feed reader.
    fireEvent.click(document.querySelector('.reader h1 .title-link')!)
    await waitFor(() => expect(server.requests('POST open')).toHaveLength(4))
  })

  it('opens an item’s page in a new tab outside the Mac app, and says when mail points to none', async () => {
    const opened = vi.spyOn(window, 'open').mockReturnValue(null)
    const server = withFeed()
    server.settings.feedsBehind = true
    await start(server)
    press('O', { shiftKey: true })
    await toasted('This message points to no page.')
    openFolder('Feeds', 'A Blog')
    await waitFor(() => expect(subjects()).toEqual(['New post', 'Old post']))
    press('O', { shiftKey: true })
    expect(opened).toHaveBeenCalledWith('https://blog.example/new', '_blank', 'noopener,noreferrer')
    expect(server.requests('POST open')).toEqual([])
    opened.mockRestore()
  })

  it('opens the page a message points to with ⇧O from the list, in front of Dispatch', async () => {
    const opened = vi.spyOn(window, 'open').mockReturnValue(null)
    const server = inbox()
    server.settings.feedsBehind = true
    server.mail.find((m) => m.subject === 'Quarterly numbers')!.action = { name: 'View report', url: 'https://example.com/report' }
    await start(server)
    press('O', { shiftKey: true })
    expect(opened).toHaveBeenCalledWith('https://example.com/report', '_blank', 'noopener,noreferrer')
    opened.mockRestore()
  })

  it('never marks an item done: E marks it read, and it stays in its feed', async () => {
    const server = await start(withFeed())
    openFolder('Feeds', 'A Blog')
    await waitFor(() => expect(subjects()).toEqual(['New post', 'Old post']))
    expect(header().queryByRole('button', { name: 'Done' })).toBeNull()
    expect(rows()[0].querySelector('[title="Done  E"]')).toBeNull()
    press('e')
    await toasted('Marked read')
    expect(server.requests('POST flag')[0].body).toMatchObject({ items: [{ accountId: 'feeds', folder: 'f1' }], flag: 'seen', value: true })
    expect(server.requests('POST move')).toEqual([])
    expect(subjects()).toEqual(['New post', 'Old post'])
    press('z')
    await toasted('Undone')
    expect(server.requests('POST flag')[1].body).toMatchObject({ flag: 'seen', value: false })
  })

  it('shows a feed item’s images without asking', async () => {
    const server = withFeed()
    server.bodies.set(server.mail.at(-2)!.messageId!, { html: '<p>The post</p><img src="https://blog.example/picture.png">', link: 'https://blog.example/new' })
    await start(server)
    openFolder('Feeds', 'A Blog')
    await waitFor(() => expect(subjects()).toEqual(['New post', 'Old post']))
    press('Enter')
    const frame = await waitFor(() => document.querySelector<HTMLIFrameElement>('.mail-frame iframe')!)
    expect(screen.queryByText(/Images are off/)).toBeNull()
    expect(frame.getAttribute('srcdoc')).not.toContain('Content-Security-Policy')
  })

  it('unsubscribes from the feed shown, from the palette', async () => {
    const server = await start(withFeed())
    openFolder('Feeds', 'A Blog')
    await waitFor(() => expect(title()).toBe('A Blog'))
    press('k', { metaKey: true })
    await userEvent.type(screen.getByPlaceholderText('Type a command or folder…'), 'unsubscribe from a blog{Enter}')
    await toasted('Unsubscribed from A Blog')
    expect(server.requests('DELETE feeds/f1')).toHaveLength(1)
    await waitFor(() => expect(title()).toBe('Inbox'))
    expect(feedItems()).toEqual([])
  })

  it('shows a feed’s site’s icon, and the feeds’ own where it has none', async () => {
    const server = withFeed()
    server.feeds.push({ id: 'f2', url: 'https://plain.example/rss', title: 'Plain' })
    server.feeds[0].icon = '2026-10-21T10:00:00.000Z'
    await start(server)
    await waitFor(() => expect(feedItems()).toEqual(['All feeds', 'Unread1', 'Starred', 'A Blog1', 'Plain']))
    const [, , , blogRow, plainRow] = folderItems('Feeds')
    expect(blogRow.querySelector('img')?.getAttribute('src')).toMatch(/^\/api\/feeds\/f1\/icon\?v=2026-10-21T10%3A00%3A00.000Z/)
    expect(plainRow.querySelector('img')).toBeNull()
  })

  it('makes a folder of feeds from the Feeds head’s menu, moves a feed into it from the feed’s, and folds it away', async () => {
    const server = withFeed()
    server.feeds.push({ id: 'f2', url: 'https://plain.example/rss', title: 'Plain' })
    await start(server)
    await waitFor(() => expect(feedItems()).toEqual(['All feeds', 'Unread1', 'Starred', 'A Blog1', 'Plain']))
    const row = (name: string) => folderItems('Feeds').find((item) => item.querySelector('.name')?.textContent === name)!

    fireEvent.contextMenu(document.querySelector('.sidebar-feeds .account-head')!)
    expect(screen.getAllByRole('menuitem').map((b) => b.textContent)).toEqual(['New folder…', 'Subscribe to a feed…', 'Feed settings…'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'New folder…' }))
    typeInPalette('Name of the new folder of feeds…', 'Reading')
    fireEvent.keyDown(screen.getByPlaceholderText('Name of the new folder of feeds…'), { key: 'Enter' })
    await toasted('Made the folder Reading')
    expect(server.requests('POST feeds/folders')[0].body).toEqual({ name: 'Reading' })
    // Empty, it stays.
    await waitFor(() => expect(feedItems()).toEqual(['All feeds', 'Unread1', 'Starred', 'Reading', 'A Blog1', 'Plain']))

    fireEvent.contextMenu(row('A Blog'))
    expect(screen.getAllByRole('menuitem').map((b) => b.textContent)).toEqual(['Rename…', 'Move to folder…', 'Fetch now', 'Copy the feed’s address', 'Unsubscribe…'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move to folder…' }))
    expect(paletteItems()).toEqual(['Reading'])
    fireEvent.click(palette().getByText('Reading'))
    await waitFor(() => expect(server.requests('PATCH feeds/f1')[0]?.body).toEqual({ folder: 'Reading' }))
    await toasted('Moved A Blog to Reading')
    await waitFor(() => expect(feedItems()).toEqual(['All feeds', 'Unread1', 'Starred', 'Reading1', 'A Blog1', 'Plain']))

    fireEvent.click(within(sidebar()!).getByRole('button', { name: 'Fold Reading' }))
    expect(feedItems()).toEqual(['All feeds', 'Unread1', 'Starred', 'Reading1', 'Plain'])
    expect(server.requests('POST settings').at(-1)!.body).toEqual({ sidebar: { collapsed: ['feeds:folder:Reading'] } })
    openFolder('Feeds', 'Reading')
    await waitFor(() => expect(title()).toBe('Reading'))
    expect(subjects()).toEqual(['New post', 'Old post'])
    fireEvent.click(within(sidebar()!).getByRole('button', { name: 'Unfold Reading' }))
    expect(feedItems()).toEqual(['All feeds', 'Unread1', 'Starred', 'Reading1', 'A Blog1', 'Plain'])
  })

  it('renames a folder of feeds from its menu, the view going with it, and deletes it, leaving its feeds', async () => {
    const server = withFeed()
    server.feeds[0].folder = 'Reading'
    await start(server)
    openFolder('Feeds', 'Reading')
    await waitFor(() => expect(title()).toBe('Reading'))
    const row = (name: string) => folderItems('Feeds').find((item) => item.querySelector('.name')?.textContent?.startsWith(name))!

    fireEvent.contextMenu(row('Reading'))
    expect(screen.getAllByRole('menuitem').map((b) => b.textContent)).toEqual(['Rename…', 'Delete folder'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename…' }))
    expect(screen.getByPlaceholderText('New name for Reading…')).toHaveValue('Reading')
    typeInPalette('New name for Reading…', 'Later')
    fireEvent.keyDown(screen.getByPlaceholderText('New name for Reading…'), { key: 'Enter' })
    await toasted('Renamed Reading to Later')
    expect(server.requests('POST feeds/folders/rename')[0].body).toEqual({ from: 'Reading', name: 'Later' })
    await waitFor(() => expect(title()).toBe('Later'))

    fireEvent.contextMenu(row('Later'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete folder' }))
    await toasted('Deleted Later; its feeds are in no folder now')
    expect(server.requests('POST feeds/folders/delete')[0].body).toEqual({ name: 'Later' })
    await waitFor(() => expect(feedItems()).toEqual(['All feeds', 'Unread1', 'Starred', 'A Blog1']))
  })

  it('renames a feed and unsubscribes from it, after asking, from its menu in the sidebar', async () => {
    const server = withFeed()
    await start(server)
    await waitFor(() => expect(feedItems()).toEqual(['All feeds', 'Unread1', 'Starred', 'A Blog1']))
    const row = (name: string) => folderItems('Feeds').find((item) => item.querySelector('.name')?.textContent === name)!
    fireEvent.contextMenu(row('A Blog'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename…' }))
    typeInPalette('New name for A Blog…', 'The Blog')
    fireEvent.keyDown(screen.getByPlaceholderText('New name for A Blog…'), { key: 'Enter' })
    await toasted('Renamed A Blog to The Blog')
    expect(server.requests('PATCH feeds/f1')[0].body).toEqual({ title: 'The Blog' })
    await waitFor(() => expect(feedItems()).toEqual(['All feeds', 'Unread1', 'Starred', 'The Blog1']))

    fireEvent.contextMenu(row('The Blog'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Unsubscribe…' }))
    expect(server.requests('DELETE feeds/f1')).toHaveLength(0)
    fireEvent.click(palette().getByText('Unsubscribe and forget its items'))
    await toasted('Unsubscribed from The Blog')
    expect(server.requests('DELETE feeds/f1')).toHaveLength(1)
  })

  it('moves a feed into a folder dragged onto it, and out of one dragged below the folders', async () => {
    const server = withFeed()
    server.feeds.push({ id: 'f2', url: 'https://plain.example/rss', title: 'Plain', folder: 'Reading' })
    await start(server)
    await waitFor(() => expect(feedItems()).toEqual(['All feeds', 'Unread1', 'Starred', 'Reading', 'Plain', 'A Blog1']))
    const row = (name: string) => folderItems('Feeds').find((item) => item.querySelector('.name')?.textContent === name)!
    const folder = row('Reading').closest('.feed-folder')!

    fireEvent.dragStart(row('A Blog').parentElement!)
    fireEvent.dragOver(row('Plain'))
    expect(folder).toHaveClass('drop-into')
    fireEvent.drop(row('Plain'))
    await waitFor(() => expect(server.requests('PATCH feeds/f1')[0]?.body).toEqual({ folder: 'Reading' }))
    await toasted('Moved A Blog to Reading')
    await waitFor(() => expect(feedItems()).toEqual(['All feeds', 'Unread1', 'Starred', 'Reading1', 'A Blog1', 'Plain']))

    // Onto its own folder it goes nowhere; below the line, out of it.
    fireEvent.dragStart(row('A Blog').parentElement!)
    fireEvent.dragOver(row('Reading'))
    expect(row('Reading').closest('.feed-folder')).not.toHaveClass('drop-into')
    fireEvent.drop(document.querySelector('.feed-tree')!)
    await waitFor(() => expect(server.requests('PATCH feeds/f1')[1]?.body).toEqual({ folder: '' }))
    await toasted('Took A Blog out of Reading')
    await waitFor(() => expect(feedItems()).toEqual(['All feeds', 'Unread1', 'Starred', 'Reading', 'Plain', 'A Blog1']))
  })

  it('has a section of its own in Settings, which leaves each feed to its right-click, and a click there may open an item’s page', async () => {
    const server = withFeed()
    server.desktop.open = true
    await start(server)
    openFolder('Feeds', 'A Blog')
    await waitFor(() => expect(subjects()).toEqual(['New post', 'Old post']))
    fireEvent.click(within(sidebar()!).getByRole('button', { name: 'Feed settings' }))
    expect(await sheet().findByRole('heading', { name: 'Feeds' })).toBeInTheDocument()
    expect(sheet().getByText(/Right-click a feed in the sidebar/)).toBeInTheDocument()
    expect(sheet().queryByRole('textbox')).toBeNull()

    // Reading it here is what a click does, until Settings says otherwise.
    expect(within(sheet().getByRole('radiogroup', { name: 'Clicking an item' })).getByRole('radio', { name: 'Reads it here' })).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(sheet().getByRole('radio', { name: 'Opens its page' }))
    expect(server.requests('POST settings').at(-1)?.body).toEqual({ feedClick: 'page' })
    press('Escape')
    fireEvent.click(rows()[0])
    await waitFor(() => expect(server.requests('POST open').map((r) => r.body)).toEqual([{ url: 'https://blog.example/new', behind: false }]))
    expect(reading()).toBeNull()
    await waitFor(() => expect(server.requests('POST flag')[0]?.body).toMatchObject({ flag: 'seen', value: true }))
  })

  it('follows the feeds of an OPML file, and says what it could not', async () => {
    const server = await start(feedsOn())
    server.imported = { added: 2, known: 1, failed: [{ url: 'https://gone.example/rss', title: 'Gone', error: 'gone.example answered 404 Not Found.' }] }
    press('k', { metaKey: true })
    await userEvent.type(screen.getByPlaceholderText('Type a command or folder…'), 'feed settings{Enter}')
    expect(await sheet().findByText(/Right-click a feed in the sidebar/)).toBeInTheDocument()
    const opml = new File(['Reader'], 'subscriptions.opml', { type: 'text/x-opml' })
    await userEvent.upload(sheet().getByLabelText('OPML file'), opml)
    expect(await sheet().findByRole('status')).toHaveTextContent('Subscribed to 2 feeds. 1 you follow already. 1 could not be fetched:Gone (gone.example answered 404 Not Found.)')
    expect(server.requests('POST feeds/opml')[0].body).toEqual({ text: 'Reader' })
    await waitFor(() => expect(feedItems()).toEqual(['All feeds', 'Unread', 'Starred', 'Reader 1', 'Reader 2']))
    expect(sheet().getByRole('link', { name: 'Export OPML' })).toHaveAttribute('href', expect.stringMatching(/^\/api\/feeds\/opml\?/))
  })

  it('fetches the feeds again on Refresh', async () => {
    const server = await start(withFeed())
    openFolder('Feeds', 'A Blog')
    await waitFor(() => expect(title()).toBe('A Blog'))
    press('k', { metaKey: true })
    await userEvent.type(screen.getByPlaceholderText('Type a command or folder…'), 'refresh{Enter}')
    await waitFor(() => expect(server.requests('POST feeds/refresh')[0]?.body).toEqual({ id: 'f1' }))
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

describe('offline', () => {
  /** The inbox, its account offline with a message archived while it was. */
  function offline() {
    const server = inbox()
    server.outbox = { offline: ['a1'], waiting: [{ id: 'w1', accountId: 'a1', at: day(20), what: 'Archive “Autumn sale”' }] }
    return server
  }
  const sign = () => within(sidebar()!).getByRole('button', { name: /^Offline/ })

  it('shows by the account that it can’t be reached', async () => {
    await start(offline())
    await waitFor(() => expect(sign()).toHaveAccessibleName('Offline: Dispatch can’t reach this account’s server. What you do waits until it can.'))
  })

  it('shows by the account that it is catching up, once back with something still waiting', async () => {
    const server = offline()
    server.outbox.offline = []
    await start(server)
    await waitFor(() => expect(within(sidebar()!).getByRole('button', { name: 'Catching up on what you did offline.' })).toBeInTheDocument())
  })

  it('lists what waits from the sign, to call it off, or to try again', async () => {
    const server = await start(offline())
    fireEvent.click(await waitFor(sign))
    expect(paletteItems()).toEqual(['Call off: Archive “Autumn sale”', 'Try again now'])
    fireEvent.click(screen.getByText('Call off: Archive “Autumn sale”'))
    await toasted('Called off')
    expect(server.requests('POST outbox/cancel')[0].body).toEqual({ id: 'w1' })
    await waitFor(() => expect(server.requests('GET outbox')).toHaveLength(2))
  })

  it('tries again, and says which accounts still can’t be reached', async () => {
    const server = await start(offline())
    await waitFor(sign)
    runCommand('Try again now')
    await toasted('me@example.com still can’t be reached.')
    expect(server.requests('POST outbox/retry')).toHaveLength(1)
  })

  it('looks again at what waits when it changes', async () => {
    const server = await start()
    await waitFor(() => expect(server.requests('GET outbox')).toHaveLength(1))
    expect(within(sidebar()!).queryByRole('button', { name: /^Offline/ })).toBeNull()
    server.outbox = { offline: ['a1'], waiting: [] }
    emit({ type: 'outbox' })
    await waitFor(() => expect(sign()).toHaveAccessibleName('Offline: Dispatch can’t reach this account’s server. What you do waits until it can.'))
  })

  it('keeps a message sent offline to send once the server answers, and lists it to edit', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const server = await start(offline())
    press('r')
    await waitFor(() => expect(field('Subject')).toHaveValue('Re: Quarterly numbers'))
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await act(() => vi.advanceTimersByTimeAsync(5000))
    await toasted('Not sent yet: me@example.com can’t be reached. It goes once it can.')
    await waitFor(() => expect(server.requests('GET scheduled')).toHaveLength(2))
    press('k', { metaKey: true })
    expect(screen.getByText(item('Edit Re: Quarterly numbers to Ben Okafor <ben@example.com>')).closest('.palette-item')).toHaveTextContent('Waiting for me@example.com to send')
  })
})

describe('new windows, in the app', () => {
  const windowed = () => {
    const server = inbox()
    server.desktop = { quickLook: false, mailApp: null, windows: true }
    return server
  }

  it('opens the conversation picked or read in a new window with ⇧⌘O, and another window with ⌘N', async () => {
    const server = await start(windowed())
    await waitFor(() => expect(server.requests('GET desktop')[0]?.result).toBeDefined())
    press('O', { shiftKey: true, metaKey: true })
    await waitFor(() => expect(server.mainWindows).toEqual(['dispatch://message?id=%3Cnumbers%40test%3E&account=me%40example.com']))
    press('j')
    press('o')
    await waitFor(() => expect(reading()).not.toBeNull())
    fireEvent.click(header().getByRole('button', { name: 'Open in a new window' }))
    await waitFor(() => expect(server.mainWindows.at(-1)).toBe('dispatch://message?id=%3Clunch-3%40test%3E&account=me%40example.com'))
    press('n', { metaKey: true })
    await waitFor(() => expect(server.mainWindows).toHaveLength(3))
    expect(server.mainWindows.at(-1)).toBeUndefined()
  })

  it('opens the calendar, Tasks and People in new windows, from the palette and the sidebar', async () => {
    const server = await start(windowed())
    await waitFor(() => expect(server.requests('GET desktop')[0]?.result).toBeDefined())
    command('Calendar in a new window')
    command('People in a new window')
    await waitFor(() => expect(server.mainWindows).toEqual(['dispatch://calendar', 'dispatch://people']))
    fireEvent.contextMenu(sidebarRow(/^Tasks/))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open in a new window' }))
    fireEvent.click(sidebarRow(/^Calendar/), { metaKey: true })
    await waitFor(() => expect(server.mainWindows.slice(2)).toEqual(['dispatch://tasks', 'dispatch://calendar']))
    // A ⌘-click opens it there, and leaves this window where it was.
    expect(document.querySelector('.calendar')).toBeNull()
  })

  it('opens the conversation a dispatch: link names by its Message-ID, as a window opened for it is told', async () => {
    await start(windowed())
    emit({ type: 'link', url: 'dispatch://message?id=numbers@test&account=me@example.com' })
    await waitFor(() => expect(reading()?.textContent).toContain('Quarterly numbers'))
    emit({ type: 'link', url: 'dispatch://people' })
    await waitFor(() => expect(title()).toBe('People'))
  })

  it('offers none in a browser', async () => {
    const server = await start()
    press('k', { metaKey: true })
    typeInPalette('Type a command or folder…', 'new window')
    expect(paletteItems()).toEqual([])
    press('Escape')
    press('n', { metaKey: true })
    fireEvent.contextMenu(sidebarRow(/^Tasks/))
    expect(screen.queryByRole('menuitem', { name: 'Open in a new window' })).toBeNull()
    expect(server.requests('POST windows/main')).toEqual([])
  })
})

describe('drafts in windows of their own', () => {
  const windowed = () => {
    const server = inbox()
    server.desktop = { quickLook: false, mailApp: null, windows: true }
    server.settings = { signatures: { a1: 'Me' } }
    return server
  }

  it('opens a new message in one with ⇧C, and from the palette', async () => {
    const server = await start(windowed())
    await waitFor(() => expect(server.requests('GET desktop')[0]?.result).toBeDefined())
    press('C', { shiftKey: true })
    await waitFor(() => expect(server.requests('POST windows')).toHaveLength(1))
    expect(server.requests('POST windows')[0].body).toEqual({ draft: { accountId: 'a1', to: '', cc: '', bcc: '', subject: '', text: '\n\n-- \nMe', attachments: [] } })
    expect(document.querySelector('.composer')).toBeNull()
    command('Compose in its own window')
    await waitFor(() => expect(server.requests('POST windows')).toHaveLength(2))
  })

  it('writes here with ⇧C where there are none, and offers none in the palette', async () => {
    await start()
    press('C', { shiftKey: true })
    await waitFor(() => expect(field('To')).toHaveFocus())
    press('Escape')
    press('k', { metaKey: true })
    typeInPalette('Type a command or folder…', 'own window')
    expect(paletteItems()).toEqual([])
  })

  it('moves the draft being written to one, which leaves the main window free', async () => {
    const server = await start(windowed())
    await waitFor(() => expect(server.requests('GET desktop')[0]?.result).toBeDefined())
    press('c')
    fireEvent.change(field('Subject')!, { target: { value: 'Plans' } })
    fireEvent.click(screen.getByRole('button', { name: 'Open in its own window' }))
    await waitFor(() => expect(server.requests('POST windows')).toHaveLength(1))
    expect(server.requests('POST windows')[0].body.draft).toMatchObject({ subject: 'Plans', saved: { accountId: 'a1', folder: 'Drafts' } })
    expect(document.querySelector('.composer')).toBeNull()
    press('c')
    await waitFor(() => expect(field('To')).toHaveFocus())
  })

  it('sends what one sends, with time to undo it, which takes it back to a window of its own', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const server = await start(windowed())
    press('c')
    fireEvent.change(field('Subject')!, { target: { value: 'Still writing here' } })
    const draft = { accountId: 'a1', to: 'anna@example.com', cc: '', bcc: '', subject: 'From a window', text: 'Hi', attachments: [] }
    emit({ type: 'send', draft })
    await toasted('Sending…')
    expect(field('Subject')).toHaveValue('Still writing here')
    // The composer here keeps the keys, so Undo is the toast's.
    fireEvent.click(within(toast()).getByRole('button', { name: /Undo/ }))
    await toasted('Sending undone')
    await waitFor(() => expect(server.requests('POST windows')).toHaveLength(1))
    expect(server.requests('POST windows')[0].body).toEqual({ draft })
    expect(field('Subject')).toHaveValue('Still writing here')
    emit({ type: 'send', draft })
    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(server.requests('POST send')[0].body).toEqual(draft)
    await toasted('Sent')
  })

  it('takes a message one could not send back to a window of its own, with the error', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const server = await start(windowed())
    server.on('POST send', () => {
      throw new Refusal('Mailbox full')
    })
    const draft = { accountId: 'a1', to: 'anna@example.com', cc: '', bcc: '', subject: 'Hi', text: 'Hi', attachments: [] }
    emit({ type: 'send', draft })
    await act(() => vi.advanceTimersByTimeAsync(5000))
    await waitFor(() => expect(server.requests('POST windows')).toHaveLength(1))
    expect(server.requests('POST windows')[0].body).toEqual({ draft, error: 'Mailbox full' })
  })

  it('sends later what one sends later', async () => {
    const server = await start(windowed())
    const draft = { accountId: 'a1', to: 'anna@example.com', cc: '', bcc: '', subject: 'Hi', text: 'Hi', attachments: [] }
    emit({ type: 'send', draft, at: '2026-10-23T08:00:00.000Z' })
    await waitFor(() => expect(server.requests('POST schedule')).toHaveLength(1))
    expect(server.requests('POST schedule')[0].body).toEqual({ draft, at: '2026-10-23T08:00:00.000Z' })
  })
})

describe('templates', () => {
  const prices = {
    id: 't1',
    name: 'prices',
    accountId: 'a2',
    from: 'sales@work.org',
    to: 'Anna Schmidt <anna@example.com>',
    cc: '',
    bcc: '',
    subject: 'Our prices',
    text: 'Hi {first_name},\n\nhere they are.',
    attachments: [{ filename: 'prices.pdf', contentType: 'application/pdf', size: 4, content: 'JVBE' }],
  }

  it('starts a new message from one in the palette, from its account and address, with its files and the signature', async () => {
    const server = twoAccounts()
    server.sendAs = { a2: [{ name: 'Sales', email: 'sales@work.org', source: 'google' }] }
    server.settings = { signatures: { a1: 'Me', 'a2 sales@work.org': 'Sales team' } }
    server.templates = [prices]
    await start(server)
    await waitFor(() => expect(server.requests('GET templates')[0]?.result).toBeDefined())
    command('New message from ;prices')
    await waitFor(() => expect(field('Subject')).toHaveValue('Our prices'))
    expect(field('From')).toHaveValue('a2 sales@work.org')
    expect(field('To')).toHaveValue('Anna Schmidt <anna@example.com>')
    expect(body()).toHaveValue('Hi Anna,\n\nhere they are.\n\n-- \nSales team')
    expect(chips().map((c) => c.textContent?.trim())).toEqual(['prices.pdf'])
  })

  it('starts it from the account being looked at when its own is gone', async () => {
    const server = inbox()
    server.templates = [{ ...prices, to: '' }]
    await start(server)
    await waitFor(() => expect(server.requests('GET templates')[0]?.result).toBeDefined())
    command('New message from ;prices')
    await waitFor(() => expect(field('Subject')).toHaveValue('Our prices'))
    expect(body()).toHaveValue('Hi {first_name},\n\nhere they are.')
  })

  it('saves one from the composer, which the palette and ; then offer', async () => {
    const server = await start()
    press('c')
    fireEvent.change(field('Subject')!, { target: { value: 'Welcome' } })
    fireEvent.click(screen.getByRole('button', { name: /Template/ }))
    fireEvent.change(screen.getByLabelText('Template name'), { target: { value: 'welcome' } })
    fireEvent.submit(screen.getByLabelText('Template name').closest('form')!)
    await waitFor(() => expect(server.requests('GET templates')).toHaveLength(2))
    expect(server.templates).toMatchObject([{ name: 'welcome', subject: 'Welcome' }])
    await userEvent.type(body(), ';wel')
    expect(screen.getByRole('option')).toHaveTextContent(/^;welcome\s*Template/)
  })
})

describe('from the Mac app', () => {
  it('writes to a mail link in the composer, the body above the signature', async () => {
    const server = inbox()
    server.settings = { signatures: { a1: 'Me' } }
    await start(server)
    emit({ type: 'mailto', url: 'mailto:anna@example.com?cc=ben@example.com&subject=Lunch%3F&body=Hi%20Anna%2C' })
    await waitFor(() => expect(field('Subject')).toHaveValue('Lunch?'))
    expect(field('To')).toHaveValue('anna@example.com')
    expect(field('Cc')).toHaveValue('ben@example.com')
    expect(body()).toHaveValue('Hi Anna,\n\n-- \nMe')
  })

  it('writes to a mail link that came before the accounts had loaded', async () => {
    const server = inbox()
    server.install()
    render(<App />)
    emit({ type: 'mailto', url: 'mailto:anna@example.com' })
    await waitFor(() => expect(field('To')).toHaveValue('anna@example.com'))
  })

  it('keeps the message being written when a mail link comes', async () => {
    await start()
    press('c')
    fireEvent.change(field('Subject')!, { target: { value: 'Plans' } })
    emit({ type: 'mailto', url: 'mailto:anna@example.com' })
    await toasted('Send or close this message to write to anna@example.com.')
    expect(field('Subject')).toHaveValue('Plans')
  })

  it('writes to a mail link in a window of its own while a message is being written, where drafts can have one', async () => {
    const server = inbox()
    server.desktop = { quickLook: false, mailApp: null, windows: true }
    await start(server)
    press('c')
    fireEvent.change(field('Subject')!, { target: { value: 'Plans' } })
    emit({ type: 'mailto', url: 'mailto:anna@example.com?subject=Lunch%3F' })
    await waitFor(() => expect(server.requests('POST windows')).toHaveLength(1))
    expect(server.requests('POST windows')[0].body.draft).toMatchObject({ to: 'anna@example.com', subject: 'Lunch?' })
    expect(field('Subject')).toHaveValue('Plans')
  })

  it('writes from the send-as address a dispatch: link names, with its signature', async () => {
    const server = twoAccounts()
    server.sendAs = { a2: [{ name: 'Team', email: 'team@work.org', source: 'google' }] }
    server.settings = { signatures: { a1: 'Me', 'a2 team@work.org': 'The team' } }
    await start(server)
    await waitFor(() => expect(server.requests('GET identities')).toHaveLength(1))
    emit({ type: 'link', url: 'dispatch://compose?to=anna@example.com&subject=Plans&body=Hi&from=team@work.org' })
    await waitFor(() => expect(field('From')).toHaveValue('a2 team@work.org'))
    expect(field('To')).toHaveValue('anna@example.com')
    expect(field('Subject')).toHaveValue('Plans')
    expect(body()).toHaveValue('Hi\n\n-- \nThe team')
    // Only the composer opens: what is sent is still the user's to send.
    expect(server.requests('POST send')).toHaveLength(0)
  })

  it('searches for a dispatch: link, in the account it names', async () => {
    const server = await start(twoAccounts())
    emit({ type: 'link', url: 'dispatch://search?q=news&account=me@work.org' })
    await waitFor(() => expect(title()).toBe('Search'))
    expect(searchField()).toHaveValue('news')
    expect(server.requests('GET messages').at(-1)!.params.get('q')).toBe('news')
    expect(server.requests('GET messages').at(-1)!.params.get('account')).toBe('a2')
  })

  it('opens the folder a dispatch: link names, and every inbox again', async () => {
    const server = await start(twoAccounts())
    emit({ type: 'link', url: 'dispatch://open?account=me@work.org&folder=sent' })
    await waitFor(() => expect(title()).toBe('Sent'))
    expect(server.requests('GET messages').at(-1)!.params.get('account')).toBe('a2')
    emit({ type: 'link', url: 'dispatch://open' })
    await waitFor(() => expect(title()).toBe('Inbox'))
    expect(server.requests('GET messages').at(-1)!.params.get('account')).toBeNull()
  })

  it('opens a dispatch: link that came before the folders had loaded', async () => {
    const server = twoAccounts()
    server.install()
    render(<App />)
    emit({ type: 'link', url: 'dispatch://open?account=me@work.org&folder=Projects' })
    await waitFor(() => expect(title()).toBe('Projects'))
  })

  it('says what it cannot open from a dispatch: link, and keeps the message being written', async () => {
    await start()
    emit({ type: 'link', url: 'dispatch://compose?from=someone@else.org' })
    await toasted('There is no account or address someone@else.org to write from.')
    emit({ type: 'link', url: 'dispatch://send?to=anna@example.com' })
    await toasted('Dispatch does not know the link dispatch://send?to=anna@example.com.')
    press('c')
    fireEvent.change(field('Subject')!, { target: { value: 'Plans' } })
    emit({ type: 'link', url: 'dispatch://open?folder=sent' })
    await toasted('Send or close this message first.')
    expect(field('Subject')).toHaveValue('Plans')
  })

  it('sends a reply typed into a notification after the usual delay, which Z takes back', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const server = await start()
    const numbers = server.mail.find((m) => m.messageId === '<numbers@test>')!
    emit({ type: 'reply', item: { accountId: 'a1', folder: 'INBOX', uid: numbers.uid, messageId: numbers.messageId }, text: ' Sounds good. ' })
    await toasted('Sending…')
    expect(server.requests('POST send')).toHaveLength(0)
    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(server.requests('POST send')[0].body).toMatchObject({
      accountId: 'a1',
      to: 'Ben Okafor <ben@example.com>',
      subject: 'Re: Quarterly numbers',
      inReplyTo: '<numbers@test>',
      text: expect.stringMatching(/^Sounds good\.\n\nOn .*, Ben Okafor <ben@example.com> wrote:\n> Text of Quarterly numbers$/),
    })

    emit({ type: 'reply', item: { accountId: 'a1', folder: 'INBOX', uid: numbers.uid, messageId: numbers.messageId }, text: 'Wait' })
    await toasted('Sending…')
    press('z')
    await waitFor(() => expect(body().value).toMatch(/^Wait\n/))
    await act(() => vi.advanceTimersByTimeAsync(6000))
    expect(server.requests('POST send')).toHaveLength(1)
  })

  it('says so when the message a notification replied to has gone', async () => {
    await start()
    emit({ type: 'reply', item: { accountId: 'a1', folder: 'INBOX', uid: 999, messageId: null }, text: 'Hi' })
    await toasted('The reply was not sent: This message is gone; it may have been moved.')
  })

  it('runs the commands picked in the menu bar', async () => {
    await start()
    emit({ type: 'command', id: 'shortcuts' })
    expect(screen.getByRole('heading', { name: 'Keyboard shortcuts' })).toBeInTheDocument()
    emit({ type: 'command', id: 'palette' })
    expect(document.querySelector('.palette')).toBeInTheDocument()
    emit({ type: 'command', id: 'palette' })
    expect(document.querySelector('.palette')).toBeNull()
    emit({ type: 'command', id: 'search' })
    expect(screen.getByPlaceholderText(/Search/)).toBeInTheDocument()
    emit({ type: 'command', id: 'compose' })
    await waitFor(() => expect(field('Subject')).toHaveValue(''))
  })

  it('leaves the composer to its message when Compose is picked in the menu bar', async () => {
    await start()
    press('c')
    fireEvent.change(field('Subject')!, { target: { value: 'Plans' } })
    emit({ type: 'command', id: 'compose' })
    expect(field('Subject')).toHaveValue('Plans')
  })

  it('opens at login and sets the Dock’s badge from General', async () => {
    const server = inbox()
    server.desktop = { quickLook: true, mailApp: 'default', login: false }
    await start(server)
    await waitFor(() => expect(server.requests('GET desktop')[0]?.result).toBeDefined())
    press(',', { metaKey: true })
    fireEvent.click(screen.getByRole('switch', { name: 'Open Dispatch when you log in' }))
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Open Dispatch when you log in' })).toBeChecked())
    expect(server.requests('POST desktop/login')[0].body).toEqual({ on: true })
    expect(screen.getByRole('radio', { name: 'Number unread' })).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(screen.getByRole('radio', { name: 'A dot' }))
    expect(server.requests('POST settings').at(-1)!.body).toEqual({ badge: 'dot' })
  })

  it('updates itself where the app can: a switch, a check, and the restart once it is downloaded', async () => {
    const server = inbox()
    server.desktop = { quickLook: false, mailApp: null, updates: { status: 'idle', version: '0.2.0' } }
    await start(server)
    await waitFor(() => expect(server.requests('GET desktop')[0]?.result).toBeDefined())
    press(',', { metaKey: true })
    expect(screen.getByRole('switch', { name: 'Update Dispatch automatically' })).toBeChecked()
    fireEvent.click(screen.getByRole('switch', { name: 'Update Dispatch automatically' }))
    expect(server.requests('POST settings').at(-1)!.body).toEqual({ autoUpdate: false })
    fireEvent.click(screen.getByRole('button', { name: 'Check for updates' }))
    await waitFor(() => expect(screen.getByText('Dispatch is up to date.', { selector: '.setting-status' })).toBeInTheDocument())
    expect(server.requests('POST desktop/updates')[0].body).toEqual({ action: 'check' })
    emit({ type: 'update', update: { status: 'ready', version: '0.2.0', next: '0.3.0' } })
    expect(await screen.findByText('0.3.0 is downloaded and installs when you quit.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Restart to update' }))
    await waitFor(() => expect(server.requests('POST desktop/updates')[1].body).toEqual({ action: 'install' }))
  })

  it('has no updating where the app cannot', async () => {
    const server = inbox()
    server.desktop = { quickLook: false, mailApp: null }
    await start(server)
    await waitFor(() => expect(server.requests('GET desktop')[0]?.result).toBeDefined())
    press(',', { metaKey: true })
    expect(screen.queryByRole('switch', { name: 'Update Dispatch automatically' })).toBeNull()
  })

  it('offers to make Dispatch the default mail app where it is not', async () => {
    const server = inbox()
    server.desktop = { quickLook: true, mailApp: 'other' }
    await start(server)
    await waitFor(() => expect(server.requests('GET desktop')[0]?.result).toBeDefined())
    press('k', { metaKey: true })
    fireEvent.click(palette().getByText('Make Dispatch the default mail app'))
    await toasted('Mail links open in Dispatch now')
    press('k', { metaKey: true })
    expect(palette().queryByText('Make Dispatch the default mail app')).toBeNull()
  })

  it('offers neither in a browser', async () => {
    const server = await start()
    await waitFor(() => expect(server.requests('GET desktop')[0]?.result).toBeDefined())
    press('k', { metaKey: true })
    expect(palette().queryByText('Make Dispatch the default mail app')).toBeNull()
  })

  it('shows attachments in Quick Look', async () => {
    const server = inbox()
    server.desktop = { quickLook: true, mailApp: 'default' }
    const numbers = server.mail.find((m) => m.messageId === '<numbers@test>')!
    server.bodies.set('<numbers@test>', { attachments: [{ index: 2, filename: 'q3.pdf', contentType: 'application/pdf', size: 900 }] })
    await start(server)
    await waitFor(() => expect(server.requests('GET desktop')[0]?.result).toBeDefined())
    press('Enter')
    fireEvent.click(await screen.findByRole('button', { name: 'Quick Look q3.pdf' }))
    await waitFor(() => expect(server.requests('POST quicklook')).toHaveLength(1))
    expect(server.requests('POST quicklook')[0].body).toEqual({ account: 'a1', folder: 'INBOX', uid: numbers.uid, index: 2 })
    fireEvent.keyDown(screen.getByRole('link', { name: /q3\.pdf/ }), { key: ' ' })
    await waitFor(() => expect(server.requests('POST quicklook')).toHaveLength(2))
  })

  it('saves all of a message’s attachments in one folder, from its button, the palette or ⇧⌘S', async () => {
    const server = inbox()
    server.desktop = { quickLook: false, mailApp: null, saveAll: true }
    const numbers = server.mail.find((m) => m.messageId === '<numbers@test>')!
    server.bodies.set('<numbers@test>', {
      attachments: [
        { index: 0, filename: 'q3.pdf', contentType: 'application/pdf', size: 900 },
        { index: 1, filename: 'q3.csv', contentType: 'text/csv', size: 300 },
      ],
    })
    server.on('POST attachments/save', () => ({ folder: 'Downloads', files: ['q3.pdf', 'q3 2.csv'] }))
    await start(server)
    await waitFor(() => expect(server.requests('GET desktop')[0]?.result).toBeDefined())
    press('Enter')
    fireEvent.click(await screen.findByRole('button', { name: 'Save all' }))
    await toasted('Saved 2 files to Downloads')
    expect(server.requests('POST attachments/save')[0].body).toEqual({ account: 'a1', folder: 'INBOX', uid: numbers.uid })
    press('k', { metaKey: true })
    fireEvent.click(palette().getByText('Save all 2 attachments'))
    await waitFor(() => expect(server.requests('POST attachments/save')).toHaveLength(2))
    press('S', { metaKey: true, shiftKey: true })
    await waitFor(() => expect(server.requests('POST attachments/save')).toHaveLength(3))
  })

  it('says nothing when the folder is not picked, and offers no Save all for one attachment', async () => {
    const server = inbox()
    server.desktop = { quickLook: false, mailApp: null, saveAll: true }
    server.bodies.set('<numbers@test>', { attachments: [{ index: 0, filename: 'q3.pdf', contentType: 'application/pdf', size: 900 }] })
    await start(server)
    await waitFor(() => expect(server.requests('GET desktop')[0]?.result).toBeDefined())
    press('Enter')
    await screen.findByRole('link', { name: /q3\.pdf/ })
    expect(screen.queryByRole('button', { name: 'Save all' })).toBeNull()
    press('k', { metaKey: true })
    fireEvent.click(palette().getByText('Save the attachment'))
    await waitFor(() => expect(server.requests('POST attachments/save')).toHaveLength(1))
    expect(screen.queryByRole('status')).toBeNull()
  })
})

describe('printing', () => {
  async function reading(desktop: { print?: boolean; pdf?: boolean }) {
    const server = inbox()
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
    fireEvent.click(palette().getByText('Save as PDF'))
    await waitFor(() => expect(clicked).toEqual([{ download: 'Quarterly numbers.pdf', href: 'blob:pdf' }]))
    expect((server.requests('POST pdf')[0].body as { html: string }).html).toContain('The numbers are in.')
  })

  it('offers neither in a browser', async () => {
    const server = await reading({})
    press('p', { metaKey: true })
    press('k', { metaKey: true })
    expect(palette().queryByText('Print')).toBeNull()
    expect(palette().queryByText('Save as PDF')).toBeNull()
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

  it('saves the message being read as .eml, and its whole conversation, Sent too, as mbox', async () => {
    const server = await start()
    const clicked = downloads()
    press('j')
    press('Enter')
    await waitFor(() => expect(document.querySelectorAll('.conversation .message')).toHaveLength(3))
    runCommand('Save this message as .eml')
    const last = server.mail.find((m) => m.messageId === '<lunch-3@test>')!
    expect(clicked[0]).toBe(`/api/eml?account=a1&folder=INBOX&uid=${last.uid}&token=`)
    runCommand('Save conversation as mbox')
    const url = new URL(clicked[1], 'http://localhost')
    expect(url.pathname).toBe('/api/mbox')
    expect(url.searchParams.get('name')).toBe('Lunch on Friday?')
    expect(JSON.parse(url.searchParams.get('items')!).map((i: { folder: string }) => i.folder).sort()).toEqual(['INBOX', 'INBOX', 'Sent'])
  })

  it('exports the folder shown, and imports files picked into it, saying how many went in', async () => {
    const server = twoAccounts()
    server.on('POST import', (call) => ({ imported: call.params.get('folder') === 'Archive' ? 1240 : 0, skipped: 3, failed: 0 }))
    await start(server)
    const clicked = downloads()
    openFolder('me@example.com', 'Done')
    runCommand('Export Done as mbox')
    expect(clicked).toEqual(['/api/mbox?account=a1&folder=Archive&name=Done&token='])
    runCommand('Import mail into Done')
    const input = screen.getByLabelText('Mail to import') as HTMLInputElement
    const file = new File(['From x Tue Oct 20 07:30:00 2026\n'], 'Inbox.mbox')
    fireEvent.change(input, { target: { files: [file] } })
    await waitFor(() => expect(toast()).toHaveTextContent('1,240 messages imported into Done (3 already there)'))
    const [call] = server.requests('POST import')
    expect([call.params.get('account'), call.params.get('folder'), call.body]).toEqual(['a1', 'Archive', file])
  })

  it('imports mail files dropped on the window into the folder shown, and attaches any other', async () => {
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
    expect(document.querySelector('.files-over')).toHaveTextContent('Drop to write a message with them')
    fireEvent.drop(app, dropped(pdf))
    expect(await screen.findByText('plan.pdf')).toBeInTheDocument()
    expect(server.requests('POST import')).toHaveLength(1)
  })

  it('names the folder an Outlook archive was imported into after it, and opens the one in it with the most mail', async () => {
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

  it('gives a conversation dragged out to the Finder as a file: one message as .eml, more as mbox, without the token', async () => {
    const server = inbox()
    server.desktop = { quickLook: false, mailApp: null, filesKey: 'files-key' }
    await start(server)
    await waitFor(() => expect(server.requests('GET desktop')[0]?.result).toBeDefined())
    const dragged = (subject: string) => {
      const data: Record<string, string> = {}
      const row = screen.getByText(subject, { selector: '.subject' }).closest<HTMLElement>('.row')!
      fireEvent.dragStart(row, { dataTransfer: { setData: (type: string, value: string) => (data[type] = value), setDragImage: vi.fn(), effectAllowed: '' } })
      return data.DownloadURL
    }
    const numbers = server.mail.find((m) => m.subject === 'Quarterly numbers')!
    expect(dragged('Quarterly numbers')).toBe(`message/rfc822:Quarterly numbers.eml:http://localhost:3000/api/eml?account=a1&folder=INBOX&uid=${numbers.uid}&key=files-key`)
    const [type, name, ...address] = dragged('Lunch on Friday?').split(':')
    expect([type, name]).toEqual(['application/mbox', 'Lunch on Friday.mbox'])
    const url = new URL(address.join(':'))
    expect([url.pathname, url.searchParams.get('key'), url.searchParams.get('token')]).toEqual(['/api/mbox', 'files-key', null])
    expect(JSON.parse(url.searchParams.get('items')!)).toHaveLength(2)
  })

  it('imports into an account’s inbox, shown without a folder named', async () => {
    const server = twoAccounts()
    server.on('POST import', () => ({ imported: 2, skipped: 0, failed: 0 }))
    await start(server)
    openFolder('me@example.com')
    runCommand('Import mail into Inbox')
    fireEvent.change(screen.getByLabelText('Mail to import') as HTMLInputElement, { target: { files: [new File(['From: a'], 'a.eml')] } })
    await waitFor(() => expect(toast()).toHaveTextContent('2 messages imported into Inbox'))
    expect(server.requests('POST import')[0].params.get('folder')).toBe('INBOX')
  })

  it('offers no import where mail has no one folder to go to, as in All accounts', async () => {
    await start(twoAccounts())
    press('k', { metaKey: true })
    fireEvent.change(screen.getByPlaceholderText('Type a command or folder…'), { target: { value: 'Import' } })
    expect(paletteItems().filter((i) => i?.startsWith('Import mail'))).toEqual([])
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
    expect(await screen.findByRole('dialog', { name: 'AI, with your own key' })).toHaveTextContent('1 of 6')
    fireEvent.click(within(card()).getByRole('button', { name: 'Continue' }))
    expect(screen.getByRole('dialog', { name: 'Ask your mail' })).toHaveTextContent('In the list, ⌘J asks all your mail a question')
    fireEvent.click(within(card()).getByRole('button', { name: 'Continue' }))
    fireEvent.click(within(card()).getByRole('button', { name: 'Continue' }))
    expect(screen.getByRole('dialog', { name: 'Write with AI' })).toBeInTheDocument()
    fireEvent.click(within(card()).getByRole('button', { name: 'Continue' }))
    fireEvent.click(within(card()).getByRole('button', { name: 'Continue' }))
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Settings → AI' })).getByRole('button', { name: 'Set up AI' }))
    expect(await screen.findByRole('switch', { name: /Enable AI features/ })).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'Settings → AI' })).toBeNull()
  })

  it('tours AI once it is ready, each step that asks for a key going on once pressed', async () => {
    const server = ready(inbox())
    await start(server)
    server.on('POST ai/summary', () => lines({ text: 'Lunch on Friday.' }))
    press('k', { metaKey: true })
    fireEvent.click(screen.getByText('Tour: AI'))
    expect(await screen.findByRole('dialog', { name: 'Ask your mail' })).toHaveTextContent('1 of 7')
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Continue' }))
    expect(screen.getByRole('dialog', { name: 'A conversation in three lines' })).toBeInTheDocument()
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

  it('goes between them with ⌘1, ⌘2 and on', async () => {
    await start(splitInbox())
    await waitFor(() => expect(subjects()).toEqual(['Lunch on Friday?']))
    press('2', { metaKey: true, code: 'Digit2' })
    await waitFor(() => expect(subjects()).toEqual(['Quarterly numbers']))
    press('1', { metaKey: true, code: 'Digit1' })
    await waitFor(() => expect(subjects()).toEqual(['Lunch on Friday?']))
    // No fourth tab: nothing happens.
    press('4', { metaKey: true, code: 'Digit4' })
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
    fireEvent.click(within(lunch.closest('.saved-search-edit') as HTMLElement).getByRole('checkbox'))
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
