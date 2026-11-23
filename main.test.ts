// The Mac app: starting, links, spelling, notifications of mail, events and tasks, Shortcuts, Spotlight and Handoff, mail
// links, printing, the menu bar, Quick Look, drafts' windows, alerts, the microphone, Windows and Linux, and updating.
import { account, message, item, buttons, launch, platform } from './test/main-app.ts'
import { installCli } from './desktop/cli.ts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fake } from './test/main-mocks.ts'

// The command is linked into the folders of the user's own, which no test may touch.
vi.mock('./desktop/cli.ts', { spy: true })
// Installing the command line tool writes onto this Mac's PATH; each test says what it would do.
beforeEach(() => vi.mocked(installCli).mockReturnValue(undefined))

describe('starting', () => {
  it('starts the server on any free port and opens a window on it', async () => {
    await launch({ token: 'secret' })
    expect(fake.app.setName).toHaveBeenCalledWith('Dispatch')
    expect(fake.options).toMatchObject({ port: 0, token: 'secret', staticDir: expect.stringMatching(/[/\\]dist[/\\]ui$/) })
    expect(fake.options.onNewMail).toBeTypeOf('function')
    expect(fake.options.onAlert).toBeTypeOf('function')
    expect(fake.windows).toHaveLength(1)
    const [window] = fake.windows
    expect(window.loadURL).toHaveBeenCalledWith(expect.stringMatching(/^http:\/\/127\.0\.0\.1:5555\/\?token=t&main=[\w-]+$/))
    expect(window.options.webPreferences).toEqual({ sandbox: true, contextIsolation: true })
    expect(fake.app.dock.hide).not.toHaveBeenCalled()
  })

  it('serves the UI to a browser on port 4517 without a window when headless', async () => {
    await launch({ headless: true })
    expect(fake.options).toMatchObject({ port: 4517, token: undefined, onNewMail: undefined, onAlert: undefined })
    expect(fake.windows).toEqual([])
    expect(fake.app.dock.hide).toHaveBeenCalled()
    // Without its token, which nothing prints.
    expect(console.log).toHaveBeenCalledWith('Dispatch backend ready: http://127.0.0.1:5555/')
  })

  it('opens a window again when the Dock icon is clicked with none open', async () => {
    await launch()
    fake.appHandlers.activate()
    expect(fake.windows).toHaveLength(1)
    fake.windows.length = 0
    fake.appHandlers.activate()
    expect(fake.windows).toHaveLength(1)
  })

  it('hides the last whole window when it is closed, and shows it again from the Dock as it was', async () => {
    await launch()
    const [window] = fake.windows
    expect(window.emit('close').prevented).toBe(true)
    expect(window.visible).toBe(false)
    fake.appHandlers.activate()
    expect(fake.windows).toEqual([window])
    expect(window.visible).toBe(true)
    expect(window.loadURL).toHaveBeenCalledTimes(1)
    expect(window.webContents.reload).not.toHaveBeenCalled()
    // The server reads less often in the background while none shows.
    expect(fake.windowsShown.mock.calls).toEqual([[true], [false], [true]])
  })

  it('leaves full screen before hiding the window', async () => {
    await launch()
    const [window] = fake.windows
    window.fullScreen = true
    expect(window.emit('close').prevented).toBe(true)
    expect(window.setFullScreen).toHaveBeenCalledWith(false)
    expect(window.visible).toBe(false)
  })

  it('closes a window showing one thing alone, and every one when quitting', async () => {
    await launch()
    const [first] = fake.windows
    fake.options.desktop.windows.view('v1', 'dispatch://tasks')
    expect(fake.windows[1].emit('close').prevented).toBe(false)
    fake.appHandlers['before-quit']()
    expect(first.emit('close').prevented).toBe(false)
  })

  it('closes the last window where nothing keeps Dispatch running, and hides it in the tray', async () => {
    fake.noTray = true
    await launch({ system: 'linux' })
    expect(fake.windows[0].emit('close').prevented).toBe(false)
    fake.reset()
    await launch({ system: 'win32' })
    expect(fake.windows[0].emit('close').prevented).toBe(true)
    fake.tray.handlers.click()
    expect(fake.windows[0].visible).toBe(true)
  })

  it('keeps running with every window closed on a Mac', async () => {
    await launch()
    fake.appHandlers['window-all-closed']()
    expect(fake.app.quit).not.toHaveBeenCalled()
    expect(fake.tray).toBeNull()
  })

  it('shows on the Dock icon what the server says of unread mail', async () => {
    await launch()
    fake.options.onBadge('3')
    expect(fake.app.dock.setBadge).toHaveBeenLastCalledWith('3')
    fake.options.onBadge('')
    expect(fake.app.dock.setBadge).toHaveBeenLastCalledWith('')
  })

  it('opens a page behind Dispatch, asking macOS not to bring the browser forward', async () => {
    await launch()
    const [window] = fake.windows
    fake.focused = window
    window.focus.mockClear()
    fake.options.desktop.open('https://blog.example/post', { behind: true })
    expect(fake.shell.openExternal).toHaveBeenCalledWith('https://blog.example/post', { activate: false })
    window.emit('blur')
    expect(fake.app.focus).not.toHaveBeenCalled()
    expect(window.focus).not.toHaveBeenCalled()

    fake.options.desktop.open('https://blog.example/other', { behind: false })
    expect(fake.shell.openExternal).toHaveBeenLastCalledWith('https://blog.example/other')
  })

  it('names the default browser, which Settings → Feeds speaks of, and nothing where there is none', async () => {
    await launch()
    expect(await fake.options.desktop.browser()).toBe('Google Chrome')
    fake.app.getApplicationInfoForProtocol.mockRejectedValueOnce(new Error('none'))
    expect(await fake.options.desktop.browser()).toBeNull()
  })

  it('opens sign-in pages in the browser', async () => {
    await launch()
    fake.options.openExternal('https://accounts.google.com/o/oauth2/v2/auth')
    expect(fake.shell.openExternal).toHaveBeenCalledWith('https://accounts.google.com/o/oauth2/v2/auth')
  })
})

describe('links', () => {
  it('opens links that would open a window in the browser instead', async () => {
    await launch()
    expect(fake.windows[0].openHandler({ url: 'https://example.com/' })).toEqual({ action: 'deny' })
    expect(fake.shell.openExternal).toHaveBeenCalledWith('https://example.com/')
  })

  it('opens navigation away from the app in the browser, and lets the app’s own pages load', async () => {
    await launch()
    const navigate = fake.windows[0].handlers['will-navigate']
    const away = { preventDefault: vi.fn() }
    navigate(away, 'https://example.com/page')
    expect(away.preventDefault).toHaveBeenCalled()
    expect(fake.shell.openExternal).toHaveBeenCalledWith('https://example.com/page')

    const own = { preventDefault: vi.fn() }
    navigate(own, 'http://127.0.0.1:5555/other')
    expect(own.preventDefault).not.toHaveBeenCalled()
    expect(fake.shell.openExternal).toHaveBeenCalledTimes(1)
  })
})

describe('links from mail', () => {
  it('opens only web links in the browser', async () => {
    await launch()
    const [window] = fake.windows
    for (const url of ['http://example.com/', 'https://example.com/']) {
      expect(window.openHandler({ url })).toEqual({ action: 'deny' })
      expect(fake.shell.openExternal).toHaveBeenLastCalledWith(url)
    }
    expect(fake.shell.openExternal).toHaveBeenCalledTimes(2)
  })

  it('starts a message in Dispatch for a mailto: link, in both handlers, not in the browser', async () => {
    await launch()
    const [window] = fake.windows
    window.openHandler({ url: 'mailto:anna@example.com?subject=Hi' })
    expect(fake.tell).toHaveBeenLastCalledWith({ type: 'mailto', url: 'mailto:anna@example.com?subject=Hi' })
    const event = { preventDefault: vi.fn() }
    window.handlers['will-navigate'](event, 'mailto:bob@example.com')
    expect(event.preventDefault).toHaveBeenCalled()
    expect(fake.tell).toHaveBeenLastCalledWith({ type: 'mailto', url: 'mailto:bob@example.com' })
    expect(fake.shell.openExternal).not.toHaveBeenCalled()
  })

  it('ignores files, other apps’ schemes and what is no URL, in both handlers', async () => {
    await launch()
    const [window] = fake.windows
    for (const url of ['file:///etc/passwd', 'smb://host/share', 'vnc://host', 'x-apple.systempreferences:com.apple.preference.security', 'ms-settings:privacy', 'javascript:alert(1)', 'dispatch://compose', 'not a url']) {
      expect(window.openHandler({ url })).toEqual({ action: 'deny' })
      const event = { preventDefault: vi.fn() }
      window.handlers['will-navigate'](event, url)
      expect(event.preventDefault).toHaveBeenCalled()
    }
    expect(fake.shell.openExternal).not.toHaveBeenCalled()
    expect(fake.tell).not.toHaveBeenCalled()
  })
})

