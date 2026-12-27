import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { account, day, emit, mail, type FakeServer } from '../../test/fake-backend'
import { App } from './App'
import { me, anna, ben, inbox, files, twoAccounts, start, picked, title, press, reading, paletteItems, field, body, header, searchField, palette, pickCommand, typeInPalette, sidebarRow, railItem, sidebar, toasted, firstShown } from '../../test/app'
import { recipientsIn } from '../../test/recipients.ts'
import { standIn } from '../../test/stand-in'
import * as pdf from './mail/pdf'

vi.mock('./mail/pdf', { spy: true })

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('from the Mac app', () => {
  it('writes to a mail link in the composer', async () => {
    const server = inbox()
    server.settings = { signatures: { a1: 'Me' } }
    await start(server)
    emit({ type: 'mailto', url: 'mailto:anna@example.com?cc=ben@example.com&subject=Lunch%3F&body=Hi%20Anna%2C' })
    await waitFor(() => expect(field('Subject')).toHaveValue('Lunch?'))
    expect(recipientsIn('To')).toBe('anna@example.com')
    expect(recipientsIn('Cc')).toBe('ben@example.com')
    expect(body()).toHaveValue('Hi Anna,\n\n-- \nMe')
  })

  it('writes the body of a mail link as plain text', async () => {
    await start()
    emit({ type: 'mailto', url: `mailto:anna@example.com?body=${encodeURIComponent('Take *two*\n1. Lunch\n# Not a heading')}` })
    await waitFor(() => expect(body().value).toBe('Take \\*two\\*\n1\\. Lunch\n\\# Not a heading'))
  })

  it('writes to a mail link that came before the accounts loaded', async () => {
    const server = inbox()
    server.install()
    render(<App />)
    emit({ type: 'mailto', url: 'mailto:anna@example.com' })
    await waitFor(() => expect(recipientsIn('To')).toBe('anna@example.com'))
  })

  it('saves no draft of a mail link left as it came', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const server = inbox()
    server.settings = { signatures: { a1: 'Me' } }
    await start(server)
    emit({ type: 'mailto', url: 'mailto:anna@example.com?subject=Viewing&body=I%20will%20come.' })
    await waitFor(() => expect(field('Subject')).toHaveValue('Viewing'))
    await act(() => vi.advanceTimersByTimeAsync(5000))
    fireEvent.keyDown(body(), { key: 'Escape', keyCode: 27 })
    await waitFor(() => expect(document.querySelector('.composer')).toBeNull())
    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(server.requests('POST drafts')).toHaveLength(0)
  })

  it('saves a draft of a mail link once it is changed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const server = await start()
    emit({ type: 'mailto', url: 'mailto:anna@example.com?subject=Viewing&body=I%20will%20come.' })
    await waitFor(() => expect(field('Subject')).toHaveValue('Viewing'))
    fireEvent.change(body(), { target: { value: 'I will come at six.' } })
    fireEvent.keyDown(body(), { key: 'Escape', keyCode: 27 })
    await waitFor(() => expect(server.requests('POST drafts').map((r) => r.body.text)).toEqual(['I will come at six.']))
  })

  describe('the key that works from any app', () => {
    const capture = () => emit({ type: 'command', id: 'capture' })
    const line = () => screen.queryByRole('textbox', { name: 'New event' })
    const withCalendar = () => {
      const server = inbox()
      server.calendars = [{ id: 'c1', source: 'a1', name: 'Work', color: '#0088ff', writable: true, hidden: false, error: null, checked: null }]
      return server
    }

    it('opens the line for a new event while a conversation is read', async () => {
      const server = await start(withCalendar())
      await waitFor(() => expect(server.requests('GET calendars')).not.toHaveLength(0))
      press('Enter')
      await waitFor(() => expect(firstShown('.reader')).toBeTruthy())
      capture()
      await waitFor(() => expect(line()).toHaveFocus())
      expect(line()).toHaveValue('')
    })

    it('opens nothing while a message is written', async () => {
      const server = await start(withCalendar())
      await waitFor(() => expect(server.requests('GET calendars')).not.toHaveLength(0))
      press('c')
      await waitFor(() => expect(field('Subject')).toBeTruthy())
      capture()
      expect(line()).toBeNull()
      expect(field('Subject')).toBeInTheDocument()
    })

    it('opens nothing with the calendar off', async () => {
      const server = withCalendar()
      server.settings = { calendar: false }
      await start(server)
      capture()
      expect(line()).toBeNull()
      expect(document.querySelector('.toast')).toBeNull()
    })
  })

  it('keeps the message being written when a mail link comes', async () => {
    await start()
    press('c')
    fireEvent.change(field('Subject')!, { target: { value: 'Plans' } })
    emit({ type: 'mailto', url: 'mailto:anna@example.com' })
    await toasted('Send or close this message to write to anna@example.com.')
    expect(field('Subject')).toHaveValue('Plans')
  })

  it('writes to a mail link in a window of its own', async () => {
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

  it('writes from the send-as address a dispatch: link names', async () => {
    const server = twoAccounts()
    server.sendAs = { a2: [{ name: 'Team', email: 'team@work.org', source: 'google' }] }
    server.settings = { signatures: { a1: 'Me', 'a2 team@work.org': 'The team' } }
    await start(server)
    await waitFor(() => expect(server.requests('GET identities')).toHaveLength(1))
    emit({ type: 'link', url: 'dispatch://compose?to=anna@example.com&subject=Plans&body=Hi&from=team@work.org' })
    await waitFor(() => expect(field('From')).toHaveValue('a2 team@work.org'))
    expect(recipientsIn('To')).toBe('anna@example.com')
    expect(field('Subject')).toHaveValue('Plans')
    expect(body()).toHaveValue('Hi\n\n-- \nThe team')
    expect(server.requests('POST send')).toHaveLength(0)
  })

  it('writes to a mail link in a message from the address it reached', async () => {
    const server = twoAccounts()
    server.sendAs = { a2: [{ name: 'Team', email: 'team@work.org', source: 'google' }] }
    const work = server.mail.find((m) => m.subject === 'Work news')!
    work.to = [{ name: '', address: 'team@work.org' }]
    server.bodies.set(work.messageId!, { html: '<a href="mailto:ben@example.com?subject=Yes">Accept</a>' })
    await start(server)
    await waitFor(() => expect(server.requests('GET identities')).toHaveLength(1))
    fireEvent.click(firstShown('.list-row')!)
    const frame = await waitFor(() => document.querySelector<HTMLIFrameElement>('.mail-frame iframe')!)
    const link = await waitFor(() => frame.contentDocument!.querySelector('a')!)
    act(() => void link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })))
    await waitFor(() => expect(field('From')).toHaveValue('a2 team@work.org'))
    expect(recipientsIn('To')).toBe('ben@example.com')
    expect(field('Subject')).toHaveValue('Yes')
  })

  it('searches for a dispatch: link, in the account it names', async () => {
    const server = await start(twoAccounts())
    emit({ type: 'link', url: 'dispatch://search?q=news&account=me@work.org' })
    await waitFor(() => expect(title()).toBe('Search'))
    expect(searchField()).toHaveValue('news')
    expect(server.requests('GET messages').at(-1)!.params.get('q')).toBe('news')
    expect(server.requests('GET messages').at(-1)!.params.get('account')).toBe('a2')
  })

  it('imports an opened .eml file into the folder picked', async () => {
    const server = await start(twoAccounts())
    server.on('POST import', () => ({ imported: 1, skipped: 0, failed: 0 }))
    emit({ type: 'files', files: [{ name: 'Lunch.eml', content: btoa('Subject: Lunch\r\n\r\nHi') }] })
    await screen.findByPlaceholderText('Import mail into…')
    fireEvent.click(palette().getAllByText('Projects')[0])
    await toasted('1 message imported into Projects')
    expect(server.requests('POST import')[0].params.get('name')).toBe('Lunch.eml')
    expect(title()).toBe('Projects')
  })

  it('opens only files of one kind at once', async () => {
    await start(twoAccounts())
    emit({ type: 'files', files: [{ name: 'a.eml', content: '' }, { name: 'b.vcf', content: '' }] })
    await toasted('Open one kind of file at a time.')
  })

  it('opens the folder a dispatch: link names', async () => {
    const server = await start(twoAccounts())
    emit({ type: 'link', url: 'dispatch://open?account=me@work.org&folder=sent' })
    await waitFor(() => expect(title()).toBe('Sent'))
    expect(server.requests('GET messages').at(-1)!.params.get('account')).toBe('a2')
    emit({ type: 'link', url: 'dispatch://open' })
    await waitFor(() => expect(title()).toBe('Inbox'))
    expect(server.requests('GET messages').at(-1)!.params.get('account')).toBeNull()
  })

  it('opens a dispatch: link that came before the folders loaded', async () => {
    const server = twoAccounts()
    server.install()
    render(<App />)
    emit({ type: 'link', url: 'dispatch://open?account=me@work.org&folder=Projects' })
    await waitFor(() => expect(title()).toBe('Projects'))
  })

  it('says what it cannot open from a dispatch: link', async () => {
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

  it('sends a reply typed into a notification as plain text', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const server = await start()
    const numbers = server.mail.find((m) => m.messageId === '<numbers@test>')!
    emit({ type: 'reply', item: { accountId: 'a1', folder: 'INBOX', uid: numbers.uid, messageId: numbers.messageId }, text: 'Make it *two*' })
    await toasted('Sending…')
    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(server.requests('POST send')[0].body.text).toMatch(/^Make it \\\*two\\\*\n\nOn /)
    expect(server.requests('POST flag')[0].body).toMatchObject({ items: [{ uid: numbers.uid }], flag: 'seen', value: true })
  })

  it('sends a reply typed into a notification after the usual delay', async () => {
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

  it('sends a notification reply from the send-as address', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const server = inbox()
    server.sendAs = { a1: [{ name: 'Sales', email: 'sales@example.com', source: 'google' }] }
    server.settings = { signatures: { a1: 'Me', 'a1 sales@example.com': 'The sales team' } }
    await start(server)
    await waitFor(() => expect(server.requests('GET identities')).toHaveLength(1))
    const numbers = server.mail.find((m) => m.messageId === '<numbers@test>')!
    server.bodies.set('<numbers@test>', { to: [{ name: 'Sales', address: 'Sales@example.com' }] })
    emit({ type: 'reply', item: { accountId: 'a1', folder: 'INBOX', uid: numbers.uid, messageId: numbers.messageId }, text: 'Sounds good.' })
    await toasted('Sending…')
    await act(() => vi.advanceTimersByTimeAsync(5000))
    expect(server.requests('POST send')[0].body).toMatchObject({ from: 'sales@example.com', text: expect.stringMatching(/^Sounds good\.\n\n-- \nThe sales team\n/) })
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
    expect(screen.getByRole('combobox', { name: 'Search' })).toBeInTheDocument()
    emit({ type: 'command', id: 'compose' })
    await waitFor(() => expect(field('Subject')).toHaveValue(''))
  })

  it('runs a menu bar command wherever its key would', async () => {
    await start()
    press('j')
    emit({ type: 'command', id: 'forward-all' })
    await waitFor(() => expect((field('Subject') as HTMLInputElement | null)?.value).toMatch(/^Fwd: /))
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

  it('puts mail in Spotlight from General, where the app can', async () => {
    const server = inbox()
    server.desktop = { quickLook: true, mailApp: 'default', login: false, spotlight: true }
    await start(server)
    await waitFor(() => expect(server.requests('GET desktop')[0]?.result).toBeDefined())
    press(',', { metaKey: true })
    expect(screen.getByRole('switch', { name: 'Show mail in Spotlight' })).not.toBeChecked()
    fireEvent.click(screen.getByRole('switch', { name: 'Show mail in Spotlight' }))
    expect(server.requests('POST settings').at(-1)!.body).toEqual({ spotlight: true })
  })

  it('puts unread mail in the menu bar from General', async () => {
    const server = inbox()
    server.desktop = { quickLook: true, mailApp: 'default', login: false, menuBar: true }
    await start(server)
    await waitFor(() => expect(server.requests('GET desktop')[0]?.result).toBeDefined())
    press(',', { metaKey: true })
    expect(screen.getByRole('switch', { name: 'Show unread mail in the menu bar' })).not.toBeChecked()
    fireEvent.click(screen.getByRole('switch', { name: 'Show unread mail in the menu bar' }))
    expect(server.requests('POST settings').at(-1)!.body).toEqual({ menuBar: true })
  })

  it('offers no menu bar where the app has none', async () => {
    const server = inbox()
    server.desktop = { quickLook: true, mailApp: 'default', login: false }
    await start(server)
    await waitFor(() => expect(server.requests('GET desktop')[0]?.result).toBeDefined())
    press(',', { metaKey: true })
    expect(screen.queryByRole('switch', { name: 'Show unread mail in the menu bar' })).toBeNull()
  })

  it('offers no Spotlight where the app can’t', async () => {
    const server = inbox()
    server.desktop = { quickLook: true, mailApp: 'default', login: false }
    await start(server)
    await waitFor(() => expect(server.requests('GET desktop')[0]?.result).toBeDefined())
    press(',', { metaKey: true })
    expect(screen.queryByRole('switch', { name: 'Show mail in Spotlight' })).toBeNull()
  })

  it('offers the conversation read to Handoff, and nothing once back in the list', async () => {
    const server = inbox()
    server.desktop = { quickLook: false, mailApp: null, handoff: true }
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    await start(server)
    await waitFor(() => expect(server.requests('POST reading')).toHaveLength(1))
    expect(server.requests('POST reading')[0].body).toEqual({})
    press('j')
    press('Enter')
    await waitFor(() => expect(server.requests('POST reading').at(-1)!.body).toEqual({ accountId: 'a1', messageId: '<lunch-3@test>' }))
    press('Escape')
    await waitFor(() => expect(server.requests('POST reading').at(-1)!.body).toEqual({}))
  })

  it('updates itself where the app can', async () => {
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

  it('opens Export mail from ⌘K in the app only', async () => {
    const server = inbox()
    server.desktop = { quickLook: true, mailApp: 'default', saveAll: true }
    await start(server)
    await waitFor(() => expect(server.requests('GET desktop')[0]?.result).toBeDefined())
    press('k', { metaKey: true })
    fireEvent.click(palette().getByText('Export mail and backup'))
    expect(await screen.findByRole('heading', { name: 'Export mail' })).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Mail' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByRole('heading', { name: 'Advanced' })).toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: 'Mail' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Export…' }))
    expect(screen.getByRole('heading', { name: 'Export mail' })).toBeInTheDocument()
  })

  it('offers no export in a browser', async () => {
    const server = await start()
    await waitFor(() => expect(server.requests('GET desktop')[0]?.result).toBeDefined())
    press('k', { metaKey: true })
    expect(palette().queryByText('Export mail and backup')).toBeNull()
  })

  it('offers neither in a browser', async () => {
    const server = await start()
    await waitFor(() => expect(server.requests('GET desktop')[0]?.result).toBeDefined())
    press('k', { metaKey: true })
    expect(palette().queryByText('Make Dispatch the default mail app')).toBeNull()
  })

  it('shows in the window what it can, and the rest in Quick Look', async () => {
    standIn(pdf, { openPdf: () => new Promise(() => {}) })
    const server = inbox()
    server.desktop = { quickLook: true, mailApp: 'default' }
    const numbers = server.mail.find((m) => m.messageId === '<numbers@test>')!
    server.bodies.set('<numbers@test>', {
      attachments: [
        { index: 1, filename: 'q3.xlsx', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', size: 700 },
        { index: 2, filename: 'q3.pdf', contentType: 'application/pdf', size: 900 },
      ],
    })
    await start(server)
    await waitFor(() => expect(server.requests('GET desktop')[0]?.result).toBeDefined())
    press('Enter')
    fireEvent.click(await screen.findByRole('link', { name: /^q3\.pdf/ }))
    const viewer = await screen.findByRole('dialog', { name: 'q3.pdf' })
    expect(viewer).toBeInTheDocument()
    expect(pdf.openPdf).toHaveBeenCalledWith(expect.stringContaining('index=2'))
    press('Escape')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    fireEvent.keyDown(screen.getByRole('link', { name: /^q3\.xlsx/ }), { key: ' ' })
    await waitFor(() => expect(server.requests('POST quicklook')).toHaveLength(1))
    expect(server.requests('POST quicklook')[0].body).toEqual({ account: 'a1', folder: 'INBOX', uid: numbers.uid, index: 1 })
  })

  it('opens a row’s file in the window, and saves one it can’t show', async () => {
    const server = inbox()
    server.desktop = { quickLook: false, mailApp: null }
    const numbers = server.mail.find((m) => m.messageId === '<numbers@test>')!
    const sheet = { index: 1, filename: 'q3.xlsx', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', size: 700 }
    const pdf = { index: 2, filename: 'q3.pdf', contentType: 'application/pdf', size: 900 }
    numbers.files = [sheet, pdf].map((f) => ({ name: f.filename, size: f.size, type: f.contentType }))
    server.bodies.set('<numbers@test>', { attachments: [sheet, pdf] })
    await start(server)
    const saved: string[] = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      saved.push(`${this.download} ${new URL(this.href).searchParams.get('index')}`)
    })
    const row = (await screen.findByText(numbers.subject!)).closest<HTMLElement>('.list-row')!
    fireEvent.click(within(row).getByRole('button', { name: 'q3.xlsx' }))
    await waitFor(() => expect(saved).toEqual(['q3.xlsx 1']))
    fireEvent.click(within(row).getByRole('button', { name: 'q3.pdf' }))
    expect(await screen.findByRole('dialog', { name: 'q3.pdf' })).toBeInTheDocument()
    expect(server.requests('POST quicklook')).toHaveLength(0)
  })

  it('offers no Quick Look off the Mac', async () => {
    const server = inbox()
    server.desktop = { quickLook: false, mailApp: null }
    server.bodies.set('<numbers@test>', { attachments: [{ index: 1, filename: 'q3.xlsx', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', size: 700 }] })
    await start(server)
    await waitFor(() => expect(server.requests('GET desktop')[0]?.result).toBeDefined())
    press('Enter')
    await screen.findByRole('link', { name: /^q3\.xlsx/ })
    expect(screen.queryByRole('link', { name: 'Download q3.xlsx' })).toBeNull()
  })

  it('saves all of a message’s attachments in one folder', async () => {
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
    fireEvent.click(palette().getByText('Save all 2 attachments…'))
    await waitFor(() => expect(server.requests('POST attachments/save')).toHaveLength(2))
    press('S', { metaKey: true, shiftKey: true })
    await waitFor(() => expect(server.requests('POST attachments/save')).toHaveLength(3))
  })

  it('says nothing when no folder is picked, and has no Save all for one attachment', async () => {
    const server = inbox()
    server.desktop = { quickLook: false, mailApp: null, saveAll: true }
    server.bodies.set('<numbers@test>', { attachments: [{ index: 0, filename: 'q3.pdf', contentType: 'application/pdf', size: 900 }] })
    await start(server)
    await waitFor(() => expect(server.requests('GET desktop')[0]?.result).toBeDefined())
    press('Enter')
    await screen.findByRole('link', { name: /^q3\.pdf/ })
    expect(screen.queryByRole('button', { name: 'Save all' })).toBeNull()
    press('k', { metaKey: true })
    fireEvent.click(palette().getByText('Save the attachment…'))
    await waitFor(() => expect(server.requests('POST attachments/save')).toHaveLength(1))
    expect(screen.queryByRole('status')).toBeNull()
  })
})

describe('new windows, in the app', () => {
  const windowed = () => {
    const server = inbox()
    server.desktop = { quickLook: false, mailApp: null, windows: true }
    return server
  }

  it('opens the conversation in a new window with ⇧⌘O', async () => {
    const server = await start(windowed())
    await waitFor(() => expect(server.requests('GET desktop')[0]?.result).toBeDefined())
    press('O', { shiftKey: true, metaKey: true })
    await waitFor(() => expect(server.mainWindows).toEqual(['dispatch://message?id=%3Cnumbers%40test%3E&account=me%40example.com']))
    press('j')
    press('o')
    await waitFor(() => expect(reading()).not.toBeNull())
    fireEvent.click(header().getByRole('button', { name: 'Open the conversation in a new window' }))
    await waitFor(() => expect(server.mainWindows.at(-1)).toBe('dispatch://message?id=%3Clunch-3%40test%3E&account=me%40example.com'))
    press('n', { metaKey: true })
    await waitFor(() => expect(server.mainWindows).toHaveLength(3))
    expect(server.mainWindows.at(-1)).toBeUndefined()
  })

  it('offers the header button only for a conversation', async () => {
    const server = await start(windowed())
    await waitFor(() => expect(server.requests('GET desktop')[0]?.result).toBeDefined())
    fireEvent.click(railItem(/^Calendar/))
    await waitFor(() => expect(firstShown('.calendar')).not.toBeNull())
    expect(header().queryByRole('button', { name: 'Open in a new window' })).toBeNull()
    press('O', { shiftKey: true, metaKey: true })
    await waitFor(() => expect(server.mainWindows).toEqual(['dispatch://calendar']))
  })

  it('opens the calendar, Tasks and People in new windows', async () => {
    const server = await start(windowed())
    await waitFor(() => expect(server.requests('GET desktop')[0]?.result).toBeDefined())
    pickCommand('Calendar in a new window')
    pickCommand('People in a new window')
    await waitFor(() => expect(server.mainWindows).toEqual(['dispatch://calendar', 'dispatch://people']))
    fireEvent.contextMenu(railItem(/^Tasks/))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open in a new window' }))
    fireEvent.click(railItem(/^Calendar/), { metaKey: true })
    await waitFor(() => expect(server.mainWindows.slice(2)).toEqual(['dispatch://tasks', 'dispatch://calendar']))
    expect(firstShown('.calendar')).toBeNull()
  })

  it('opens a Tasks view in a new window from its right-click or ⌘-click in the sidebar', async () => {
    const server = await start(windowed())
    await waitFor(() => expect(server.requests('GET desktop')[0]?.result).toBeDefined())
    fireEvent.click(railItem(/^Tasks/))
    const tasks = await screen.findByRole('navigation', { name: 'Tasks' })
    fireEvent.contextMenu(within(tasks).getByRole('button', { name: /^Starred/ }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open in a new window' }))
    await waitFor(() => expect(server.mainWindows).toEqual(['dispatch://tasks?view=starred']))
    fireEvent.click(within(tasks).getByRole('button', { name: /^Upcoming/ }), { metaKey: true })
    await waitFor(() => expect(server.mainWindows).toEqual(['dispatch://tasks?view=starred', 'dispatch://tasks?view=upcoming']))
    expect(within(tasks).getByRole('button', { name: /^Upcoming/ })).not.toHaveAttribute('aria-current')
  })

  it('opens a Tasks view in a new window with ⌘-click in the sidebar', async () => {
    const server = await start(windowed())
    await waitFor(() => expect(server.requests('GET desktop')[0]?.result).toBeDefined())
    fireEvent.click(railItem(/^Tasks/))
    const tasks = await screen.findByRole('navigation', { name: 'Tasks' })
    fireEvent.click(within(tasks).getByRole('button', { name: /^Starred/ }), { metaKey: true })
    fireEvent.click(within(tasks).getByRole('button', { name: /^All lists/ }), { metaKey: true })
    await waitFor(() => expect(server.mainWindows).toEqual(['dispatch://tasks?view=starred', 'dispatch://tasks?view=lists']))
    expect(within(tasks).getByRole('button', { name: /^Starred/ })).not.toHaveAttribute('aria-current')
  })

  it('opens the conversation a dispatch: link names by its Message-ID', async () => {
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
    fireEvent.contextMenu(railItem(/^Tasks/))
    expect(screen.queryByRole('menuitem', { name: 'Open in a new window' })).toBeNull()
    expect(server.requests('POST windows/main')).toEqual([])
  })
})

describe('a message’s link', () => {
  const link = (id: string) => emit({ type: 'link', url: `dispatch://message?id=${id}&account=me@example.com` })
  const searched = (server: FakeServer) => server.requests('GET messages').filter((r) => r.params.get('q'))

  it('opens it in its inbox, not as a search', async () => {
    const server = await start()
    link('numbers@test')
    await waitFor(() => expect(reading()?.textContent).toContain('Quarterly numbers'))
    press('Escape')
    await waitFor(() => expect(title()).toBe('Inbox'))
    expect(searchField()?.value ?? '').toBe('')
    expect(searched(server)).toEqual([])
  })

  it('opens one filed away on its own, leaving the list as it was', async () => {
    const server = inbox()
    server.mail.push(mail({ folder: 'Archive', subject: 'The old contract', messageId: '<contract@test>', from: ben, seen: true, date: day(2) }))
    await start(server)
    link('contract@test')
    await waitFor(() => expect(reading()?.textContent).toContain('The old contract'))
    expect(server.requests('GET messages').filter((r) => r.params.get('folder') === 'Archive')).toEqual([])
    expect(searched(server)).toEqual([])
    expect(screen.queryByRole('button', { name: /^Next/ })).toBeNull()
    press('j')
    expect(reading()?.textContent).toContain('The old contract')
    press('Escape')
    await waitFor(() => expect(reading()).toBeNull())
    expect(title()).toBe('Inbox')
  })

  it('searches all mail for one the copy of mail hasn’t', async () => {
    const server = inbox()
    server.on('GET where', () => null)
    await start(server)
    link('numbers@test')
    await waitFor(() => expect(reading()?.textContent).toContain('Quarterly numbers'))
    expect(searched(server).at(-1)!.params.get('q')).toBe('rfc822msgid:numbers@test')
  })
})
