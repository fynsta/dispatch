import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { account, dropEvents, emit, FakeServer, Refusal } from '../../test/fake-backend'
import { inbox, press, runCommand, start, toasted } from '../../test/app'

const team = { id: 's1', name: 'Team', query: 'from:team.example' }
const bills = { id: 's2', name: 'Bills', query: 'from:bills.example' }

async function openSettings(section: string, server = inbox()) {
  await start(server)
  press(',', { metaKey: true })
  fireEvent.click(screen.getByRole('tab', { name: section }))
  return server
}

function savedInAnotherWindow(server: FakeServer, settings: FakeServer['settings']) {
  server.settings = { ...server.settings, ...settings }
  emit({ type: 'settings' })
}

const names = () => screen.queryAllByRole('textbox', { name: 'Name' }).map((input) => (input as HTMLInputElement).value)

describe('settings changed in another window', () => {
  it('show here, and outlast a change made here', async () => {
    const server = await openSettings('Searches')
    savedInAnotherWindow(server, { searches: [team] })
    await waitFor(() => expect(names()).toEqual(['Team']))
    fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'The team' } })
    press('Escape')
    await waitFor(() => expect(server.settings.searches).toEqual([{ ...team, name: 'The team' }]))
  })

  it('leave what is being typed here', async () => {
    const server = await openSettings('Searches')
    fireEvent.click(screen.getByRole('button', { name: 'Add search' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'Invoices' } })
    const asked = server.requests('GET settings').length
    savedInAnotherWindow(server, { searches: [bills] })
    await waitFor(() => expect(server.requests('GET settings')).toHaveLength(asked + 1))
    await waitFor(() => expect(server.requests('GET settings').at(-1)!.result).toBeDefined())
    expect(names()).toEqual(['Invoices'])
  })

  it('are read again once the connection is back', async () => {
    const server = await openSettings('Searches')
    const connection = dropEvents()
    server.settings = { searches: [team] }
    connection.reconnect()
    await waitFor(() => expect(names()).toEqual(['Team']))
  })
})

describe('⌘K over Settings', () => {
  const tab = () => screen.queryByRole('tab', { name: 'Searches', selected: true })
  const palette = () => screen.queryByPlaceholderText('Type a command or folder…')

  it('gives Settings back on Esc, and on ⌘K again', async () => {
    await openSettings('Searches')
    press('k', { metaKey: true })
    expect(tab()).toBeNull()
    fireEvent.keyDown(palette()!, { key: 'Escape' })
    expect(palette()).toBeNull()
    expect(tab()).toBeInTheDocument()
    press('k', { metaKey: true })
    press('k', { metaKey: true })
    expect(tab()).toBeInTheDocument()
  })

  it('leaves Settings for the command run', async () => {
    await openSettings('Searches')
    runCommand('Fetch tasks again')
    expect(palette()).toBeNull()
    expect(tab()).toBeNull()
  })
})

