// The Mac app with the system: printing, the menu bar, Quick Look, drafts in windows of their own, alerts, the microphone, Windows and Linux, and updating.
import { item, launch, fake } from './test/main-app.js'
import { describe, expect, it, vi } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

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
      'Settings…': 'CmdOrCtrl+,',
      'Appearance…': undefined,
      'Signatures, Snippets and Templates…': undefined,
      'Send-as Addresses…': undefined,
      'New Window': 'CmdOrCtrl+N',
      Compose: 'C',
      Search: '/',
      'Save Search…': 'CmdOrCtrl+S',
      'Save as PDF…': undefined,
      'Save as .eml…': undefined,
      'Save Conversation as mbox…': undefined,
      'Save All Attachments…': 'Shift+Cmd+S',
      'Print…': 'CmdOrCtrl+P',
      'Import Mail into This Folder…': undefined,
      'Export This Folder as mbox…': undefined,
      'Add Account…': undefined,
      'Command Palette': 'CmdOrCtrl+K',
      'Show or Hide Sidebar': 'Ctrl+Cmd+S',
      'Show or Hide Person Panel': 'I',
      Refresh: 'CmdOrCtrl+R',
      'Actual Size': 'CmdOrCtrl+0',
      'Zoom In': 'CmdOrCtrl+Plus',
      'Zoom Out': 'CmdOrCtrl+-',
      'Move to Folder…': 'V',
      'Snooze…': 'H',
      'Mute or Unmute': 'Shift+M',
      Unsubscribe: 'CmdOrCtrl+U',
      'Mark as Spam': '!',
      'Show Original': 'Alt+CmdOrCtrl+U',
      'Open in New Window': 'Shift+CmdOrCtrl+O',
      'Calendar in New Window': undefined,
      'Tasks in New Window': undefined,
      'People in New Window': undefined,
      'Keyboard Shortcuts': '?',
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
    expect(plain.options).toMatchObject({ x: 128, y: 108, width: 1200, height: 800 })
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
    for (const [label, item] of Object.entries(items())) if (label !== 'Refresh') item.click(null, fake.windows[0], { triggeredByAccelerator: true })
    expect(fake.tell).not.toHaveBeenCalled()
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
    expect(fake.menu.template.map((m) => m.label)).toEqual([undefined, 'Ablage', 'Bearbeiten', 'Darstellung', 'E-Mail', 'Fenster', 'Hilfe'])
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
    expect(fake.close).toHaveBeenCalled()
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
      fake.holding.mockReturnValue(true)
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
    expect(one.options).toMatchObject({ x: 128, y: 108, title: 'New message' })
    expect(two.options).toMatchObject({ x: 156, y: 136 })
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
    expect(fake.notifications.map((n) => n.options)).toEqual([{ title: 'Dispatch', body: '“Hi” was not sent.' }])
    expect(fake.notifications[0].shown).toBe(true)
    fake.notifications[0].handlers.click()
    expect(fake.windows[0].show).toHaveBeenCalled()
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
    expect(await new Promise((resolve) => fake.session.asked(null, 'notifications', resolve, {}))).toBe(true)
    expect(fake.session.checked(null, 'media', 'https://evil.example')).toBe(false)
  })

  it('shows a feed item’s picture from a site that keeps its pictures from other sites, and no other', async () => {
    await launch()
    const answer = (url, resourceType, responseHeaders) => new Promise((resolve) => fake.session.answered({ url, resourceType, responseHeaders }, resolve))
    // leebutterman.com sends Cross-Origin-Resource-Policy: same-site, which keeps the picture from the window's page.
    const headers = { 'content-type': ['image/png'], 'Cross-Origin-Resource-Policy': ['same-site'], 'cross-origin-embedder-policy': ['require-corp'] }
    const kept = { 'content-type': ['image/png'], 'cross-origin-embedder-policy': ['require-corp'] }
    const mine = 'https://www.leebutterman.com/assets/a.png'
    fake.feedPictures.add(mine)
    expect((await answer(mine, 'image', headers)).responseHeaders).toEqual(kept)
    // A picture in mail, or anything else a feed did not send, keeps its policy; so does what is not a picture.
    expect((await answer('https://www.leebutterman.com/assets/in-mail.png', 'image', headers)).responseHeaders).toEqual(headers)
    expect((await answer(mine, 'script', headers)).responseHeaders).toEqual(headers)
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

  it('has the settings and Quit in File and About in Help, and leaves every key but its own to the window', async () => {
    await launch({ system: 'win32' })
    expect(fake.menu.template.map((m) => m.role ?? m.label)).toEqual(['File', 'editMenu', 'View', 'Message', 'windowMenu', 'help'])
    expect(fake.menu.template[0].submenu.map((i) => i.role ?? i.label ?? i.type).slice(-7)).toEqual([
      'Settings…', 'Appearance…', 'Signatures, Snippets and Templates…', 'Send-as Addresses…', 'separator', 'close', 'quit',
    ])
    expect(fake.menu.template.at(-1).submenu.map((i) => i.role ?? i.label ?? i.type)).toEqual(['Keyboard Shortcuts', 'Check for Updates…', 'separator', 'About Dispatch'])
    const registered = Object.entries(items()).filter(([, i]) => i.registerAccelerator).map(([label]) => label)
    expect(registered).toEqual(['Refresh'])
    expect(items()['Show or Hide Sidebar'].accelerator).toBe('Ctrl+Shift+S')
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

  it('says when Linux has no keyring to keep the key secrets are encrypted with', async () => {
    await launch({ system: 'linux' })
    expect(fake.options.desktop.keyring).toBe(true)
    fake.keyring = 'basic_text'
    await launch({ system: 'linux' })
    expect(fake.options.desktop.keyring).toBe(false)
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
