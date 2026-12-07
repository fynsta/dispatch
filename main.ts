import { app, BrowserWindow, dialog, nativeTheme, safeStorage, screen, session, shell, systemPreferences, type MediaAccessPermissionRequest, type OpenDialogOptions } from 'electron'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { startServerProcess } from './desktop/server.ts'
import { quickLook, removePreviews, thumbnail } from './desktop/previews.ts'
import { createUpdates } from './server/system/updates.ts'
import { messageLink } from './server/system/dispatchLinks.ts'
import { within } from './server/scheduler.ts'
import { markDownloaded } from './server/freshFile.ts'
import { setLanguage, t } from './server/text/words.ts'
import { passwordStore } from './desktop/keyring.ts'
import { installCli } from './desktop/cli.ts'
import { forget, tell } from './desktop/connections.ts'
import { menuBar } from './desktop/menu.ts'
import { trayItem, unreadDot, unreadWords } from './desktop/menubar.ts'
import { notifier } from './desktop/notify.ts'
import { pdf, print } from './desktop/print.ts'
import { demoAbilities, pageNotifications } from './desktop/demo.ts'
import { appWindows, keptZoom } from './desktop/windows.ts'
import type { Abilities } from './server/api/desktop.js'
import type { Senders, ServerEvent } from './server/events.js'

const headless = process.env.DISPATCH_HEADLESS === '1'
const mac = process.platform === 'darwin'
const windows = process.platform === 'win32'
const icon = (name: string) => join(app.getAppPath(), 'assets', name)
const appIcon = windows ? 'Dispatch.ico' : 'Dispatch.png'

const cliIndex = process.argv.indexOf('--cli')
if (cliIndex >= 0) {
  app.dock?.hide()
  const { inTerminal } = await import('./server/cli.ts')
  app.exit(await inTerminal(process.argv.slice(cliIndex + 1)))
  await new Promise(() => {})
}

app.setName('Dispatch')
// Windows shows notifications only for an app with an ID.
if (windows) app.setAppUserModelId('com.fynsta.dispatch')
const store = !mac && !windows && passwordStore()
if (store) app.commandLine.appendSwitch('password-store', store)
let origin: string
let server: Senders & Record<string, any>
let launchedBy: ServerEvent | null = null
const { notify, withdraw, remind, remindTask, tasksDue, alert } = notifier({ show, server: () => server, open: openFromMail, inPage: pageNotifications?.((event) => server.broadcast(event)) })
const quiet = headless && !pageNotifications
const menu = menuBar({ show, openWindow, zoomBy, updates: () => updates, installCommand })

function openLink(url: string) {
  const type = /^mailto:/i.test(url) ? 'mailto' : /^dispatch:/i.test(url) ? 'link' : null
  if (!type) return false
  if (server) show({ type, url })
  else launchedBy = { type, url }
  return true
}
app.on('open-url', (event, url) => openLink(url) && event.preventDefault())

const HANDOFF = 'com.fynsta.dispatch.conversation'
const SPOTLIGHT = 'com.apple.corespotlightitem'
function activityLink(type: string, info: any) {
  if (type === SPOTLIGHT) return typeof info?.kCSSearchableItemActivityIdentifier === 'string' ? info.kCSSearchableItemActivityIdentifier : null
  if (type !== HANDOFF || typeof info?.messageId !== 'string') return null
  return messageLink(info.messageId, info.account ?? '')
}
app.on('will-continue-activity', (event, type) => [HANDOFF, SPOTLIGHT].includes(type) && event.preventDefault())
app.on('continue-activity', (event, type, info) => {
  const link = activityLink(type, info)
  if (link && openLink(link)) event.preventDefault()
})

function reading(what: Parameters<NonNullable<Abilities['reading']>>[0]) {
  if (!what) return app.invalidateCurrentActivity()
  app.setUserActivity(HANDOFF, { messageId: what.messageId, account: what.account }, what.webpage ?? undefined)
}

const linkIn = (argv: string[]) => argv.find((arg) => /^(mailto|dispatch):/i.test(arg))
const isSecondInstance = !mac && !headless && !app.requestSingleInstanceLock()
if (isSecondInstance) app.quit()
else if (!mac && !headless) {
  app.on('second-instance', (event, argv) => openLink(linkIn(argv) ?? '') || (server && show()))
  openLink(linkIn(process.argv) ?? '')
}