describe('undoing a change made in Settings', () => {
  const undo = (target: Element | Window = window) => fireEvent.keyDown(target, { key: 'z', metaKey: true })
  const spelling = () => screen.getByRole('switch', { name: 'Check spelling as you type' })
  const saved = (server: FakeServer, settings: FakeServer['settings']) => waitFor(() => expect(server.settings).toMatchObject(settings), { timeout: 3000 })
  const withSnippets = (...snippets: { name: string; text: string }[]) => Object.assign(inbox(), { settings: { snippets } })
  const hello = { name: 'hi', text: 'Hello' }
  const bye = { name: 'bye', text: 'Bye' }

  it('puts a switch back while Settings is open', async () => {
    const server = await openSettings('Writing')
    fireEvent.click(spelling())
    await saved(server, { spellcheck: false })
    undo(spelling())
    await toasted('Undone')
    await saved(server, { spellcheck: true })
    expect(spelling()).toBeChecked()
  })

  it('puts it back once Settings is closed', async () => {
    const server = await openSettings('Writing')
    fireEvent.click(spelling())
    press('Escape')
    undo()
    await toasted('Undone')
    await saved(server, { spellcheck: true })
  })

  it('takes back one change at a time', async () => {
    const server = await openSettings('Writing')
    fireEvent.click(spelling())
    fireEvent.click(screen.getByRole('switch', { name: 'Check recipients before sending' }))
    await saved(server, { spellcheck: false, nudges: false })
    undo()
    await saved(server, { spellcheck: false, nudges: true })
    undo()
    await saved(server, { spellcheck: true, nudges: true })
  })

  it('unsets a choice never made before', async () => {
    const server = await openSettings('Calendar')
    const zone = screen.getByRole('combobox', { name: 'Second time zone' }) as HTMLSelectElement
    fireEvent.change(zone, { target: { value: '3' } })
    await saved(server, { calendarZone: expect.stringMatching(/./) as unknown as string })
    undo(zone)
    await saved(server, { calendarZone: '' })
  })

  it('brings back a removed snippet at once', async () => {
    const server = await openSettings('Writing', withSnippets(hello, bye))
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove snippet' })[0])
    undo()
    await toasted('Undone')
    await saved(server, { snippets: [hello, bye] })
    expect(screen.getByDisplayValue('Hello')).toBeInTheDocument()
    press('Escape')
    await new Promise((done) => setTimeout(done, 50))
    expect(server.settings.snippets).toEqual([hello, bye])
  })

  it('takes back all that was typed in a field, and leaves ⌘Z in it to the typing', async () => {
    const server = await openSettings('Writing', withSnippets(hello))
    const text = screen.getByDisplayValue('Hello')
    text.focus()
    fireEvent.change(text, { target: { value: 'Hello there' } })
    await saved(server, { snippets: [{ name: 'hi', text: 'Hello there' }] })
    fireEvent.change(text, { target: { value: 'Hello there, you' } })
    await saved(server, { snippets: [{ name: 'hi', text: 'Hello there, you' }] })
    expect(undo(text)).toBe(true)
    expect(server.settings.snippets).toEqual([{ name: 'hi', text: 'Hello there, you' }])
    text.blur()
    undo()
    await saved(server, { snippets: [hello] })
    await waitFor(() => expect(text).toHaveValue('Hello'))
    undo()
    await toasted('Nothing to undo')
  })

  it('puts back an account’s name and signature', async () => {
    const server = await openSettings('Accounts')
    fireEvent.click(screen.getByText('me@example.com', { selector: '.settings-page *' }).closest('button')!)
    fireEvent.change(screen.getByLabelText('Your name, as recipients see it'), { target: { value: 'Myself' } })
    fireEvent.change(screen.getByLabelText('Signature'), { target: { value: 'Bye, me' } })
    await waitFor(() => expect(server.accounts[0].name).toBe('Myself'), { timeout: 3000 })
    undo()
    await waitFor(() => expect(server.accounts[0].name).toBe('Me'))
    await waitFor(() => expect(server.settings.signatures).toEqual({}))
    await waitFor(() => expect(screen.getByLabelText('Signature')).toHaveValue(''))
  })

  it('takes back signatures of an account and an address, one after the other', async () => {
    const settings = { identities: { a1: [{ name: 'Sales', email: 'sales@example.com' }] }, signatures: { 'a1 sales@example.com': 'Sales team' } }
    const server = await openSettings('Send-as addresses', Object.assign(inbox(), { settings }))
    fireEvent.change(screen.getByLabelText('Signature for sales@example.com'), { target: { value: 'The sales team' } })
    await saved(server, { signatures: { 'a1 sales@example.com': 'The sales team' } })
    fireEvent.click(screen.getByRole('tab', { name: 'Accounts' }))
    fireEvent.click(screen.getByText('me@example.com', { selector: '.settings-page *' }).closest('button')!)
    fireEvent.change(screen.getByLabelText('Signature'), { target: { value: 'Bye, me' } })
    await saved(server, { signatures: { a1: 'Bye, me' } })
    undo()
    await waitFor(() => expect(server.settings.signatures).toEqual({ 'a1 sales@example.com': 'The sales team' }))
    undo()
    await waitFor(() => expect(server.settings.signatures).toEqual(settings.signatures))
  })

  it('takes an emptied signature the server leaves out for the same', async () => {
    const settings = { signatures: { a1: 'Bye, me' } }
    const server = await openSettings('Accounts', Object.assign(inbox(), { settings }))
    fireEvent.click(screen.getByText('me@example.com', { selector: '.settings-page *' }).closest('button')!)
    fireEvent.change(screen.getByLabelText('Signature'), { target: { value: '' } })
    await saved(server, { signatures: { a1: '' } })
    savedInAnotherWindow(server, { signatures: {} })
    await new Promise((done) => setTimeout(done, 100))
    undo()
    await saved(server, settings)
  })

  it('does not say an account’s name was put back when it was refused', async () => {
    const server = await openSettings('Accounts')
    fireEvent.click(screen.getByText('me@example.com', { selector: '.settings-page *' }).closest('button')!)
    fireEvent.change(screen.getByLabelText('Your name, as recipients see it'), { target: { value: 'Myself' } })
    await waitFor(() => expect(server.accounts[0].name).toBe('Myself'), { timeout: 3000 })
    server.on('PATCH accounts/a1', () => {
      throw new Refusal('The disk is full.')
    })
    undo()
    await toasted('The disk is full.')
    await new Promise((done) => setTimeout(done, 50))
    await toasted('The disk is full.')
    await waitFor(() => expect(screen.getByLabelText('Your name, as recipients see it')).toHaveValue('Myself'))
  })

  it('leaves Z in a menu to the menu, and undoes with ⌘Z there', async () => {
    const server = await openSettings('Calendar')
    const zone = screen.getByRole('combobox', { name: 'Second time zone' })
    fireEvent.change(zone, { target: { value: '3' } })
    await waitFor(() => expect(server.settings.calendarZone).toBeTruthy())
    const { calendarZone } = server.settings
    expect(fireEvent.keyDown(zone, { key: 'z' })).toBe(true)
    await new Promise((done) => setTimeout(done, 50))
    expect(server.settings.calendarZone).toBe(calendarZone)
    expect(undo(zone)).toBe(false)
    await saved(server, { calendarZone: '' })
  })

  it('refuses where the setting changed elsewhere since', async () => {
    const server = await openSettings('Searches', Object.assign(inbox(), { settings: { searches: [team] } }))
    fireEvent.click(screen.getByRole('button', { name: 'Remove Team' }))
    await saved(server, { searches: [] })
    savedInAnotherWindow(server, { searches: [bills] })
    await waitFor(() => expect(names()).toEqual(['Bills']))
    undo()
    await toasted('That can’t be undone.')
    expect(server.settings.searches).toEqual([bills])
  })

  it('says that a removed account stays removed', async () => {
    const server = await openSettings('Writing')
    server.on('DELETE accounts/a1', () => ({}))
    fireEvent.click(spelling())
    await saved(server, { spellcheck: false })
    fireEvent.click(screen.getByRole('tab', { name: 'Accounts' }))
    fireEvent.click(screen.getByText('me@example.com', { selector: '.settings-page *' }).closest('button')!)
    fireEvent.click(screen.getByRole('button', { name: 'Remove account' }))
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: /Remove account/ }))
    await screen.findByRole('heading', { name: 'Accounts' })
    undo()
    await toasted('That can’t be undone.')
    expect(server.settings.spellcheck).toBe(false)
  })

  it('puts back a calendar’s color, but not a subscription', async () => {
    const holidays = { id: 'holidays', source: 'subscription', name: 'Holidays', color: null, writable: false, hidden: false, error: null, checked: null, url: 'https://holidays.example/all.ics' }
    const server = await openSettings('Calendar', Object.assign(inbox(), { calendars: [holidays] }))
    fireEvent.click(await screen.findByRole('button', { name: 'Color of Holidays' }))
    fireEvent.click(screen.getByText('Red'))
    await waitFor(() => expect(server.calendars[0].color).not.toBeNull())
    undo()
    await toasted('Undone')
    expect(server.calendars).toEqual([holidays])
    fireEvent.click(screen.getByRole('button', { name: 'Unsubscribe from Holidays' }))
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: /^Unsubscribe/ }))
    await waitFor(() => expect(server.calendars).toEqual([]))
    undo()
    await toasted('That can’t be undone.')
  })

  it('puts back a booking setting, also with Settings reopened', async () => {
    const booking = {
      settings: { hours: {}, daysOff: [], notice: 240, ahead: 21, perDay: null, lengths: [30], gap: 0, busy: {}, bookedIn: null, title: '{name}', place: '', notes: '', name: 'Me', line: 'Pick a time' },
      personal: { id: 'me-abc234', open: true },
    }
    const server = inbox()
    server.on('GET booking', () => ({ available: true, url: 'https://book.example.com/book/me-abc234', main: {}, ...booking }))
    server.on('PUT booking', ({ body: { personal, ...settings } }) => (Object.assign(booking.settings, settings), Object.assign(booking.personal, personal), {}))
    server.on('GET calendars/writable', () => [])
    await openSettings('Booking', server)
    const line = await screen.findByLabelText('A sentence')
    fireEvent.change(line, { target: { value: 'Let’s talk' } })
    fireEvent.blur(line)
    await waitFor(() => expect(booking.settings.line).toBe('Let’s talk'))
    fireEvent.click(screen.getByRole('switch', { name: 'Open for booking' }))
    await waitFor(() => expect(booking.personal.open).toBe(false))
    press('Escape')
    press(',', { metaKey: true })
    fireEvent.click(screen.getByRole('tab', { name: 'Booking' }))
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Open for booking' })).not.toBeChecked())
    undo()
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Open for booking' })).toBeChecked())
    undo()
    await waitFor(() => expect(screen.getByLabelText('A sentence')).toHaveValue('Pick a time'))
    expect(booking).toMatchObject({ settings: { line: 'Pick a time' }, personal: { open: true } })
  })

  it('takes out an address book just added, but not one signed in to again', async () => {
    const book = { id: 'b1', kind: 'ldap', name: 'ldap.example.com', url: 'ldaps://ldap.example.com', username: null, account: null, base: null, added: '2026-10-01T10:00:00Z' }
    let books: (typeof book)[] = []
    const server = inbox()
    server.on('GET address-books', () => books)
    server.on('GET account-contacts', () => [])
    server.on('POST address-books', () => ((books = [book]), book))
    server.on('DELETE address-books/b1', () => ((books = []), {}))
    await openSettings('People', server)
    const add = async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'LDAP directory…' }))
      fireEvent.change(screen.getByLabelText('Server'), { target: { value: book.url } })
      fireEvent.click(screen.getByRole('button', { name: 'Add' }))
      await screen.findByRole('button', { name: 'Remove ldap.example.com' })
      await screen.findByRole('button', { name: 'LDAP directory…' })
    }
    await add()
    undo()
    await toasted('Undone')
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Remove ldap.example.com' })).toBeNull())
    await add()
    await add()
    undo()
    await toasted('That can’t be undone.')
    expect(books).toEqual([book])
  })

  it('stops showing an account’s tasks just shown, but does not bring them back', async () => {
    const server = Object.assign(new FakeServer({ accounts: [{ ...account('g1', 'me@gmail.com'), kind: 'google' as const }], mail: inbox().mail.map((m) => ({ ...m, accountId: 'g1' })) }), { taskAccess: ['g1'] })
    await openSettings('Tasks', server)
    const showTasks = async () => fireEvent.click(await screen.findByRole('button', { name: 'Access its tasks' }))
    await showTasks()
    await screen.findByText('My Tasks', { selector: '.settings-page *' })
    undo()
    await toasted('Undone')
    await showTasks()
    fireEvent.click(await screen.findByRole('button', { name: 'Stop showing its tasks' }))
    await screen.findByRole('button', { name: 'Access its tasks' })
    undo()
    await toasted('That can’t be undone.')
    expect(server.accounts[0].tasks).toBe(false)
  })
})