describe('spelling', () => {
  /** Right-clicks in the window, and the menu that opens, if any. */
  function rightClick(window, params) {
    fake.Menu.buildFromTemplate.mockClear()
    window.handlers['context-menu']({}, { misspelledWord: '', dictionarySuggestions: [], ...params })
    return fake.Menu.buildFromTemplate.mock.results[0]?.value
  }
  const popup = vi.fn()
  // In braces: a function a hook returns, as mockImplementation returns the mock, Vitest calls when the test is done.
  beforeEach(() => {
    fake.Menu.buildFromTemplate.mockImplementation((template) => ({ template: fake.checked(template), popup }))
  })
  afterEach(() => {
    fake.Menu.buildFromTemplate.mockImplementation((template) => ({ template: fake.checked(template) }))
  })

  it('offers the suggestions for a misspelled word, and to learn it', async () => {
    await launch()
    const window = fake.windows[0]
    window.webContents.replaceMisspelling = vi.fn()
    window.webContents.session = { addWordToSpellCheckerDictionary: vi.fn() }
    const menu = rightClick(window, { misspelledWord: 'recieve', dictionarySuggestions: ['receive', 'relieve'] })
    expect(menu.template.map((i) => i.label ?? i.type)).toEqual(['receive', 'relieve', 'separator', 'Learn Spelling'])
    expect(popup).toHaveBeenCalledWith({ window })
    menu.template[0].click()
    expect(window.webContents.replaceMisspelling).toHaveBeenCalledWith('receive')
    menu.template[3].click()
    expect(window.webContents.session.addWordToSpellCheckerDictionary).toHaveBeenCalledWith('recieve')
  })

  it('says when macOS has no guesses, and leaves other right-clicks to the page', async () => {
    await launch()
    const menu = rightClick(fake.windows[0], { misspelledWord: 'qzxv' })
    expect(menu.template[0]).toEqual({ label: 'No Guesses Found', enabled: false })
    expect(rightClick(fake.windows[0], {})).toBeUndefined()
  })
})

describe('new mail notifications', () => {
  it('shows one per message, by the sender’s name, address or the account, with the subject and a preview', async () => {
    await launch()
    await fake.options.onNewMail(account, [
      message({ preview: 'Shall we try the new place?', threadId: 't1' }),
      message({ id: 'a:INBOX:2', uid: 2, messageId: '<2@test>', from: { address: 'ben@example.com' }, subject: '' }),
      message({ id: 'a:INBOX:3', uid: 3, messageId: '<3@test>', from: {}, subject: 'Hi', vip: true }),
    ])
    expect(fake.notifications.map((n) => n.options)).toEqual([
      { id: 'a/1', groupId: 'a/t1', icon: { person: 'Anna' }, title: 'Anna', subtitle: 'Lunch?', body: 'Shall we try the new place?', silent: false, ...buttons },
      { id: 'a/2', groupId: 'a/<2@test>', icon: { person: 'ben@example.com' }, title: 'ben@example.com', subtitle: '(no subject)', body: '', silent: false, ...buttons },
      { id: 'a/3', groupId: 'a/<3@test>', title: '★ me@example.com', subtitle: 'Hi', body: '', silent: false, ...buttons },
    ])
    expect(fake.notifications.every((n) => n.shown)).toBe(true)
  })

  it('stacks those of one conversation together, and names the account where there are several', async () => {
    await launch()
    await fake.options.onNewMail({ ...account, label: 'Work' }, [message({ threadId: 't1' }), message({ id: 'a:INBOX:2', uid: 2, threadId: 't1', subject: 'Re: Lunch?' })], { accounts: 2 })
    expect(fake.notifications.map((n) => [n.options.groupId, n.options.groupTitle, n.options.subtitle])).toEqual([
      ['a/t1', 'Work', 'Work · Lunch?'],
      ['a/t1', 'Work', 'Work · Re: Lunch?'],
    ])
  })

  it('draws no one for mail from no one', async () => {
    await launch()
    await fake.options.onNewMail(account, [message({ from: {} })])
    expect(fake.notifications[0].options).not.toHaveProperty('icon')
  })

  it('makes the sound picked', async () => {
    await launch()
    await fake.options.onNewMail(account, [message()], { sound: true, tone: 'dispatch-chime.wav' })
    await fake.options.onNewMail(account, [message({ uid: 2 })], { sound: false, tone: 'dispatch-chime.wav' })
    expect(fake.notifications.map((n) => [n.options.silent, n.options.sound])).toEqual([
      [false, 'dispatch-chime.wav'],
      [true, undefined],
    ])
  })

  it('shows none for a message read while its picture was drawn', async () => {
    await launch()
    const shown = fake.options.onNewMail(account, [message()])
    fake.options.onRead('a', 1)
    await shown
    expect(fake.notifications).toEqual([])
  })

  it('puts the subject above the preview where there are no subtitles', async () => {
    await launch({ system: 'win32' })
    await fake.options.onNewMail(account, [message({ preview: 'Shall we try the new place?' }), message({ id: 'a:INBOX:2', uid: 2 })])
    expect(fake.notifications.map((n) => [n.options.title, n.options.subtitle, n.options.body])).toEqual([
      ['Anna', undefined, 'Lunch?\nShall we try the new place?'],
      ['Anna', undefined, 'Lunch?'],
    ])
  })

  it('speaks the language Settings picks', async () => {
    await launch()
    fake.options.desktop.language('de')
    await fake.options.onNewMail(account, [message({ subject: '' })])
    await fake.options.onNewMail(account, [1, 2, 3, 4, 5].map((n) => message({ id: `a:INBOX:${n}`, uid: n, from: { name: `P${n}` } })))
    expect(fake.notifications.map((n) => [n.options.subtitle, n.options.actions?.map((a) => a.text), n.options.replyPlaceholder, n.options.title, n.options.body])).toEqual([
      ['(kein Betreff)', ['Erledigt', 'Zurückstellen', 'Löschen'], 'Antworten', 'Anna', ''],
      [undefined, undefined, undefined, '5 neue E-Mails', 'P1, P2, P3 und 2 weitere'],
    ])
  })

  it('comes quietly without a sound', async () => {
    await launch()
    await fake.options.onNewMail(account, [message()], { sound: false })
    expect(fake.notifications.map((n) => n.options.silent)).toEqual([true])
  })

  it('shows one for all of them when more than three come at once, naming who they are from', async () => {
    await launch()
    await fake.options.onNewMail(account, [1, 2, 3, 4].map((n) => message({ id: `a:INBOX:${n}`, uid: n, from: { name: n % 2 ? 'Anna' : 'Ben' } })))
    expect(fake.notifications.map((n) => n.options)).toEqual([{ groupId: 'a', title: '4 new messages', body: 'Anna, Ben', silent: false }])
  })

  it('shows none while Dispatch is in front', async () => {
    await launch()
    fake.focused = fake.windows[0]
    await fake.options.onNewMail(account, [message()])
    expect(fake.notifications).toEqual([])
  })

  it('shows none where notifications are not supported', async () => {
    await launch()
    fake.supported = false
    await fake.options.onNewMail(account, [message()])
    expect(fake.notifications).toEqual([])
  })

  it('brings Dispatch forward and opens the message when clicked', async () => {
    await launch()
    await fake.options.onNewMail(account, [message()])
    fake.notifications[0].handlers.click()
    expect(fake.windows[0].show).toHaveBeenCalled()
    expect(fake.windows[0].focus).toHaveBeenCalled()
    expect(fake.tell).toHaveBeenCalledWith({ type: 'open', id: 'a:INBOX:1', accountId: 'a', messageId: '<1@test>' })
  })

  it('opens the message in the split of the inbox it went to', async () => {
    await launch()
    await fake.options.onNewMail(account, [message({ split: 's1' })])
    fake.notifications[0].handlers.click()
    expect(fake.tell).toHaveBeenCalledWith({ type: 'open', id: 'a:INBOX:1', accountId: 'a', messageId: '<1@test>', split: 's1' })
  })

  it('opens a window to show the message in when none is open', async () => {
    await launch()
    fake.windows.length = 0
    await fake.options.onNewMail(account, [message()])
    fake.notifications[0].handlers.click()
    expect(fake.windows).toHaveLength(1)
    expect(fake.windows[0].show).toHaveBeenCalled()
    // The window is still loading: the server holds the message for it until it listens.
    expect(fake.tell).toHaveBeenCalledWith({ type: 'open', id: 'a:INBOX:1', accountId: 'a', messageId: '<1@test>' })
  })

  it('opens no message from the notification for many', async () => {
    await launch()
    await fake.options.onNewMail(account, [1, 2, 3, 4].map((n) => message({ id: `a:INBOX:${n}` })))
    fake.notifications[0].handlers.click()
    expect(fake.windows[0].show).toHaveBeenCalled()
    expect(fake.tell).not.toHaveBeenCalled()
    expect(fake.notifications[0].options.actions).toBeUndefined()
  })

  it('marks the conversation done, snoozes it or deletes it from its buttons, without the window', async () => {
    await launch()
    await fake.options.onNewMail(account, [message({ threadId: 't1', parents: ['<0@test>'] })])
    fake.windows[0].show.mockClear()
    for (const actionIndex of [0, 1, 2]) fake.notifications[0].handlers.action({ actionIndex })
    expect(fake.mailAction.mock.calls).toEqual(['done', 'snooze', 'delete'].map((action) => [{ items: [item], ids: ['<1@test>', '<0@test>'], threadId: 't1' }, action]))
    expect(fake.windows[0].show).not.toHaveBeenCalled()
  })

  it('says so when a button’s action fails', async () => {
    await launch()
    fake.mailAction.mockRejectedValueOnce(new Error('Connection lost')).mockRejectedValueOnce(new Error('Connection lost'))
    await fake.options.onNewMail(account, [message()])
    fake.notifications[0].handlers.action({ actionIndex: 0 })
    fake.notifications[0].handlers.action({ actionIndex: 2 })
    await vi.waitFor(() =>
      expect(fake.notifications.slice(1).map((n) => n.options.body)).toEqual(['“Lunch?” could not be marked done: Connection lost', '“Lunch?” could not be deleted: Connection lost']),
    )
  })

  it('takes a message’s notification back once it is read, and leaves the others', async () => {
    await launch()
    await fake.options.onNewMail(account, [message(), message({ id: 'a:INBOX:2', uid: 2 })])
    for (const n of fake.notifications) n.close = vi.fn(() => n.handlers.close())
    fake.options.onRead('a', 1)
    fake.options.onRead('a', 1)
    fake.options.onRead('b', 2)
    expect(fake.notifications.map((n) => n.close.mock.calls.length)).toEqual([1, 0])
  })

  it('hands a reply typed into it to the window, which sends it, and ignores an empty one', async () => {
    await launch()
    await fake.options.onNewMail(account, [message()])
    fake.notifications[0].handlers.reply({ reply: '  ' })
    expect(fake.tell).not.toHaveBeenCalled()
    fake.notifications[0].handlers.reply({ reply: 'Sounds good' })
    expect(fake.tell).toHaveBeenCalledWith({ type: 'reply', item, text: 'Sounds good' })
    expect(fake.windows[0].show).toHaveBeenCalled()
  })

  it('keeps a notification until it closes, so its buttons still answer', async () => {
    const { Notification } = await import('electron')
    await launch()
    await fake.options.onNewMail(account, [message()])
    const [notification] = fake.notifications
    expect(notification).toBeInstanceOf(Notification)
    expect(notification.handlers.close).toBeTypeOf('function')
    notification.handlers.close()
  })
})

