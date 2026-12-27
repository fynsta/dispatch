import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { account, day, emit, FakeServer, FOLDERS, mail, Refusal } from '../../test/fake-backend'
import { firstShown, runCommand } from '../../test/app'
import { App } from './App'

const me = account('a1', 'me@example.com', 'Me')
const anna = { name: 'Anna Schmidt', address: 'anna@example.com' }
const ben = { name: 'Ben Okafor', address: 'ben@example.com' }
const news = { name: 'Weekly', address: 'news@weekly.example' }

function inbox() {
  return new FakeServer({
    accounts: [me],
    mail: [
      mail({ subject: 'Offsite', messageId: '<off-1@test>', from: anna, seen: true, date: day(5) }),
      mail({ subject: 'Re: Offsite', messageId: '<off-2@test>', parents: ['<off-1@test>'], from: ben, seen: true, date: day(6) }),
      mail({ subject: 'Re: Offsite', messageId: '<off-3@test>', parents: ['<off-1@test>', '<off-2@test>'], from: anna, seen: true, date: day(7) }),
      mail({ subject: 'This week', messageId: '<week@test>', from: news, bulk: true, date: day(8) }),
      mail({ subject: 'Lunch?', messageId: '<lunch@test>', from: ben, date: day(9) }),
    ],
  })
}

async function start(server = inbox()) {
  server.install()
  render(<App />)
  await waitFor(() => {
    expect(server.requests('GET messages')[0]?.result).toBeDefined()
    expect(document.querySelector('.list-row, .empty')).toBeTruthy()
  })
  return server
}

