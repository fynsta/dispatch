import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Electron as main.js uses it: windows, notifications and the app, recorded so tests can look at them and click them.
const fake = vi.hoisted(() => {
  const fake = { broadcast: vi.fn(), shell: { openExternal: vi.fn() } }
  // The mocked module keeps these objects across fresh imports of main.js, so they are cleared rather than replaced.
  fake.app = {
    setName: vi.fn(),
    whenReady: () => Promise.resolve(),
    on: vi.fn((event, handler) => (fake.appHandlers[event] = handler)),
    quit: vi.fn(),
    dock: { hide: vi.fn(), setBadge: vi.fn() },
  }
  fake.reset = () => {
    Object.assign(fake, { windows: [], notifications: [], focused: null, supported: true, appHandlers: {}, options: null })
    for (const fn of [fake.broadcast, fake.shell.openExternal, fake.app.setName, fake.app.on, fake.app.quit, fake.app.dock.hide, fake.app.dock.setBadge]) fn.mockClear()
  }
  fake.startServer = vi.fn(async (options) => {
    fake.options = options
    return { url: 'http://127.0.0.1:5555/?token=t', broadcast: fake.broadcast }
  })
  return fake
})

vi.mock('electron', () => {
  class BrowserWindow {
    static getFocusedWindow = () => fake.focused
    static getAllWindows = () => fake.windows
    constructor(options) {
      this.options = options
      this.handlers = {}
      this.webContents = {
        setWindowOpenHandler: (handler) => (this.openHandler = handler),
        on: (event, handler) => (this.handlers[event] = handler),
      }
      this.loadURL = vi.fn()
      this.show = vi.fn()
      this.focus = vi.fn()
      fake.windows.push(this)
    }
  }
  class Notification {
    static isSupported = () => fake.supported
    constructor(options) {
      this.options = options
      this.handlers = {}
      this.shown = false
      fake.notifications.push(this)
    }
    on(event, handler) {
      this.handlers[event] = handler
    }
    show() {
      this.shown = true
    }
  }
  return { app: fake.app, BrowserWindow, Notification, nativeTheme: { shouldUseDarkColors: false }, shell: fake.shell }
})
vi.mock('./server/index.js', () => ({ startServer: fake.startServer }))

const account = { id: 'a', email: 'me@example.com' }
const message = (fields = {}) => ({ id: 'a:INBOX:1', from: { name: 'Anna', address: 'anna@example.com' }, subject: 'Lunch?', ...fields })

async function launch({ headless = false, token } = {}) {
  vi.resetModules()
  if (headless) process.env.DISPATCH_HEADLESS = '1'
  else delete process.env.DISPATCH_HEADLESS
  if (token) process.env.DISPATCH_TOKEN = token
  else delete process.env.DISPATCH_TOKEN
  await import('./main.js')
  await vi.waitFor(() => expect(fake.options).not.toBeNull())
  await new Promise((resolve) => setTimeout(resolve, 0))
}

beforeEach(() => {
  fake.reset()
  fake.startServer.mockClear()
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  delete process.env.DISPATCH_HEADLESS
  delete process.env.DISPATCH_TOKEN
  vi.restoreAllMocks()
})

describe('starting', () => {
  it('starts the server on any free port and opens a window on it', async () => {
    await launch({ token: 'secret' })
    expect(fake.app.setName).toHaveBeenCalledWith('Dispatch')
    expect(fake.options).toMatchObject({ port: 0, token: 'secret', staticDir: expect.stringMatching(/[/\\]dist[/\\]ui$/) })
    expect(fake.options.onNewMail).toBeTypeOf('function')
    expect(fake.options.onAlert).toBeTypeOf('function')
    expect(fake.windows).toHaveLength(1)
    const [window] = fake.windows
    expect(window.loadURL).toHaveBeenCalledWith('http://127.0.0.1:5555/?token=t')
    expect(window.options.webPreferences).toEqual({ sandbox: true, contextIsolation: true })
    expect(fake.app.dock.hide).not.toHaveBeenCalled()
  })

  it('serves the UI to a browser on port 4517 without a window when headless', async () => {
    await launch({ headless: true })
    expect(fake.options).toMatchObject({ port: 4517, token: undefined, onNewMail: undefined, onAlert: undefined })
    expect(fake.windows).toEqual([])
    expect(fake.app.dock.hide).toHaveBeenCalled()
    expect(console.log).toHaveBeenCalledWith('Dispatch backend ready: http://127.0.0.1:5555/?token=t')
  })

  it('opens a window again when the Dock icon is clicked with none open', async () => {
    await launch()
    fake.appHandlers.activate()
    expect(fake.windows).toHaveLength(1)
    fake.windows.length = 0
    fake.appHandlers.activate()
    expect(fake.windows).toHaveLength(1)
  })

  it('keeps running with every window closed on a Mac, and quits elsewhere', async () => {
    await launch()
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')
    try {
      Object.defineProperty(process, 'platform', { value: 'darwin' })
      fake.appHandlers['window-all-closed']()
      expect(fake.app.quit).not.toHaveBeenCalled()
      Object.defineProperty(process, 'platform', { value: 'linux' })
      fake.appHandlers['window-all-closed']()
      expect(fake.app.quit).toHaveBeenCalled()
    } finally {
      Object.defineProperty(process, 'platform', platform)
    }
  })

  it('shows the unread count on the Dock icon, and nothing for none', async () => {
    await launch()
    fake.options.onUnread(3)
    expect(fake.app.dock.setBadge).toHaveBeenLastCalledWith('3')
    fake.options.onUnread(0)
    expect(fake.app.dock.setBadge).toHaveBeenLastCalledWith('')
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

describe('new mail notifications', () => {
  it('shows one per message, by the sender’s name, address or the account', async () => {
    await launch()
    fake.options.onNewMail(account, [
      message(),
      message({ id: 'a:INBOX:2', from: { address: 'ben@example.com' }, subject: '' }),
      message({ id: 'a:INBOX:3', from: {}, subject: 'Hi' }),
    ])
    expect(fake.notifications.map((n) => n.options)).toEqual([
      { title: 'Anna', body: 'Lunch?', silent: false },
      { title: 'ben@example.com', body: '(no subject)', silent: false },
      { title: 'me@example.com', body: 'Hi', silent: false },
    ])
    expect(fake.notifications.every((n) => n.shown)).toBe(true)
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
    expect(fake.broadcast).toHaveBeenCalledWith({ type: 'open', id: 'a:INBOX:1' })
  })

  it('opens a window to show the message in when none is open', async () => {
    await launch()
    fake.windows.length = 0
    fake.options.onNewMail(account, [message()])
    fake.notifications[0].handlers.click()
    expect(fake.windows).toHaveLength(1)
    expect(fake.windows[0].show).toHaveBeenCalled()
    expect(fake.broadcast).toHaveBeenCalledWith({ type: 'open', id: 'a:INBOX:1' })
  })

  it('opens no message from the notification for many', async () => {
    await launch()
    fake.options.onNewMail(account, [1, 2, 3, 4].map((n) => message({ id: `a:INBOX:${n}` })))
    fake.notifications[0].handlers.click()
    expect(fake.windows[0].show).toHaveBeenCalled()
    expect(fake.broadcast).not.toHaveBeenCalled()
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