describe('event reminders', () => {
  const standup = { id: 'o1', summary: 'Standup', location: 'Room 2', start: new Date(Date.now() + 10 * 60_000 + 20_000).toISOString(), allDay: false, meeting: null }

  it('say when it starts and where, with Snooze, and Join where it is held online', async () => {
    await launch()
    await fake.options.onReminder(standup)
    await fake.options.onReminder({ ...standup, meeting: 'https://meet.example.com/abc' })
    expect(fake.notifications.map((n) => [n.options.title, n.options.body.replace(/, .*?·/, ',·'), n.options.actions.map((a) => a.text)])).toEqual([
      ['Standup', 'In 10 minutes,· Room 2', ['Snooze']],
      ['Standup', 'In 10 minutes,· Room 2', ['Join', 'Snooze']],
    ])
    fake.notifications[1].handlers.action({ actionIndex: 0 })
    expect(fake.shell.openExternal).toHaveBeenCalledWith('https://meet.example.com/abc')
    fake.notifications[1].handlers.action({ actionIndex: 1 })
    fake.notifications[0].handlers.action({ actionIndex: 0 })
    expect(fake.snoozeReminder.mock.calls).toEqual([[{ ...standup, meeting: 'https://meet.example.com/abc' }], [standup]])
  })

  it('come again once someone is at the computer, for events that haven’t ended, as after a wake with the lid shut', async () => {
    await launch()
    vi.useFakeTimers()
    try {
      const at = (minutes) => new Date(Date.now() + minutes * 60_000).toISOString()
      fake.idle = 900
      await fake.options.onReminder({ ...standup, id: 'board', summary: 'Team Weekly', start: at(15), end: at(75), meeting: 'https://teams.microsoft.com/l/meetup-join/1' })
      await fake.options.onReminder({ ...standup, id: 'short', summary: 'Quick call', start: at(1), end: at(11) })
      await fake.options.onReminder({ ...standup, id: 'clicked', summary: 'Seen', start: at(15), end: at(45) })
      fake.notifications[2].handlers.click()
      await vi.advanceTimersByTimeAsync(60_000)
      expect(fake.notifications).toHaveLength(3)
      // Back at it ten minutes on: the board meeting is about to start, the call is over.
      await vi.advanceTimersByTimeAsync(10 * 60_000)
      fake.idle = 2
      await vi.advanceTimersByTimeAsync(10_000)
      expect(fake.notifications.map((n) => [n.options.title, n.closed ?? false])).toEqual([
        ['Team Weekly', true],
        ['Quick call', true],
        ['Seen', false],
        ['Team Weekly', false],
      ])
      expect(fake.notifications[3].options.body).toMatch(/^In 4 minutes/)
      expect(fake.notifications[3].options.actions.map((a) => a.text)).toEqual(['Join', 'Snooze'])
      // Someone at it already sees the reminder when it comes.
      await fake.options.onReminder({ ...standup, id: 'next', end: at(60) })
      fake.idle = 900
      await vi.advanceTimersByTimeAsync(60_000)
      fake.idle = 2
      await vi.advanceTimersByTimeAsync(10_000)
      expect(fake.notifications).toHaveLength(5)
    } finally {
      vi.useRealTimers()
    }
  })

  it('show the day in the calendar’s color, and one starting now stays until dismissed', async () => {
    await launch()
    await fake.options.onReminder({ ...standup, color: 'hsl(145 65% 50%)' })
    await fake.options.onReminder({ ...standup, id: 'o2', start: new Date().toISOString() })
    expect(fake.notifications.map((n) => [n.options.id, n.options.icon, n.options.timeoutType, n.options.urgency])).toEqual([
      ['event/o1', { event: 'hsl(145 65% 50%)' }, undefined, undefined],
      ['event/o2', { event: null }, 'never', 'critical'],
    ])
  })

  it('join only a web page, as a link in mail opens', async () => {
    await launch()
    await fake.options.onReminder({ ...standup, meeting: 'file:///Applications/Calculator.app' })
    fake.notifications[0].handlers.action({ actionIndex: 0 })
    expect(fake.shell.openExternal).not.toHaveBeenCalled()
  })
})

describe('task notifications', () => {
  const task = { id: 't1', title: 'Send Anna the contract', due: '2026-10-23T08:00:00.000Z', mail: { subject: 'Contract renewal' } }

  it('reminds of a task with Done and Tomorrow, which change it without the window, and a click shows it', async () => {
    await launch()
    await fake.options.onTaskReminder(task)
    const [shown] = fake.notifications
    expect(shown.options).toMatchObject({ title: 'Send Anna the contract', body: expect.stringMatching(/^Due .+ · Contract renewal$/), actions: [{ type: 'button', text: 'Done' }, { type: 'button', text: 'Tomorrow' }] })
    expect(shown.shown).toBe(true)
    shown.handlers.action({ actionIndex: 1 })
    expect(fake.taskAction).toHaveBeenCalledWith('t1', 'tomorrow')
    shown.handlers.action({ actionIndex: 0 })
    expect(fake.taskAction).toHaveBeenCalledWith('t1', 'done')
    shown.handlers.click()
    expect(fake.tell).toHaveBeenCalledWith({ type: 'task', id: 't1' })
  })

  it('shows a tick in the list’s color, with the sound picked for reminders', async () => {
    await launch()
    await fake.options.onTaskReminder({ ...task, color: '#e03a22' }, { sound: true, tone: 'dispatch-rise.wav' })
    expect(fake.notifications[0].options).toMatchObject({ id: 'task/t1', icon: { task: '#e03a22' }, silent: false, sound: 'dispatch-rise.wav' })
  })

  it('says each morning how many tasks are due, naming the first three', async () => {
    await launch()
    await fake.options.onTasksDue([1, 2, 3, 4].map((n) => ({ id: `t${n}`, title: `Task ${n}` })), { sound: false })
    expect(fake.notifications[0].options).toEqual({ title: '4 tasks due today', body: 'Task 1, Task 2, Task 3 and 1 more', icon: { task: null }, silent: true })
    fake.notifications[0].handlers.click()
    expect(fake.tell).toHaveBeenCalledWith({ type: 'task' })
  })
})

