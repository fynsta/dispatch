import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { day, dropEvents, emit, FakeServer, FOLDERS, mail, occurrence, Refusal, account, type Call } from '../../test/fake-backend'
import { App } from './App'
import { me, anna, ben, inbox, files, twoAccounts, start, addAccount, rows, subjects, selected, picked, toast, title, press, go, reading, field, body, header, searchField, pickCommand, sidebar, railItem, folderItems, runCommand, toasted, typeInPalette, paletteItems, palette, sheet, openFolder, openAccountMenu, openAccountSettings, dragTo, chipNames } from '../../test/app'
import { applyAppearance } from './appearance'
import { setLanguage } from './i18n'
import type { Summary } from '../../server/api/mail.ts'
import { version } from '../../package.json'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const doha = { airline: 'QR', number: '124', from: { code: 'ZRH' }, to: { code: 'DOH', city: 'Doha' }, departs: '2026-12-09T15:10', span: { start: '2026-12-09T14:10:00.000Z', end: '2026-12-09T19:50:00.000Z', timeZone: 'Europe/Zurich', endTimeZone: 'Asia/Qatar' } }
const beforeDoha = () => vi.useFakeTimers({ toFake: ['Date'], now: new Date(day(20)) })

const firstRun = () => new FakeServer({ accounts: [], mail: [mail({ subject: 'Hello there', from: anna }), mail({ subject: 'Second one', from: anna, date: day(1) })] })
const usedFor = () => screen.findByRole('alertdialog', { name: 'Use Dispatch for' })
const calendarSaves = (server: FakeServer) => server.requests('POST settings').filter((c) => 'calendar' in c.body)