const drafts: Map<string, BrowserWindow> = new Map()
const mains: Map<BrowserWindow, string> = new Map()
const mainWindows = () => BrowserWindow.getAllWindows().filter((w) => mains.has(w))
let foremost: BrowserWindow | null = null
const focused = new WeakSet()
let quitting = false
app.on('before-quit', () => ((quitting = true), tray.quit()))

function show(event?: ServerEvent | null) {
  const whole = mainWindows().filter((w) => !focused.has(w))
  const candidates = event?.type === 'command' ? mainWindows() : whole
  const window = (foremost && candidates.includes(foremost) ? foremost : candidates[0]) ?? openWindow()
  window.show()
  window.focus()
  if (event) server.tell(event, mains.get(window))
}

function bringForward() {
  if (mac) app.focus({ steal: true })
  show()
}

const zoom = keptZoom(() => join(app.getPath('userData'), 'zoom.json'))

function zoomBy(by: number) {
  const level = zoom.by(by)
  for (const window of [...mainWindows(), ...drafts.values()]) window.webContents.setZoomLevel(level)
}

const appWindow = appWindows({ mac, icon: icon(appIcon), origin: () => origin, openFromMail, zoomLevel: zoom.level, takeKeysFrom: (window) => menu.takeKeysFrom(window) })