describe('Shortcuts, Spotlight and Handoff', () => {
  let data
  beforeEach(() => (data = fake.appData = mkdtempSync(join(tmpdir(), 'dispatch-shortcuts-'))))
  afterEach(() => (rmSync(data, { recursive: true, force: true }), (fake.appData = undefined)))
  const file = () => join(data, 'shortcuts.json')

  it('tells the Shortcuts actions where the server is, with their key, readable by this user alone, until it quits', async () => {
    await launch()
    expect(JSON.parse(readFileSync(file(), 'utf8'))).toEqual({ url: 'http://127.0.0.1:5555', key: 'shortcuts-key', written: expect.any(Number) })
    // Windows has no such modes; launch() says it is a Mac, so it's the system's own platform that tells.
    if (platform.value !== 'win32') expect(statSync(file()).mode & 0o777).toBe(0o600)
    fake.appHandlers['will-quit']({ preventDefault() {} })
    expect(existsSync(file())).toBe(false)
  })

  it('leaves another Dispatch’s file alone, and writes none headless, beside the app', async () => {
    await launch()
    writeFileSync(file(), JSON.stringify({ url: 'http://127.0.0.1:6666', key: 'another' }))
    fake.appHandlers['will-quit']({ preventDefault() {} })
    expect(JSON.parse(readFileSync(file(), 'utf8')).key).toBe('another')
    rmSync(file())
    await launch({ headless: true })
    expect(existsSync(file())).toBe(false)
  })

  it('tells the command line where the server is, with the window’s token, until it quits, and writes none headless', async () => {
    const cli = join(data, 'cli.json')
    await launch()
    expect(JSON.parse(readFileSync(cli, 'utf8'))).toEqual({ url: 'http://127.0.0.1:5555', token: 't', written: expect.any(Number) })
    fake.appHandlers['will-quit']({ preventDefault() {} })
    expect(existsSync(cli)).toBe(false)
    await launch({ headless: true })
    expect(existsSync(cli)).toBe(false)
  })

  it('puts the command on the PATH from Help, run by Node or the app, and says where it went and what is left to do', async () => {
    vi.mocked(installCli).mockReturnValue({ file: '/home/me/.local/bin/dispatch', dir: '/home/me/.local/bin', onPath: false })
    await launch()
    fake.menu.template.flatMap((menu) => menu.submenu ?? []).find((i) => i.label === 'Install Command Line Tool…').click()
    await vi.waitFor(() => expect(fake.dialog.showMessageBox).toHaveBeenCalled())
    expect(vi.mocked(installCli).mock.calls[0][0]).toEqual({ script: join('/Applications/Dispatch.app/Contents/Resources/app', 'server', 'cli.ts'), app: [process.execPath] })
    expect(fake.dialog.showMessageBox.mock.calls[0][0]).toMatchObject({ message: 'The dispatch command is installed in /home/me/.local/bin.', detail: '/home/me/.local/bin is not on your PATH. Add it to run dispatch in a terminal.' })
  })

  it('runs the script from outside the asar, and an AppImage itself, which moves each time it starts', async () => {
    vi.mocked(installCli).mockReturnValue({ file: '/home/me/.local/bin/dispatch', dir: '/home/me/.local/bin', onPath: true })
    fake.app.getAppPath.mockReturnValue('/opt/Dispatch/resources/app.asar')
    const install = () => fake.menu.template.flatMap((menu) => menu.submenu ?? []).find((i) => i.label === 'Install Command Line Tool…').click()
    await launch({ system: 'linux' })
    install()
    await vi.waitFor(() => expect(installCli).toHaveBeenCalledTimes(1))
    expect(vi.mocked(installCli).mock.calls[0][0].script).toBe(join('/opt/Dispatch/resources/app.asar.unpacked', 'server', 'cli.ts'))
    process.env.APPIMAGE = '/home/me/Dispatch.AppImage'
    try {
      install()
      await vi.waitFor(() => expect(installCli).toHaveBeenCalledTimes(2))
      expect(vi.mocked(installCli).mock.calls[1][0]).toEqual({ script: null, app: ['/home/me/Dispatch.AppImage'] })
    } finally {
      delete process.env.APPIMAGE
      fake.app.getAppPath.mockReturnValue('/Applications/Dispatch.app/Contents/Resources/app')
    }
  })

  it('opens a message found in Spotlight, and a conversation handed off from another Mac', async () => {
    await launch()
    const event = { preventDefault: vi.fn() }
    fake.appHandlers['continue-activity'](event, 'com.apple.corespotlightitem', { kCSSearchableItemActivityIdentifier: 'dispatch://message?id=%3Ca%40b%3E&account=me%40example.com' })
    expect(event.preventDefault).toHaveBeenCalled()
    expect(fake.tell).toHaveBeenLastCalledWith({ type: 'link', url: 'dispatch://message?id=%3Ca%40b%3E&account=me%40example.com' })
    fake.appHandlers['continue-activity']({ preventDefault() {} }, 'com.fynsta.dispatch.conversation', { messageId: '<c@d>', account: 'me@example.com' })
    expect(fake.tell).toHaveBeenLastCalledWith({ type: 'link', url: 'dispatch://message?id=%3Cc%40d%3E&account=me%40example.com' })
    const other = { preventDefault: vi.fn() }
    fake.appHandlers['continue-activity'](other, 'com.example.else', { messageId: '<c@d>' })
    expect(other.preventDefault).not.toHaveBeenCalled()
    expect(fake.tell).toHaveBeenCalledTimes(2)
  })

  it('offers the conversation read to Handoff, with its webmail page, and nothing once none is', async () => {
    await launch()
    fake.options.desktop.reading({ messageId: '<a@b>', account: 'me@gmail.com', webpage: 'https://mail.google.com/mail/u/me%40gmail.com/#search/rfc822msgid%3Aa%40b' })
    expect(fake.app.setUserActivity).toHaveBeenCalledWith('com.fynsta.dispatch.conversation', { messageId: '<a@b>', account: 'me@gmail.com' }, 'https://mail.google.com/mail/u/me%40gmail.com/#search/rfc822msgid%3Aa%40b')
    fake.options.desktop.reading({ messageId: '<c@d>', account: 'me@icloud.com', webpage: null })
    expect(fake.app.setUserActivity).toHaveBeenLastCalledWith('com.fynsta.dispatch.conversation', { messageId: '<c@d>', account: 'me@icloud.com' }, undefined)
    fake.options.desktop.reading(null)
    expect(fake.app.invalidateCurrentActivity).toHaveBeenCalled()
  })

  it('offers nothing to Handoff off the Mac', async () => {
    await launch({ system: 'win32' })
    expect(fake.options.desktop.reading).toBeUndefined()
  })
})

describe('mail links', () => {
  it('writes to a link opened while Dispatch runs', async () => {
    await launch()
    const event = { preventDefault: vi.fn() }
    fake.appHandlers['open-url'](event, 'mailto:anna@example.com?subject=Hi')
    expect(event.preventDefault).toHaveBeenCalled()
    expect(fake.tell).toHaveBeenCalledWith({ type: 'mailto', url: 'mailto:anna@example.com?subject=Hi' })
    expect(fake.windows[0].show).toHaveBeenCalled()
  })

  it('writes to the link that launched it, once its window is open', async () => {
    await launch({ before: () => fake.appHandlers['open-url']({ preventDefault() {} }, 'mailto:anna@example.com') })
    expect(fake.windows).toHaveLength(1)
    expect(fake.tell).toHaveBeenCalledTimes(1)
    expect(fake.tell).toHaveBeenCalledWith({ type: 'mailto', url: 'mailto:anna@example.com' })
  })

  it('opens a window to write in when none is open', async () => {
    await launch()
    fake.windows.length = 0
    fake.appHandlers['open-url']({ preventDefault() {} }, 'MAILTO:anna@example.com')
    expect(fake.windows).toHaveLength(1)
    expect(fake.tell).toHaveBeenCalledWith({ type: 'mailto', url: 'MAILTO:anna@example.com' })
  })

  it('hands Dispatch’s own links to the window, also the one that launched it', async () => {
    await launch({ before: () => fake.appHandlers['open-url']({ preventDefault() {} }, 'dispatch://search?q=lunch') })
    expect(fake.tell).toHaveBeenCalledWith({ type: 'link', url: 'dispatch://search?q=lunch' })
    const event = { preventDefault: vi.fn() }
    fake.appHandlers['open-url'](event, 'DISPATCH://compose?to=anna@example.com')
    expect(event.preventDefault).toHaveBeenCalled()
    expect(fake.tell).toHaveBeenLastCalledWith({ type: 'link', url: 'DISPATCH://compose?to=anna@example.com' })
  })

  it('leaves other links alone', async () => {
    await launch()
    const event = { preventDefault: vi.fn() }
    fake.appHandlers['open-url'](event, 'https://example.com/')
    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(fake.tell).not.toHaveBeenCalled()
  })

  it('becomes the default mail app only when asked', async () => {
    await launch()
    expect(fake.app.setAsDefaultProtocolClient).not.toHaveBeenCalled()
    const { mailApp } = fake.options.desktop
    expect(mailApp.isDefault()).toBe(false)
    expect(fake.app.isDefaultProtocolClient).toHaveBeenCalledWith('mailto')
    mailApp.makeDefault()
    expect(fake.app.setAsDefaultProtocolClient).toHaveBeenCalledWith('mailto')
  })

  it('opens at login only when asked', async () => {
    await launch()
    const { login } = fake.options.desktop
    expect(login.on()).toBe(false)
    login.set(true)
    expect(fake.app.setLoginItemSettings).toHaveBeenCalledWith({ openAtLogin: true })
  })

  it('shows the window in the theme Dispatch is set to, or as the system is', async () => {
    await launch()
    fake.options.desktop.theme('dark')
    expect(fake.nativeTheme.themeSource).toBe('dark')
    fake.options.desktop.theme(undefined)
    expect(fake.nativeTheme.themeSource).toBe('system')
  })

  it('cannot become it when run from the repository, which would make Electron the default', async () => {
    fake.app.isPackaged = false
    await launch()
    expect(fake.options.desktop.mailApp).toBeUndefined()
    expect(fake.options.desktop.login).toBeUndefined()
    expect(fake.options.desktop.quickLook).toBeTypeOf('function')
  })

  it('offers only PDFs and, on the Mac, first pages headless, and printing to a folder where a demo says so', async () => {
    await launch({ headless: true })
    expect(fake.options.desktop).toEqual({ pdf: expect.any(Function), thumbnail: process.platform === 'darwin' ? expect.any(Function) : undefined, print: undefined, windows: undefined })
    expect(fake.menu).toBeNull()
  })

  it.runIf(process.platform === 'darwin')('draws the first page of nothing named as a document that isn’t one', async () => {
    await launch({ headless: true })
    expect(await fake.options.desktop.thumbnail('deck.pdf', Buffer.from('[InternetShortcut]\nURL=file://share/x'))).toBeNull()
    expect(await fake.options.desktop.thumbnail('deck.url', Buffer.from('%PDF-1.7'))).toBeNull()
  })
})

