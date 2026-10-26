// Settings, as the window has them: its sections, an account's settings, the mailbox's own, and AI's.
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { emit, FakeServer, occurrence, Refusal } from '../../test/fake-backend'
import { applyAppearance } from './mail/appearance'
import { inbox, twoAccounts, start, rows, subjects, selected, press, reading, paletteItems, field, body, palette, sheet, sidebar, folderItems, openFolder, runCommand, toasted } from '../../test/app'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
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
    expect(server.requests('POST settings').at(-1)!.body).toEqual({ notifications: { vips: ['anna@example.com'], from: 'vips', preview: false } })
    fireEvent.click(screen.getByRole('button', { name: 'Remove anna@example.com' }))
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
    const mail = within(screen.getByRole('radiogroup', { name: 'Keep the text and HTML of mail for' }))
    expect(mail.getByRole('radio', { name: '12 months' })).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(mail.getByRole('radio', { name: '2 years' }))
    expect(server.requests('POST settings').at(-1)!.body).toEqual({ keepMail: 730 })
    fireEvent.click(mail.getByRole('radio', { name: 'All' }))
    expect(server.requests('POST settings').at(-1)!.body).toEqual({ keepMail: 0 })
  })

  it('keeps whole messages, with attachments, as long as Settings → Advanced says, or none', async () => {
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
    // With no mail open, Sum it up has nothing to point at, and goes after a moment without showing.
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

  it('answers from events too, and opens one the answer names in the calendar', async () => {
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

    fireEvent.click(within(sheet).getByRole('button', { name: '2' }))
    expect(screen.queryByRole('dialog', { name: 'Ask your mail' })).toBeNull()
    await waitFor(() => expect(document.querySelector('.calendar')).toBeTruthy())
    // The event's details come after its panel.
    const detail = await screen.findByRole('complementary', { name: 'Event' })
    await waitFor(() => expect(detail).toHaveTextContent('Dr. Weber'))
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

  it('translates the message read in place of its text, until Show original', async () => {
    const server = ready(inbox())
    await start(server)
    server.on('POST ai/translate', () => lines({ text: 'Does 1pm ' }, { text: 'work for you?' }))
    fireEvent.click(rows().find((r) => r.textContent?.includes('Lunch on Friday?'))!)
    await waitFor(() => expect(reading()).not.toBeNull())
    expect(await screen.findByText('Text of Re: Lunch on Friday?')).toBeInTheDocument()

    runCommand('Translate this message')
    expect(await screen.findByText('Does 1pm work for you?')).toBeInTheDocument()
    expect(screen.getByRole('note')).toHaveTextContent('Translated into English')
    const asked = server.requests('POST ai/translate')[0].body as { item: { messageId: string }; language: string }
    expect(asked).toMatchObject({ item: { messageId: '<lunch-3@test>' }, language: 'en' })
    expect(screen.queryByText('Text of Re: Lunch on Friday?')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Show original' }))
    expect(screen.queryByText('Does 1pm work for you?')).toBeNull()
    expect(screen.getByText('Text of Re: Lunch on Friday?')).toBeInTheDocument()
    // Shown again, it is the translation made, without asking again.
    runCommand('Translate this message')
    expect(await screen.findByText('Does 1pm work for you?')).toBeInTheDocument()
    expect(server.requests('POST ai/translate')).toHaveLength(1)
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

  it('turns ? and words into a search without AI too, which this Mac reads', async () => {
    const server = await start(inbox())
    server.on('POST ai/query', () => ({ query: 'from:Ben newer_than:1w', by: 'words' }))
    press('/')
    const field = screen.getByRole('combobox', { name: 'Search' })
    expect(field).toHaveAttribute('placeholder', 'Search, as in Gmail: from:, is:unread… or ? and words')
    fireEvent.change(field, { target: { value: '?from Ben in the past week' } })
    fireEvent.submit(field.closest('form')!)
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Search' })).toHaveValue('from:Ben newer_than:1w'))
    expect(server.requests('POST ai/query')[0].body).toEqual({ text: 'from Ben in the past week' })
    // Done, as after a search typed: nothing completes over what it found.
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Search' })).not.toHaveFocus())
  })
})