function openWindow({ id = randomUUID(), link, told = false }: { id?: string; link?: string; told?: boolean } = {}) {
  const previous = foremost && mainWindows().includes(foremost) ? foremost : mainWindows().at(-1)
  const [width, height] = link ? (/^dispatch:\/*message/i.test(link) ? [860, 780] : [1060, 780]) : previous ? previous.getSize() : []
  const window = appWindow(
    {
      ...(width ? { width, height } : screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea),
      minWidth: link ? 480 : 720,
      minHeight: link ? 360 : 480,
      ...(mac && { titleBarStyle: 'hiddenInset', ...(!link && { trafficLightPosition: { x: 16, y: 14 } }) }),
    },
    previous,
  )
  mains.set(window, id)
  if (link) focused.add(window)
  window.on('focus', () => (foremost = window))
  window.on('show', tellShown).on('hide', tellShown).on('minimize', tellShown).on('restore', tellShown)
  window.on('close', (event) => keepHidden(window, event))
  // Windows logs off without before-quit.
  window.on('query-session-end', () => (quitting = true))
  window.on('closed', () => (mains.delete(window), tellShown()))
  window.loadURL(`${origin}&main=${encodeURIComponent(id)}${link ? '&focus=1' : ''}`)
  if (link && !told) server.tell({ type: 'link', url: link }, id)
  if (windows && badged) window.setOverlayIcon(unreadDot(), unreadWords(badged))
  return window
}

function keepHidden(window: BrowserWindow, event: Electron.Event) {
  if (quitting || (!mac && !tray.exists()) || focused.has(window) || mainWindows().some((w) => w !== window && !focused.has(w))) return
  event.preventDefault()
  if (!window.isFullScreen()) return window.hide()
  window.once('leave-full-screen', () => window.hide())
  window.setFullScreen(false)
}
const visibleMain = () => mainWindows().some((w) => w.isVisible())
const tellShown = () => server?.windowsShown(mainWindows().some((w) => w.isVisible() && !w.isMinimized()))

function openFromMail(url: string) {
  if (!URL.canParse(url)) return
  const { protocol } = new URL(url)
  if (protocol === 'http:' || protocol === 'https:') shell.openExternal(url)
  else if (protocol === 'mailto:') openLink(url)
}

function openDraft(id: string) {
  const previous = [...drafts.values()].at(-1) ?? BrowserWindow.getFocusedWindow()
  const window = appWindow({ width: 680, height: 640, minWidth: 440, minHeight: 360, title: t('New message') }, previous)
  window.on('close', (event) => {
    if (quitting || !drafts.has(id)) return
    event.preventDefault()
    server.toWindow(id, { type: 'close' })
    setTimeout(() => drafts.get(id) === window && closeDraft(id), 3000)
  })
  window.on('closed', () => drafts.get(id) === window && drafts.delete(id))
  drafts.set(id, window)
  window.loadURL(`${origin}&window=${id}`)
}

function closeDraft(id: string) {
  const window = drafts.get(id)
  drafts.delete(id)
  if (window && !window.isDestroyed()) window.destroy()
}

const tray = trayItem({ icon, appIcon, mac, windows, show, address: () => origin })

let badged = ''
function badge(text: string) {
  badged = text
  tray.badge(text)
  if (mac) return app.dock?.setBadge(text)
  if (windows) for (const window of mainWindows()) window.setOverlayIcon(text ? unreadDot() : null, text ? unreadWords(text) : '')
  else app.setBadgeCount(Number(text) || 0)
}

function openBehind(url: string) {
  shell.openExternal(url, { activate: false })
}

async function chooseFolder(title: string) {
  const options: OpenDialogOptions = {
    title,
    buttonLabel: t('Save'),
    defaultPath: app.getPath('downloads'),
    properties: ['openDirectory', 'createDirectory'],
  }
  const window = BrowserWindow.getFocusedWindow() ?? mainWindows()[0]
  const { canceled, filePaths } = await (window ? dialog.showOpenDialog(window, options) : dialog.showOpenDialog(options))
  return canceled ? undefined : filePaths[0]
}

let updates: ReturnType<typeof createUpdates> | null = null
async function updating() {
  if (!app.isPackaged || headless || !(windows || process.env.APPIMAGE)) return null
  // electron-updater reads the app's own files when it loads.
  const { default: electronUpdater } = await import('electron-updater')
  return createUpdates({
    autoUpdater: electronUpdater.autoUpdater,
    version: app.getVersion(),
    automatic: () => server.automaticUpdates(),
    onChange: (update) => server?.broadcast({ type: 'update', update }),
  })
}

const connections = () => [
  ...(mac && (!headless || process.env.DISPATCH_SHORTCUTS === '1') ? [['shortcuts.json', 'key', server.shortcutsKey]] : []),
  ...(!headless || process.env.DISPATCH_CLI === '1' ? [['cli.json', 'token', new URL(server.url).searchParams.get('token') as string]] : []),
]
function tellConnections() {
  for (const [name, as, secret] of connections()) {
    try {
      tell(app.getPath('userData'), name, origin, as, secret)
    } catch (error) {
      console.warn(`Could not write ${name}`, error)
    }
  }
}

async function installCommand() {
  const appPath = app.getAppPath()
  const runs = process.env.APPIMAGE
    ? { script: null, app: [process.env.APPIMAGE] }
    : { script: join(appPath.replace(/app\.asar$/, 'app.asar.unpacked'), 'dist', 'cli', 'cli.js'), app: app.isPackaged ? [process.execPath] : [process.execPath, appPath] }
  try {
    const { file, dir, onPath } = installCli(runs, { home: homedir(), path: process.env.PATH })
    await dialog.showMessageBox({ type: 'info', message: t('The dispatch command is installed in {folder}.', { folder: dir }), detail: onPath ? file : t('{folder} is not on your PATH. Add it to run dispatch in a terminal.', { folder: dir }) })
  } catch (error) {
    dialog.showErrorBox(t('The dispatch command could not be installed.'), (error as Error).message)
  }
}

let loggedOut = false
app.on('will-quit', (event) => {
  removePreviews()
  if (server) for (const [name, as, secret] of connections()) forget(app.getPath('userData'), name, as, secret)
  if (loggedOut || !server) return
  event.preventDefault()
  loggedOut = true
  server
    .holding()
    .catch(() => false)
    // Servers keep counting a cut-off connection against the account's limit (Gmail allows 15).
    .then((holding: boolean) => within(server.close(), holding ? 15_000 : 3000))
    .catch(() => {})
    .finally(() => app.quit())
})

app.whenReady().then(async () => {
  if (isSecondInstance) return
  if (headless) app.dock?.hide()
  updates = await updating()
  const keyring = !(process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')
  if (!keyring) safeStorage.setUsePlainTextEncryption(true)
  server = await startServerProcess({
    platform: { dataDir: app.getPath('userData'), appDir: app.getAppPath(), version: app.getVersion(), packaged: app.isPackaged },
    port: headless ? Number(process.env.DISPATCH_PORT) || 4517 : 0,
    token: process.env.DISPATCH_TOKEN || undefined,
    staticDir: join(app.getAppPath(), 'dist', 'ui'),
    openExternal: (url: string) => shell.openExternal(url),
    onBadge: badge,
    onNewMail: quiet ? undefined : notify,
    onRead: quiet ? undefined : withdraw,
    onReminder: quiet ? undefined : remind,
    onTaskReminder: quiet ? undefined : remindTask,
    onTasksDue: quiet ? undefined : tasksDue,
    onAlert: quiet ? undefined : alert,
    desktop: headless
      ? { pdf, thumbnail: mac ? thumbnail : undefined, ...demoAbilities((event) => server.broadcast(event)) }
      : {
          quickLook: mac ? quickLook : undefined,
          // Windows' shell can be made to fetch from a network share as it draws a file.
          thumbnail: mac ? thumbnail : undefined,
          keyring,
          mailApp: app.isPackaged ? mailApp : undefined,
          login: app.isPackaged ? login : undefined,
          theme: (theme) => (nativeTheme.themeSource = theme ?? 'system'),
          updates,
          keys: menu.keys,
          menuBar: tray.enable,
          fitPopover: tray.fit,
          language: (chosen) => (setLanguage(chosen, app.getPreferredSystemLanguages()), menu.set(), tray.menu()),
          print,
          pdf,
          chooseFolder,
          open: (url, { behind }) => (behind ? openBehind(url) : shell.openExternal(url)),
          browser: () => app.getApplicationInfoForProtocol('https://').then(({ name }) => name, () => null),
          windows: { open: openDraft, close: closeDraft, main: () => visibleMain() || show(), front: bringForward, view: (id, link) => openWindow({ id, link, told: true }).focus() },
          microphone,
          reading: mac ? reading : undefined,
          frontWindow: () => (BrowserWindow.getFocusedWindow() ?? mainWindows()[0])?.getBounds() ?? null,
        },
    keepLog: true,
    keepCache: true,
  }, (code) => {
    console.error(`Dispatch's server stopped (${code}).`)
    loggedOut = true
    app.quit()
  })
  origin = server.url
  hearOnlyHere()
  showPictures()
  markDownloads()
  tellConnections()
  if (headless) {
    console.log(`Dispatch backend ready: ${new URL(server.url).origin}/`)
    return
  }
  menu.set()
  updates?.start()
  tray.start()
  show(launchedBy)
  launchedBy = null
  app.on('activate', () => visibleMain() || show())
})

async function microphone() {
  if (process.platform === 'linux') return 'granted'
  const status = systemPreferences.getMediaAccessStatus('microphone')
  if (mac && status === 'not-determined') return (await systemPreferences.askForMediaAccess('microphone')) ? 'granted' : 'denied'
  return status === 'unknown' ? 'granted' : status
}

function hearOnlyHere() {
  const ours = (url: string) => URL.canParse(url) && new URL(url).origin === new URL(origin).origin
  const granted = new Set(['media', 'clipboard-sanitized-write'])
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    callback(granted.has(permission) && ours(details.requestingUrl) && (permission !== 'media' || ((details as MediaAccessPermissionRequest).mediaTypes ?? []).every((type) => type === 'audio')))
  })
  session.defaultSession.setPermissionCheckHandler((contents, permission, requestingOrigin) => granted.has(permission) && ours(requestingOrigin))
}

// Electron leaves out the mark Chromium's browsers put on what they download.
function markDownloads() {
  session.defaultSession.on('will-download', (event, item) => {
    item.once('done', (done, state) => {
      if (state === 'completed') void markDownloaded(item.getSavePath())
    })
  })
}

function showPictures() {
  const policy = ([name]: [ string, string[] ]) => name.toLowerCase() === 'cross-origin-resource-policy'
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const headers = Object.entries(details.responseHeaders ?? {})
    if (details.resourceType !== 'image' || !headers.some(policy)) return callback({ responseHeaders: details.responseHeaders })
    callback({ responseHeaders: Object.fromEntries(headers.filter((header) => !policy(header))) })
  })
}

const autostart = () => join(app.getPath('appData'), 'autostart', 'dispatch.desktop')
const login: NonNullable<Abilities['login']> =
  mac || windows
    ? { on: () => app.getLoginItemSettings().openAtLogin, set: (on) => app.setLoginItemSettings({ openAtLogin: on }) }
    : {
        on: () => existsSync(autostart()),
        set: (on) => {
          if (!on) return rmSync(autostart(), { force: true })
          mkdirSync(dirname(autostart()), { recursive: true })
          const exec = process.env.APPIMAGE ?? process.execPath
          writeFileSync(autostart(), `[Desktop Entry]\nType=Application\nName=Dispatch\nExec="${exec.replace(/(["\\`$])/g, '\\$1')}"\nX-GNOME-Autostart-enabled=true\n`)
        },
      }

const mailApp = {
  isDefault: () => app.isDefaultProtocolClient('mailto'),
  makeDefault: () => {
    app.setAsDefaultProtocolClient('mailto')
    if (windows) shell.openExternal('ms-settings:defaultapps')
  },
}

app.on('window-all-closed', () => {
  if (!mac && !tray.exists()) app.quit()
})