describe('printing', () => {
  const page = '<!doctype html><h1>Lunch?</h1>'

  it('renders the page out of sight, without scripts, and makes a PDF of it', async () => {
    await launch()
    const made = await fake.options.desktop.pdf(page, ['https://pics.example/a.png?x=1&y=2'])
    expect(made.toString()).toBe('%PDF')
    const window = fake.windows.at(-1)
    expect(window.options).toMatchObject({ show: false, webPreferences: { session: fake.printing, javascript: false, sandbox: true } })
    expect(window.loadURL).toHaveBeenCalledWith(expect.stringMatching(/^dispatch-print:\/\/page\d+\/$/))
    expect(window.webContents.printToPDF).toHaveBeenCalledWith({ pageSize: 'A4', printBackground: true })
    expect(window.destroy).toHaveBeenCalled()
    expect(window.show).not.toHaveBeenCalled()
  })

  it('serves the page with a policy against scripts, and lets through only the addresses allowed', async () => {
    await launch()
    let served, filtered
    let url
    // What the window is served, and what its requests meet, while it is open.
    fake.whilePrinting = async (window) => {
      url = window.loadURL.mock.calls[0][0]
      const response = await fake.printing.serve({ url })
      served = { html: await response.text(), policy: response.headers.get('content-security-policy') }
      const asks = (u) => new Promise((resolve) => fake.printing.filter({ url: u, webContentsId: window.webContents.id }, ({ cancel }) => resolve(cancel ? 'blocked' : 'loaded')))
      filtered = {
        allowed: await asks('https://pics.example/a.png'),
        other: await asks('https://tracker.example/pixel.gif'),
        data: await asks('data:image/png;base64,AAAA'),
        file: await asks('file:///etc/passwd'),
      }
    }
    await fake.options.desktop.pdf(page, ['https://pics.example/a.png'])
    fake.whilePrinting = null
    expect(served.html).toBe(page)
    expect(served.policy).toMatch(/^default-src 'none';/)
    expect(served.policy).not.toMatch(/script/)
    expect(filtered).toEqual({ allowed: 'loaded', other: 'blocked', data: 'loaded', file: 'blocked' })
    // Once it is done with, its page is gone.
    expect(await (await fake.printing.serve({ url })).text()).toBe('')
  })

  it('shows the print dialog for the page, and closes its window once it is done', async () => {
    await launch()
    const printed = fake.options.desktop.print(page, [], 'Lunch?')
    await vi.waitFor(() => expect(fake.windows.at(-1).printed).toBeTypeOf('function'))
    const window = fake.windows.at(-1)
    expect(window.destroy).not.toHaveBeenCalled()
    window.printed(true)
    await printed
    expect(window.destroy).toHaveBeenCalled()
  })
})

describe('the menu bar', () => {
  /** The menu items shown, by their labels, across every menu. */
  const items = () => Object.fromEntries(fake.menu.template.flatMap((menu) => menu.submenu ?? []).filter((i) => i.label && i.visible !== false).map((i) => [i.label, i]))

  it('keeps the standard menus, and lists Dispatch’s commands with their keys', async () => {
    await launch()
    expect(fake.menu.template.map((m) => m.role ?? m.label)).toEqual(['appMenu', 'File', 'editMenu', 'View', 'Message', 'windowMenu', 'help'])
    expect(fake.menu.template[0].submenu.map((i) => i.role ?? i.label ?? i.type)).toEqual(
      ['About Dispatch', 'separator', 'Settings…', 'Appearance…', 'Signatures, Snippets and Templates…', 'Send-as Addresses…', 'separator', 'services', 'separator', 'hide', 'hideOthers', 'unhide', 'separator', 'quit'],
    )
    expect(Object.fromEntries(Object.entries(items()).map(([label, i]) => [label, i.accelerator]))).toEqual({
      'About Dispatch': undefined,
      'Settings…': 'Cmd+,',
      'Appearance…': undefined,
      'Signatures, Snippets and Templates…': undefined,
      'Send-as Addresses…': undefined,
      'New Window': 'Cmd+N',
      Compose: 'C',
      Search: '/',
      'Save Search…': 'Cmd+S',
      'Save as PDF…': undefined,
      'Save as .eml…': undefined,
      'Save Conversation as mbox…': undefined,
      'Save All Attachments…': 'Shift+Cmd+S',
      'Print…': 'Cmd+P',
      'Import Mail into This Folder…': undefined,
      'Export This Folder as mbox…': undefined,
      'Add Account…': undefined,
      'Command Palette': 'Cmd+K',
      'Show or Hide Sidebar': 'Ctrl+Cmd+S',
      'Show or Hide Person Panel': 'I',
      Refresh: 'Cmd+R',
      'Actual Size': 'CmdOrCtrl+0',
      'Zoom In': 'CmdOrCtrl+Plus',
      'Zoom Out': 'CmdOrCtrl+-',
      'Move to Folder…': 'V',
      'Snooze…': 'H',
      'Mute or Unmute': 'Shift+M',
      Unsubscribe: 'Cmd+U',
      'Mark as Spam': '!',
      'Show Original': 'Alt+Cmd+U',
      'Open in New Window': 'Shift+Cmd+O',
      'Calendar in New Window': undefined,
      'Tasks in New Window': undefined,
      'People in New Window': undefined,
      'Keyboard Shortcuts': '?',
      'Report a Bug…': undefined,
    })
  })

  it('zooms every window with ⌘+, ⌘= and ⌘−, back with ⌘0, and the next launch and window as large', async () => {
    fake.appData = mkdtempSync(join(tmpdir(), 'dispatch-zoom-'))
    await launch()
    const view = fake.menu.template.find((m) => m.label === 'View').submenu
    const hidden = view.find((i) => i.accelerator === 'CmdOrCtrl+=')
    expect(hidden).toMatchObject({ visible: false, acceleratorWorksWhenHidden: true })
    items()['New Window'].click(null, fake.windows[0], { triggeredByAccelerator: false })
    const [first, second] = fake.windows
    items()['Zoom In'].click()
    hidden.click()
    expect(first.webContents.setZoomLevel).toHaveBeenLastCalledWith(1)
    expect(second.webContents.setZoomLevel).toHaveBeenLastCalledWith(1)
    items()['Zoom Out'].click()
    expect(second.webContents.setZoomLevel).toHaveBeenLastCalledWith(0.5)
    // One that opens now, or after quitting, loads as large.
    await launch()
    fake.windows.at(-1).handlers['did-finish-load']()
    expect(fake.windows.at(-1).webContents.setZoomLevel).toHaveBeenLastCalledWith(0.5)
    items()['Actual Size'].click()
    expect(fake.windows.at(-1).webContents.setZoomLevel).toHaveBeenLastCalledWith(0)
    for (let i = 0; i < 20; i++) items()['Zoom Out'].click()
    expect(fake.windows.at(-1).webContents.setZoomLevel).toHaveBeenLastCalledWith(-3)
    rmSync(fake.appData, { recursive: true, force: true })
    fake.appData = undefined
  })

  it('opens new windows, at Calendar, Tasks or People, and hands commands and links to the one in front', async () => {
    await launch()
    const [first] = fake.windows
    const idOf = (window) => new URL(window.loadURL.mock.calls[0][0]).searchParams.get('main')
    items()['New Window'].click(null, first, { triggeredByAccelerator: false })
    items()['Tasks in New Window'].click(null, first, { triggeredByAccelerator: false })
    const [, plain, tasks] = fake.windows
    expect(fake.windows).toHaveLength(3)
    expect(new Set([first, plain, tasks].map(idOf)).size).toBe(3)
    expect(fake.tell).toHaveBeenCalledTimes(1)
    expect(fake.tell).toHaveBeenLastCalledWith({ type: 'link', url: 'dispatch://tasks' })
    expect(fake.toldTo).toBe(idOf(tasks))
    // Each a little lower and to the right of the one before, as large.
    expect(plain.options).toMatchObject({ x: 28, y: 53, width: 1440, height: 875 })
    plain.events.focus()
    items().Compose.click(null, plain, { triggeredByAccelerator: false })
    expect(fake.tell).toHaveBeenLastCalledWith({ type: 'command', id: 'compose' })
    expect(fake.toldTo).toBe(idOf(plain))
    // Opened at something, it shows that alone, and is as large as suits it.
    expect(tasks.loadURL).toHaveBeenCalledWith(expect.stringMatching(/&focus=1$/))
    expect(plain.loadURL).toHaveBeenCalledWith(expect.not.stringMatching(/focus/))
    expect(tasks.options).toMatchObject({ width: 1060, height: 780 })
    // One the UI asks for, by the ID the server gave it, which the server tells where to go.
    fake.tell.mockClear()
    fake.options.desktop.windows.view('w-9', 'dispatch://message?id=%3Ca%40b%3E')
    const lone = fake.windows.at(-1)
    expect(lone.loadURL).toHaveBeenCalledWith('http://127.0.0.1:5555/?token=t&main=w-9&focus=1')
    expect(lone.options).toMatchObject({ width: 860, height: 780 })
    expect(fake.tell).not.toHaveBeenCalled()
    // In front, it takes the menu's commands, but links go to a whole window.
    lone.events.focus()
    items().Compose.click(null, lone, { triggeredByAccelerator: false })
    expect(fake.toldTo).toBe('w-9')
    fake.appHandlers['open-url']({ preventDefault: () => {} }, 'dispatch://open')
    expect(fake.toldTo).toBe(idOf(first))
  })

  it('opens Settings from the app menu, as the palette’s Settings does', async () => {
    await launch()
    items()['Settings…'].click(null, fake.windows[0], { triggeredByAccelerator: false })
    expect(fake.tell).toHaveBeenCalledWith({ type: 'command', id: 'settings' })
  })

  it('runs a command clicked in the window, as the palette would', async () => {
    await launch()
    items().Compose.click(null, fake.windows[0], { triggeredByAccelerator: false })
    expect(fake.tell).toHaveBeenCalledWith({ type: 'command', id: 'compose' })
    items()['Keyboard Shortcuts'].click(null, undefined, {})
    expect(fake.tell).toHaveBeenLastCalledWith({ type: 'command', id: 'shortcuts' })
    expect(fake.windows[0].show).toHaveBeenCalled()
  })

  it('leaves its keys to the window, which saw them first: C typed in the composer stays a letter', async () => {
    await launch()
    for (const [label, item] of Object.entries(items())) if (label !== 'Refresh' && label !== 'Install Command Line Tool…') item.click(null, fake.windows[0], { triggeredByAccelerator: true })
    expect(fake.tell).not.toHaveBeenCalled()
  })

  // macOS flashes a menu's title for each key that matches one of its items, so typing "hi" in the composer lit up
  // View and Message. Only a real key reaches the menu (sendInputEvent has no NSEvent), so this checks the switch Electron
  // looks at before passing a key the page left alone to the menu.
  it('gives the menu no key without ⌘ or ⌃, in a main window and a draft’s, so letters typed light up no menu', async () => {
    await launch()
    fake.options.desktop.windows.open('d1')
    for (const window of fake.windows) {
      const press = (input) => (window.handlers['before-input-event']({}, { type: 'keyDown', ...input }), window.webContents.setIgnoreMenuShortcuts.mock.lastCall[0])
      expect([press({ key: 'i' }), press({ key: 'M', shift: true }), press({ key: 'ø', alt: true })]).toEqual([true, true, true])
      expect([press({ key: 'r', meta: true }), press({ key: 's', meta: true, control: true })]).toEqual([false, false])
    }
    // Off the Mac Alt alone shows the menu bar, which the switch would stop.
    await launch({ system: 'win32' })
    expect(fake.windows.at(-1).handlers['before-input-event']).toBeUndefined()
  })

  it('shows the keys Settings → Shortcuts gave, and none for a sequence or for a shortcut without one', async () => {
    await launch()
    fake.options.desktop.keys({ compose: ['N'], mute: [], search: ['G S', '⌥⌘F'], refresh: ['⇧⌘R'] })
    const keys = (label) => items()[label].accelerator
    expect([keys('Compose'), keys('Mute or Unmute'), keys('Search'), keys('Refresh'), keys('Snooze…')]).toEqual(['N', undefined, 'Alt+Cmd+F', 'Shift+Cmd+R', 'H'])
    // A key without ⌘ is the window's, even the menu's own command's.
    fake.options.desktop.keys({ refresh: ['R'] })
    items().Refresh.click(null, fake.windows[0], { triggeredByAccelerator: true })
    expect(fake.tell).not.toHaveBeenCalled()
    fake.options.desktop.keys(undefined)
  })

  it('runs its own keys, which the window leaves alone: ⌘R refreshes', async () => {
    await launch()
    items().Refresh.click(null, fake.windows[0], { triggeredByAccelerator: true })
    expect(fake.tell).toHaveBeenCalledWith({ type: 'command', id: 'refresh' })
  })

  it('speaks the language Settings picks, or the system’s, naming the standard items too, which Electron would leave in English', async () => {
    await launch()
    fake.options.desktop.language('de')
    expect(fake.menu.template.map((m) => m.label)).toEqual([undefined, 'Ablage', 'Bearbeiten', 'Darstellung', 'Nachricht', 'Fenster', 'Hilfe'])
    expect(fake.menu.template.map((m) => m.role)).toEqual(['appMenu', undefined, 'editMenu', undefined, undefined, 'windowMenu', 'help'])
    expect(fake.menu.template[0].submenu.map((i) => i.label ?? i.type)).toEqual(
      ['Über Dispatch', 'separator', 'Einstellungen…', 'Erscheinungsbild…', 'Signaturen, Textbausteine und Vorlagen…', 'Absenderadressen…', 'separator', 'Dienste', 'separator', 'Dispatch ausblenden', 'Andere ausblenden', 'Alle einblenden', 'separator', 'Dispatch beenden'],
    )
    expect(fake.menu.template[2].submenu.map((i) => i.role ?? i.label ?? i.type)).toEqual(
      ['undo', 'redo', 'separator', 'cut', 'copy', 'paste', 'pasteAndMatchStyle', 'delete', 'selectAll', 'separator', 'Sprachausgabe'],
    )
    expect(fake.menu.template[2].submenu[4].label).toBe('Kopieren')
    expect(items()['Neue E-Mail'].accelerator).toBe('C')
    items()['Tastaturkurzbefehle'].click(null, fake.windows[0], {})
    expect(fake.tell).toHaveBeenCalledWith({ type: 'command', id: 'shortcuts' })
    // Following the system, by the first of its languages Dispatch has.
    fake.app.getPreferredSystemLanguages.mockReturnValueOnce(['fr-FR', 'en-GB', 'de-DE'])
    fake.options.desktop.language('system')
    expect(fake.menu.template[1].label).toBe('File')
    expect(fake.menu.template[2]).toEqual({ role: 'editMenu' })
    fake.app.getPreferredSystemLanguages.mockReturnValueOnce(['de-AT'])
    fake.options.desktop.language(undefined)
    expect(fake.menu.template[1].label).toBe('Ablage')
  })
})

