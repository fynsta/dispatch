// What main.test.ts stands in for Electron, the server and electron-updater with, recorded so tests can look at them and click them.
import { vi } from 'vitest'
import { standIn } from './stand-in.ts'

// Electron as main.ts uses it: windows, notifications and the app, recorded so tests can look at them and click them.
export const fake = (() => {
  const fake = { broadcast: vi.fn(), tell: vi.fn(), toWindow: vi.fn(), move: vi.fn(async () => []), mailAction: vi.fn(async () => {}), snoozeReminder: vi.fn(), taskAction: vi.fn(async () => {}), windowsShown: vi.fn(), shell: { openExternal: vi.fn() }, dialog: { showMessageBox: vi.fn(async () => ({ response: 0 })), showErrorBox: vi.fn() }, nativeTheme: { shouldUseDarkColors: false, themeSource: 'system' } }
  // The mocked module keeps these objects across fresh imports of main.ts, so they are cleared rather than replaced.
  fake.app = {
    setName: vi.fn(),
    commandLine: { appendSwitch: vi.fn() },
    whenReady: () => Promise.resolve(),
    getApplicationInfoForProtocol: vi.fn(async () => ({ name: 'Google Chrome', path: '/Applications/Google Chrome.app' })),
    on: vi.fn((event, handler) => (fake.appHandlers[event] = handler)),
    quit: vi.fn(),
    dock: { hide: vi.fn(), setBadge: vi.fn() },
    setBadgeCount: vi.fn(),
    setAppUserModelId: vi.fn(),
    requestSingleInstanceLock: vi.fn(() => true),
    getPath: vi.fn(() => fake.appData),
    getAppPath: vi.fn(() => '/Applications/Dispatch.app/Contents/Resources/app'),
    isPackaged: true,
    isDefaultProtocolClient: vi.fn(() => false),
    setAsDefaultProtocolClient: vi.fn(() => true),
    getLoginItemSettings: vi.fn(() => ({ openAtLogin: false })),
    setLoginItemSettings: vi.fn(),
    getLocaleCountryCode: () => 'DE',
    getVersion: () => '0.2.0',
    getPreferredSystemLanguages: vi.fn(() => ['en-US']),
    focus: vi.fn(),
    setUserActivity: vi.fn(),
    invalidateCurrentActivity: vi.fn(),
    name: 'Dispatch',
  }
  // The session pages to print render in: what its scheme serves, and which requests it lets through.
  fake.session = {
    fromPartition: vi.fn(() => fake.printing),
    printing: null,
    // The window's own session, whose page may have the microphone for dictation.
    defaultSession: {
      setPermissionRequestHandler: vi.fn((handler) => (fake.session.asked = handler)),
      setPermissionCheckHandler: vi.fn((handler) => (fake.session.checked = handler)),
      // What the window's page is answered with, which may be changed on its way.
      webRequest: { onHeadersReceived: vi.fn((handler) => (fake.session.answered = handler)) },
    },
  }
  // What the system says of the microphone, and answers when asked for it.
  fake.systemPreferences = { getMediaAccessStatus: vi.fn(() => 'not-determined'), askForMediaAccess: vi.fn(async () => true) }
  fake.newPrinting = () =>
    (fake.printing = {
      protocol: { handle: vi.fn((scheme, handler) => (fake.printing.serve = handler)) },
      webRequest: { onBeforeRequest: vi.fn((handler) => (fake.printing.filter = handler)) },
      setPermissionRequestHandler: vi.fn(),
    })
  // Electron throws for an item without a label, role or type, even a hidden one, in a submenu as well; so does this.
  fake.checked = (template) => {
    for (const item of template) {
      if (!item.label && !item.role && !item.type) throw new TypeError('Invalid template for MenuItem: must have at least one of label, role or type')
      if (Array.isArray(item.submenu)) fake.checked(item.submenu)
    }
    return template
  }
  fake.Menu = { buildFromTemplate: vi.fn((template) => ({ template: fake.checked(template) })), setApplicationMenu: vi.fn((menu) => (fake.menu = menu)) }
  fake.reset = () => {
    Object.assign(fake, { windows: [], notifications: [], focused: null, supported: true, options: null, menu: null, tray: null, noTray: false, keyring: 'gnome_libsecret', plainText: false, idle: 0 })
    fake.app.requestSingleInstanceLock.mockReturnValue(true)
    for (const fn of [fake.app.setBadgeCount, fake.app.setAppUserModelId, fake.app.requestSingleInstanceLock, fake.app.setLoginItemSettings]) fn.mockClear()
    fake.newPrinting()
    fake.app.isPackaged = true
    const { broadcast, tell, toWindow, move, mailAction, snoozeReminder, shell, app, Menu } = fake
    for (const fn of [broadcast, tell, toWindow, move, mailAction, snoozeReminder, shell.openExternal, app.setName, app.quit, app.dock.hide, app.dock.setBadge, app.isDefaultProtocolClient, app.setAsDefaultProtocolClient, Menu.setApplicationMenu]) fn.mockClear()
  }
  fake.startServer = vi.fn(async (options) => {
    fake.options = options
    fake.close = vi.fn(async () => {})
    fake.holding = vi.fn(async () => false)
    return { url: 'http://127.0.0.1:5555/?token=t', broadcast: fake.broadcast, tell: (event, to) => ((fake.toldTo = to), fake.tell(event)), toWindow: fake.toWindow, move: fake.move, mailAction: fake.mailAction, snoozeReminder: fake.snoozeReminder, taskAction: fake.taskAction, windowsShown: fake.windowsShown, close: fake.close, holding: fake.holding, shortcutsKey: 'shortcuts-key' }
  })
  return fake
})()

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
        id: fake.windows.length + 1,
        // What a test does while the page is open, before the PDF is made.
        printToPDF: vi.fn(async () => (await fake.whilePrinting?.(this), Buffer.from('%PDF'))),
        print: vi.fn((options, done) => (this.printed = done)),
        setZoomLevel: vi.fn(),
        setIgnoreMenuShortcuts: vi.fn(),
        reload: vi.fn(),
      }
      // Its own events, such as close, with a way to stop them as Electron's do.
      this.events = {}
      this.on = (event, handler) => ((this.events[event] = handler), this)
      this.once = this.on
      this.removeListener = (event, handler) => this.events[event] === handler && delete this.events[event]
      this.emit = (event) => {
        const e = { prevented: false, preventDefault: () => (e.prevented = true) }
        this.events[event]?.(e)
        return e
      }
      this.getPosition = () => [options?.x ?? 100, options?.y ?? 80]
      this.getSize = () => [options?.width, options?.height]
      this.loadURL = vi.fn(async () => {})
      this.destroyed = false
      this.isDestroyed = () => this.destroyed
      this.destroy = vi.fn(() => ((this.destroyed = true), this.events.closed?.()))
      this.visible = options?.show !== false
      this.isVisible = () => this.visible
      this.show = vi.fn(() => ((this.visible = true), this.events.show?.()))
      this.hide = vi.fn(() => ((this.visible = false), this.events.hide?.()))
      this.isMinimized = () => false
      this.fullScreen = false
      this.isFullScreen = () => this.fullScreen
      this.setFullScreen = vi.fn((on) => ((this.fullScreen = on), on || this.events['leave-full-screen']?.()))
      this.focus = vi.fn()
      this.previewFile = vi.fn()
      this.setOverlayIcon = vi.fn()
      this.setBounds = vi.fn()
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
    close() {
      this.closed = true
      this.handlers.close?.()
    }
  }
  // How long, in seconds, since the keyboard or the mouse was last used.
  const powerMonitor = { getSystemIdleTime: () => fake.idle }
  // The tray's icon, which a Linux desktop may not have.
  class Tray {
    constructor(image) {
      if (fake.noTray) throw new Error('no tray')
      this.image = image
      this.handlers = {}
      this.setToolTip = vi.fn()
      this.setContextMenu = vi.fn((menu) => (this.menu = menu))
      this.setImage = vi.fn((image) => (this.image = image))
      this.popUpContextMenu = vi.fn()
      this.getBounds = () => ({ x: 1200, y: 0, width: 24, height: 24 })
      this.destroy = vi.fn(() => (fake.tray = null))
      fake.tray = this
    }
    on(event, handler) {
      this.handlers[event] = handler
    }
  }
  const image = (from) => ({ from, resize: (size) => ({ from, size }) })
  const nativeImage = { createFromPath: (path) => image(path), createFromBitmap: (pixels, size) => ({ pixels, ...size }) }
  // Where Linux keeps the key secrets are encrypted with: a keyring, or none ('basic_text').
  const safeStorage = { getSelectedStorageBackend: () => fake.keyring, setUsePlainTextEncryption: (on) => (fake.plainText = on) }
  const screen = { getCursorScreenPoint: () => ({ x: 0, y: 0 }), getDisplayNearestPoint:() => ({ workArea: { x: 0, y: 25, width: 1440, height: 875 } }) }
  return { app: fake.app, BrowserWindow, Menu: fake.Menu, nativeImage, Notification, dialog: fake.dialog, nativeTheme: fake.nativeTheme, powerMonitor, safeStorage, screen, session: fake.session, shell: fake.shell, systemPreferences: fake.systemPreferences, Tray }
})
vi.mock('../desktop/server.ts', { spy: true })
vi.mock('../desktop/icons.ts', { spy: true })
/** Has the app's server and its notifications' icons stand in, as main.ts is launched afresh (main-app.ts's `launch`). */
export async function standInDesktop() {
  standIn(await import('../desktop/server.ts'), { startServerProcess: fake.startServer })
  // Notifications' icons, which a page of no window draws: each says what it would draw.
  standIn(await import('../desktop/icons.ts'), {
    iconMaker: () => ({
      person: async ({ name, address }) => ({ person: name || address }),
      event: async ({ color }) => ({ event: color ?? null }),
      task: async ({ color }) => ({ task: color ?? null }),
    }),
  })
}
// electron-updater, which looks at the real app's files as it loads.
vi.mock('electron-updater', () => ({
  default: { autoUpdater: { on: vi.fn(), checkForUpdates: vi.fn(async () => {}), quitAndInstall: vi.fn() } },
}))