describe('starting', () => {
  it('keeps the license and source in About', async () => {
    await start(inbox())
    pickCommand('About Dispatch')
    const about = screen.getByRole('dialog', { name: 'About Dispatch' })
    expect(about).toHaveTextContent(`Version ${version}`)
    expect(within(about).getByRole('link', { name: 'AGPL-3.0-or-later' })).toHaveAttribute('href', 'https://www.gnu.org/licenses/agpl-3.0.html')
    expect(within(about).getByRole('link', { name: 'Source code' })).toHaveAttribute('href', '/source')
    fireEvent.keyDown(about, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'About Dispatch' })).toBeNull()
  })
  it('welcomes a first run without accounts', async () => {
    await start(new FakeServer({ accounts: [] }))
    expect(screen.getByRole('textbox', { name: 'Your email address' })).toBeInTheDocument()
  })

  it('asks what Dispatch is for once the first account is added, before the tour', async () => {
    await start(firstRun())
    await addAccount()
    expect(within(await usedFor()).getAllByRole('button').map((b) => b.textContent)).toEqual(['Mail only M', 'Mail and Calendar C'])
    expect(document.querySelector('.tour')).toBeNull()
  })

  it('turns the calendar off for mail only, then tours the window', async () => {
    const server = firstRun()
    await start(server)
    await addAccount()
    fireEvent.keyDown(await usedFor(), { key: 'm' })
    expect(await screen.findByRole('dialog', { name: 'Your inbox' })).toBeInTheDocument()
    await waitFor(() => expect(calendarSaves(server).map((c) => c.body)).toEqual([{ calendar: false }]))
    expect(railItem(/^Tasks/)).toBeInTheDocument()
    expect(within(document.querySelector<HTMLElement>('.section-rail')!).queryByRole('button', { name: /^Calendar/ })).toBeNull()
  })

  it.each([
    ['Mail and Calendar', 'c'],
    ['Esc', 'Escape'],
  ])('leaves the calendar on after %s, then tours the window', async (_, key) => {
    const server = firstRun()
    await start(server)
    await addAccount()
    fireEvent.keyDown(await usedFor(), { key })
    expect(await screen.findByRole('dialog', { name: 'Your inbox' })).toBeInTheDocument()
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(railItem(/^Calendar/)).toBeInTheDocument()
    expect(calendarSaves(server)).toEqual([])
  })

  it.each<[string, () => void, () => void]>([
    ['⌘K', () => press('k', { metaKey: true }), () => fireEvent.keyDown(palette().getByRole('combobox'), { key: 'Escape' })],
    ['⌘,', () => press(',', { metaKey: true }), () => fireEvent.click(sheet().getByTitle('Close Esc'))],
    ['a menu command', () => emit({ type: 'command', id: 'shortcuts' }), () => fireEvent.keyDown(screen.getByRole('dialog', { name: 'Keyboard shortcuts' }), { key: 'Escape' })],
    ['a link to a new message', () => emit({ type: 'mailto', url: 'mailto:anna@example.com' }), () => fireEvent.keyDown(body(), { key: 'Escape', keyCode: 27 })],
  ])('asks what Dispatch is for again once what %s opened is closed', async (_, open, close) => {
    await start(firstRun())
    await addAccount()
    await usedFor()
    act(open)
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    act(close)
    fireEvent.keyDown(await usedFor(), { key: 'c' })
    expect(await screen.findByRole('dialog', { name: 'Your inbox' })).toBeInTheDocument()
  })

  it('still asks what Dispatch is for over a message a notification opened', async () => {
    const server = firstRun()
    await start(server)
    await addAccount()
    await usedFor()
    await screen.findByText('Hello there')
    emit({ type: 'open', id: server.mail[0].id })
    await waitFor(() => expect(reading()).not.toBeNull())
    expect(await usedFor()).toBeInTheDocument()
  })

  it('asks what Dispatch is for when the last account is removed in Settings and another added', async () => {
    const server = await start()
    server.on('DELETE accounts/a1', () => {
      server.accounts = []
      return {}
    })
    openAccountSettings('me@example.com')
    fireEvent.click(screen.getByRole('button', { name: 'Remove account' }))
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: /Remove account/ }))
    await screen.findByPlaceholderText('you@example.com')
    await waitFor(() => expect(document.querySelector('.welcome-start')).not.toBeNull())
    await addAccount()
    expect(await usedFor()).toBeInTheDocument()
  })

  it('turns a calendar that was off back on for mail and calendar', async () => {
    const server = firstRun()
    server.settings = { calendar: false }
    await start(server)
    await addAccount()
    fireEvent.keyDown(await usedFor(), { key: 'c' })
    await waitFor(() => expect(calendarSaves(server).map((c) => c.body)).toEqual([{ calendar: true }]))
    expect(railItem(/^Calendar/)).toBeInTheDocument()
  })

  it('does not ask what Dispatch is for when another account is added', async () => {
    const server = await start()
    fireEvent.click(within(sidebar()!).getByRole('button', { name: 'Add account…' }))
    await addAccount('me@work.org')
    await waitFor(() => expect(server.accounts).toHaveLength(2))
    await waitFor(() => expect(folderItems('me@work.org')).not.toEqual([]))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(document.querySelector('.tour')).toBeNull()
  })

  it('tours the window once the first account is added', async () => {
    const server = firstRun()
    server.desktop.mailApp = 'other'
    await start(server)
    await addAccount()
    fireEvent.click(within(await usedFor()).getByRole('button', { name: /Mail and Calendar/ }))
    const card = () => screen.getByRole('dialog')
    expect(await screen.findByRole('dialog', { name: 'Your inbox' })).toHaveTextContent('1 of 6')
    expect(card()).toHaveTextContent('Press J and K to go down and up the list.')
    await screen.findByText('Hello there')
    press('j')
    expect(await screen.findByRole('dialog', { name: 'Open a conversation' })).toBeInTheDocument()
    press('o')
    expect(await screen.findByRole('dialog', { name: 'Back to the list' })).toBeInTheDocument()
    press('u')
    expect(await screen.findByRole('dialog', { name: 'Done with it' })).toHaveTextContent('E moves a conversation to Done')
    fireEvent.click(within(card()).getByRole('button', { name: 'Continue' }))
    expect(screen.getByRole('dialog', { name: 'Write' })).toHaveTextContent('C starts a new message')
    fireEvent.click(within(card()).getByRole('button', { name: 'Continue' }))
    expect(screen.getByRole('dialog', { name: 'Everything else' })).toHaveTextContent('6 of 6')
    fireEvent.click(within(card()).getByRole('button', { name: 'Open mail links in Dispatch' }))
    await waitFor(() => expect(server.requests('POST desktop/default-app')).toHaveLength(1))
    fireEvent.click(within(card()).getByRole('button', { name: 'Finish' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('starts the first tour at its first step while a new account’s mail is still coming', async () => {
    const hello = mail({ subject: 'Hello there', from: anna })
    const server = new FakeServer({ accounts: [] })
    server.on('GET messages', () => new Promise((resolve) => setTimeout(() => resolve({ messages: [hello], cursor: null, errors: [] }), 2000)))
    await start(server)
    await addAccount()
    fireEvent.click(within(await usedFor()).getByRole('button', { name: /Mail and Calendar/ }))
    expect(await screen.findByRole('dialog', {}, { timeout: 4000 })).toHaveTextContent('1 of 6')
  }, 8000)

  it('tours nobody who has an account already, until asked in the palette', async () => {
    await start()
    expect(screen.queryByRole('dialog')).toBeNull()
    press('k', { metaKey: true })
    fireEvent.click(screen.getByText('Tour: General'))
    expect(await screen.findByRole('dialog', { name: 'Your inbox' })).toBeInTheDocument()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Skip tour' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  const card = (name: string) => screen.findByRole('dialog', { name })
  const tap = (name: string) => fireEvent.click(within(screen.getAllByRole('dialog').at(-1)!).getByRole('button', { name }))
  const writable = { id: 'c1', source: 'caldav', name: 'Home', color: '#1badf8', writable: true, hidden: false, error: null, checked: null }
  const person = { name: 'Anna Schmidt', address: 'anna@example.com', organization: null, title: null, domain: null, saved: false, count: 3, fromYou: 1, fromThem: 2, last: null }

  it('tours triage on the inbox’s own mail', async () => {
    await start()
    runCommand('Tour: Triage')
    expect(await card('Pick a few')).toHaveTextContent('X picks a conversation; ⇧J and ⇧K pick the next or the one before.')
    press('x')
    expect(screen.getByRole('dialog', { name: 'Pick a few' })).toBeInTheDocument()
    press('J', { shiftKey: true })
    expect(await card('All at once')).toHaveTextContent('Press E now.')
    press('e')
    expect(await card('Take it back')).toHaveTextContent('takes back the last Done, Delete, move or star. Press it now.')
    await waitFor(() => expect(rows()).toHaveLength(1))
    press('z')
    expect(await card('Not now')).toHaveTextContent('H snoozes a conversation')
    expect(rows()).toHaveLength(3)
    press('h')
    await waitFor(() => expect(document.querySelector('.scrim.high .palette')).not.toBeNull())
    await act(() => new Promise((r) => setTimeout(r, 50)))
    fireEvent.keyDown(document.querySelector('.scrim.high .palette input')!, { key: 'Escape' })
    expect(await card('Mute a conversation')).toHaveTextContent('⇧M mutes a conversation')
    tap('Continue')
    expect(await card('The whole list')).toHaveTextContent('6 of 6')
    press('a', { metaKey: true })
    await waitFor(() => expect(document.querySelector('.tour')).toBeNull())
  })

  it('tours writing from opening the composer, and ends once the message is let go', async () => {
    await start()
    runCommand('Tour: Writing')
    expect(await card('Write a message')).toHaveTextContent('C, from anywhere, or Compose here starts a new message.')
    expect(document.querySelector('.composer')).toBeNull()
    press('c')
    expect(await card('Write as it shows')).toHaveTextContent('Type a word, select it and press ⌘B.')
    expect(document.querySelector('.tour.over')).not.toBeNull()
    fireEvent.change(body(), { target: { value: 'A **bold** word' } })
    expect(await card('Your signature')).toHaveTextContent('Your signature is already below')
    for (const next of ['Send', 'Send later', 'Remind me', 'Files', 'Templates', 'Let it go']) {
      tap('Continue')
      expect(await card(next)).toBeInTheDocument()
    }
    expect(screen.getByRole('dialog', { name: 'Let it go' })).toHaveTextContent('10 of 10')
    fireEvent.click(within(document.querySelector('.composer-foot') as HTMLElement).getByRole('button', { name: 'Discard' }))
    fireEvent.click(within(await screen.findByRole('alertdialog', { name: 'Discard this draft?' })).getByRole('button', { name: /^Discard/ }))
    await waitFor(() => expect(document.querySelector('.composer')).toBeNull())
    await waitFor(() => expect(document.querySelector('.tour')).toBeNull())
  })

  it('goes past opening the composer at once when a message is open already', async () => {
    await start()
    press('c')
    fireEvent.change(field('Subject')!, { target: { value: 'Half written' } })
    runCommand('Tour: Writing')
    expect(await card('Write as it shows')).toBeInTheDocument()
    expect(document.querySelectorAll('.composer')).toHaveLength(1)
    expect(field('Subject')).toHaveValue('Half written')
  })

  it('tours the calendar and tasks', async () => {
    const server = inbox()
    server.calendars = [writable]
    await start(server)
    runCommand('Tour: Calendar & Tasks')
    expect(await card('Your calendar')).toHaveTextContent('G C, or Calendar here')
    go('c')
    expect(await card('Day, week, month, agenda')).toHaveTextContent('Switch the view now.')
    press('a')
    expect(await card('An event from a line')).toHaveTextContent('B, from anywhere, makes an event from one line')
    press('b')
    expect(await card('Say when')).toHaveTextContent('Lunch with Anna fri 12:30')
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'New event' }), { key: 'Escape' })
    expect(await card('Your tasks')).toHaveTextContent('G K, or Tasks here')
    go('k')
    expect(await card('A task from a line')).toHaveTextContent('Press ⇧T now.')
    press('T', { shiftKey: true })
    expect(await card('Say what and when')).toHaveTextContent('Send Anna the contract friday 10:00 !')
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'New task' }), { key: 'Escape' })
    expect(await card('The day beside your mail')).toHaveTextContent('Go back with G I and press D.')
    go('i')
    press('d')
    await waitFor(() => expect(document.querySelector('.day-panel')).not.toBeNull())
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'The day beside your mail' })).toBeNull())
  })

  it('asks for a calendar where there is none', async () => {
    await start()
    runCommand('Tour: Calendar & Tasks')
    expect(await card('Your calendar')).toBeInTheDocument()
    go('c')
    expect(await card('Add a calendar')).toHaveTextContent('There is no calendar to make events in yet.')
    tap('Add a calendar')
    expect(await screen.findByRole('heading', { name: 'Calendar' })).toBeInTheDocument()
    expect(document.querySelector('.tour')).not.toBeNull()
  })

  it('leaves out the day beside the mail while the calendar is off', async () => {
    const server = inbox()
    server.settings = { calendar: false }
    await start(server)
    runCommand('Tour: Calendar & Tasks')
    expect(await card('Your tasks')).toBeInTheDocument()
    go('k')
    expect(await card('A task from a line')).toBeInTheDocument()
    press('T', { shiftKey: true })
    expect(await card('Say what and when')).toBeInTheDocument()
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'New task' }), { key: 'Escape' })
    await waitFor(() => expect(document.querySelector('.tour')).toBeNull())
  })

  it('tours search typed in', async () => {
    const server = await start()
    runCommand('Tour: Search')
    expect(await card('Search everything')).toHaveTextContent('/ searches all your accounts')
    press('/')
    expect(await card('Gmail’s words')).toHaveTextContent('Type from: and a few letters of a name')
    fireEvent.change(searchField()!, { target: { value: 'from:anna' } })
    expect(screen.getByRole('dialog', { name: 'Gmail’s words' })).toBeInTheDocument()
    fireEvent.change(searchField()!, { target: { value: 'from:anna@example.com ' } })
    expect(await card('Search')).toHaveTextContent('Press ↵ to search.')
    fireEvent.submit(searchField()!.form!)
    expect(await card('Save a search')).toHaveTextContent('saves this search by a name')
    fireEvent.keyDown(document.body, { key: 's', metaKey: true })
    typeInPalette('Name of the saved search…', 'Anna')
    fireEvent.keyDown(screen.getByPlaceholderText('Name of the saved search…'), { key: 'Enter' })
    expect(await card('As you’d say it')).toHaveTextContent('With AI, ?')
    expect(server.settings.searches).toHaveLength(1)
    tap('Continue')
    expect(await card('Split the inbox')).toHaveTextContent('⌘1 and the keys after it switch tabs')
    tap('Saved searches')
    expect(await screen.findByRole('heading', { name: 'Saved searches' })).toBeInTheDocument()
    expect(document.querySelector('.tour')).toBeNull()
  })

  it('tours people', async () => {
    const server = inbox()
    server.on('GET people', () => [person])
    await start(server)
    runCommand('Tour: People')
    expect(await card('Click any mail')).toBeInTheDocument()
    press('o')
    expect(await card('Who they are')).toHaveTextContent('I shows or hides it')
    tap('Continue')
    expect(await card('What to do with them')).toHaveTextContent('Click their picture to write to them')
    fireEvent.click(document.querySelector('aside.person .profile')!)
    expect(await card('People')).toHaveTextContent('G P, or People here')
    fireEvent.keyDown(document.querySelector('.context-menu')!, { key: 'Escape' })
    go('p')
    await waitFor(() => expect(document.querySelector('.tour')).toBeNull())
    expect(screen.queryByRole('dialog', { name: 'No one here yet' })).toBeNull()
  })

  it('asks for an address book where People has no one yet', async () => {
    const server = inbox()
    server.on('GET people', () => [])
    await start(server)
    runCommand('Tour: People')
    expect(await card('Click any mail')).toBeInTheDocument()
    press('o')
    expect(await card('Who they are')).toBeInTheDocument()
    tap('Continue')
    expect(await card('What to do with them')).toBeInTheDocument()
    tap('Continue')
    expect(await card('People')).toBeInTheDocument()
    go('p')
    expect(await card('No one here yet')).toHaveTextContent('Add an address book')
    tap('Address books')
    expect(document.querySelector('.tour')).not.toBeNull()
  })

  it('tours making it yours, each step going on once tried', async () => {
    const server = await start()
    runCommand('Tour: Make it yours')
    expect(await card('Mail beside the list')).toHaveTextContent('Try another now.')
    tap('To the right of the list')
    await waitFor(() => expect(server.requests('POST settings').at(-1)!.body).toMatchObject({ appearance: { readingPane: 'right' } }))
    expect(await card('Sizes')).toHaveTextContent('Drag it now.')
    tap('Continue')
    expect(await card('Folder colors')).toHaveTextContent('Right-click your folder → Color…')
    expect(screen.queryByRole('dialog', { name: 'A folder of your own' })).toBeNull()
    const own = document.querySelector('nav .item.own')!
    expect(own).toHaveTextContent('Projects')
    fireEvent.contextMenu(own)
    fireEvent.click(within(screen.getByRole('menu')).getByText('Color…'))
    await act(() => new Promise((r) => setTimeout(r, 50)))
    expect(screen.getByRole('dialog', { name: 'Folder colors' })).toBeInTheDocument()
    await waitFor(() => expect(document.querySelector('.palette input')).toHaveAttribute('placeholder', 'Color for Projects…'))
    fireEvent.click([...document.querySelectorAll('.palette-item')].find((el) => el.textContent?.includes('Green'))!)
    expect(await card('Your own keys')).toBeInTheDocument()
    await waitFor(() => expect(server.requests('POST folders/color').at(-1)!.body).toMatchObject({ path: 'Projects' }))
    tap('Continue')
    expect(await card('How it looks')).toBeInTheDocument()
    tap('Appearance')
    expect(await screen.findByRole('heading', { name: 'Appearance' })).toBeInTheDocument()
  })

  it('opens the settings for Language and for Notifications from ⌘K', async () => {
    await start(inbox())
    runCommand('Language')
    expect(await screen.findByRole('heading', { name: 'General' })).toBeInTheDocument()
    expect(screen.getByText('Deutsch')).toBeInTheDocument()
    fireEvent.keyDown(document.body, { key: 'Escape', keyCode: 27 })
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'General' })).toBeNull())
    runCommand('Notifications')
    expect(await screen.findByRole('heading', { name: 'Notifications' })).toBeInTheDocument()
  })

  it('shows Settings in the language picked there at once', async () => {
    await start(inbox())
    runCommand('Language')
    fireEvent.click(await screen.findByRole('radio', { name: 'Deutsch' }))
    try {
      await act(() => new Promise((r) => setTimeout(r, 0)))
      expect(screen.getByRole('heading', { name: 'Allgemein' })).toBeInTheDocument()
    } finally {
      setLanguage('en')
    }
  })

  it('has you make a folder of your own before coloring one', async () => {
    const server = inbox()
    server.folders.a1 = FOLDERS.filter((f) => f.role)
    await start(server)
    expect(document.querySelector('nav .item.own')).toBeNull()
    runCommand('Tour: Make it yours')
    expect(await card('Mail beside the list')).toBeInTheDocument()
    tap('To the right of the list')
    expect(await card('Sizes')).toBeInTheDocument()
    tap('Continue')
    expect(await card('A folder of your own')).toHaveTextContent('Folders of your own can have a color.')
    tap('New folder…')
    typeInPalette('Name of the new folder in me@example.com…', 'Receipts')
    fireEvent.keyDown(screen.getByPlaceholderText('Name of the new folder in me@example.com…'), { key: 'Enter' })
    expect(await card('Folder colors')).toBeInTheDocument()
    expect(document.querySelector('nav .item.own')).toHaveTextContent('Receipts')
  })

  it('loads the inbox grouped into conversations', async () => {
    const server = await start()
    expect(title()).toBe('Inbox')
    expect(subjects()).toEqual(['Quarterly numbers', 'Lunch on Friday?', 'Autumn sale'])
    expect(rows()[1].querySelector('.number')).toHaveTextContent('2')
    await waitFor(() => expect(rows()[1].querySelector('.number')).toHaveTextContent('3'))
    expect(server.requests('POST sizes')[0].body.conversations[1]).toMatchObject({ accountId: 'a1', folder: 'INBOX', ids: expect.arrayContaining(['<lunch-1@test>', '<lunch-3@test>']) })
    expect(rows()[0]).toHaveClass('unread')
    expect(rows()[2]).not.toHaveClass('unread')
    expect(selected()).toBe('Quarterly numbers')
    expect(server.requests('GET messages')[0].params.get('folder')).toBeNull()
  })

  it('says when the inbox is empty', async () => {
    await start(new FakeServer({ accounts: [me] }))
    expect(screen.getByText('Inbox is empty.')).toBeInTheDocument()
    expect(document.querySelector('.empty-art')).toHaveAttribute('data-kind', 'inbox')
    expect(document.querySelector('.empty-art')).not.toHaveClass('emptied')
  })

  it('says when another folder is empty', async () => {
    await start(new FakeServer({ accounts: [me] }))
    go('t')
    await waitFor(() => expect(title()).toBe('Sent'))
    expect(screen.getByText('Sent is empty.')).toBeInTheDocument()
    expect(screen.queryByText(/All done/)).toBeNull()
    expect(document.querySelector('.empty-art')).toHaveAttribute('data-kind', 'sent')
  })

  it('says a folder is empty only once it has loaded', async () => {
    const server = new FakeServer({ accounts: [me] })
    await start(server)
    expect(screen.getByText('Inbox is empty.')).toBeInTheDocument()
    let answer = (_: unknown) => {}
    server.on('GET messages', () => new Promise((resolve) => (answer = resolve)))
    const shown: string[] = []
    const watch = new MutationObserver((changes) => changes.forEach((c) => shown.push(c.target.textContent ?? '', ...[...c.addedNodes].map((n) => n.textContent ?? ''))))
    watch.observe(document.body, { childList: true, subtree: true, characterData: true })
    go('t')
    await waitFor(() => expect(title()).toBe('Sent'))
    watch.disconnect()
    expect(shown.filter((text) => text.includes('Sent is empty'))).toEqual([])
    await act(async () => answer({ messages: [], cursor: null, errors: [] }))
    expect(await screen.findByText('Sent is empty.')).toBeInTheDocument()
  })

  it('shows an account that could not be read', async () => {
    const server = twoAccounts()
    server.errors = [{ accountId: 'a2', email: 'me@work.org', error: 'Login failed' }]
    await start(server)
    await toasted('me@work.org: Login failed')
  })
})