const subjects = () => [...document.querySelectorAll('.list-row .subject')].map((s) => s.textContent)
const press = (key: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(window, { key, ...init })
const toast = () => screen.getByRole('status')
function search(text: string) {
  press('/')
  const field = screen.getByRole('combobox', { name: 'Search' })
  fireEvent.change(field, { target: { value: text } })
  fireEvent.submit(field)
}
async function command(text: string) {
  press('k', { metaKey: true })
  await userEvent.type(screen.getByPlaceholderText('Type a command or folder…'), text)
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('mute', () => {
  it('mutes with ⇧M, and Z unmutes', async () => {
    const server = await start()
    press('j')
    press('j')
    press('M', { shiftKey: true })
    await waitFor(() => expect(toast()).toHaveTextContent('Muted and marked done'))
    expect(subjects()).toEqual(['Lunch?', 'This week'])
    const [{ body }] = server.requests('POST mute')
    expect(body.threads).toEqual([
      expect.objectContaining({ subject: 'Offsite', threadId: null, ids: ['<off-1@test>', '<off-2@test>', '<off-3@test>'] }),
    ])
    expect(body.threads[0].items).toHaveLength(3)
    press('z')
    await waitFor(() => expect(server.requests('POST unmute')).toHaveLength(1))
    await waitFor(() => expect(subjects()).toEqual(['Lunch?', 'This week', 'Offsite']))
    expect(server.muted).toEqual([])
  })

  it('shows a muted conversation as muted, and ⇧M unmutes it', async () => {
    const server = inbox()
    server.muted = [{ id: 'm1', accountId: 'a1', threadId: null, ids: ['<off-1@test>'], subject: 'Offsite' }]
    await start(server)
    press('j')
    press('j')
    press('Enter')
    await waitFor(() => screen.getByText('Muted'))
    screen.getByRole('button', { name: 'Unmute' })
    press('M', { shiftKey: true })
    await waitFor(() => expect(toast()).toHaveTextContent('Unmuted'))
    expect(server.requests('POST mute')).toHaveLength(0)
    await waitFor(() => expect(screen.queryByText('Muted')).toBeNull())
  })

  it('mutes again with Z what ⇧M unmuted', async () => {
    const server = inbox()
    server.muted = [{ id: 'm1', accountId: 'a1', threadId: null, ids: ['<off-1@test>'], subject: 'Offsite' }]
    await start(server)
    press('j')
    press('j')
    press('Enter')
    await waitFor(() => screen.getByText('Muted'))
    press('M', { shiftKey: true })
    await waitFor(() => expect(toast()).toHaveTextContent('Unmuted'))
    await waitFor(() => expect(screen.queryByText('Muted')).toBeNull())
    press('z')
    await waitFor(() => screen.getByText('Muted'))
    expect(server.requests('POST mute')[0].body.threads).toEqual([expect.objectContaining({ subject: 'Offsite', ids: ['<off-1@test>', '<off-2@test>', '<off-3@test>'] })])
  })
})

describe('while the server does what was done', () => {
  function slow(server: FakeServer, route: string) {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const original = (server as unknown as { routes: Record<string, (call: unknown) => unknown> }).routes[route]
    server.on(route, async (call) => (await gate, original(call) as never))
    return release
  }
  async function announced(server: FakeServer) {
    const asked = server.requests('GET messages').length
    emit({ type: 'mail', accountId: 'a1' })
    await waitFor(() => expect(server.requests('GET messages').length).toBeGreaterThan(asked))
    await new Promise((r) => setTimeout(r, 50))
  }

  it('keeps a conversation marked done out of the list', async () => {
    const server = await start()
    const release = slow(server, 'POST move')
    press('j')
    press('e')
    await waitFor(() => expect(subjects()).toHaveLength(2))
    await announced(server)
    expect(subjects()).toHaveLength(2)
    release()
    await new Promise((r) => setTimeout(r, 100))
    expect(subjects()).toHaveLength(2)
  })

  it('drops a conversation from the list once it has left the folder elsewhere', async () => {
    const server = await start()
    const offsite = () => subjects().some((s) => s?.includes('Offsite'))
    expect(offsite()).toBe(true)
    server.mail = server.mail.filter((m) => !m.subject.includes('Offsite'))
    await announced(server)
    await waitFor(() => expect(offsite()).toBe(false))
  })

  it('counts mail read in the sidebar at once', async () => {
    const server = await start()
    const count = () => document.querySelector('.sidebar .count')?.textContent
    await waitFor(() => expect(count()).toBe('2'))
    const release = slow(server, 'POST flag')
    press('j')
    press('U', { shiftKey: true })
    await waitFor(() => expect(document.querySelectorAll('.list-row.unread')).toHaveLength(1))
    expect(count()).toBe('1')
    release()
    await waitFor(() => expect(server.requests('GET unread').length).toBeGreaterThan(1))
    expect(count()).toBe('1')
  })

  it('takes a star back when the server can’t set it', async () => {
    const server = await start()
    server.on('POST flag', () => {
      throw new Refusal('me@example.com can’t be reached.')
    })
    press('s')
    expect(document.querySelectorAll('.list-row .star-slot .star')).toHaveLength(1)
    await waitFor(() => expect(toast()).toHaveTextContent('me@example.com can’t be reached.'))
    await waitFor(() => expect(document.querySelectorAll('.list-row .star-slot .star')).toHaveLength(0))
    press('z')
    await waitFor(() => expect(toast()).toHaveTextContent('Nothing to undo'))
    expect(server.requests('POST flag')).toHaveLength(1)
  })

  it('counts unread mail as the server last said', async () => {
    const server = await start()
    const count = () => document.querySelector('.sidebar .count')?.textContent
    await waitFor(() => expect(count()).toBe('2'))
    const original = (server as unknown as { routes: Record<string, (call: unknown) => unknown> }).routes['GET unread']
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const late = original({})
    server.on('GET unread', async () => (await gate, late as never))
    emit({ type: 'mail', accountId: 'a1' })
    server.mail = server.mail.map((m) => (m.subject === 'Lunch?' ? { ...m, seen: true } : m))
    server.on('GET unread', original as never)
    emit({ type: 'mail', accountId: 'a1' })
    await waitFor(() => expect(count()).toBe('1'))
    release()
    await new Promise((r) => setTimeout(r, 50))
    expect(count()).toBe('1')
  })

  it('keeps a star as it was set', async () => {
    const server = await start()
    const release = slow(server, 'POST flag')
    press('s')
    expect(document.querySelectorAll('.list-row .star-slot .star')).toHaveLength(1)
    await announced(server)
    expect(document.querySelectorAll('.list-row .star-slot .star')).toHaveLength(1)
    release()
    await new Promise((r) => setTimeout(r, 100))
    expect(document.querySelectorAll('.list-row .star-slot .star')).toHaveLength(1)
  })
})

describe('an account without a Done folder', () => {
  const foldersListed = () => waitFor(() => expect([...document.querySelectorAll('.item .name')].map((name) => name.textContent)).toContain('Trash'))
  async function startWithout() {
    const server = inbox()
    server.folders.a1 = FOLDERS.filter((f) => f.role !== 'archive')
    await start(server)
    await foldersListed()
    press('j')
    return server
  }
  const question = () => screen.queryByRole('alertdialog', { name: 'Make a Done folder for me@example.com?' })
  const answer = (name: RegExp) => fireEvent.click(within(question()!).getByRole('button', { name }))

  it('asks to make one, then marks done, which Z undoes', async () => {
    const server = await startWithout()
    press('e')
    expect(question()).toBeInTheDocument()
    expect(subjects()).toHaveLength(3)
    answer(/^Make folder/)
    await waitFor(() => expect(toast()).toHaveTextContent('Marked done'))
    expect(server.requests('POST folders/done')).toHaveLength(1)
    expect(subjects()).toHaveLength(2)
    press('z')
    await waitFor(() => expect(subjects()).toHaveLength(3))
    press('e')
    expect(question()).toBeNull()
    await waitFor(() => expect(subjects()).toHaveLength(2))
  })

  it('leaves mail alone when told not to', async () => {
    const server = await startWithout()
    press('e')
    answer(/^Cancel/)
    expect(question()).toBeNull()
    expect(subjects()).toHaveLength(3)
    expect(server.requests('POST move')).toHaveLength(0)
    press('z')
    expect(toast()).toHaveTextContent('Nothing to undo')
  })

  it('asks before muting too', async () => {
    const server = await startWithout()
    press('M', { shiftKey: true })
    expect(server.requests('POST mute')).toHaveLength(0)
    answer(/^Make folder/)
    await waitFor(() => expect(toast()).toHaveTextContent('Muted and marked done'))
  })

  it('says why when the folder can’t be made', async () => {
    const server = await startWithout()
    server.on('POST folders/done', () => {
      throw new Refusal('The server refused the folder.')
    })
    press('e')
    answer(/^Make folder/)
    await waitFor(() => expect(toast()).toHaveTextContent('The server refused the folder.'))
    expect(subjects()).toHaveLength(3)
  })

  it('unsubscribes without asking for one', async () => {
    const server = await startWithout()
    press('u', { metaKey: true })
    await waitFor(() => expect(toast()).toHaveTextContent(/^Unsubscribed from [^,]+$/))
    expect(question()).toBeNull()
    expect(server.requests('POST move')).toHaveLength(0)
  })

  it('leaves only its own mail when unsubscribing from several', async () => {
    const server = inbox()
    server.accounts.push(account('a2', 'two@example.com'))
    server.folders.a2 = FOLDERS.filter((f) => f.role !== 'archive')
    server.mail.push(mail({ accountId: 'a2', subject: 'Autumn sale', messageId: '<sale@test>', from: news, date: day(10) }))
    await start(server)
    await foldersListed()
    press('a', { metaKey: true })
    press('u', { metaKey: true })
    await waitFor(() => expect(toast()).toHaveTextContent('Unsubscribed from 4 and marked 3 of them done'))
    expect(subjects()).toEqual(['Autumn sale'])
  })
})

describe('a shared folder whose Done folder isn’t shared', () => {
  it('greys Done out and says why', async () => {
    const server = inbox()
    const team = { path: 'Shared/team@example.com', name: 'team@example.com', role: null, parent: null, shared: { owner: 'team@example.com', inbox: true, role: 'inbox' }, rights: 'lrswite' }
    server.folders.a1 = [...FOLDERS, team]
    server.mail.push(mail({ subject: 'Refund', folder: team.path, from: anna, date: day(10) }))
    await start(server)
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Accounts' })).getByRole('button', { name: /team@example.com/ }))
    await waitFor(() => expect(subjects()).toEqual(['Refund']))
    press('j')
    expect(within(firstShown('header.top')!).getByRole('button', { name: 'Done' })).toBeDisabled()
    press('e')
    expect(toast()).toHaveTextContent('Mail here can’t be marked done, as its Done folder isn’t shared with you.')
    expect(server.requests('POST move')).toHaveLength(0)
  })
})

describe('a folder another user shares to be read only', () => {
  const support = { path: 'Shared/team@example.com/Support', name: 'Support', role: null, parent: 'Shared/team@example.com', shared: { owner: 'team@example.com', inbox: false }, rights: 'lrs' }

  async function startIn() {
    const server = inbox()
    server.folders.a1 = [{ path: 'INBOX', name: 'INBOX', role: 'inbox' }, { path: 'Archive', name: 'Archive', role: 'archive' }, { path: 'Trash', name: 'Trash', role: 'trash' }, support]
    server.mail.push(mail({ subject: 'Refund for order 1182', folder: support.path, from: anna, date: day(10) }))
    await start(server)
    const nav = screen.getByRole('navigation', { name: 'Accounts' })
    expect(within(nav).getByText('Shared')).toBeInTheDocument()
    fireEvent.click(within(nav).getByRole('button', { name: /Support/ }))
    await waitFor(() => expect(subjects()).toEqual(['Refund for order 1182']))
    return server
  }

  it('counts its own unread beside it, apart from the inbox’s', async () => {
    await startIn()
    const row = within(screen.getByRole('navigation', { name: 'Accounts' })).getByRole('button', { name: /Support/ })
    await waitFor(() => expect(row).toHaveTextContent('1'))
    press('j')
    press('u', { shiftKey: true })
    await waitFor(() => expect(row).not.toHaveTextContent('1'))
  })

  it('is listed under Shared, whose it is said on hover', async () => {
    await startIn()
    expect(within(screen.getByRole('navigation', { name: 'Accounts' })).getByRole('button', { name: /Support/ })).toHaveAttribute('title', 'Shared by team@example.com · Read only')
  })

  it('keeps its mail where it is', async () => {
    const server = await startIn()
    press('j')
    press('e')
    expect(toast()).toHaveTextContent('You may read mail in Support, but not move or delete it.')
    press('#')
    press('v')
    expect(server.requests('POST move')).toHaveLength(0)
    press('m', { shiftKey: true })
    expect(toast()).toHaveTextContent('Mail others share with you can’t be muted.')
    expect(subjects()).toEqual(['Refund for order 1182'])
    fireEvent.contextMenu(firstShown('.list-row')!)
    const menu = screen.getByRole('menu')
    expect(within(menu).queryByText('Done')).toBeNull()
    expect(within(menu).queryByText('Delete')).toBeNull()
    expect(within(menu).queryByText('Move to folder…')).toBeNull()
    expect(within(menu).getByText('Mark read')).toBeInTheDocument()
    expect(within(menu).queryByText('Star')).toBeNull()
    expect(within(menu).getByText('Snooze for me…')).toBeInTheDocument()
  })

  it('is not offered to rename or delete from ⌘K, as its menu doesn’t', async () => {
    await startIn()
    runCommand('Rename folder')
    expect(toast()).toHaveTextContent('No folders of your own yet')
    runCommand('Delete folder')
    expect(toast()).toHaveTextContent('No folders of your own yet')
  })

  it('has no row buttons that would move or star its mail', async () => {
    await startIn()
    const row = within(firstShown('.list-row')!)
    expect(row.getByRole('button', { name: 'Done' })).toBeDisabled()
    expect(row.getByRole('button', { name: 'Delete' })).toBeDisabled()
    expect(row.getByRole('button', { name: 'Star' })).toBeDisabled()
  })

  it('snoozes for the user alone', async () => {
    const server = await startIn()
    press('j')
    press('h')
    await userEvent.type(screen.getByPlaceholderText(/^Snooze until…/), 'tomorrow 9am{Enter}')
    await waitFor(() => expect(server.requests('POST snooze')).toHaveLength(1))
    await waitFor(() => expect(toast()).toHaveTextContent(/^Snoozed for you until/))
    expect(subjects()).toEqual([])
  })
})

describe('reading', () => {
  const focused = () => document.querySelector('[data-focused] strong')?.textContent
  const open = () => document.querySelectorAll('section.reader-message').length

  it('goes between messages with N and P', async () => {
    await start()
    press('j')
    press('j')
    press('Enter')
    await waitFor(() => expect(document.querySelectorAll('.reader-message')).toHaveLength(3))
    expect([focused(), open()]).toEqual(['Anna Schmidt', 1])
    press('p')
    expect([focused(), open()]).toEqual(['Ben Okafor', 2])
    press('n')
    expect(focused()).toBe('Anna Schmidt')
    press('o')
    expect(open()).toBe(3)
    press('o')
    expect(open()).toBe(1)
  })

  it('finds in the conversation with ⌘F', async () => {
    await start()
    press('j')
    press('j')
    press('Enter')
    await waitFor(() => expect(document.querySelectorAll('.reader-message')).toHaveLength(3))
    press('f', { metaKey: true, code: 'KeyF' })
    const field = screen.getByRole('textbox', { name: 'Find' })
    expect(field).toHaveFocus()
    fireEvent.change(field, { target: { value: 'offsite' } })
    await waitFor(() => expect(screen.getByRole('search', { name: 'Find' })).toHaveTextContent('1 of 3'))
    fireEvent.keyDown(field, { key: 'Escape' })
    expect(screen.queryByRole('search', { name: 'Find' })).toBeNull()
    expect(document.querySelectorAll('.reader-message')).toHaveLength(3)
  })

  it('shows a message as it came', async () => {
    const server = await start()
    await command('original{Enter}')
    await waitFor(() => expect(document.querySelector('.source pre')).toHaveTextContent('Subject: Lunch?'))
    expect(server.requests('GET source')[0].params.get('uid')).toBe(String(server.mail.find((m) => m.subject === 'Lunch?')!.uid))
    press('Escape')
    expect(document.querySelector('.source')).toBeNull()
  })
})

describe('triage in ⌘K', () => {
  async function offered(text: string) {
    press('k', { metaKey: true })
    const field = screen.getByPlaceholderText('Type a command or folder…')
    await userEvent.clear(field)
    await userEvent.type(field, text)
    const items = [...document.querySelectorAll('.palette-item')].map((i) => `${i.querySelector('span')?.textContent} ${i.querySelector('kbd')?.textContent ?? ''}`.trim())
    press('Escape')
    return items
  }

  it('finds the commands for the conversation under the cursor', async () => {
    await start()
    press('j')
    expect(await offered('archive')).toContain('Done E')
    expect(await offered('erledigt')).toContain('Done E')
    expect(await offered('star')).toContain('Star S')
    expect(await offered('flag')).toContain('Star S')
    expect(await offered('mark read')).toContain('Mark read ⇧U')
    expect(await offered('ungelesen')).toContain('Mark read ⇧U')
    expect(await offered('trash')).toContain('Delete #')
  })

  it('runs them on the conversation under the cursor', async () => {
    const server = await start()
    press('j')
    await command('star{Enter}')
    await waitFor(() => expect(toast()).toHaveTextContent('Starred'))
    expect(server.requests('POST flag')[0].body).toEqual(expect.objectContaining({ flag: 'starred', value: true }))
    await command('archive{Enter}')
    await waitFor(() => expect(toast()).toHaveTextContent('Marked done'))
    expect(server.requests('POST move')[0].body).toEqual(expect.objectContaining({ to: 'archive' }))
  })
})

describe('reminders', () => {
  it('lists what waits for a reply, to stop waiting', async () => {
    const server = inbox()
    server.reminders = [{ id: 'r1', at: day(30), accountId: 'a1', to: 'anna@example.com', subject: 'Contract' }]
    await start(server)
    await waitFor(() => expect(server.requests('GET reminders')).toHaveLength(1))
    await command('stop waiting{Enter}')
    await waitFor(() => expect(toast()).toHaveTextContent('No longer waiting for a reply'))
    expect(server.requests('POST unremind')[0].body).toEqual({ id: 'r1' })
    expect(server.reminders).toEqual([])
  })
})

describe('labels', () => {
  const gmail = { ...account('g1', 'me@gmail.com', 'Me'), kind: 'google' as const }
  function labelled() {
    const server = new FakeServer({
      accounts: [gmail],
      mail: [
        mail({ accountId: 'g1', subject: 'Flights to Lisbon', messageId: '<fl@test>', threadId: 't1', from: anna, labels: ['Work'], date: day(8) }),
        mail({ accountId: 'g1', subject: 'Lunch?', messageId: '<lunch@test>', threadId: 't2', from: ben, labels: [], date: day(9) }),
      ],
    })
    server.folders.g1 = [
      { path: 'INBOX', name: 'Inbox', role: 'inbox' },
      { path: '[Gmail]/All Mail', name: 'All Mail', role: 'all' },
      { path: '[Gmail]/Important', name: 'Important', role: null },
      { path: 'Travel', name: 'Travel', role: null },
      { path: 'Work', name: 'Work', role: null, color: '#16a766' },
    ]
    return server
  }
  const labelsOf = (subject: string) =>
    [...[...document.querySelectorAll('.list-row')].find((r) => r.querySelector('.subject')?.textContent === subject)!.querySelectorAll('.tag.label')].map((t) => t.textContent)
  const choices = () => [...document.querySelectorAll('.palette-item')].map((i) => `${i.querySelector('.check[data-on]') ? '✓' : '·'} ${i.querySelector('span:not(.check)')?.textContent}`)

  it('lists a Gmail account’s labels in the sidebar under Labels', async () => {
    await start(labelled())
    const nav = document.querySelector<HTMLElement>('nav.sidebar')!
    expect([...nav.querySelectorAll('.sidebar-heading')].map((h) => h.textContent)).toEqual(['Labels'])
    const rowOf = (name: string) => [...nav.querySelectorAll('.item')].find((i) => i.querySelector('.name')?.textContent === name)!
    expect(rowOf('Travel').querySelector('.label-icon')).not.toBeNull()
    expect(rowOf('Work').querySelector<HTMLElement>('.label-icon')!.style.getPropertyValue('--label')).toBe('#0f9d58')
    expect(rowOf('Important').querySelector('.label-icon')).toBeNull()
  })

  it('shows a conversation’s labels, and L puts more on it without moving it, Z takes them off', async () => {
    const server = await start(labelled())
    expect(labelsOf('Flights to Lisbon')).toEqual(['Work'])
    press('j')
    press('l')
    expect(screen.getByPlaceholderText('Label as…')).toBeInTheDocument()
    expect(choices()).toEqual(['· Travel', '✓ Work'])
    fireEvent.click(within(document.querySelector<HTMLElement>('.palette')!).getByText('Travel'))
    await waitFor(() => expect(server.requests('POST labels')).toHaveLength(1))
    expect(server.requests('POST labels')[0].body).toEqual({
      accountId: 'g1',
      conversations: [{ threadId: 't1', ids: ['<fl@test>'], subject: 'Flights to Lisbon' }],
      add: ['Travel'],
      remove: [],
    })
    expect(labelsOf('Flights to Lisbon')).toEqual(['Travel', 'Work'])
    expect(subjects()).toEqual(['Lunch?', 'Flights to Lisbon'])
    expect(choices()).toEqual(['✓ Travel', '✓ Work'])
    fireEvent.click(within(document.querySelector<HTMLElement>('.palette')!).getByText('Work'))
    await waitFor(() => expect(server.requests('POST labels')).toHaveLength(2))
    expect(server.requests('POST labels')[1].body).toMatchObject({ add: [], remove: ['Work'] })
    expect(labelsOf('Flights to Lisbon')).toEqual(['Travel'])
    press('Escape')
    press('z')
    await waitFor(() => expect(labelsOf('Flights to Lisbon')).toEqual(['Travel', 'Work']))
    expect(server.requests('POST labels')[2].body).toMatchObject({ add: ['Work'], remove: [] })
  })

  it('starts the list afresh for the next label', async () => {
    const server = await start(labelled())
    press('j')
    press('l')
    await userEvent.type(screen.getByPlaceholderText('Label as…'), 'Trav')
    fireEvent.keyDown(screen.getByPlaceholderText('Label as…'), { key: 'Enter' })
    await waitFor(() => expect(server.requests('POST labels')).toHaveLength(1))
    await waitFor(() => expect(choices()).toEqual(['✓ Travel', '✓ Work']))
    expect(screen.getByPlaceholderText('Label as…')).toHaveValue('')
  })

  it('makes a label by a name no label has, and puts it on', async () => {
    const server = await start(labelled())
    press('j')
    press('j')
    press('l')
    await userEvent.type(screen.getByPlaceholderText('Label as…'), 'Receipts')
    fireEvent.keyDown(screen.getByPlaceholderText('Label as…'), { key: 'Enter' })
    await waitFor(() => expect(server.requests('POST labels')).toHaveLength(1))
    expect(server.requests('POST folders')[0].body).toMatchObject({ accountId: 'g1', name: 'Receipts' })
    expect(server.requests('POST labels')[0].body).toMatchObject({ conversations: [expect.objectContaining({ threadId: 't1' })], add: ['Receipts'] })
    await waitFor(() => expect(choices()).toEqual(['· Travel', '✓ Work', '✓ Receipts']))
  })

  it('shows a label’s list when its label is clicked', async () => {
    const server = labelled()
    server.mail.push(mail({ accountId: 'g1', folder: 'Work', subject: 'Flights to Lisbon', messageId: '<fl@test>', threadId: 't1', from: anna, labels: ['Work'], date: day(8) }))
    await start(server)
    fireEvent.click(within(document.querySelector<HTMLElement>('.list-row .tags')!).getByRole('button', { name: 'Work' }))
    await waitFor(() => expect(server.requests('GET messages').at(-1)!.params.get('folder')).toBe('Work'))
    await waitFor(() => expect(subjects()).toEqual(['Flights to Lisbon']))
    expect(labelsOf('Flights to Lisbon')).toEqual([])
    fireEvent.click(firstShown('.list-row')!)
    await waitFor(() => expect(document.querySelector('.reader-page h1 .tag.label')).toBeTruthy())
    fireEvent.click(within(document.querySelector<HTMLElement>('.reader-page h1')!).getByRole('button', { name: 'Work' }))
    await waitFor(() => expect(document.querySelector('.reader')).toBeNull())
    expect(subjects()).toEqual(['Flights to Lisbon'])
  })

  it('keeps a conversation in its label’s list when E marks it done there, and Z puts it back', async () => {
    const server = labelled()
    server.mail.push(
      mail({ accountId: 'g1', folder: 'Work', subject: 'Flights to Lisbon', messageId: '<fl@test>', threadId: 't1', from: anna, labels: ['Work'], date: day(8) }),
      mail({ accountId: 'g1', folder: 'Work', subject: 'Offsite', messageId: '<off@test>', threadId: 't3', from: ben, labels: ['Work'], date: day(7) }),
    )
    const foldersOf = (subject: string) => server.mail.filter((m) => m.subject === subject).map((m) => m.folder).sort()
    await start(server)
    const selected = () => document.querySelector('.list-row[data-selected] .subject')?.textContent
    fireEvent.click([...document.querySelectorAll('nav.sidebar .item')].find((i) => i.querySelector('.name')?.textContent === 'Work')!)
    await waitFor(() => expect(subjects()).toEqual(['Flights to Lisbon', 'Offsite']))
    expect(selected()).toBe('Flights to Lisbon')
    press('e')
    await waitFor(() => expect(toast()).toHaveTextContent('Marked done'))
    await waitFor(() => expect(server.requests('POST move')).toHaveLength(1))
    expect(subjects()).toEqual(['Flights to Lisbon', 'Offsite'])
    expect(selected()).toBe('Offsite')
    expect(foldersOf('Flights to Lisbon')).toEqual(['Work', '[Gmail]/All Mail'])
    press('z')
    await waitFor(() => expect(toast()).toHaveTextContent('Moved back'))
    expect(foldersOf('Flights to Lisbon')).toEqual(['INBOX', 'Work'])
    expect(subjects()).toEqual(['Flights to Lisbon', 'Offsite'])
    expect(selected()).toBe('Flights to Lisbon')
  })

  it('keeps a conversation in All Mail when moved anywhere but Trash or Spam', async () => {
    const server = labelled()
    server.mail.push(
      mail({ accountId: 'g1', folder: '[Gmail]/All Mail', subject: 'Flights to Lisbon', messageId: '<fl@test>', threadId: 't1', from: anna, labels: ['Work'], date: day(8) }),
      mail({ accountId: 'g1', folder: '[Gmail]/All Mail', subject: 'Offsite', messageId: '<off@test>', threadId: 't3', from: ben, labels: [], date: day(7) }),
    )
    await start(server)
    fireEvent.click([...document.querySelectorAll('nav.sidebar .item')].find((i) => i.querySelector('.name')?.textContent === 'All Mail')!)
    await waitFor(() => expect(subjects()).toEqual(['Flights to Lisbon', 'Offsite']))
    press('v')
    await userEvent.type(screen.getByPlaceholderText('Move to folder…'), 'Travel')
    fireEvent.keyDown(screen.getByPlaceholderText('Move to folder…'), { key: 'Enter' })
    await waitFor(() => expect(server.requests('POST move')).toHaveLength(1))
    expect(subjects()).toEqual(['Flights to Lisbon', 'Offsite'])
    press('#')
    await waitFor(() => expect(server.requests('POST move')).toHaveLength(2))
    expect(subjects()).toEqual(['Offsite'])
  })

  it('labels with ⌥↵ rather than copying within Gmail', async () => {
    const server = await start(labelled())
    press('v')
    await userEvent.type(screen.getByPlaceholderText('Move to folder…'), 'Travel')
    expect(document.querySelector('.palette-item[data-selected]')).toHaveTextContent('Label ⌥↵')
    fireEvent.keyDown(screen.getByPlaceholderText('Move to folder…'), { key: 'Enter', altKey: true })
    await waitFor(() => expect(server.requests('POST labels')[0].body).toMatchObject({ add: ['Travel'], remove: [] }))
    expect(server.requests('POST copy')).toHaveLength(0)
    expect(server.requests('POST move')).toHaveLength(0)
  })

  it('says where there are folders, not labels', async () => {
    await start()
    press('j')
    press('l')
    await waitFor(() => expect(toast()).toHaveTextContent('Only Gmail and Outlook have labels. V moves conversations to a folder.'))
  })

  it('does not toggle a star, read or undo again for a key held down', async () => {
    const server = await start()
    press('j')
    for (const [key, init] of [['s', {}], ['U', { shiftKey: true }]] as const) {
      press(key, init)
      press(key, { ...init, repeat: true })
      press(key, { ...init, repeat: true })
    }
    await waitFor(() => expect(server.requests('POST flag')).toHaveLength(2))
    press('z')
    press('z', { repeat: true })
    await new Promise((r) => setTimeout(r, 50))
    expect(server.requests('POST flag')).toHaveLength(3)
  })

  it('offers to unstar a starred row from its button', async () => {
    const server = await start()
    press('j')
    press('s')
    await waitFor(() => expect(server.requests('POST flag')).toHaveLength(1))
    fireEvent.click(within(firstShown('.list-row[data-selected]')!).getByRole('button', { name: 'Unstar' }))
    await waitFor(() => expect(server.requests('POST flag')[1]?.body).toMatchObject({ flag: 'starred', value: false }))
  })

  it('names the key that moves them as it is set, or none', async () => {
    const server = inbox()
    server.settings = { keys: { move: ['W'] } }
    await start(server)
    press('j')
    press('l')
    await waitFor(() => expect(toast()).toHaveTextContent('Only Gmail and Outlook have labels. W moves conversations to a folder.'))
  })
})

describe('Outlook labels', () => {
  const outlook = { ...account('m1', 'me@outlook.example', 'Me'), kind: 'microsoft' as const }
  function categorised() {
    const server = new FakeServer({
      accounts: [outlook],
      mail: [
        mail({ accountId: 'm1', subject: 'Flights to Lisbon', messageId: '<fl@test>', from: anna, labels: ['Travel'], date: day(8) }),
        mail({ accountId: 'm1', subject: 'Lunch?', messageId: '<lunch@test>', from: ben, labels: [], date: day(9) }),
        mail({ accountId: 'm1', folder: 'Archive', subject: 'Hotel in Porto', messageId: '<porto@test>', from: anna, labels: ['Travel'], date: day(4) }),
      ],
    })
    server.folders.m1 = [
      { path: 'INBOX', name: 'Inbox', role: 'inbox' },
      { path: 'Archive', name: 'Archive', role: 'archive' },
      { path: 'Travel', name: 'Travel', role: null },
    ]
    server.labels.m1 = [
      { name: 'Travel', color: '#4a86e8' },
      { name: 'Work', color: null },
    ]
    return server
  }
  const sidebarRow = (name: string) => [...document.querySelectorAll('nav.sidebar .item')].filter((i) => i.querySelector('.name')?.textContent === name).at(-1) as HTMLElement
  const choices = () => [...document.querySelectorAll('.palette-item')].map((i) => `${i.querySelector('.check[data-on]') ? '✓' : '·'} ${i.querySelector('span:not(.check)')?.textContent}`)

  it('lists an account’s labels apart from its folders, and opens one with its mail from every folder', async () => {
    const server = await start(categorised())
    expect([...document.querySelectorAll('nav.sidebar .sidebar-heading')].map((h) => h.textContent)).toEqual(['Labels'])
    expect(sidebarRow('Travel').querySelector<HTMLElement>('.label-icon')!.style.getPropertyValue('--label')).toBe('#2f6fe0')
    fireEvent.click(sidebarRow('Travel'))
    await waitFor(() => expect(server.requests('GET messages').at(-1)!.params.get('label')).toBe('Travel'))
    expect(server.requests('GET messages').at(-1)!.params.get('folder')).toBeNull()
    await waitFor(() => expect(subjects()).toEqual(['Flights to Lisbon', 'Hotel in Porto']))
  })

  it('labels a conversation with L, and makes a label by a new name', async () => {
    const server = await start(categorised())
    press('j')
    press('l')
    expect(choices()).toEqual(['✓ Travel', '· Work'])
    fireEvent.click(within(document.querySelector<HTMLElement>('.palette')!).getByText('Work'))
    await waitFor(() => expect(server.requests('POST labels')).toHaveLength(1))
    expect(server.requests('POST labels')[0].body).toMatchObject({ accountId: 'm1', conversations: [expect.objectContaining({ ids: ['<fl@test>'] })], add: ['Work'] })
    await waitFor(() => expect(choices()).toEqual(['✓ Travel', '✓ Work']))
    await userEvent.type(screen.getByPlaceholderText('Label as…'), 'Receipts')
    fireEvent.keyDown(screen.getByPlaceholderText('Label as…'), { key: 'Enter' })
    await waitFor(() => expect(server.requests('POST labels')).toHaveLength(2))
    expect(server.requests('POST categories')[0].body).toEqual({ accountId: 'm1', name: 'Receipts' })
    expect(server.requests('POST folders')).toHaveLength(0)
    await waitFor(() => expect(choices()).toEqual(['✓ Travel', '✓ Work', '✓ Receipts']))
  })

  it('renames, colors and deletes a label from its menu in the sidebar', async () => {
    const server = await start(categorised())
    fireEvent.contextMenu(sidebarRow('Travel'))
    expect(screen.getAllByRole('menuitem').map((b) => b.textContent)).toEqual(['Rename…', 'Color…', 'Add to favorites', 'Delete…'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename…' }))
    const field = screen.getByPlaceholderText('New name for Travel…')
    fireEvent.change(field, { target: { value: 'Trips' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    await waitFor(() => expect(server.requests('PATCH categories')[0]?.body).toEqual({ accountId: 'm1', name: 'Travel', to: 'Trips' }))
    await waitFor(() => expect(sidebarRow('Trips')).toBeTruthy())

    fireEvent.contextMenu(sidebarRow('Trips'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Color…' }))
    fireEvent.click(await screen.findByText('Green'))
    await waitFor(() => expect(server.requests('PATCH categories')[1]?.body).toEqual({ accountId: 'm1', name: 'Trips', color: '#16a766' }))

    fireEvent.contextMenu(sidebarRow('Trips'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete…' }))
    expect(await screen.findByText('It comes off all its mail.')).toBeInTheDocument()
    expect(within(screen.getByRole('alertdialog')).getByRole('button', { name: /^Keep/ })).toBeInTheDocument()
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: /^Delete Trips/ }))
    await waitFor(() => expect(server.requests('DELETE categories')[0]?.body).toEqual({ accountId: 'm1', name: 'Trips' }))
    await waitFor(() => expect(sidebarRow('Trips')).toBeUndefined())
  })

  it('keeps a label among the favorites', async () => {
    const server = await start(categorised())
    fireEvent.contextMenu(sidebarRow('Work'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Add to favorites' }))
    await waitFor(() => expect(server.settings.sidebar?.favorites).toEqual([{ account: 'm1', label: 'Work' }]))
    const favorite = await waitFor(() => document.querySelector<HTMLElement>('.sidebar-favorites .item')!)
    expect(favorite.querySelector('.name')!.textContent).toBe('Work')
    fireEvent.click(favorite)
    await waitFor(() => expect(server.requests('GET messages').at(-1)!.params.get('label')).toBe('Work'))
  })

  it('labels conversations dropped on a label', async () => {
    const server = await start(categorised())
    const row = [...document.querySelectorAll<HTMLElement>('.list-row')].find((r) => r.querySelector('.subject')?.textContent === 'Lunch?')!
    fireEvent.dragStart(row, { dataTransfer: { setData: () => {}, setDragImage: () => {} } })
    fireEvent.dragOver(sidebarRow('Work'), { dataTransfer: {} })
    fireEvent.drop(sidebarRow('Work'), { dataTransfer: {} })
    await waitFor(() => expect(server.requests('POST labels')[0]?.body).toMatchObject({ accountId: 'm1', add: ['Work'], remove: [] }))
    expect(server.requests('POST move')).toHaveLength(0)
  })
})