describe('a setting that could not be saved', () => {
  it('leaves nothing to undo for opening at login or an account’s name', async () => {
    const server = Object.assign(inbox(), { desktop: { login: false } })
    const full = () => {
      throw new Refusal('The disk is full.')
    }
    server.on('POST desktop/login', full)
    server.on('PATCH accounts/a1', full)
    await openSettings('General', server)
    fireEvent.click(await screen.findByRole('switch', { name: 'Open Dispatch when you log in' }))
    await toasted('The disk is full.')
    press('z', { metaKey: true })
    await toasted('Nothing to undo')
    fireEvent.click(screen.getByRole('tab', { name: 'Accounts' }))
    fireEvent.click(screen.getByText('me@example.com', { selector: '.settings-page *' }).closest('button')!)
    fireEvent.change(screen.getByLabelText('Your name, as recipients see it'), { target: { value: 'Myself' } })
    await waitFor(() => expect(server.requests('PATCH accounts/a1')).toHaveLength(1), { timeout: 3000 })
    await toasted('The disk is full.')
    press('z', { metaKey: true })
    await toasted('Nothing to undo')
  })

  it('leaves nothing to undo, and what came before undoable', async () => {
    const server = await openSettings('Writing')
    const spelling = () => screen.getByRole('switch', { name: 'Check spelling as you type' })
    fireEvent.click(spelling())
    await waitFor(() => expect(server.settings.spellcheck).toBe(false))
    let full = true
    server.on('POST settings', ({ body }) => {
      if (full) throw new Refusal('The disk is full.')
      return (server.settings = { ...server.settings, ...body })
    })
    fireEvent.click(spelling())
    await toasted('The disk is full.')
    await waitFor(() => expect(spelling()).not.toBeChecked())
    full = false
    press('z', { metaKey: true })
    await toasted('Undone')
    expect(server.settings.spellcheck).toBe(true)
    press('z', { metaKey: true })
    await toasted('Nothing to undo')
  })

  it('goes back to what it was', async () => {
    const server = await openSettings('Writing')
    server.on('POST settings', () => {
      throw new Refusal('The disk is full.')
    })
    const spelling = () => screen.getByRole('switch', { name: 'Check spelling as you type' })
    fireEvent.click(spelling())
    expect(spelling()).not.toBeChecked()
    await toasted('The disk is full.')
    await waitFor(() => expect(spelling()).toBeChecked())
  })

  it('stays in the field it was typed in', async () => {
    const server = await openSettings('Writing', Object.assign(inbox(), { settings: { snippets: [{ name: 'hi', text: 'Hello' }] } }))
    server.on('POST settings', () => {
      throw new Refusal('The disk is full.')
    })
    fireEvent.change(screen.getByDisplayValue('Hello'), { target: { value: 'Hello there' } })
    const asked = server.requests('GET settings').length
    await waitFor(() => expect(server.requests('POST settings')).toHaveLength(1), { timeout: 3000 })
    await waitFor(() => expect(server.requests('GET settings').length).toBeGreaterThan(asked))
    await toasted('The disk is full.')
    expect(screen.getByDisplayValue('Hello there')).toBeInTheDocument()
  })
})