describe('moving around', () => {
  it('keeps a second G sequence typed soon after the first', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await start()
    go('s')
    await waitFor(() => expect(title()).toBe('Starred'))
    await act(() => vi.advanceTimersByTimeAsync(1000))
    press('g')
    await act(() => vi.advanceTimersByTimeAsync(600))
    press('i')
    await waitFor(() => expect(title()).toBe('Inbox'))
  })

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

  it('opens a conversation with Enter and goes back with U', async () => {
    const server = await start()
    press('j')
    press('Enter')
    await waitFor(() => expect(reading()).toBeInTheDocument())
    expect(screen.getByRole('heading', { name: 'Lunch on Friday?' })).toBeInTheDocument()
    expect(screen.getByText('2 of 3')).toBeInTheDocument()
    expect(server.requests('POST conversation').find((r) => r.body.ids.includes('<lunch-1@test>'))?.body).toEqual({
      accountId: 'a1',
      folder: 'INBOX',
      threadId: null,
      ids: ['<lunch-1@test>', '<lunch-3@test>', '<lunch-2@test>'],
    })
    await waitFor(() => expect(document.querySelectorAll('.conversation .reader-message')).toHaveLength(3))
    expect(document.querySelectorAll('.conversation .reader-message')[1]).toHaveTextContent('Me')
    await screen.findByText('Text of Re: Lunch on Friday?')
    press('u')
    expect(reading()).toBeNull()
    expect(selected()).toBe('Lunch on Friday?')
  })

  it('shows a conversation only once it has all of it', async () => {
    const server = inbox()
    const held: (() => void)[] = []
    const lunch = () => server.mail.filter((m) => m.subject.includes('Lunch'))
    server.on('POST conversation', () => new Promise<Summary[]>((resolve) => held.push(() => resolve(lunch()))))
    await start(server)
    press('j')
    press('Enter')
    await waitFor(() => expect(server.requests('POST conversation').some((r) => r.body.ids.includes('<lunch-1@test>'))).toBe(true))
    await act(async () => {})
    expect(document.querySelectorAll('.reader-message')).toHaveLength(0)
    await act(async () => held.forEach((answer) => answer()))
    await waitFor(() => expect(document.querySelectorAll('.conversation .reader-message')).toHaveLength(3))
  })

  it('opens a conversation fetched ahead at once, all of it', async () => {
    const server = await start()
    press('j')
    await waitFor(() => expect(server.requests('POST conversation').some((r) => r.body.ids.includes('<lunch-1@test>') && r.result)).toBe(true))
    press('Enter')
    expect(document.querySelectorAll('.conversation .reader-message')).toHaveLength(3)
  })

  it('keeps showing a conversation fetched ahead while changed mail fetches it again', async () => {
    const server = await start()
    press('j')
    await waitFor(() => expect(server.requests('POST conversation').some((r) => r.body.ids.includes('<lunch-1@test>') && r.result)).toBe(true))
    const held: (() => void)[] = []
    const lunch = () => server.mail.filter((m) => m.subject.includes('Lunch'))
    server.on('POST conversation', () => new Promise<Summary[]>((resolve) => held.push(() => resolve(lunch()))))
    press('Enter')
    await act(async () => emit({ type: 'mail', accountId: 'a1' }))
    expect(document.querySelectorAll('.conversation .reader-message')).toHaveLength(3)
    await act(async () => held.forEach((answer) => answer()))
  })

  it('shows the folder’s own messages of a conversation that can’t be looked up', async () => {
    const server = inbox()
    server.on('POST conversation', () => {
      throw new Refusal('The server isn’t answering.')
    })
    await start(server)
    press('j')
    press('Enter')
    await waitFor(() => expect(document.querySelectorAll('.conversation .reader-message')).toHaveLength(2))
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

  it('opens mail to the right of the list where set to', async () => {
    const server = inbox()
    server.settings = { appearance: { readingPane: 'right' } }
    await start(server)
    const rows = () => [...document.querySelectorAll('.listed .list-row .subject')].map((r) => r.textContent)
    await screen.findByText('Text of Quarterly numbers')
    press('j')
    await screen.findByText('Text of Re: Lunch on Friday?')
    expect(rows()).toEqual(['Quarterly numbers', 'Lunch on Friday?', 'Autumn sale'])
    fireEvent.click(screen.getByText('Autumn sale', { selector: '.listed .subject' }))
    await screen.findByText('Text of Autumn sale')
    press('Escape')
    expect(reading()).toBeInTheDocument()
    expect(rows()).toHaveLength(3)
    expect(selected()).toBe('Autumn sale')
    emit({ type: 'command', id: 'reading-pane-below' })
    await waitFor(() => expect(server.requests('POST settings').at(-1)!.body).toMatchObject({ appearance: { readingPane: 'below' } }))
    expect(document.querySelector('.beside.split.below .listed')).toBeTruthy()
    emit({ type: 'command', id: 'reading-pane-off' })
    await waitFor(() => expect(server.requests('POST settings').at(-1)!.body).toMatchObject({ appearance: { readingPane: 'off' } }))
    expect(document.querySelector('.listed')).toBeNull()
  })

  it('heads the list and the conversation beside it each with their own toolbar', async () => {
    const server = inbox()
    server.settings = { appearance: { readingPane: 'right' } }
    await start(server)
    await screen.findByText('Text of Quarterly numbers')
    expect(document.querySelector('.listed .list-head h1')?.textContent).toBe('Inbox')
    const bar = within(document.querySelector<HTMLElement>('.reader-bar')!)
    expect(bar.getByRole('button', { name: 'Delete' })).toBeInTheDocument()
    expect(bar.queryByRole('button', { name: /^Back/ })).toBeNull()
    expect(screen.queryByText('1 of 3')).toBeNull()
  })

  it('names where back goes in place of the heading over a conversation', async () => {
    await start()
    press('o')
    await waitFor(() => expect(reading()).toBeInTheDocument())
    expect(document.querySelector('header h1')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Back to Inbox' }))
    expect(reading()).toBeNull()
  })

  const ticked = () => document.querySelectorAll('.listed .list-row[data-checked]').length

  it('acts on what is ticked in the list beside the open conversation, not on it', async () => {
    const server = inbox()
    server.settings = { appearance: { readingPane: 'right' } }
    await start(server)
    press('Enter')
    await screen.findByText('Text of Quarterly numbers')
    const sale = [...document.querySelectorAll<HTMLElement>('.listed .list-row')].find((r) => r.textContent?.includes('Autumn sale'))!
    fireEvent.click(sale.querySelector('button.pick')!)
    expect(ticked()).toBe(1)
    press('e')
    await waitFor(() => expect(server.requests('POST move')).toHaveLength(1))
    expect(JSON.stringify(server.requests('POST move')[0].body)).toContain('sale@test')
    expect(JSON.stringify(server.requests('POST move')[0].body)).not.toContain('numbers@test')
  })

  it('keeps the conversation open beside the list when others ticked are marked unread', async () => {
    const server = inbox()
    server.settings = { appearance: { readingPane: 'right' } }
    server.mail.forEach((m) => (m.seen = true))
    await start(server)
    press('Enter')
    await screen.findByText('Text of Quarterly numbers')
    const sale = [...document.querySelectorAll<HTMLElement>('.listed .list-row')].find((r) => r.textContent?.includes('Autumn sale'))!
    fireEvent.click(sale.querySelector('button.pick')!)
    press('U', { shiftKey: true })
    await waitFor(() => expect(server.requests('POST flag')).toHaveLength(1))
    expect(screen.getByText('Text of Quarterly numbers')).toBeInTheDocument()
  })

  it('picks with X, ⇧J and ⌘A while a conversation is open beside the list', async () => {
    const server = inbox()
    server.settings = { appearance: { readingPane: 'right' } }
    await start(server)
    press('Enter')
    await screen.findByText('Text of Quarterly numbers')
    press('x')
    expect(ticked()).toBe(1)
    press('J', { shiftKey: true })
    expect(ticked()).toBe(2)
    press('a', { metaKey: true })
    await waitFor(() => expect(ticked()).toBe(3))
  })

  it('gives an open conversation the list’s place when the edge is dragged past', async () => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(380)
    const server = inbox()
    server.settings = { appearance: { readingPane: 'right' } }
    await start(server)
    const edge = () => screen.getByRole('separator', { name: 'Resize the list' })
    const hiding = () => document.querySelector('.beside')!.classList.contains('list-hiding')
    await screen.findByText('Text of Quarterly numbers')
    fireEvent.pointerDown(edge(), { button: 0, clientX: 600 })
    fireEvent.pointerMove(edge(), { clientX: 300 })
    expect(hiding()).toBe(true)
    fireEvent.pointerMove(edge(), { clientX: 560 })
    expect(hiding()).toBe(false)
    fireEvent.pointerMove(edge(), { clientX: 300 })
    fireEvent.pointerUp(edge())
    await waitFor(() => expect(server.requests('POST settings').at(-1)!.body).toMatchObject({ appearance: { readingPane: 'off' } }))
    expect(document.querySelector('.listed')).toBeNull()
    expect(screen.getByText('Text of Quarterly numbers')).toBeInTheDocument()
  })

  it('sizes the sidebar by its edge', async () => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(232)
    const server = await start()
    const edge = screen.getByRole('separator', { name: 'Resize the sidebar' })
    const width = () => document.querySelector<HTMLElement>('.app')!.style.getPropertyValue('--sidebar-width')
    fireEvent.pointerEnter(edge)
    expect(edge).toHaveClass('hovered')
    fireEvent.pointerDown(edge, { button: 0, clientX: 232 })
    fireEvent.pointerMove(edge, { clientX: 300 })
    fireEvent.pointerLeave(edge)
    expect(edge).toHaveClass('dragged')
    expect(width()).toBe('300px')
    fireEvent.pointerMove(edge, { clientX: 900 })
    expect(width()).toBe('400px')
    fireEvent.pointerMove(edge, { clientX: 292 })
    fireEvent.pointerUp(edge)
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

  it('opens a sidebar dragged down to its icons as wide as it starts', async () => {
    const server = twoAccounts()
    server.settings = { sizes: { sidebar: 60 } }
    await start(server)
    expect(document.querySelector<HTMLElement>('.app')!.style.getPropertyValue('--sidebar-width')).toBe('232px')
    expect(railItem(/^People/)).toHaveAttribute('title', 'People  ⌘4')
  })

  it('hides the sidebar when dragged narrow, unless dragged back before letting go', async () => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(232)
    const server = await start()
    const edge = screen.getByRole('separator', { name: 'Resize the sidebar' })
    const hiding = () => document.querySelector('.app')!.classList.contains('sidebar-hiding')
    fireEvent.pointerDown(edge, { button: 0, clientX: 232 })
    fireEvent.pointerMove(edge, { clientX: 150 })
    expect(hiding()).toBe(false)
    fireEvent.pointerMove(edge, { clientX: 10 })
    expect(hiding()).toBe(true)
    fireEvent.pointerMove(edge, { clientX: 200 })
    expect(hiding()).toBe(false)
    fireEvent.pointerMove(edge, { clientX: 10 })
    fireEvent.pointerUp(edge)
    expect(screen.queryByRole('navigation', { name: 'Accounts' })).toBeNull()
    expect(server.requests('POST settings').at(-1)!.body).toMatchObject({ sidebar: { hidden: true } })
    fireEvent.click(screen.getByRole('button', { name: /Show sidebar/ }))
    expect(document.querySelector<HTMLElement>('.app')!.style.getPropertyValue('--sidebar-width')).toBe('232px')
  })

  it('starts a message with files dropped on the window', async () => {
    await start()
    const app = document.querySelector('.app')!
    const files = { dataTransfer: { types: ['Files'], items: [{ kind: 'file', type: 'application/pdf' }], files: [new File(['x'], 'plan.pdf', { type: 'application/pdf' })] } }
    fireEvent.dragOver(app, files)
    expect(document.querySelector('.files-over')).toHaveTextContent('Drop to attach to a new message')
    fireEvent.dragLeave(app, { relatedTarget: null })
    expect(document.querySelector('.files-over')).toBeNull()
    fireEvent.dragOver(app, files)
    fireEvent.drop(app, files)
    expect(document.querySelector('.files-over')).toBeNull()
    await waitFor(() => expect(chipNames()).toEqual(['plan.pdf']))
    expect(document.querySelector('.composer')).toBeTruthy()
  })

  it('reads only the next conversation after J', async () => {
    const server = await start()
    press('j')
    press('Enter')
    await waitFor(() => expect(document.querySelectorAll('.conversation .reader-message')).toHaveLength(3))
    await screen.findByText('Text of Re: Lunch on Friday?')
    const before = server.requests('GET message').length
    press('j')
    await screen.findByText('Text of Autumn sale')
    const left = server.mail.filter((m) => m.subject.endsWith('Lunch on Friday?')).map((m) => `${m.folder}:${m.uid}`)
    const fetched = server.requests('GET message').slice(before).map((r) => `${r.params.get('folder')}:${r.params.get('uid')}`)
    expect(fetched.filter((m) => left.includes(m))).toEqual([])
  })

  it('marks what it opens as read three seconds later, not if left sooner, or never, as General says', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const server = inbox()
    server.settings = { markRead: 'later' }
    await start(server)
    press('Enter')
    await screen.findByText('Text of Quarterly numbers')
    expect(server.requests('POST flag')).toHaveLength(0)
    await act(() => vi.advanceTimersByTimeAsync(3000))
    expect(server.requests('POST flag')[0].body).toMatchObject({ flag: 'seen', value: true })

    press('j')
    await act(() => vi.advanceTimersByTimeAsync(1000))
    press('Escape')
    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(server.requests('POST flag')).toHaveLength(1)

    press(',', { metaKey: true })
    fireEvent.click(screen.getByRole('tab', { name: 'Reading' }))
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

  it('fetches the top of the list ahead, unread, and shows it without fetching again', async () => {
    const server = await start()
    const numbers = server.mail.find((m) => m.messageId === '<numbers@test>')!
    await waitFor(() => expect(server.requests('GET message').find((r) => r.params.get('uid') === String(numbers.uid))?.result).toBeDefined())
    await act(async () => {})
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

  it('reading, says where in the list the conversation is', async () => {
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
    ['Mark as spam', (s: FakeServer) => expect(s.requests('POST move')[0].body.to).toBe('spam')],
    ['Star', (s: FakeServer) => expect(s.requests('POST flag').at(-1)!.body).toMatchObject({ flag: 'starred', value: true })],
    ['Mark unread', (s: FakeServer) => expect(s.requests('POST flag').at(-1)!.body).toMatchObject({ flag: 'seen', value: false })],
    ['Mute', (s: FakeServer) => expect(s.requests('POST mute')).toHaveLength(1)],
    ['Snooze…', () => expect(screen.getByPlaceholderText(/^Snooze until…/)).toBeInTheDocument()],
    ['Move to folder…', () => expect(screen.getByPlaceholderText('Move to folder…')).toBeInTheDocument()],
    ['Reply', () => expect(body()).toBeInTheDocument()],
    ['Reply all', () => expect(body()).toBeInTheDocument()],
    ['Forward', () => expect(body()).toBeInTheDocument()],
  ] as const)('reading, %s acts on the conversation', async (label, check) => {
    const server = await start()
    await readLunch()
    fireEvent.click(header().getByRole('button', { name: label }))
    await waitFor(() => check(server))
  })

  it('reading, fills the star of a starred conversation', async () => {
    const server = inbox()
    server.mail.push(mail({ folder: 'Junk', subject: 'You won', starred: true, date: day(15) }))
    await start(server)
    go('!')
    await waitFor(() => expect(subjects()).toEqual(['You won']))
    press('Enter')
    expect(header().getByRole('button', { name: 'Unstar' }).querySelector('.star')).toBeInTheDocument()
    expect(header().getByRole('button', { name: 'Not spam' })).toBeInTheDocument()
  })

  it('reading, offers to unsubscribe beside the sender only for a list message', async () => {
    const server = inbox()
    server.bodies.set('<sale@test>', { unsubscribe: 'offered' })
    await start(server)
    await readLunch()
    const reader = () => within(document.querySelector('.reader') as HTMLElement)
    await waitFor(() => expect(document.querySelector('.reader')).toBeInTheDocument())
    expect(reader().queryByRole('button', { name: 'Unsubscribe' })).toBeNull()
    press('j')
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Autumn sale' })).toBeInTheDocument())
    fireEvent.click(await reader().findByRole('button', { name: 'Unsubscribe' }))
    expect(header().queryByRole('button', { name: 'Unsubscribe' })).toBeNull()
    await waitFor(() => expect(server.requests('POST unsubscribe')).toHaveLength(1))
  })
})

describe('bookings', () => {
  it('adds a booking to the main calendar of the account its mail came to, not the one used last', async () => {
    beforeDoha()
    const server = twoAccounts()
    server.mail.find((m) => m.subject === 'Work news')!.messageId = '<work@test>'
    const calendar = (id: string, source: string, main = false) => ({ id, source, name: id, color: null, writable: true, hidden: false, error: null, checked: null, ...(main && { main }) })
    server.calendars = [calendar('Home', 'a1', true), calendar('Team', 'a2'), calendar('Work', 'a2', true)]
    server.bodies.set('<work@test>', { flights: [doha] })
    localStorage.setItem('dispatch.calendar.last', JSON.stringify('Home'))
    await start(server)
    fireEvent.click(folderItems('me@work.org')[0])
    await waitFor(() => expect(subjects()).toEqual(['Work news']))
    press('o')
    fireEvent.click(await screen.findByRole('button', { name: 'Add to calendar' }))
    await waitFor(() => expect(server.changed).toMatchObject([{ made: { calendar: 'Work' } }]))
  })
})

describe('news from the server', () => {
  it('shows a booking’s event in a mail read before Gmail added it', async () => {
    beforeDoha()
    const server = inbox()
    server.bodies.set('<numbers@test>', { flights: [doha] })
    await start(server)
    press('o')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add to calendar' })).toBeInTheDocument())
    press('u')
    await waitFor(() => expect(reading()).toBeNull())
    server.bodies.set('<numbers@test>', { flights: [{ ...doha, event: { id: 'qr124', start: doha.span.start, end: doha.span.end, summary: 'Flight to Doha (QR 124)' } }] })
    emit({ type: 'calendar' })
    press('o')
    await waitFor(() => expect(reading()).toBeTruthy())
    await waitFor(() => expect(document.querySelector('.flight-stubs')).toBeTruthy())
    expect(screen.queryByRole('button', { name: 'Add to calendar' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Flight QR 124, ZRH to Doha' })).toHaveAccessibleDescription('Show in calendar')
  })

  it('shows new mail as it arrives', async () => {
    const server = await start()
    const unread = server.requests('GET unread').length
    server.mail.push(mail({ subject: 'Are you free tomorrow?', from: ben, date: day(20) }))
    emit({ type: 'mail', accountId: 'a1' })
    await waitFor(() => expect(subjects()).toEqual(['Are you free tomorrow?', 'Quarterly numbers', 'Lunch on Friday?', 'Autumn sale']))
    expect(server.requests('GET unread').length).toBe(unread + 1)
  })

  it('catches up with what changed while the stream from the server was down', async () => {
    const server = await start()
    const asked = (route: string) => server.requests(route).length
    const was = { unread: asked('GET unread'), calendars: asked('GET calendars'), tasks: asked('GET tasks'), folders: asked('GET folders') }
    const { reconnect } = dropEvents()
    server.mail.push(mail({ subject: 'Are you free tomorrow?', from: ben, date: day(20) }))
    reconnect()
    await waitFor(() => expect(subjects()).toEqual(['Are you free tomorrow?', 'Quarterly numbers', 'Lunch on Friday?', 'Autumn sale']))
    expect(asked('GET unread')).toBe(was.unread + 1)
    expect(asked('GET calendars')).toBe(was.calendars + 1)
    expect(asked('GET tasks')).toBe(was.tasks + 1)
    await waitFor(() => expect(asked('GET folders')).toBeGreaterThan(was.folders))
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

  const clicked = (m: Summary, split?: string) => emit({ type: 'open', id: m.id, accountId: m.accountId, messageId: m.messageId, ...(split && { split }) })
  const opened = (subject: string) => waitFor(() => expect(screen.getByRole('heading', { name: subject })).toBeInTheDocument())
  function splitInbox() {
    const server = inbox()
    server.settings.searches = [{ id: 's1', name: 'Ben', query: 'from:ben', split: true, notify: true }]
    return server
  }

  it('opens a notification’s message from a split', async () => {
    const server = await start(splitInbox())
    press('@', { metaKey: true, shiftKey: true, code: 'Digit2' })
    await waitFor(() => expect(subjects()).toEqual(['Quarterly numbers']))
    clicked(server.mail.find((m) => m.messageId === '<lunch-3@test>')!)
    await opened('Lunch on Friday?')
  })

  it('opens a conversation at the message a notification told of, not its newest', async () => {
    const server = await start()
    const first = server.mail.find((m) => m.messageId === '<lunch-1@test>')!
    clicked(first)
    await opened('Lunch on Friday?')
    await waitFor(() => expect(document.querySelector<HTMLElement>('[data-focused]')?.dataset.id).toBe(first.id))
  })

  it('opens a notification’s message filed into a split', async () => {
    const server = await start(splitInbox())
    await waitFor(() => expect(subjects()).toEqual(['Lunch on Friday?', 'Autumn sale']))
    clicked(server.mail.find((m) => m.messageId === '<numbers@test>')!, 's1')
    await opened('Quarterly numbers')
    press('Escape')
    press('Escape')
    await waitFor(() => expect(title()).toBe('Inbox'))
  })

  it('opens a notification of another account’s mail without All accounts', async () => {
    const server = twoAccounts()
    server.settings = { appearance: { allAccounts: false } }
    await start(server)
    await waitFor(() => expect(subjects()).toEqual(['Home again', 'Home news']))
    clicked(server.mail.find((m) => m.subject === 'Work news')!)
    await opened('Work news')
  })

  it('opens a notification’s message in a list oldest first', async () => {
    const server = inbox()
    server.settings.listOrder = 'oldest'
    server.pageSize = 2
    server.install()
    render(<App />)
    await waitFor(() => expect(subjects()).toEqual(['Autumn sale', 'Lunch on Friday?']))
    clicked(server.mail.find((m) => m.messageId === '<numbers@test>')!)
    await opened('Quarterly numbers')
  })

  it('forgets a notification’s message it could not find', async () => {
    const server = await start()
    const late = mail({ subject: 'Late news', from: ben, date: day(20) })
    const asked = server.requests('GET messages').length
    clicked(late)
    await waitFor(() => expect(server.requests('GET messages').length).toBeGreaterThan(asked))
    go('t')
    await waitFor(() => expect(title()).toBe('Sent'))
    server.mail.push(late)
    go('i')
    await waitFor(() => expect(server.requests('GET messages').at(-1)!.result?.messages.map((m: Summary) => m.subject)).toContain('Late news'))
    await act(() => new Promise((r) => setTimeout(r, 50)))
    expect(reading()).toBeNull()
    expect(subjects()).toContain('Late news')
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

describe('focus', () => {
  it('goes back to what ⌘K or a dialog was opened from when it closes', async () => {
    await start()
    const row = within(sidebar()!).getAllByRole('button')[0]
    act(() => row.focus())
    press('k', { metaKey: true })
    const input = screen.getByRole('combobox', { name: 'Type a command or folder…' })
    expect(input).toHaveFocus()
    fireEvent.keyDown(input, { key: 'Escape' })
    await waitFor(() => expect(row).toHaveFocus())
    act(() => row.focus())
    press('?')
    await screen.findByRole('heading', { name: 'Keyboard shortcuts' })
    act(() => (document.querySelector('.scrim button') as HTMLElement).focus())
    press('Escape')
    await waitFor(() => expect(row).toHaveFocus())
  })
})

describe('an account’s menu', () => {
  it('offers what can be done with the account', async () => {
    await start(twoAccounts())
    expect(openAccountMenu('me@work.org')).toEqual(['New message', 'Mark Inbox read', 'Fetch now', 'New folder…', 'Account settings'])
  })

  it('marks the inbox read, and undoes it', async () => {
    const server = await start(twoAccounts())
    await waitFor(() => expect(folderItems('me@example.com')[0]).toHaveTextContent('Inbox2'))
    openAccountMenu('me@example.com')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Mark Inbox read' }))
    await toasted('Marked 2 messages in me@example.com’s Inbox read')
    expect(server.requests('POST read-all')[0].body).toEqual({ accountId: 'a1' })
    await waitFor(() => expect(folderItems('me@example.com')[0]).toHaveTextContent(/^Inbox$/))
    expect(folderItems('me@work.org')[0]).toHaveTextContent('Inbox1')
    press('z')
    await toasted('Undone')
    await waitFor(() => expect(folderItems('me@example.com')[0]).toHaveTextContent('Inbox2'))

    openAccountMenu('me@work.org')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Fetch now' }))
    await waitFor(() => expect(server.requests('POST refresh')[0].body).toEqual({ accountId: 'a2' }))
  })

  it('writes from the account', async () => {
    await start(twoAccounts())
    openAccountMenu('me@work.org')
    fireEvent.click(screen.getByRole('menuitem', { name: 'New message' }))
    await waitFor(() => expect(field('From')).toHaveValue('a2'))
  })

  it('marks a folder read from its menu, where the folder allows it', async () => {
    const server = twoAccounts()
    const news = { path: 'Shared/team@example.com/News', name: 'News', role: null, parent: 'Shared/team@example.com', shared: { owner: 'team@example.com', inbox: false }, rights: 'lr' }
    server.folders.a1 = [{ path: 'INBOX', name: 'INBOX', role: 'inbox' }, { path: 'Projects', name: 'Projects', role: null }, news]
    server.mail.push(mail({ folder: 'Projects', subject: 'Plan', date: day(9) }), mail({ folder: 'Projects', subject: 'Budget', date: day(8) }))
    await start(server)
    const folderRow = (name: string) => folderItems('me@example.com').find((item) => item.querySelector('.name')?.textContent === name)!
    fireEvent.contextMenu(folderRow('Projects'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Mark all read' }))
    await toasted('Marked 2 messages in Projects read')
    expect(server.requests('POST read-all')[0].body).toEqual({ accountId: 'a1', folder: 'Projects' })
    press('z')
    await toasted('Undone')
    expect(server.in('Projects').every((m) => !m.seen)).toBe(true)

    fireEvent.contextMenu(folderRow('News'))
    expect(screen.getAllByRole('menuitem').map((b) => b.textContent)).not.toContain('Mark all read')
  })

  it('marks every inbox read from All accounts’ head, with one Undo', async () => {
    const server = await start(twoAccounts())
    fireEvent.contextMenu(document.querySelector('.sidebar-together .nav-group-head')!, { clientX: 40, clientY: 80 })
    fireEvent.click(screen.getByRole('menuitem', { name: 'Mark all read' }))
    await toasted('Marked 3 messages in Inbox, all accounts read')
    expect(server.requests('POST read-all').map((r) => r.body)).toEqual([{ accountId: 'a1', folder: 'INBOX' }, { accountId: 'a2', folder: 'INBOX' }])
    await waitFor(() => expect(folderItems('me@work.org')[0]).toHaveTextContent(/^Inbox$/))
    press('z')
    await toasted('Undone')
    await waitFor(() => expect(folderItems('me@example.com')[0]).toHaveTextContent('Inbox2'))
    expect(folderItems('me@work.org')[0]).toHaveTextContent('Inbox1')
  })

  it('marks an All accounts row’s folder read in every account', async () => {
    const server = twoAccounts()
    server.mail.push(mail({ folder: 'Sent', subject: 'Sent from home', date: day(9) }), mail({ accountId: 'a2', folder: 'Sent', subject: 'Sent from work', date: day(9) }))
    await start(server)
    fireEvent.contextMenu(folderItems('All accounts').find((item) => item.querySelector('.name')?.textContent === 'Sent')!)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Mark all read' }))
    await toasted('Marked 2 messages in Sent, all accounts read')
    expect(server.requests('POST read-all').map((r) => r.body)).toEqual([{ accountId: 'a1', folder: 'Sent' }, { accountId: 'a2', folder: 'Sent' }])
  })

  it('says why Undo failed, without saying it was undone', async () => {
    const server = await start(twoAccounts())
    openAccountMenu('me@example.com')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Mark Inbox read' }))
    await toasted('Marked 2 messages in me@example.com’s Inbox read')
    server.on('POST flag', () => {
      throw new Refusal('The server is not reachable.')
    })
    press('z')
    await toasted('The server is not reachable.')
    expect(toast()).not.toHaveTextContent('Undone')
  })

  it('marks the place shown read from ⌘K', async () => {
    const server = twoAccounts()
    server.mail.push(mail({ folder: 'Sent', subject: 'Sent from home', date: day(9) }))
    await start(server)
    openFolder('me@work.org')
    runCommand('Mark all read in me@work.org’s Inbox')
    await toasted('Marked 1 message in me@work.org’s Inbox read')
    expect(server.requests('POST read-all')[0].body).toEqual({ accountId: 'a2' })

    fireEvent.click(folderItems('All accounts')[0])
    runCommand('Mark all read in Inbox, all accounts')
    await toasted('Marked 2 messages in Inbox, all accounts read')

    fireEvent.click(folderItems('All accounts').find((item) => item.querySelector('.name')?.textContent === 'Sent')!)
    runCommand('Mark all read in Sent, all accounts')
    await toasted('Marked 1 message in Sent, all accounts read')
  })
})

describe('account settings', () => {
  it('opens from the account’s menu and saves what changed as it closes, without reloading the list', async () => {
    const server = await start(twoAccounts())
    press('j')
    openAccountSettings('me@work.org')
    fireEvent.change(screen.getByLabelText('Name in Dispatch'), { target: { value: ' Work ' } })
    fireEvent.click(screen.getByRole('radio', { name: 'Green' }))
    fireEvent.change(screen.getByLabelText('Signature'), { target: { value: 'Me\nWork Inc.' } })
    const pages = server.requests('GET messages').length
    fireEvent.click(sheet().getByTitle('Close Esc'))

    expect(screen.queryByLabelText('Name in Dispatch')).toBeNull()
    expect(server.requests('PATCH accounts/a2').map((r) => r.body)).toEqual([{ label: 'Work', color: 145 }])
    expect(server.requests('POST settings').at(-1)!.body).toEqual({ signatures: { a2: 'Me\nWork Inc.' } })
    expect(folderItems('Work')[0]).toHaveTextContent('Inbox1')
    expect(rows()[0].querySelector('.list-row-account')).toHaveTextContent('Work')
    expect(selected()).toBe('Home again')
    expect(server.requests('GET messages')).toHaveLength(pages)

    openFolder('Work')
    await waitFor(() => expect(subjects()).toEqual(['Work news']))
    press('c')
    expect(body()).toHaveValue('\n\n-- \nMe\nWork Inc.')
  })

  it('saves nothing when nothing changed, and closes with Esc', async () => {
    const server = await start(twoAccounts())
    openAccountSettings('me@example.com')
    press('Escape')
    expect(screen.queryByLabelText('Name in Dispatch')).toBeNull()
    expect(server.requests('PATCH accounts/a1')).toHaveLength(0)
    expect(server.requests('POST settings')).toHaveLength(0)
  })

  it('opens the encrypted mail being read once a key for it is added', async () => {
    const server = inbox()
    server.bodies.set('<numbers@test>', { text: '', security: { encrypted: { ok: false, problem: 'It was encrypted for a key that isn’t in Dispatch.' } } })
    server.on('GET accounts/a1/pgp', () => null)
    server.on('POST accounts/a1/pgp', () => {
      server.bodies.set('<numbers@test>', { text: 'The numbers are in.', security: { encrypted: { ok: true } } })
      return { fingerprint: '0123456789ABCDEF0123456789ABCDEF01234567', addresses: ['me@example.com'], name: 'Me', created: '2026-10-22T10:00:00.000Z', expires: null, sign: true }
    })
    await start(server)
    fireEvent.click(rows().find((r) => r.textContent?.includes('Quarterly numbers'))!)
    expect(await screen.findByText(/Dispatch can’t open it/)).toBeInTheDocument()
    openAccountSettings('me@example.com')
    fireEvent.click(await screen.findByRole('button', { name: 'Make a key' }))
    await waitFor(() => expect(server.requests('POST accounts/a1/pgp')).toHaveLength(1))
    press('Escape')
    expect(await screen.findByText('The numbers are in.')).toBeInTheDocument()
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
    openAccountSettings('me@work.org')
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
    openAccountSettings('me@work.org')
    fireEvent.click(screen.getByRole('button', { name: 'Remove account' }))
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: /Remove account/ }))
    await waitFor(() => expect(screen.queryByLabelText('Name in Dispatch')).toBeNull())
    await waitFor(() => expect(server.requests('GET messages').at(-1)!.params.get('account')).toBeNull())
    expect(folderItems('me@work.org')).toEqual([])
  })

  it('adds an account from the sidebar', async () => {
    await start(twoAccounts())
    fireEvent.click(within(sidebar()!).getByRole('button', { name: 'Add account…' }))
    expect(screen.getByRole('heading', { name: 'Add an account' })).toBeInTheDocument()
  })
})

describe('settings', () => {
  afterEach(() => applyAppearance())
  const root = () => document.documentElement.dataset

  it('goes through its sections with ↑ and ↓, saving one as it is left', async () => {
    const server = await start(twoAccounts())
    press(',', { metaKey: true })
    fireEvent.keyDown(screen.getByRole('tab', { name: 'General' }), { key: 'ArrowDown' })
    expect(screen.getByRole('tab', { name: 'Accounts' })).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Accounts' }), { key: 'ArrowUp' })
    fireEvent.keyDown(screen.getByRole('tab', { name: 'General' }), { key: 'ArrowUp' })
    expect(screen.getByRole('heading', { name: 'Advanced' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('tab', { name: 'Writing' }))
    fireEvent.click(screen.getByRole('button', { name: /Add snippet/ }))
    fireEvent.change(screen.getByPlaceholderText('name'), { target: { value: 'hi' } })
    fireEvent.change(document.querySelector('.snippet-edit textarea')!, { target: { value: 'Hello' } })
    expect(server.requests('POST settings')).toHaveLength(0)
    fireEvent.click(screen.getByRole('tab', { name: 'Accounts' }))
    expect(server.requests('POST settings').at(-1)!.body).toEqual({ snippets: [{ name: 'hi', text: 'Hello' }] })
    expect(within(screen.getByRole('dialog', { name: 'Settings' })).getByRole('button', { name: /me@work\.org/ })).toBeInTheDocument()
  })

  it('says which mail notifies', async () => {
    const server = await start(twoAccounts())
    press(',', { metaKey: true })
    fireEvent.click(screen.getByRole('tab', { name: 'Notifications' }))
    fireEvent.click(screen.getByRole('radio', { name: 'People you’ve written to' }))
    fireEvent.change(screen.getByRole('combobox', { name: 'Sound' }), { target: { value: '0' } })
    fireEvent.click(screen.getByRole('switch', { name: 'me@work.org' }))
    expect(server.requests('POST settings').at(-1)!.body).toMatchObject({ notifications: { from: 'people', sound: false, left: ['a2'] } })
    fireEvent.click(screen.getByRole('switch', { name: 'Notify of new mail' }))
    expect(screen.queryByRole('combobox', { name: 'Sound' })).toBeNull()
    expect(server.requests('POST settings').at(-1)!.body).toMatchObject({ notifications: { from: 'people', sound: false, left: ['a2'], on: false } })
  })

  it('picks a sound for mail and another for reminders', async () => {
    const played: string[] = []
    const play = vi.spyOn(window.HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
      played.push(this.src)
      return Promise.resolve()
    })
    const server = await start()
    press(',', { metaKey: true })
    fireEvent.click(screen.getByRole('tab', { name: 'Notifications' }))
    const pick = (name: string, option: string) => {
      const select = screen.getByRole<HTMLSelectElement>('combobox', { name })
      fireEvent.change(select, { target: { value: String([...select.options].findIndex((o) => o.text === option)) } })
    }
    pick('Sound', 'Chime')
    pick('Reminder sound', 'Rise')
    expect(server.requests('POST settings').at(-1)!.body).toMatchObject({ notifications: { sound: true, tone: 'chime', reminderSound: true, reminderTone: 'rise' } })
    expect(played.map((src) => src.split('/').pop())).toEqual(['dispatch-chime.wav', 'dispatch-rise.wav'])
    pick('Sound', 'None')
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Reminder sound' }).selectedOptions[0].text).toBe('Rise')
    expect(server.requests('POST settings').at(-1)!.body).toMatchObject({ notifications: { sound: false, tone: 'chime', reminderSound: true, reminderTone: 'rise' } })
    play.mockRestore()
  })

  it('keeps reminders in a section of their own', async () => {
    const server = await start()
    press(',', { metaKey: true })
    fireEvent.click(screen.getByRole('tab', { name: 'Notifications' }))
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Mail', 'VIPs', 'Reminders'])
    fireEvent.click(screen.getByRole('switch', { name: 'Notify of new mail' }))
    fireEvent.click(screen.getByRole('switch', { name: 'Event reminders' }))
    expect(server.requests('POST settings').at(-1)!.body).toMatchObject({ notifications: { on: false, events: false } })
  })

  it('keeps the VIPs, and hides the preview', async () => {
    const server = await start()
    press(',', { metaKey: true })
    fireEvent.click(screen.getByRole('tab', { name: 'Notifications' }))
    expect(screen.getByText('None yet.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Add a VIP' }))
    const add = screen.getByRole('textbox', { name: 'Address of a VIP' })
    fireEvent.change(add, { target: { value: 'not an address' } })
    fireEvent.keyDown(add, { key: 'Enter' })
    expect(server.requests('POST settings')).toEqual([])
    fireEvent.change(add, { target: { value: ' Anna@Example.com ' } })
    fireEvent.keyDown(add, { key: 'Enter' })
    expect(add).toHaveValue('')
    fireEvent.keyDown(add, { key: 'Escape' })
    expect(screen.queryByRole('textbox', { name: 'Address of a VIP' })).toBeNull()
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('radio', { name: 'VIPs' }))
    fireEvent.click(screen.getByRole('switch', { name: 'Show a preview' }))
    expect(server.requests('POST settings').at(-1)!.body).toMatchObject({ notifications: { vips: ['anna@example.com'], from: 'vips', preview: false } })
    fireEvent.click(screen.getByRole('button', { name: 'Remove anna@example.com' }))
    fireEvent.click(within(screen.getByRole('alertdialog', { name: 'Remove anna@example.com?' })).getByRole('button', { name: /^Remove/ }))
    expect(server.requests('POST settings').at(-1)!.body.notifications.vips).toEqual([])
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
    fireEvent.click(railItem(/^Feeds/))
    fireEvent.click(within(sidebar()!).getByRole('button', { name: 'Feed settings' }))
    expect(screen.getByRole('tab', { name: 'Feeds' })).toHaveAttribute('aria-selected', 'true')
    press('Escape')
    emit({ type: 'command', id: 'appearance' })
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Appearance' })).toBeInTheDocument())
  })

  it('shows the theme, text size and rows as they are picked', async () => {
    const server = await start()
    press(',', { metaKey: true })
    fireEvent.click(screen.getByRole('tab', { name: 'Appearance' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Dark' }))
    expect(root().theme).toBe('dark')
    expect(server.requests('POST settings').at(-1)!.body).toMatchObject({ appearance: { theme: 'dark' } })
    fireEvent.click(screen.getByRole('radio', { name: 'Large' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Compact' }))
    expect(root()).toMatchObject({ theme: 'dark', text: 'large', density: 'compact' })
    fireEvent.click(screen.getByRole('switch', { name: 'Turn HTML mail dark in the dark theme' }))
    fireEvent.click(screen.getByRole('radio', { name: 'System' }))
    expect(root().theme).toBe('system')
    expect(server.requests('POST settings').at(-1)!.body).toMatchObject({ appearance: { theme: 'system', textSize: 'large', density: 'compact', darkMail: false } })
  })

  it('turns All accounts off and on', async () => {
    const server = await start(twoAccounts())
    press(',', { metaKey: true })
    fireEvent.click(screen.getByRole('tab', { name: 'Appearance' }))
    const all = screen.getByRole('switch', { name: 'All accounts in the sidebar' })
    expect(all).toBeChecked()
    fireEvent.click(all)
    expect(server.requests('POST settings').at(-1)!.body).toMatchObject({ appearance: { allAccounts: false } })
    await waitFor(() => expect(folderItems('All accounts')).toEqual([]))
    fireEvent.click(all)
    await waitFor(() => expect(folderItems('All accounts')[0]).toHaveTextContent('Inbox'))
  })

  it('makes a folder from All accounts’ head, in the account picked', async () => {
    await start(twoAccounts())
    await waitFor(() => expect(folderItems('All accounts')[0]).toHaveTextContent('Inbox'))
    fireEvent.contextMenu(document.querySelector('.sidebar-together .nav-group-head')!, { clientX: 40, clientY: 80 })
    expect(screen.getAllByRole('menuitem').map((b) => b.textContent)).toEqual(['Mark all read', 'New folder…'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'New folder…' }))
    expect(screen.getByPlaceholderText('New folder in…')).toBeInTheDocument()
  })

  it('offers a new group around People’s lists', async () => {
    await start()
    fireEvent.click(railItem(/^People/))
    const people = await screen.findByRole('navigation', { name: 'People' })
    fireEvent.contextMenu(within(people).getByRole('button', { name: /^Everyone/ }), { clientX: 40, clientY: 80 })
    expect(screen.getAllByRole('menuitem').map((b) => b.textContent)).toEqual(['New group…', 'Manage address books'])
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
    const mail = within(screen.getByRole('radiogroup', { name: 'Keep the text and HTML of mail for' }))
    expect(mail.getByRole('radio', { name: '12 months' })).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(mail.getByRole('radio', { name: '2 years' }))
    expect(server.requests('POST settings').at(-1)!.body).toEqual({ keepMail: 730 })
    fireEvent.click(mail.getByRole('radio', { name: 'All' }))
    expect(server.requests('POST settings').at(-1)!.body).toEqual({ keepMail: 0 })
  })

  it('keeps whole messages as long as Settings → Advanced says', async () => {
    const server = await start()
    press(',', { metaKey: true })
    fireEvent.click(screen.getByRole('tab', { name: 'Advanced' }))
    const whole = within(screen.getByRole('radiogroup', { name: 'Keep whole messages, with attachments, for' }))
    expect(whole.getByRole('radio', { name: '3 months' })).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(whole.getByRole('radio', { name: '12 months' }))
    expect(server.requests('POST settings').at(-1)!.body).toEqual({ keepOriginals: 365 })
    fireEvent.click(whole.getByRole('radio', { name: 'Off' }))
    expect(server.requests('POST settings').at(-1)!.body).toEqual({ keepOriginals: 0 })
  })

  it('gives Undo as long for a send as set', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const server = await start()
    press(',', { metaKey: true })
    fireEvent.click(screen.getByRole('tab', { name: 'Writing' }))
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

  it('tours AI from the palette before it is set up', async () => {
    await start()
    press('k', { metaKey: true })
    fireEvent.click(screen.getByText('Tour: AI'))
    const card = () => screen.getByRole('dialog')
    expect(await screen.findByRole('dialog', { name: 'Ask your mail' })).toHaveTextContent('1 of 6')
    expect(card()).toHaveTextContent('In the list, ⌘J asks all your mail a question')
    fireEvent.click(within(card()).getByRole('button', { name: 'Continue' }))
    expect(card()).toHaveTextContent('Click any mail to read it.')
    fireEvent.click(document.querySelector('.list .list-row')!)
    expect(await screen.findByRole('dialog', { name: 'Summarize' })).toBeInTheDocument()
    fireEvent.click(within(card()).getByRole('button', { name: 'Set up AI' }))
    expect(await screen.findByRole('switch', { name: /Enable AI features/ })).toBeInTheDocument()
  })

  it('tours AI before it is set up', async () => {
    await start()
    press('k', { metaKey: true })
    fireEvent.click(screen.getByText('Tour: AI'))
    const card = () => screen.getByRole('dialog')
    expect(await screen.findByRole('dialog', { name: 'Ask your mail' })).toBeInTheDocument()
    fireEvent.click(within(card()).getByRole('button', { name: 'Continue' }))
    fireEvent.click(within(card()).getByRole('button', { name: 'Continue' }))
    expect(await screen.findByRole('dialog', { name: 'Write with AI' }, { timeout: 3000 })).toBeInTheDocument()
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

  it('tours AI once it is ready', async () => {
    const server = ready(inbox())
    await start(server)
    server.on('POST ai/summary', () => lines({ text: 'Lunch on Friday.' }))
    press('k', { metaKey: true })
    fireEvent.click(screen.getByText('Tour: AI'))
    expect(await screen.findByRole('dialog', { name: 'Ask your mail' })).toHaveTextContent('1 of 7')
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Continue' }))
    expect(screen.getByRole('dialog', { name: 'Click any mail' })).toBeInTheDocument()
    press('o')
    expect(await screen.findByRole('dialog', { name: 'Summarize' })).toBeInTheDocument()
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
    expect(server.requests('GET messages').filter((r) => r.params.get('q'))).toEqual([])
  })

  it('answers from events too, and opens one the answer names in the calendar, scrolled to', async () => {
    const server = ready(inbox())
    const today = new Date()
    const at = (hour: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1, hour).toISOString()
    server.calendars = [{ id: 'c1', source: 'subscription', name: 'Health', color: '#1badf8', writable: false, hidden: false, error: null, checked: null }]
    const dentist = occurrence('Dentist', at(9), at(10), { location: 'Dr. Weber' })
    server.occurrences = [dentist]
    await start(server)
    const numbers = server.mail.find((m) => m.subject === 'Quarterly numbers')!
    server.on('POST ai/ask', () => lines({ queries: ['dentist'], sources: [{ summary: numbers, query: 'dentist' }, { event: dentist, query: 'dentist' }] }, { text: 'Tomorrow at 9 [2].' }))
    press('j', { metaKey: true })
    const sheet = await screen.findByRole('dialog', { name: 'Ask your mail' })
    fireEvent.change(within(sheet).getByRole('textbox', { name: 'Ask your mail' }), { target: { value: 'when is the dentist?' } })
    fireEvent.keyDown(within(sheet).getByRole('textbox', { name: 'Ask your mail' }), { key: 'Enter' })
    expect(await within(sheet).findByText(/Tomorrow at 9/)).toBeInTheDocument()
    expect(within(sheet).getByText('Dentist').closest('button')).toHaveTextContent('2')

    const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView')
    fireEvent.click(within(sheet).getByRole('button', { name: '2' }))
    expect(screen.queryByRole('dialog', { name: 'Ask your mail' })).toBeNull()
    await waitFor(() => expect(document.querySelector('.calendar')).toBeTruthy())
    const detail = await screen.findByRole('complementary', { name: 'Event' })
    await waitFor(() => expect(detail).toHaveTextContent('Dr. Weber'))
    expect(scrolled.mock.contexts).toContain(document.querySelector('.calendar .selected'))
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

  const translating = (words: Record<string, string>) => (call: Call) => lines(...(call.body.texts as string[]).map((text, index) => ({ index, text: words[text] ?? text })))
  const said = 'Text of Re: Lunch on Friday?'

  it('translates the message read in place of its text, until Show original', async () => {
    const server = ready(inbox())
    await start(server)
    server.on('POST translate', translating({ [said]: 'Does 1pm work for you?' }))
    fireEvent.click(rows().find((r) => r.textContent?.includes('Lunch on Friday?'))!)
    await waitFor(() => expect(reading()).not.toBeNull())
    expect(await screen.findByText(said)).toBeInTheDocument()

    runCommand('Translate this conversation')
    expect(await screen.findByText('Does 1pm work for you?')).toBeInTheDocument()
    expect(screen.getByRole('note')).toHaveTextContent('Translated into English')
    const asked = () => server.requests('POST translate').filter((call) => call.body.texts.includes(said))
    expect(asked()[0].body).toMatchObject({ language: 'en' })
    expect(screen.queryByText(said)).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Show original' }))
    expect(screen.queryByText('Does 1pm work for you?')).toBeNull()
    expect(screen.getByText(said)).toBeInTheDocument()
    runCommand('Translate this conversation')
    expect(await screen.findByText('Does 1pm work for you?')).toBeInTheDocument()
    expect(asked()).toHaveLength(1)
  })

  it.each([
    ['translates without AI where Apple’s translation is', undefined, true],
    ['translates with nothing when Settings picks AI and it isn’t set up', 'ai' as const, false],
  ])('%s', async (_, translator, offered) => {
    const server = inbox()
    Object.assign(server.settings, { appleTranslates: ['de', 'en'], translator })
    await start(server)
    server.on('POST translate', translating({ [said]: 'Does 1pm work for you?' }))
    fireEvent.click(rows().find((r) => r.textContent?.includes('Lunch on Friday?'))!)
    expect(await screen.findByText(said)).toBeInTheDocument()
    press('k', { metaKey: true })
    typeInPalette('Type a command or folder…', 'Translate')
    expect(paletteItems().includes('Translate this conversation')).toBe(offered)
    if (!offered) return
    fireEvent.keyDown(screen.getByPlaceholderText('Type a command or folder…'), { key: 'Enter' })
    expect(await screen.findByText('Does 1pm work for you?')).toBeInTheDocument()
  })

  it('turns ? and words in search into a search in Dispatch’s words', async () => {
    const server = ready(inbox())
    await start(server)
    server.on('POST ai/query', () => ({ query: 'from:ben numbers', by: 'ai' }))
    press('/')
    const field = screen.getByRole('combobox', { name: 'Search' })
    expect(field.getAttribute('placeholder')).toMatch(/or \? and words$/)
    fireEvent.change(field, { target: { value: '? the numbers Ben sent' } })
    fireEvent.submit(field.closest('form')!)
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Search' })).toHaveValue('from:ben numbers'))
    expect(server.requests('POST ai/query')[0].body).toEqual({ text: 'the numbers Ben sent' })
    await waitFor(() => expect(server.requests('GET messages').at(-1)!.params.get('q')).toBe('from:ben numbers'))
  })

  it('turns ? and words into a search without AI too', async () => {
    const server = await start(inbox())
    server.on('POST ai/query', () => ({ query: 'from:Ben newer_than:1w', by: 'words' }))
    press('/')
    const field = screen.getByRole('combobox', { name: 'Search' })
    expect(field.getAttribute('placeholder')).toMatch(/or \? and words$/)
    fireEvent.change(field, { target: { value: '?from Ben in the past week' } })
    fireEvent.submit(field.closest('form')!)
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Search' })).toHaveValue('from:Ben newer_than:1w'))
    expect(server.requests('POST ai/query')[0].body).toEqual({ text: 'from Ben in the past week' })
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Search' })).not.toHaveFocus())
  })
})

describe('sidebar', () => {
  it('keeps favorites at the top, added from a row’s menu and removed with ⌘K', async () => {
    const server = await start(twoAccounts())
    await waitFor(() => expect(folderItems('me@example.com').map((item) => item.textContent)).toContain('Projects'))
    expect(folderItems('Favorites')).toEqual([])
    const projects = folderItems('me@example.com').find((item) => item.textContent === 'Projects')!
    fireEvent.contextMenu(projects, { clientX: 40, clientY: 80 })
    fireEvent.click(screen.getByRole('menuitem', { name: 'Add to favorites' }))
    fireEvent.contextMenu(folderItems('All accounts').find((item) => item.textContent === 'Sent')!, { clientX: 40, clientY: 80 })
    fireEvent.click(screen.getByRole('menuitem', { name: 'Add to favorites' }))
    expect(server.requests('POST settings').at(-1)!.body.sidebar.favorites).toEqual([{ account: 'a1', folder: 'Projects' }, { role: 'sent' }])
    await waitFor(() => expect(folderItems('Favorites').map((item) => item.querySelector('.name')!.textContent)).toEqual(['Projects', 'Sent']))
    expect(sidebar()!.querySelector('.nav-group .nav-group-head .name')).toHaveTextContent('Favorites')
    fireEvent.click(folderItems('Favorites')[0])
    await waitFor(() => expect(server.requests('GET messages').at(-1)!.params.get('folder')).toBe('Projects'))
    expect(folderItems('Favorites')[0]).toHaveAttribute('aria-current')
    runCommand('Remove Projects from favorites')
    await waitFor(() => expect(folderItems('Favorites').map((item) => item.textContent)).toEqual(['Sent']))
  })

  it('counts the drafts beside Drafts', async () => {
    const server = twoAccounts()
    server.mail.push(mail({ subject: 'Unsent', folder: 'Drafts', draft: true, seen: true, from: me, to: [anna], date: day(9) }))
    server.mail.push(mail({ accountId: 'a2', subject: 'Unsent too', folder: 'Drafts', draft: true, seen: true, from: me, to: [anna], date: day(8) }))
    server.mail.push(mail({ accountId: 'a2', subject: 'Unsent three', folder: 'Drafts', draft: true, seen: true, from: me, to: [anna], date: day(7) }))
    await start(server)
    await waitFor(() => expect(folderItems('All accounts').map((item) => item.textContent)).toContain('Drafts3'))
    expect(folderItems('me@example.com').map((item) => item.textContent)).toContain('Drafts1')
    expect(folderItems('me@work.org').map((item) => item.textContent)).toContain('Drafts2')
  })

  it('counts a draft as soon as it reaches Drafts', async () => {
    const server = twoAccounts()
    await start(server)
    server.mail.push(mail({ subject: 'Written offline', folder: 'Drafts', draft: true, seen: true, from: me, to: [anna], date: day(9) }))
    emit({ type: 'kept' })
    await waitFor(() => expect(folderItems('me@example.com').map((item) => item.textContent)).toContain('Drafts1'))
    server.mail.push(mail({ subject: 'Written in a window', folder: 'Drafts', draft: true, seen: true, from: me, to: [anna], date: day(8) }))
    emit({ type: 'drafts' })
    await waitFor(() => expect(folderItems('me@example.com').map((item) => item.textContent)).toContain('Drafts2'))
  })

  it('lists accounts with their folders and unread counts', async () => {
    await start(twoAccounts())
    const all = folderItems('All accounts')[0]
    expect(all).toHaveAttribute('aria-current')
    await waitFor(() => expect(all).toHaveTextContent('Inbox3'))
    expect(folderItems('All accounts').map((item) => item.textContent)).toEqual(['Inbox3', 'Drafts', 'Sent', 'Snoozed', 'Done', 'Spam', 'Trash'])
    expect(sidebar()!.querySelector('.drop-into')).toBeNull()
    expect([...sidebar()!.querySelectorAll('.nav-group:not(.sidebar-together) .nav-group-head .name')].map((n) => n.textContent)).toEqual(['me@example.com', 'me@work.org'])
    expect(folderItems('me@example.com').map((item) => item.textContent)).toEqual(['Inbox2', 'Snoozed', 'Drafts', 'Sent', 'Done', 'Spam', 'Trash', 'Projects'])
    expect(folderItems('me@work.org')[0]).toHaveTextContent('Inbox1')
    expect(rows().map((r) => r.querySelector('.list-row-account')?.textContent)).toEqual(['work.org', 'example.com', 'example.com'])
  })

  it("goes through the inboxes with Tab, and back with ⇧Tab", async () => {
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

  it('leaves Tab to move the focus in an open conversation, not through the inboxes', async () => {
    await start(twoAccounts())
    press('j')
    press('Enter')
    await waitFor(() => expect(reading()).toBeInTheDocument())
    expect(press('Tab')).toBe(true)
    expect(press('Tab', { shiftKey: true })).toBe(true)
    expect(folderItems('All accounts')[0]).toHaveAttribute('aria-current')
  })

  it('leaves Tab to move the focus where there are no inboxes to go through', async () => {
    await start(twoAccounts())
    openFolder('All accounts', 'Sent')
    await waitFor(() => expect(folderItems('All accounts')[2]).toHaveAttribute('aria-current'))
    expect(press('Tab', { keyCode: 9 })).toBe(true)
    expect(press('Tab', { keyCode: 9, shiftKey: true })).toBe(true)
    expect(folderItems('All accounts')[2]).toHaveAttribute('aria-current')
  })

  it('leaves ↵ and Space to press the button Tab went to in a conversation', async () => {
    await start(twoAccounts())
    press('j')
    press('Enter')
    await waitFor(() => expect(reading()).toBeInTheDocument())
    const button = reading()!.querySelector<HTMLElement>('.avatar-button')!
    button.focus()
    expect(fireEvent.keyDown(button, { key: 'Enter', keyCode: 13 })).toBe(true)
    expect(fireEvent.keyDown(button, { key: ' ', keyCode: 32 })).toBe(true)
    expect(fireEvent.keyDown(button, { key: 'Tab', keyCode: 9 })).toBe(true)
  })

  it('leaves Tab to move the focus with one account, which has one inbox', async () => {
    await start()
    expect(press('Tab', { keyCode: 9 })).toBe(true)
  })

  it('marks where the list is with one account too', async () => {
    await start()
    expect(folderItems('me@example.com')[0]).toHaveAttribute('aria-current')
    go('t')
    await waitFor(() => expect(folderItems('me@example.com').find((item) => item.textContent === 'Sent')).toHaveAttribute('aria-current'))
  })

  it('tags mail by address when the accounts share a domain', async () => {
    await start(twoAccounts(account('a2', 'two@example.com')))
    expect(new Set(rows().map((r) => r.querySelector('.list-row-account')?.textContent))).toEqual(new Set(['me@example.com', 'two@example.com']))
  })

  it("shows one account's inbox, and its folders", async () => {
    const server = await start(twoAccounts())
    openFolder('me@work.org')
    await waitFor(() => expect(subjects()).toEqual(['Work news']))
    expect(server.requests('GET messages').at(-1)!.params.get('account')).toBe('a2')
    expect(document.querySelector('.list-row-account')).toBeNull()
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

  it('shows a folder shown before with its mail at once while it loads again', async () => {
    const server = await start(twoAccounts())
    openFolder('me@work.org')
    await waitFor(() => expect(subjects()).toEqual(['Work news']))
    openFolder('me@work.org', 'Sent')
    await waitFor(() => expect(title()).toBe('Sent'))
    await waitFor(() => expect(document.querySelector('.spinner')).toBeNull())
    server.on('GET messages', () => new Promise(() => {}))
    openFolder('me@work.org')
    await waitFor(() => expect(title()).toBe('Inbox'))
    expect(subjects()).toEqual(['Work news'])
    expect(document.querySelector('.spinner')).toBeNull()
  })

  it('pages on in a folder whose first page was still loading', async () => {
    const server = await start(twoAccounts())
    let answer = () => {}
    let first = true
    const older = mail({ accountId: 'a2', subject: 'An older one', from: ben, date: day(1) })
    server.on('GET messages', ({ params }) => {
      if (params.get('cursor')) return { messages: [older], cursor: null, errors: [], left: 0 }
      const page = { messages: server.in('INBOX', 'a2'), cursor: { a2: 'imap:{"INBOX":1}' }, errors: [], left: 1 }
      if (!first) return page
      first = false
      return new Promise((resolve) => (answer = () => resolve(page)))
    })
    openFolder('me@work.org')
    await waitFor(() => expect(document.querySelector('.spinner')).not.toBeNull())
    emit({ type: 'mail', accountId: 'a2' })
    answer()
    await waitFor(() => expect(subjects()).toEqual(['Work news']))
    press('j')
    press('j')
    await waitFor(() => expect(subjects()).toEqual(['Work news', 'An older one']))
  })

  it('indents folders under the folder they are in', async () => {
    const server = inbox()
    server.folders.a1 = [
      ...FOLDERS,
      { path: 'Projects/Pitch Night', name: 'Pitch Night', role: null, parent: 'Projects' },
      { path: 'Clients/Acme', name: 'Acme', role: null, parent: 'Clients' },
    ]
    await start(server)
    const own = () => folderItems('me@example.com').slice(-3)
    expect(own().map((item) => [item.textContent, item.style.getPropertyValue('--depth') || '0'])).toEqual([
      ['Acme', '0'],
      ['Projects', '0'],
      ['Pitch Night', '1'],
    ])
    fireEvent.click(within(sidebar()!).getByRole('button', { name: 'Fold Projects' }))
    expect(folderItems('me@example.com').map((item) => item.textContent)).not.toContain('Pitch Night')
    expect(server.requests('POST settings').at(-1)!.body).toMatchObject({ sidebar: { collapsed: ['a1:Projects'] } })
    fireEvent.click(within(sidebar()!).getByRole('button', { name: 'Unfold Projects' }))
    expect(own().map((item) => item.textContent)).toEqual(['Acme', 'Projects', 'Pitch Night'])
  })

  it('ends a search when a folder is picked', async () => {
    const server = await start(twoAccounts())
    press('/')
    fireEvent.change(searchField()!, { target: { value: 'news' } })
    fireEvent.submit(searchField()!)
    await waitFor(() => expect(title()).toBe('Search'))
    expect(screen.getByRole('navigation', { name: 'Searches' })).toBeInTheDocument()
    go('i')
    await waitFor(() => expect(title()).toBe('Inbox'))
    expect(server.requests('GET messages').at(-1)!.params.get('q')).toBeNull()
  })

  it("folds an account's folders away", async () => {
    const server = await start(twoAccounts())
    const toggle = within(sidebar()!).getByRole('button', { name: /me@example\.com/, expanded: true })
    fireEvent.click(toggle)
    expect(folderItems('me@example.com')).toEqual([])
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(toggle).toHaveAccessibleDescription('2')
    expect(server.requests('POST settings').at(-1)!.body).toMatchObject({ sidebar: { collapsed: ['a1'] } })
    fireEvent.click(toggle)
    expect(folderItems('me@example.com')).toHaveLength(8)
    expect(server.requests('POST settings').at(-1)!.body).toMatchObject({ sidebar: { collapsed: [] } })
  })

  it('reorders accounts by dragging them', async () => {
    const server = await start(twoAccounts())
    const [home, work] = sidebar()!.querySelectorAll<HTMLElement>('.nav-group:not(.sidebar-together)')
    fireEvent.dragStart(work.querySelector('.nav-group-head')!)
    dragTo('dragover', home, 0)
    expect(home).toHaveClass('drop-before')
    dragTo('drop', home, 0)
    expect([...sidebar()!.querySelectorAll('.nav-group:not(.sidebar-together) .nav-group-head .name')].map((n) => n.textContent)).toEqual(['me@work.org', 'me@example.com'])
    expect(sidebar()!.querySelector('.drop-before, .drop-after, .dragged')).toBeNull()
    expect(server.requests('POST settings').at(-1)!.body).toMatchObject({ sidebar: { accounts: ['a2', 'a1'] } })
    press('Tab')
    await waitFor(() => expect(subjects()).toEqual(['Work news']))
  })

  it('moves what is focused in the sidebar with ⌥↑ and ⌥↓', async () => {
    const server = await start(twoAccounts())
    const heads = () => [...sidebar()!.querySelectorAll('.nav-group:not(.sidebar-together) .nav-group-head .name')].map((n) => n.textContent)
    const home = within(sidebar()!).getByRole('button', { name: /me@example\.com/, expanded: true })
    home.focus()
    fireEvent.keyDown(home, { key: 'ArrowDown', altKey: true })
    expect(heads()).toEqual(['me@work.org', 'me@example.com'])
    expect(server.requests('POST settings').at(-1)!.body).toMatchObject({ sidebar: { accounts: ['a2', 'a1'] } })
    await waitFor(() => expect(home).toHaveFocus())
    fireEvent.keyDown(home, { key: 'ArrowDown', altKey: true })
    expect(heads()).toEqual(['me@work.org', 'me@example.com'])

    const folder = (name: string) => folderItems('me@example.com').find((item) => item.querySelector('.name')?.textContent === name)!
    folder('Snoozed').focus()
    fireEvent.keyDown(folder('Snoozed'), { key: 'ArrowUp', altKey: true })
    expect(folderItems('me@example.com').map((item) => item.querySelector('.name')!.textContent).slice(0, 3)).toEqual(['Snoozed', 'Inbox', 'Drafts'])

    railItem('Calendar').focus()
    fireEvent.keyDown(railItem('Calendar'), { key: 'ArrowUp', altKey: true })
    expect(server.requests('POST settings').at(-1)!.body.sectionOrder.slice(0, 2)).toEqual(['calendar', 'mail'])
  })

  it('scrolls the sidebar while something is dragged near its edge', async () => {
    await start(twoAccounts())
    const list = sidebar()!.querySelector<HTMLElement>('.sidebar-list')!
    vi.spyOn(list, 'getBoundingClientRect').mockReturnValue({ top: 100, bottom: 500, left: 0, right: 200, width: 200, height: 400, x: 0, y: 100, toJSON: () => ({}) })
    let top = 200
    Object.defineProperty(list, 'scrollTop', { get: () => top, set: (to: number) => (top = to) })
    const [home] = sidebar()!.querySelectorAll<HTMLElement>('.nav-group:not(.sidebar-together)')
    fireEvent.dragStart(home.querySelector('.nav-group-head')!)
    dragTo('dragover', home, 300)
    expect(top).toBe(200)
    dragTo('dragover', home, 480)
    const near = top - 200
    expect(near).toBeGreaterThan(0)
    dragTo('dragover', home, 499)
    expect(top - 200 - near).toBeGreaterThan(near)
    top = 200
    dragTo('dragover', home, 110)
    expect(top).toBeLessThan(200)
  })

  it('reorders folders by dragging, not into another account', async () => {
    const server = await start(twoAccounts())
    const named = (account: string, name: string) => folderItems(account).find((item) => item.querySelector('.name')?.textContent === name)!
    fireEvent.dragStart(named('me@example.com', 'Projects'))
    dragTo('dragover', named('me@work.org', 'Sent'), 0)
    expect(named('me@work.org', 'Sent')).not.toHaveClass('drop-before')
    dragTo('dragover', named('me@example.com', 'Snoozed'), 1)
    expect(named('me@example.com', 'Snoozed')).toHaveClass('drop-after')
    dragTo('dragover', named('me@work.org', 'Sent'), 0)
    expect(named('me@example.com', 'Snoozed')).not.toHaveClass('drop-after')
    dragTo('dragover', named('me@example.com', 'Snoozed'), 1)
    dragTo('drop', named('me@example.com', 'Snoozed'), 1)
    expect(folderItems('me@example.com').map((item) => item.querySelector('.name')!.textContent)).toEqual(['Inbox', 'Snoozed', 'Projects', 'Drafts', 'Sent', 'Done', 'Spam', 'Trash'])
    expect(folderItems('me@work.org')[1]).toHaveTextContent('Snoozed')
    expect(server.requests('POST settings').at(-1)!.body).toMatchObject({
      sidebar: { folders: { a1: ['INBOX', 'Snoozed', 'Projects', 'Drafts', 'Sent', 'Archive', 'Junk', 'Trash'] } },
    })
  })

  it('lists accounts and folders in the order they were dragged into before', async () => {
    const server = twoAccounts()
    server.settings = { sidebar: { accounts: ['a2'], folders: { a1: ['Trash', 'INBOX'] } } }
    await start(server)
    await waitFor(() => expect([...sidebar()!.querySelectorAll('.nav-group:not(.sidebar-together) .nav-group-head .name')].map((n) => n.textContent)).toEqual(['me@work.org', 'me@example.com']))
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

  it('hides with ⌃⌘S, and the head says where the list is', async () => {
    const server = await start(twoAccounts())
    expect(header().getByRole('heading', { name: 'Inbox' })).toBeVisible()
    press('s', { metaKey: true, ctrlKey: true })
    expect(sidebar()).toBeNull()
    expect(server.requests('POST settings').at(-1)!.body).toMatchObject({ sidebar: { hidden: true } })
    expect(server.requests('POST flag')).toHaveLength(0)
    press('Tab')
    press('Tab')
    await waitFor(() => expect(subjects()).toEqual(['Work news']))
    expect(header().getByRole('heading', { name: 'Inbox me@work.org' })).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: 'Show sidebar' }))
    expect(folderItems('me@work.org')[0]).toHaveAttribute('aria-current')
  })

  it('stays hidden when it was hidden last time', async () => {
    const server = twoAccounts()
    server.settings = { sidebar: { hidden: true } }
    await start(server)
    await waitFor(() => expect(sidebar()).toBeNull())
    expect(screen.getByRole('button', { name: 'Show sidebar' })).toBeInTheDocument()
  })

  it('names accounts and tags their mail as set for them', async () => {
    await start(twoAccounts({ ...account('a2', 'me@work.org'), label: 'LAUNCH', color: 145 }))
    expect(folderItems('LAUNCH')[0]).toHaveTextContent('Inbox1')
    const tag = rows()[0].querySelector<HTMLElement>('.list-row-account')!
    expect(tag).toHaveTextContent('LAUNCH')
    expect(tag.querySelector<HTMLElement>('.account-mark')!.style.color).toBe('rgb(59, 206, 120)')
  })
})