describe('Quick Look', () => {
  it('writes the attachment to a file of its own, under its name, and shows it', async () => {
    const { readFileSync } = await import('node:fs')
    await launch()
    fake.options.desktop.quickLook('../q3 report.pdf', Buffer.from('%PDF'))
    const [path, name] = fake.windows[0].previewFile.mock.calls[0]
    expect(name).toBe('q3 report.pdf')
    expect(path).toMatch(/dispatch-quicklook-[^/\\]+[/\\]file-[^/\\]+[/\\]q3 report\.pdf$/)
    expect(readFileSync(path, 'utf8')).toBe('%PDF')
    fake.options.desktop.quickLook('q3 report.pdf', Buffer.from('other'))
    expect(fake.windows[0].previewFile.mock.calls[1][0]).not.toBe(path)
    expect(readFileSync(path, 'utf8')).toBe('%PDF')
  })

  it('names a file that has only dots in its name', async () => {
    await launch()
    fake.options.desktop.quickLook('..', Buffer.from('x'))
    expect(fake.windows[0].previewFile.mock.calls[0][1]).toBe('attachment')
  })

  it('cuts a name the file system would refuse', async () => {
    await launch()
    fake.options.desktop.quickLook(`${'long '.repeat(80)}.pdf`, Buffer.from('x'))
    expect(fake.windows[0].previewFile.mock.calls[0][1]).toMatch(/\.pdf$/)
  })

  it('removes the files when Dispatch quits', async () => {
    const { existsSync } = await import('node:fs')
    await launch()
    fake.options.desktop.quickLook('a.txt', Buffer.from('x'))
    const [path] = fake.windows[0].previewFile.mock.calls[0]
    fake.appHandlers['will-quit']({ preventDefault() {} })
    expect(existsSync(path)).toBe(false)
  })

  it('logs out of the mail servers before it goes, then quits', async () => {
    await launch()
    const event = { preventDefault: vi.fn() }
    fake.appHandlers['will-quit'](event)
    expect(event.preventDefault).toHaveBeenCalled()
    await vi.waitFor(() => expect(fake.close).toHaveBeenCalled())
    await vi.waitFor(() => expect(fake.app.quit).toHaveBeenCalled())
    // Quitting again goes at once.
    const again = { preventDefault: vi.fn() }
    fake.appHandlers['will-quit'](again)
    expect(again.preventDefault).not.toHaveBeenCalled()
  })
  it('waits longer while a message sent in Undo’s seconds goes, than to log out alone', async () => {
    await launch()
    vi.useFakeTimers()
    try {
      fake.close.mockReturnValue(new Promise(() => {}))
      fake.holding.mockResolvedValue(true)
      fake.appHandlers['will-quit']({ preventDefault() {} })
      await vi.advanceTimersByTimeAsync(3000)
      expect(fake.app.quit).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(12_000)
      expect(fake.app.quit).toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('drafts in windows of their own', () => {
  it('opens one beside the main window, the next a little lower, each with the draft the server keeps', async () => {
    await launch()
    const [main] = fake.windows
    fake.focused = main
    fake.options.desktop.windows.open('d1')
    fake.options.desktop.windows.open('d2')
    const [, one, two] = fake.windows
    expect(one.loadURL).toHaveBeenCalledWith('http://127.0.0.1:5555/?token=t&window=d1')
    expect(one.options).toMatchObject({ x: 28, y: 53, title: 'New message' })
    expect(two.options).toMatchObject({ x: 56, y: 81 })
    expect(two.loadURL).toHaveBeenCalledWith('http://127.0.0.1:5555/?token=t&window=d2')
  })

  it('asks the draft to close, which saves it, and closes the window once it has', async () => {
    await launch()
    vi.useFakeTimers()
    try {
      fake.options.desktop.windows.open('d1')
      const draft = fake.windows[1]
      expect(draft.emit('close').prevented).toBe(true)
      expect(fake.toWindow).toHaveBeenCalledWith('d1', { type: 'close' })
      fake.options.desktop.windows.close('d1')
      expect(draft.destroy).toHaveBeenCalledTimes(1)
      vi.advanceTimersByTime(3000)
      expect(draft.destroy).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('closes a window whose draft does not answer, and every one when Dispatch quits', async () => {
    await launch()
    vi.useFakeTimers()
    try {
      fake.options.desktop.windows.open('d1')
      fake.options.desktop.windows.open('d2')
      const [, one, two] = fake.windows
      one.emit('close')
      vi.advanceTimersByTime(3000)
      expect(one.destroy).toHaveBeenCalled()
      fake.appHandlers['before-quit']()
      expect(two.emit('close').prevented).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('brings links, the Dock icon and the menu to the main window, opening one for what a draft sends', async () => {
    await launch()
    fake.options.desktop.windows.open('d1')
    const [main, draft] = fake.windows
    draft.openHandler({ url: 'https://example.com/' })
    expect(fake.shell.openExternal).toHaveBeenCalledWith('https://example.com/')
    fake.windows.splice(0, 1)
    fake.appHandlers.activate()
    expect(fake.windows).toHaveLength(2)
    expect(fake.windows[1]).not.toBe(main)
    fake.windows.splice(1, 1)
    fake.options.desktop.windows.main()
    expect(fake.windows).toHaveLength(2)
    expect(fake.windows[0]).toBe(draft)
  })

  it('opens them in the page filmed, for demos', async () => {
    process.env.DISPATCH_WINDOWS = 'page'
    try {
      await launch({ headless: true })
      fake.options.desktop.windows.open('d1')
      fake.options.desktop.windows.close('d1')
      expect(fake.broadcast.mock.calls).toEqual([[{ type: 'demo-window', id: 'd1', open: true }], [{ type: 'demo-window', id: 'd1', open: false }]])
      expect(fake.windows).toEqual([])
    } finally {
      delete process.env.DISPATCH_WINDOWS
    }
  })
})

describe('alerts', () => {
  it('shows news the user must hear of while Dispatch is in the background', async () => {
    await launch()
    fake.options.onAlert('“Hi” was not sent.')
    expect(fake.notifications.map((n) => n.options)).toEqual([{ title: '', body: '“Hi” was not sent.', silent: false }])
    expect(fake.notifications[0].shown).toBe(true)
    fake.notifications[0].handlers.click()
    expect(fake.windows[0].show).toHaveBeenCalled()
  })

  it('names Dispatch where the system doesn’t head a notification with it', async () => {
    await launch({ system: 'win32' })
    fake.options.onAlert('“Hi” was not sent.')
    expect(fake.notifications[0].options.title).toBe('Dispatch')
  })

  it('leaves the news to the window when it is in front, or when notifications are not supported', async () => {
    await launch()
    fake.focused = fake.windows[0]
    fake.options.onAlert('news')
    fake.focused = null
    fake.supported = false
    fake.options.onAlert('news')
    expect(fake.notifications).toEqual([])
  })
})

describe('dictation’s microphone', () => {
  it('asks macOS once, the first time, and then says what it was told', async () => {
    await launch()
    expect(await fake.options.desktop.microphone()).toBe('granted')
    expect(fake.systemPreferences.askForMediaAccess).toHaveBeenCalledWith('microphone')
    fake.systemPreferences.askForMediaAccess.mockClear()
    fake.systemPreferences.getMediaAccessStatus.mockReturnValueOnce('denied')
    expect(await fake.options.desktop.microphone()).toBe('denied')
    expect(fake.systemPreferences.askForMediaAccess).not.toHaveBeenCalled()
  })

  it('reads Windows’ setting without asking, and doesn’t ask on Linux', async () => {
    await launch({ system: 'win32' })
    fake.systemPreferences.getMediaAccessStatus.mockReturnValueOnce('denied')
    expect(await fake.options.desktop.microphone()).toBe('denied')
    await launch({ system: 'linux' })
    expect(await fake.options.desktop.microphone()).toBe('granted')
    expect(fake.systemPreferences.askForMediaAccess).not.toHaveBeenCalled()
  })

  it('opens the system’s settings for the microphone, or on a Mac for speech recognition', async () => {
    await launch()
    fake.options.desktop.microphoneSettings('recognition')
    expect(fake.shell.openExternal).toHaveBeenLastCalledWith(expect.stringContaining('Privacy_SpeechRecognition'))
    await launch({ system: 'win32' })
    fake.options.desktop.microphoneSettings('microphone')
    expect(fake.shell.openExternal).toHaveBeenLastCalledWith('ms-settings:privacy-microphone')
  })

  it('lets only Dispatch’s own page have the microphone, and nothing else of the kind', async () => {
    await launch()
    const ask = (url, mediaTypes) => new Promise((resolve) => fake.session.asked(null, 'media', resolve, { requestingUrl: url, mediaTypes }))
    expect(await ask('http://127.0.0.1:5555/?token=t', ['audio'])).toBe(true)
    expect(await ask('http://127.0.0.1:5555/', ['audio', 'video'])).toBe(false)
    expect(await ask('https://evil.example/', ['audio'])).toBe(false)
    expect(fake.session.checked(null, 'media', 'https://evil.example')).toBe(false)
  })

  it('lets Dispatch’s own page write to the clipboard, and grants no page anything else', async () => {
    await launch()
    const ask = (permission, url, details = {}) => new Promise((resolve) => fake.session.asked(null, permission, resolve, { requestingUrl: url, ...details }))
    expect(await ask('clipboard-sanitized-write', 'http://127.0.0.1:5555/?token=t')).toBe(true)
    expect(fake.session.checked(null, 'clipboard-sanitized-write', 'http://127.0.0.1:5555')).toBe(true)
    expect(await ask('clipboard-sanitized-write', 'https://evil.example/')).toBe(false)
    // A link in mail to another app's scheme, which the window's own handlers open or ignore.
    expect(await ask('openExternal', 'http://127.0.0.1:5555/', { externalURL: 'smb://server/share' })).toBe(false)
    for (const permission of ['notifications', 'geolocation', 'clipboard-read', 'fullscreen', 'display-capture']) {
      expect(await ask(permission, 'http://127.0.0.1:5555/')).toBe(false)
      expect(fake.session.checked(null, permission, 'http://127.0.0.1:5555')).toBe(false)
    }
  })

  it('shows a picture from a site that keeps its pictures from other sites, in mail and feeds alike', async () => {
    await launch()
    const answer = (url, resourceType, responseHeaders) => new Promise((resolve) => fake.session.answered({ url, resourceType, responseHeaders }, resolve))
    // claude.ai sends its mail's logo with Cross-Origin-Resource-Policy: same-origin, and leebutterman.com a feed's
    // picture with same-site, which keep them from the window's page.
    const kept = { 'content-type': ['image/png'], 'cross-origin-embedder-policy': ['require-corp'] }
    const headers = (policy) => ({ ...kept, 'Cross-Origin-Resource-Policy': [policy] })
    expect((await answer('https://claude.ai/images/email/claude_logo_chip.png', 'image', headers('same-origin'))).responseHeaders).toEqual(kept)
    expect((await answer('https://www.leebutterman.com/assets/a.png', 'image', headers('same-site'))).responseHeaders).toEqual(kept)
    // What is not a picture keeps its policy.
    expect((await answer('https://claude.ai/a.js', 'script', headers('same-origin'))).responseHeaders).toEqual(headers('same-origin'))
  })
})

describe('on Windows and Linux', () => {
  /** The menu items shown, by their labels, across every menu. */
  const items = () => Object.fromEntries(fake.menu.template.flatMap((menu) => menu.submenu ?? []).filter((i) => i.label && i.visible !== false).map((i) => [i.label, i]))

  it('opens in the system’s frame, its menu bar hidden until Alt, with Dispatch’s icon', async () => {
    await launch({ system: 'win32' })
    const [window] = fake.windows
    expect(window.options.titleBarStyle).toBeUndefined()
    expect(window.options).toMatchObject({ autoHideMenuBar: true, icon: expect.stringMatching(/assets[/\\]Dispatch\.png$/) })
    expect(fake.app.setAppUserModelId).toHaveBeenCalledWith('com.fynsta.dispatch')
  })

  it('writes to the link it was started with', async () => {
    await launch({ system: 'win32', argv: ['mailto:anna@example.com?subject=Hi'] })
    expect(fake.tell).toHaveBeenCalledTimes(1)
    expect(fake.tell).toHaveBeenCalledWith({ type: 'mailto', url: 'mailto:anna@example.com?subject=Hi' })
  })

  it('takes the links a second Dispatch is started with, and comes forward for one started without', async () => {
    await launch({ system: 'linux' })
    fake.appHandlers['second-instance']({}, ['/opt/Dispatch/dispatch', '--no-sandbox', 'dispatch://search?q=lunch'])
    expect(fake.tell).toHaveBeenLastCalledWith({ type: 'link', url: 'dispatch://search?q=lunch' })
    fake.windows.length = 0
    fake.appHandlers['second-instance']({}, ['/opt/Dispatch/dispatch'])
    expect(fake.windows).toHaveLength(1)
  })

  it('quits at once when another Dispatch is running, which gets its link', async () => {
    fake.app.requestSingleInstanceLock.mockReturnValue(false)
    await launch({ system: 'win32', argv: ['mailto:anna@example.com'] })
    expect(fake.app.quit).toHaveBeenCalled()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(fake.startServer).not.toHaveBeenCalled()
  })

  it('runs beside another headless, for demos', async () => {
    await launch({ system: 'linux', headless: true })
    expect(fake.app.requestSingleInstanceLock).not.toHaveBeenCalled()
  })

  it('keeps running in the tray with every window closed, which opens it again or writes', async () => {
    await launch({ system: 'linux' })
    expect(fake.tray.image).toEqual({ from: expect.stringMatching(/Dispatch\.png$/), size: { width: 22 } })
    fake.appHandlers['window-all-closed']()
    expect(fake.app.quit).not.toHaveBeenCalled()
    fake.windows.length = 0
    fake.tray.handlers.click()
    expect(fake.windows).toHaveLength(1)
    const [open, compose, , quit] = fake.tray.menu.template
    expect([open.label, compose.label, quit.role]).toEqual(['Open Dispatch', 'Compose', 'quit'])
    compose.click()
    expect(fake.tell).toHaveBeenLastCalledWith({ type: 'command', id: 'compose' })
  })

  it('quits with the last window where the desktop has no tray', async () => {
    fake.noTray = true
    await launch({ system: 'linux' })
    fake.appHandlers['window-all-closed']()
    expect(fake.app.quit).toHaveBeenCalled()
  })

  it('shows unread mail as a dot on the taskbar on Windows, and as a count on Linux, and in the tray', async () => {
    await launch({ system: 'win32' })
    fake.options.onBadge('3')
    const [window] = fake.windows
    const [image, words] = window.setOverlayIcon.mock.lastCall
    expect([image.width, image.height, image.pixels.length, words]).toEqual([16, 16, 16 * 16 * 4, '3 unread'])
    expect(fake.tray.setToolTip).toHaveBeenLastCalledWith('Dispatch: 3 unread')
    // A window opened later has it too.
    fake.options.desktop.windows.main()
    fake.windows.length = 0
    fake.options.desktop.windows.main()
    expect(fake.windows[0].setOverlayIcon).toHaveBeenCalledWith(expect.objectContaining({ width: 16 }), '3 unread')
    fake.options.onBadge('')
    expect(fake.windows[0].setOverlayIcon).toHaveBeenLastCalledWith(null, '')
    expect(fake.app.dock.setBadge).not.toHaveBeenCalled()

    await launch({ system: 'linux' })
    fake.options.onBadge('5')
    expect(fake.app.setBadgeCount).toHaveBeenLastCalledWith(5)
    fake.options.onBadge('•')
    expect(fake.app.setBadgeCount).toHaveBeenLastCalledWith(0)
    expect(fake.tray.setToolTip).toHaveBeenLastCalledWith('Dispatch: Unread mail')
  })

  it('puts the unread count beside a menu bar icon on a Mac, only while the setting is on', async () => {
    await launch()
    expect(fake.tray).toBeNull()
    fake.options.onBadge('4')
    fake.options.desktop.menuBar(true)
    expect(fake.tray.image.from).toMatch(/TrayUnreadTemplate\.png$/)
    // The count that came before the icon did.
    expect(fake.tray.setToolTip).toHaveBeenLastCalledWith('Dispatch: 4 unread')
    fake.options.onBadge('5')
    expect(fake.tray.setToolTip).toHaveBeenLastCalledWith('Dispatch: 5 unread')
    expect(fake.app.dock.setBadge).toHaveBeenLastCalledWith('5')
    // The dot goes with the unread mail.
    fake.options.onBadge('')
    expect(fake.tray.image.from).toMatch(/[\\/]TrayTemplate\.png$/)
    fake.options.onBadge('5')
    expect(fake.tray.image.from).toMatch(/TrayUnreadTemplate\.png$/)
    // A right-click has the menu; a click has the popover.
    fake.tray.handlers['right-click']()
    expect(fake.tray.popUpContextMenu).toHaveBeenCalledTimes(1)
    expect(fake.Menu.buildFromTemplate.mock.lastCall[0][0]).toEqual({ label: '5 unread', enabled: false })
    const tray = fake.tray
    fake.options.desktop.menuBar(false)
    expect(tray.destroy).toHaveBeenCalled()
    expect(fake.tray).toBeNull()
  })

  it('opens a popover of unread mail under the icon, which closes as it loses focus and hides on Esc', async () => {
    await launch()
    fake.options.desktop.menuBar(true)
    const windows = fake.windows.length
    fake.tray.handlers.click()
    const popover = fake.windows[windows]
    expect(popover.options).toMatchObject({ width: 380, height: 440, frame: false, skipTaskbar: true, alwaysOnTop: true, show: false })
    expect(popover.options.webPreferences).toEqual({ sandbox: true, contextIsolation: true })
    expect(popover.loadURL).toHaveBeenCalledWith('http://127.0.0.1:5555/?token=t&menubar=1')
    expect(popover.setBounds).toHaveBeenCalledWith({ x: 1212 - 190, y: 29, width: 380, height: 440 })
    expect(popover.visible).toBe(true)
    // Clicked again, or away, it goes; the same window comes back.
    fake.tray.handlers.click()
    expect(popover.visible).toBe(false)
    fake.tray.handlers.click()
    expect(popover.visible).toBe(true)
    // A click on the icon while it is open takes the focus first, then comes as a click: the one closes it.
    const now = vi.spyOn(Date, 'now').mockReturnValue(10_000)
    popover.emit('blur')
    expect(popover.visible).toBe(false)
    now.mockReturnValue(10_100)
    fake.tray.handlers.click()
    expect(popover.visible).toBe(false)
    // A click a moment later opens it again.
    now.mockReturnValue(11_000)
    fake.tray.handlers.click()
    expect(popover.visible).toBe(true)
    expect(popover.emit('close').prevented).toBe(true)
    expect(popover.visible).toBe(false)
    expect(fake.windows.filter((w) => w.options.show === false)).toEqual([popover])
    // Turned off, it goes for good.
    fake.options.desktop.menuBar(false)
    expect(popover.destroy).toHaveBeenCalled()
  })

  it('lets the popover go as Dispatch quits, which it would hold up by only hiding', async () => {
    await launch()
    fake.options.desktop.menuBar(true)
    fake.tray.handlers.click()
    const popover = fake.windows.find((w) => w.options.show === false)
    fake.appHandlers['before-quit']()
    expect(popover.destroy).toHaveBeenCalled()
  })

  it('shows the window, not a popover, from the tray off the Mac, until the setting is on', async () => {
    await launch({ system: 'linux' })
    fake.windows.length = 0
    fake.tray.handlers.click()
    expect(fake.windows).toHaveLength(1)
    expect(fake.windows[0].options.show).not.toBe(false)
    fake.options.desktop.menuBar(true)
    fake.windows.length = 0
    fake.tray.handlers.click()
    expect(fake.windows[0].loadURL).toHaveBeenCalledWith(expect.stringMatching(/&menubar=1$/))
    // Off the Mac the tray stays whatever the setting says.
    fake.options.desktop.menuBar(false)
    expect(fake.tray).not.toBeNull()
  })

  it('has the settings and Quit in File and About in Help, and leaves every key but its own to the window', async () => {
    await launch({ system: 'win32' })
    expect(fake.menu.template.map((m) => m.role ?? m.label)).toEqual(['File', 'editMenu', 'View', 'Message', 'windowMenu', 'help'])
    expect(fake.menu.template[0].submenu.map((i) => i.role ?? i.label ?? i.type).slice(-7)).toEqual([
      'Settings…', 'Appearance…', 'Signatures, Snippets and Templates…', 'Send-as Addresses…', 'separator', 'close', 'quit',
    ])
    expect(fake.menu.template.at(-1).submenu.map((i) => i.role ?? i.label ?? i.type)).toEqual(['Keyboard Shortcuts', 'Report a Bug…', 'Install Command Line Tool…', 'Check for Updates…', 'separator', 'About Dispatch'])
    const registered = Object.entries(items()).filter(([, i]) => i.registerAccelerator).map(([label]) => label)
    expect(registered).toEqual(['Refresh'])
    expect([items()['Show or Hide Sidebar'].accelerator, items()['Save All Attachments…'].accelerator]).toEqual(['Shift+Ctrl+S', undefined])
    // ⌘ is Ctrl there, and ⌃ the Windows key.
    fake.options.desktop.keys({ search: ['⌥⌘F'], refresh: ['⌃R'] })
    expect([items().Search.accelerator, items().Refresh.accelerator]).toEqual(['Alt+Ctrl+F', 'Super+R'])
    fake.options.desktop.keys(undefined)
  })

  it('has no Quick Look, and opens Windows’ Default apps to pick the mail app in', async () => {
    await launch({ system: 'win32' })
    expect(fake.options.desktop.quickLook).toBeUndefined()
    fake.options.desktop.mailApp.makeDefault()
    expect(fake.app.setAsDefaultProtocolClient).toHaveBeenCalledWith('mailto')
    expect(fake.shell.openExternal).toHaveBeenCalledWith('ms-settings:defaultapps')
    fake.options.desktop.login.set(true)
    expect(fake.app.setLoginItemSettings).toHaveBeenCalledWith({ openAtLogin: true })
  })

  it('says when Linux has no keyring to keep the key secrets are encrypted with, and seals with the key it has', async () => {
    await launch({ system: 'linux' })
    expect(fake.options.desktop.keyring).toBe(true)
    expect(fake.plainText).toBe(false)
    fake.keyring = 'basic_text'
    await launch({ system: 'linux' })
    expect(fake.options.desktop.keyring).toBe(false)
    // Electron refuses to seal anything without a keyring unless asked to: no account could be added.
    expect(fake.plainText).toBe(true)
  })

  it('opens at login on Linux from the desktop’s autostart folder, running the AppImage where it is one', async () => {
    const { mkdtempSync, readFileSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    fake.appData = mkdtempSync(join(tmpdir(), 'dispatch-autostart-'))
    process.env.APPIMAGE = '/home/me/Apps/Dispatch "1".AppImage'
    try {
      await launch({ system: 'linux' })
      const { login } = fake.options.desktop
      expect(login.on()).toBe(false)
      login.set(true)
      expect(login.on()).toBe(true)
      expect(readFileSync(join(fake.appData, 'autostart', 'dispatch.desktop'), 'utf8')).toBe(
        '[Desktop Entry]\nType=Application\nName=Dispatch\nExec="/home/me/Apps/Dispatch \\"1\\".AppImage"\nX-GNOME-Autostart-enabled=true\n',
      )
      login.set(false)
      expect(login.on()).toBe(false)
      expect(fake.app.setLoginItemSettings).not.toHaveBeenCalled()
    } finally {
      delete process.env.APPIMAGE
    }
  })
})

describe('updating', () => {
  it('updates itself on Windows, and as an AppImage on Linux, with the window told what it finds', async () => {
    await launch({ system: 'win32' })
    expect(fake.options.desktop.updates.state()).toEqual({ status: 'idle', version: '0.2.0' })
    fake.options.desktop.updates.check({ manual: true })
    const autoUpdater = (await import('electron-updater')).default.autoUpdater
    expect(autoUpdater.checkForUpdates).toHaveBeenCalled()

    process.env.APPIMAGE = '/home/me/Dispatch.AppImage'
    try {
      await launch({ system: 'linux' })
      expect(fake.options.desktop.updates).toBeDefined()
    } finally {
      delete process.env.APPIMAGE
    }
  })

  it('does not on a Mac yet, nor as a .deb, nor from a build that is not packaged', async () => {
    await launch({ system: 'darwin' })
    expect(fake.options.desktop.updates).toBeNull()
    await launch({ system: 'linux' })
    expect(fake.options.desktop.updates).toBeNull()
    fake.app.isPackaged = false
    try {
      await launch({ system: 'win32' })
      expect(fake.options.desktop.updates).toBeNull()
    } finally {
      fake.app.isPackaged = true
    }
  })
})
