// The Mac app: starting, links, spelling, notifications of mail, events and tasks, Shortcuts, Spotlight and Handoff, and mail links.
import { account, message, item, buttons, launch, fake, platform } from './test/main-app.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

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
    fake.options.onNewMail(account, [
      message({ preview: 'Shall we try the new place?' }),
      message({ id: 'a:INBOX:2', from: { address: 'ben@example.com' }, subject: '' }),
      message({ id: 'a:INBOX:3', from: {}, subject: 'Hi', vip: true }),
    ])
    expect(fake.notifications.map((n) => n.options)).toEqual([
      { title: 'Anna', subtitle: 'Lunch?', body: 'Shall we try the new place?', silent: false, ...buttons },
      { title: 'ben@example.com', subtitle: '(no subject)', body: '', silent: false, ...buttons },
      { title: '★ me@example.com', subtitle: 'Hi', body: '', silent: false, ...buttons },
    ])
    expect(fake.notifications.every((n) => n.shown)).toBe(true)
  })

  it('puts the subject above the preview where there are no subtitles', async () => {
    await launch({ system: 'win32' })
    fake.options.onNewMail(account, [message({ preview: 'Shall we try the new place?' }), message({ id: 'a:INBOX:2' })])
    expect(fake.notifications.map((n) => [n.options.title, n.options.subtitle, n.options.body])).toEqual([
      ['Anna', undefined, 'Lunch?\nShall we try the new place?'],
      ['Anna', undefined, 'Lunch?'],
    ])
  })

  it('speaks the language Settings picks', async () => {
    await launch()
    fake.options.desktop.language('de')
    fake.options.onNewMail(account, [message({ subject: '' })])
    fake.options.onNewMail(account, [1, 2, 3, 4].map((n) => message({ id: `a:INBOX:${n}` })))
    expect(fake.notifications.map((n) => n.options)).toEqual([
      { title: 'Anna', subtitle: '(Kein Betreff)', body: '', silent: false, actions: ['Erledigt', 'Zurückstellen', 'Löschen'].map((text) => ({ type: 'button', text })), hasReply: true, replyPlaceholder: 'Antworten' },
      { title: '4 neue E-Mails', body: 'me@example.com', silent: false },
    ])
  })

  it('comes quietly without a sound', async () => {
    await launch()
    fake.options.onNewMail(account, [message()], { sound: false })
    expect(fake.notifications.map((n) => n.options)).toEqual([{ title: 'Anna', subtitle: 'Lunch?', body: '', silent: true, ...buttons }])
  })

  it('shows one for all of them when more than three come at once', async () => {
    await launch()
    fake.options.onNewMail(account, [1, 2, 3, 4].map((n) => message({ id: `a:INBOX:${n}` })))
    expect(fake.notifications.map((n) => n.options)).toEqual([{ title: '4 new messages', body: 'me@example.com', silent: false }])
  })

  it('shows none while Dispatch is in front', async () => {
    await launch()
    fake.focused = fake.windows[0]
    fake.options.onNewMail(account, [message()])
    expect(fake.notifications).toEqual([])
  })

  it('shows none where notifications are not supported', async () => {
    await launch()
    fake.supported = false
    fake.options.onNewMail(account, [message()])
    expect(fake.notifications).toEqual([])
  })

  it('brings Dispatch forward and opens the message when clicked', async () => {
    await launch()
    fake.options.onNewMail(account, [message()])
    fake.notifications[0].handlers.click()
    expect(fake.windows[0].show).toHaveBeenCalled()
    expect(fake.windows[0].focus).toHaveBeenCalled()
    expect(fake.tell).toHaveBeenCalledWith({ type: 'open', id: 'a:INBOX:1', accountId: 'a', messageId: '<1@test>' })
  })

  it('opens the message in the split of the inbox it went to', async () => {
    await launch()
    fake.options.onNewMail(account, [message({ split: 's1' })])
    fake.notifications[0].handlers.click()
    expect(fake.tell).toHaveBeenCalledWith({ type: 'open', id: 'a:INBOX:1', accountId: 'a', messageId: '<1@test>', split: 's1' })
  })

  it('opens a window to show the message in when none is open', async () => {
    await launch()
    fake.windows.length = 0
    fake.options.onNewMail(account, [message()])
    fake.notifications[0].handlers.click()
    expect(fake.windows).toHaveLength(1)
    expect(fake.windows[0].show).toHaveBeenCalled()
    // The window is still loading: the server holds the message for it until it listens.
    expect(fake.tell).toHaveBeenCalledWith({ type: 'open', id: 'a:INBOX:1', accountId: 'a', messageId: '<1@test>' })
  })

  it('opens no message from the notification for many', async () => {
    await launch()
    fake.options.onNewMail(account, [1, 2, 3, 4].map((n) => message({ id: `a:INBOX:${n}` })))
    fake.notifications[0].handlers.click()
    expect(fake.windows[0].show).toHaveBeenCalled()
    expect(fake.tell).not.toHaveBeenCalled()
    expect(fake.notifications[0].options.actions).toBeUndefined()
  })

  it('marks the message done, snoozes it or deletes it from its buttons, without the window', async () => {
    await launch()
    fake.options.onNewMail(account, [message({ threadId: 't1' })])
    fake.windows[0].show.mockClear()
    for (const actionIndex of [0, 1, 2]) fake.notifications[0].handlers.action({ actionIndex })
    expect(fake.mailAction.mock.calls).toEqual(['done', 'snooze', 'delete'].map((action) => [{ ...item, threadId: 't1' }, action]))
    expect(fake.windows[0].show).not.toHaveBeenCalled()
  })

  it('says so when a button’s action fails', async () => {
    await launch()
    fake.mailAction.mockRejectedValueOnce(new Error('Connection lost')).mockRejectedValueOnce(new Error('Connection lost'))
    fake.options.onNewMail(account, [message()])
    fake.notifications[0].handlers.action({ actionIndex: 0 })
    fake.notifications[0].handlers.action({ actionIndex: 2 })
    await vi.waitFor(() =>
      expect(fake.notifications.slice(1).map((n) => n.options.body)).toEqual(['“Lunch?” could not be marked done: Connection lost', '“Lunch?” could not be deleted: Connection lost']),
    )
  })

  it('takes a message’s notification back once it is read, and leaves the others', async () => {
    await launch()
    fake.options.onNewMail(account, [message(), message({ id: 'a:INBOX:2', uid: 2 })])
    for (const n of fake.notifications) n.close = vi.fn(() => n.handlers.close())
    fake.options.onRead('a', 1)
    fake.options.onRead('a', 1)
    fake.options.onRead('b', 2)
    expect(fake.notifications.map((n) => n.close.mock.calls.length)).toEqual([1, 0])
  })

  it('hands a reply typed into it to the window, which sends it, and ignores an empty one', async () => {
    await launch()
    fake.options.onNewMail(account, [message()])
    fake.notifications[0].handlers.reply({ reply: '  ' })
    expect(fake.tell).not.toHaveBeenCalled()
    fake.notifications[0].handlers.reply({ reply: 'Sounds good' })
    expect(fake.tell).toHaveBeenCalledWith({ type: 'reply', item, text: 'Sounds good' })
    expect(fake.windows[0].show).toHaveBeenCalled()
  })

  it('keeps a notification until it closes, so its buttons still answer', async () => {
    const { Notification } = await import('electron')
    await launch()
    fake.options.onNewMail(account, [message()])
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
    fake.options.onReminder(standup)
    fake.options.onReminder({ ...standup, meeting: 'https://meet.example.com/abc' })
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
})

describe('task notifications', () => {
  const task = { id: 't1', title: 'Send Anna the contract', due: '2026-10-23T08:00:00.000Z', mail: { subject: 'Contract renewal' } }

  it('reminds of a task with Done and Tomorrow, which change it without the window, and a click shows it', async () => {
    await launch()
    fake.options.onTaskReminder(task)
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

  it('says each morning how many tasks are due, naming the first three', async () => {
    await launch()
    fake.options.onTasksDue([1, 2, 3, 4].map((n) => ({ id: `t${n}`, title: `Task ${n}` })), { sound: false })
    expect(fake.notifications[0].options).toEqual({ title: '4 tasks due today', body: 'Task 1, Task 2, Task 3 and 1 more', silent: true })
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

  it('offers only PDFs headless, and printing to a folder where a demo says so', async () => {
    await launch({ headless: true })
    expect(fake.options.desktop).toEqual({ pdf: expect.any(Function), print: undefined, windows: undefined })
    expect(fake.menu).toBeNull()
  })
})
