import { app, BrowserWindow, dialog, Menu, nativeImage, nativeTheme, safeStorage, session, shell, systemPreferences } from 'electron'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { settings } from './server/settings.ts'
import { startServerProcess } from './desktop/server.ts'
import { safeName } from './server/mail/save-files.ts'
import { createUpdates } from './server/updates.ts'
import { setLanguage, t } from './server/words.ts'
import { passwordStore } from './desktop/keyring.ts'
import { installCli } from './desktop/cli.ts'
import { forget, tell } from './desktop/connections.ts'
import { menuBar } from './desktop/menu.ts'
import { trayItem, unreadWords } from './desktop/menubar.ts'
import { notifier } from './desktop/notify.ts'
import { pdf, print, printToFolder } from './desktop/print.ts'

// Headless mode has no window: the backend serves the UI to a browser, for development.
const headless = process.env.DISPATCH_HEADLESS === '1'
// Windows and Linux use the system's window frame and menu bar, a tray icon that keeps Dispatch running with every
// window closed, and receive links as an argument; on a Mac the Dock does this and links arrive as events.
const mac = process.platform === 'darwin'
const windows = process.platform === 'win32'
const icon = (name: string) => fileURLToPath(new URL(`./assets/${name}`, import.meta.url))

// `Dispatch --cli …` runs the `dispatch` command where there is no Node (desktop/cli.ts). It runs and exits before any
// of the app starts; the awaited promise never settles, so nothing below runs.
const cliIndex = process.argv.indexOf('--cli')
if (cliIndex >= 0) {
  app.dock?.hide()
  const { inTerminal } = await import('./server/cli.ts')
  app.exit(await inTerminal(process.argv.slice(cliIndex + 1)))
  await new Promise(() => {})
}

app.setName('Dispatch')
// Windows shows notifications only for an app with an ID: the one its installer gives the shortcut.
if (windows) app.setAppUserModelId('com.fynsta.dispatch')
const store = !mac && !windows && passwordStore()
if (store) app.commandLine.appendSwitch('password-store', store)
export type Abilities = import('./server/api/desktop.js').Abilities
let origin: string
let server: import('./server/events.js').Senders & Record<string, any>
// A link that launched Dispatch arrives before the server is up; it is opened once the server is ready.
let launchedBy: import('./server/events.js').ServerEvent | null = null
const { notify, withdraw, remind, remindTask, tasksDue, alert } = notifier({ show, server: () => server, open: openFromMail })
const menu = menuBar({ show, openWindow, zoomBy, updates: () => updates, installCommand })

// Dispatch is offered for mail links through the CFBundleURLTypes that scripts/package.sh writes (and, on Windows and
// Linux, what the installer registers; see package.json's `build`). It becomes the default only on request from ⌘K,
// because the system makes the user confirm it. dispatch: links belong to Dispatch (for Shortcuts and scripts); the
// window reads them and they only open things. Returns whether `url` was a mailto: or dispatch: link.
function openLink(url: string) {
  const type = /^mailto:/i.test(url) ? 'mailto' : /^dispatch:/i.test(url) ? 'link' : null
  if (!type) return false
  if (server) show({ type, url })
  else launchedBy = { type, url }
  return true
}
app.on('open-url', (event, url) => openLink(url) && event.preventDefault())

// Handoff and Spotlight pass Dispatch an activity to continue: a conversation another Mac's Dispatch was reading
// (HANDOFF, identified by Message-ID and account), or a message found in Spotlight, whose item is the dispatch: link
// that opens it (server/spotlight.ts). Both open like that link. assets/Info.plist lists the two in NSUserActivityTypes.
const HANDOFF = 'com.fynsta.dispatch.conversation'
const SPOTLIGHT = 'com.apple.corespotlightitem'
/** Returns the dispatch: link for an activity; `info` is the system's userInfo, untyped. */
function activityLink(type: string, info: any) {
  if (type === SPOTLIGHT) return typeof info?.kCSSearchableItemActivityIdentifier === 'string' ? info.kCSSearchableItemActivityIdentifier : null
  if (type !== HANDOFF || typeof info?.messageId !== 'string') return null
  return `dispatch://message?id=${encodeURIComponent(info.messageId)}&account=${encodeURIComponent(info.account ?? '')}`
}
app.on('will-continue-activity', (event, type) => [HANDOFF, SPOTLIGHT].includes(type) && event.preventDefault())
app.on('continue-activity', (event, type, info) => {
  const link = activityLink(type, info)
  if (link && openLink(link)) event.preventDefault()
})

/**
 * Offers the conversation open in the front window to the user's other devices as `{ messageId, account, webpage }`:
 * another Mac's Dispatch opens it, a device without Dispatch opens the webmail page if server/handoff.ts found one.
 * With nothing open, nothing is offered.
 */
function reading(what: Parameters<NonNullable<Abilities['reading']>>[0]) {
  if (!what) return app.invalidateCurrentActivity()
  app.setUserActivity(HANDOFF, { messageId: what.messageId, account: what.account }, what.webpage ?? undefined)
}

// Windows and Linux start a second Dispatch for a link, with the link among its arguments: the second instance hands
// them to the first and quits. A headless backend may run beside others, for demos.
const linkIn = (argv: string[]) => argv.find((arg) => /^(mailto|dispatch):/i.test(arg))
const isSecondInstance = !mac && !headless && !app.requestSingleInstanceLock()
if (isSecondInstance) app.quit()
else if (!mac && !headless) {
  app.on('second-instance', (event, argv) => openLink(linkIn(argv) ?? '') || (server && show()))
  openLink(linkIn(process.argv) ?? '')
}

// Draft windows by the ID the server gave each; main windows mapped to the ID they listen to server events with (in
// opening order); and the main window that was last in front.
const drafts: Map<string, BrowserWindow> = new Map()
const mains: Map<BrowserWindow, string> = new Map()
const mainWindows = () => BrowserWindow.getAllWindows().filter((w) => mains.has(w))
let foremost: BrowserWindow | null = null
// Main windows opened at one thing, which they show alone.
const focused = new WeakSet()
let quitting = false
app.on('before-quit', () => ((quitting = true), tray.quit()))

/**
 * Brings the main window that was last in front forward (opening one if there is none) and sends its UI `event`,
 * which waits until the page has loaded. A menu command goes to whichever window that is; anything else, such as a
 * clicked link or notification, goes to a whole window, not one showing only a conversation or the calendar.
 */
function show(event?: import('./server/events.js').ServerEvent | null) {
  const whole = mainWindows().filter((w) => !focused.has(w))
  const candidates = event?.type === 'command' ? mainWindows() : whole
  const window = (foremost && candidates.includes(foremost) ? foremost : candidates[0]) ?? openWindow()
  window.show()
  window.focus()
  if (event) server.tell(event, mains.get(window))
}

// Window zoom (⌘+ and ⌘− in View) as a Chromium zoom level, changed by half a level per step (about 10% larger each ⌘+).
// Stored in a file here because Chromium keys its own zoom by the server's address, whose port changes every launch.
const zoomFile = () => join(app.getPath('userData'), 'zoom.json')
let zoom = null
function zoomed() {
  try {
    zoom ??= Number(JSON.parse(readFileSync(zoomFile(), 'utf8')).level) || 0
  } catch {
    zoom = 0
  }
  return zoom
}

/** Zooms every main window and draft by `by` steps (negative zooms out); 0 resets to the default size. */
function zoomBy(by: number) {
  zoom = by ? Math.min(Math.max(zoomed() + by / 2, -3), 5) : 0
  for (const window of [...mainWindows(), ...drafts.values()]) window.webContents.setZoomLevel(zoom)
  try {
    writeFileSync(zoomFile(), JSON.stringify({ level: zoom }))
  } catch {
    // Not persisted; the zoom lasts until Dispatch quits.
  }
}

/** Applies the current zoom to a window's page every time it loads. */
function sized(window: BrowserWindow) {
  window.webContents.on('did-finish-load', () => window.webContents.setZoomLevel(zoomed()))
}

/**
 * Opens a main window, known to the server by `id`. Next to another one it opens slightly lower and to the right of
 * the front window, at the same size. With `link` (a dispatch: link) it navigates there after loading and shows only
 * that, without the sidebar, sized to fit: narrower for a conversation, wider for the calendar, Tasks and People.
 * `told` means the server already has the link for it.
 */
function openWindow({ id = randomUUID(), link, told = false }: { id?: string; link?: string; told?: boolean } = {}) {
  const previous = foremost && mainWindows().includes(foremost) ? foremost : mainWindows().at(-1)
  const [x, y] = previous ? previous.getPosition().map((n) => n + 28) : []
  const [width, height] = link ? (/^dispatch:\/*message/i.test(link) ? [860, 780] : [1060, 780]) : previous ? previous.getSize() : [1200, 800]
  const window = new BrowserWindow({
    width,
    height,
    ...(previous && { x, y }),
    minWidth: link ? 480 : 720,
    minHeight: link ? 360 : 480,
    // Off the Mac, the system's frame; Alt shows its menu bar.
    ...(mac ? { titleBarStyle: 'hiddenInset' } : { autoHideMenuBar: true, icon: icon('Dispatch.png') }),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#12171b' : '#ffffff',
    webPreferences: { sandbox: true, contextIsolation: true },
  })
  keepLinksOut(window)
  offerSpelling(window)
  sized(window)
  menu.takeKeysFrom(window)
  mains.set(window, id)
  if (link) focused.add(window)
  window.on('focus', () => (foremost = window))
  window.on('close', (event) => keepHidden(window, event))
  // Windows logs off or shuts down without before-quit, and a window that refuses to close would hold that up.
  window.on('query-session-end', () => (quitting = true))
  window.on('closed', () => mains.delete(window))
  window.loadURL(`${origin}&main=${encodeURIComponent(id)}${link ? '&focus=1' : ''}`)
  if (link && !told) server.tell({ type: 'link', url: link }, id)
  if (windows && badged) window.setOverlayIcon(dot(), unreadWords(badged))
  return window
}

/**
 * Closing the last whole main window hides it where Dispatch keeps running without one (Dock or tray), so it comes back
 * instantly in its previous state instead of reloading. It leaves full screen first, or its space would stay behind.
 */
function keepHidden(window: BrowserWindow, event: Electron.Event) {
  if (quitting || (!mac && !tray.exists()) || focused.has(window) || mainWindows().some((w) => w !== window && !focused.has(w))) return
  event.preventDefault()
  if (!window.isFullScreen()) return window.hide()
  window.once('leave-full-screen', () => window.hide())
  window.setFullScreen(false)
}
const visibleMain = () => mainWindows().some((w) => w.isVisible())

/**
 * Links in mail open in the browser, never inside the app, and only web links do: a mailto: link starts a message in
 * Dispatch, and anything else (file:, smb:, vnc:, system settings, another app's scheme) is ignored, because one
 * click in a message would otherwise open that app or file.
 */
function openFromMail(url: string) {
  if (!URL.canParse(url)) return
  const { protocol } = new URL(url)
  if (protocol === 'http:' || protocol === 'https:') shell.openExternal(url)
  else if (protocol === 'mailto:') openLink(url)
}

function keepLinksOut(window: BrowserWindow) {
  window.webContents.setWindowOpenHandler(({ url }) => {
    openFromMail(url)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event, url) => {
    if (URL.canParse(url) && new URL(url).origin === new URL(origin).origin) return
    event.preventDefault()
    openFromMail(url)
  })
}

/**
 * Right-clicking a misspelled word (underlined when Settings → Writing has spelling on) offers macOS's suggestions and
 * Learn Spelling; right-clicks elsewhere are left to the page.
 */
function offerSpelling(window: BrowserWindow) {
  window.webContents.on('context-menu', (event, { misspelledWord, dictionarySuggestions }) => {
    if (!misspelledWord) return
    const contents = window.webContents
    Menu.buildFromTemplate([
      ...dictionarySuggestions.map((word) => ({ label: word, click: () => contents.replaceMisspelling(word) })),
      ...(dictionarySuggestions.length ? [] : [{ label: t('No Guesses Found'), enabled: false }]),
      { type: 'separator' },
      { label: t('Learn Spelling'), click: () => contents.session.addWordToSpellCheckerDictionary(misspelledWord) },
    ]).popup({ window })
  })
}

/**
 * Opens a draft in its own window, each a little lower and to the right of the previous draft (or the focused window).
 * The title is the draft's subject. Closing asks the draft to close like Esc does, which saves it to Drafts first; a
 * window that doesn't answer within three seconds is destroyed anyway.
 */
function openDraft(id: string) {
  const previous = [...drafts.values()].at(-1) ?? BrowserWindow.getFocusedWindow()
  const [x, y] = previous ? previous.getPosition().map((n) => n + 28) : []
  const window = new BrowserWindow({
    width: 680,
    height: 640,
    minWidth: 440,
    minHeight: 360,
    ...(previous && { x, y }),
    title: t('New message'),
    ...(!mac && { autoHideMenuBar: true, icon: icon('Dispatch.png') }),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#12171b' : '#ffffff',
    webPreferences: { sandbox: true, contextIsolation: true },
  })
  keepLinksOut(window)
  offerSpelling(window)
  sized(window)
  menu.takeKeysFrom(window)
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

/**
 * Dispatch's tray icon. Off the Mac it keeps Dispatch running with every window closed (for mail notifications and event
 * reminders), as the Dock does on a Mac; on a Mac it is the menu bar icon, shown when Settings → General turns it on
 * (desktop/menubar.ts).
 */
const tray = trayItem({ icon, mac, windows, show, address: () => origin })

/**
 * Shows the server's unread badge ("3", "•" or ""): on the Dock icon; on Windows as a dot on the taskbar icon; on Linux
 * as the launcher count where supported; and in the tray, beside the icon on a Mac and in the tooltip elsewhere.
 */
let badged = ''
function badge(text: string) {
  badged = text
  tray.badge(text)
  if (mac) return app.dock?.setBadge(text)
  if (windows) for (const window of mainWindows()) window.setOverlayIcon(text ? dot() : null, text ? unreadWords(text) : '')
  else app.setBadgeCount(Number(text) || 0)
}

/** A 16-pixel red dot with an anti-aliased edge, used as the taskbar overlay icon. */
function dot() {
  const size = 16
  const pixels = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const cover = Math.max(0, Math.min(1, 7.5 - Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2)))
      // BGRA, premultiplied: #e5484d.
      pixels.set([0x4d, 0x48, 0xe5, 255].map((c) => Math.round(c * cover)), (y * size + x) * 4)
    }
  return nativeImage.createFromBitmap(pixels, { width: size, height: size })
}

// Quick Look needs a file, so an attachment is written into a temporary folder that is removed when Dispatch quits.
let previews: string | undefined
function quickLook(filename: string, content: Buffer) {
  previews ??= mkdtempSync(join(tmpdir(), 'dispatch-quicklook-'))
  // One folder per file keeps the original file name, which Quick Look shows and uses to determine the file type.
  const folder = mkdtempSync(join(previews, 'file-'))
  const path = join(folder, safeName(basename(filename)))
  writeFileSync(path, content)
  ;(BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0])?.previewFile(path, basename(path))
}

/** Opens a page in the browser without bringing it forward (macOS is asked not to activate it). */
function openBehind(url: string) {
  shell.openExternal(url, { activate: false })
}

/**
 * Asks for a folder to save a message's attachments (Save all) or an export into: starts in Downloads and allows
 * creating a new folder. Resolves to its path, or undefined if the user cancels.
 */
async function chooseFolder(title: string) {
  const options: import('electron').OpenDialogOptions = {
    title,
    buttonLabel: t('Save'),
    defaultPath: app.getPath('downloads'),
    properties: ['openDirectory', 'createDirectory'],
  }
  const window = BrowserWindow.getFocusedWindow() ?? mainWindows()[0]
  const { canceled, filePaths } = await (window ? dialog.showOpenDialog(window, options) : dialog.showOpenDialog(options))
  return canceled ? undefined : filePaths[0]
}

/** For demos, where no dialog may show: Save all saves into a Downloads in DISPATCH_PRINT_TO, without asking. */
function folderToSaveIn() {
  const folder = join((process.env.DISPATCH_PRINT_TO as string), 'Downloads')
  mkdirSync(folder, { recursive: true })
  return folder
}

/** For demos, where no window may show: draft windows open and close inside the filmed page, on the server's broadcast. */
const windowsInPage: NonNullable<Abilities['windows']> = {
  open: (id) => server.broadcast({ type: 'demo-window', id, open: true }),
  close: (id) => server.broadcast({ type: 'demo-window', id, open: false }),
  view: (id, link) => server.broadcast({ type: 'demo-window', id, open: true, main: true, link }),
}

// Self-update works on Windows and for the Linux AppImage (server/updates.ts); not yet on a Mac, which needs a Developer
// ID signature, nor for a .deb, which the package manager owns. Changes reach the windows as 'update' events.
// electron-updater is imported lazily because it reads the app's own files when it loads.
let updates: ReturnType<typeof createUpdates> | null = null
async function updating() {
  if (!app.isPackaged || headless || !(windows || process.env.APPIMAGE)) return null
  const { default: electronUpdater } = await import('electron-updater')
  return createUpdates({
    autoUpdater: electronUpdater.autoUpdater,
    version: app.getVersion(),
    automatic: () => settings().autoUpdate !== false,
    onChange: (update) => server?.broadcast({ type: 'update', update }),
  })
}

// Programs that run beside the app find the server through files in the data folder (desktop/connections.ts):
// Shortcuts actions (native/shortcuts/) and Raycast use shortcuts.json with the key that can only read under
// /api/shortcuts/, and the `dispatch` command (server/cli.ts) uses cli.json with the window's token. A headless
// backend that shares the app's data folder writes neither unless DISPATCH_SHORTCUTS or DISPATCH_CLI is set (tests do).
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

/**
 * Help → Install Command Line Tool: puts the `dispatch` command on the PATH and reports where. It runs server/cli.ts
 * (unpacked beside the asar), or on a Mac or Linux without Node this app's own executable. An AppImage is mounted
 * anew on each start, so only the AppImage file itself can be run again.
 */
async function installCommand() {
  const appPath = app.getAppPath()
  const runs = process.env.APPIMAGE
    ? { script: null, app: [process.env.APPIMAGE] }
    : { script: join(appPath.replace(/app\.asar$/, 'app.asar.unpacked'), 'server', 'cli.ts'), app: app.isPackaged ? [process.execPath] : [process.execPath, appPath] }
  try {
    const { file, dir, onPath } = installCli(runs, { home: homedir(), path: process.env.PATH })
    await dialog.showMessageBox({ type: 'info', message: t('The dispatch command is installed in {folder}.', { folder: dir }), detail: onPath ? file : t('{folder} is not on your PATH. Add it to run dispatch in a terminal.', { folder: dir }) })
  } catch (error) {
    dialog.showErrorBox(t('The dispatch command could not be installed.'), (error as Error).message)
  }
}

// On quit: delete the Quick Look files, send what was waiting out its Undo seconds now rather than at the next start, and
// log out of the mail servers for at most three seconds, because servers keep counting a connection that was cut off
// against the account's limit for a while (Gmail allows 15 per account across all apps). Sending gets fifteen
// seconds; a send cut off ends up in Drafts at the next start.
let loggedOut = false
app.on('will-quit', (event) => {
  if (previews) rmSync(previews, { recursive: true, force: true })
  if (server) for (const [name, as, secret] of connections()) forget(app.getPath('userData'), name, as, secret)
  if (loggedOut || !server) return
  event.preventDefault()
  loggedOut = true
  server
    .holding()
    .catch(() => false)
    .then((holding: boolean) => Promise.race([server.close(), new Promise((resolve) => setTimeout(resolve, holding ? 15_000 : 3000))]))
    .catch(() => {})
    .finally(() => app.quit())
})

app.whenReady().then(async () => {
  if (isSecondInstance) return
  if (headless) app.dock?.hide()
  updates = await updating()
  // Without a keyring Electron seals nothing, unless told to use the key every install shares; Settings warns of this (keyring).
  const keyring = !(process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')
  if (!keyring) safeStorage.setUsePlainTextEncryption(true)
  server = await startServerProcess({
    platform: { dataDir: app.getPath('userData'), version: app.getVersion(), packaged: app.isPackaged },
    // DISPATCH_PORT lets a second backend run beside another (scripts/demo does this).
    port: headless ? Number(process.env.DISPATCH_PORT) || 4517 : 0,
    token: process.env.DISPATCH_TOKEN || undefined,
    staticDir: fileURLToPath(new URL('./dist/ui', import.meta.url)),
    openExternal: (url: string) => shell.openExternal(url),
    onBadge: badge,
    // Headless has no window for a notification to bring forward.
    onNewMail: headless ? undefined : notify,
    onRead: headless ? undefined : withdraw,
    onReminder: headless ? undefined : remind,
    onTaskReminder: headless ? undefined : remindTask,
    onTasksDue: headless ? undefined : tasksDue,
    onAlert: headless ? undefined : alert,
    // Making the default mail app and opening at login need the app's own bundle; run from the repository, that would be Electron's.
    // `theme` is the theme set in Dispatch, which the window frame, mail and macOS's menus follow; `keys` are the keys the menu shows.
    // Headless can still make PDFs; printing writes one to DISPATCH_PRINT_TO when a demo sets it (as Save all does for
    // attachments), and DISPATCH_WINDOWS=page opens draft windows inside the filmed page.
    desktop: headless
      ? {
          pdf,
          print: process.env.DISPATCH_PRINT_TO ? printToFolder : undefined,
          chooseFolder: process.env.DISPATCH_PRINT_TO ? folderToSaveIn : undefined,
          windows: process.env.DISPATCH_WINDOWS === 'page' ? windowsInPage : undefined,
        }
      : {
          quickLook: mac ? quickLook : undefined,
          keyring,
          mailApp: app.isPackaged ? mailApp : undefined,
          login: app.isPackaged ? login : undefined,
          theme: (theme) => (nativeTheme.themeSource = theme ?? 'system'),
          updates,
          keys: menu.keys,
          menuBar: tray.enable,
          // The language picked in Settings → General (or the system's), used by the menu and notifications.
          language: (chosen) => (setLanguage(chosen, app.getPreferredSystemLanguages()), menu.set(), tray.menu()),
          print,
          pdf,
          chooseFolder,
          // With `behind`, the page opens in the browser without bringing it forward, so Dispatch keeps keyboard focus.
          open: (url, { behind }) => (behind ? openBehind(url) : shell.openExternal(url)),
          // The default browser's name: Chrome comes forward even when asked not to, which Settings → Feeds mentions.
          browser: () => app.getApplicationInfoForProtocol('https://').then(({ name }) => name, () => null),
          windows: { open: openDraft, close: closeDraft, main: () => visibleMain() || show(), view: (id, link) => openWindow({ id, link, told: true }).focus() },
          microphone,
          reading: mac ? reading : undefined,
          microphoneSettings: (what) => {
            const url = what === 'recognition' && mac ? RECOGNITION_SETTINGS : MICROPHONE_SETTINGS[process.platform]
            if (url) shell.openExternal(url)
          },
        },
    keepLog: true,
    keepCache: true,
  }, (code) => {
    // The window is useless without its server; quitting lets the next start begin cleanly.
    console.error(`Dispatch's server stopped (${code}).`)
    loggedOut = true
    app.quit()
  })
  origin = server.url
  hearOnlyHere()
  showPictures()
  tellConnections()
  if (headless) {
    // Prints the address without its token; whoever starts the backend supplies the token in DISPATCH_TOKEN.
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

// Microphone access for dictation, checked when ⌘D is first pressed. macOS asks once (with the Info.plist's text) and then
// reports the answer; Windows allows or blocks all desktop apps together in its Privacy settings; Linux doesn't ask.
// Returns 'granted', 'denied', 'restricted' or 'not-determined'.
async function microphone() {
  if (process.platform === 'linux') return 'granted'
  const status = systemPreferences.getMediaAccessStatus('microphone')
  if (mac && status === 'not-determined') return (await systemPreferences.askForMediaAccess('microphone')) ? 'granted' : 'denied'
  return status === 'unknown' ? 'granted' : status
}
const MICROPHONE_SETTINGS: Partial<Record<NodeJS.Platform, string>> = {
  darwin: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
  win32: 'ms-settings:privacy-microphone',
}
const RECOGNITION_SETTINGS = 'x-apple.systempreferences:com.apple.preference.security?Privacy_SpeechRecognition'

// Only Dispatch's own page may use the microphone (for dictation, never the camera or screen) and write to the
// clipboard; every other permission request is denied, such as opening another app for a link in mail.
function hearOnlyHere() {
  const ours = (url: string) => URL.canParse(url) && new URL(url).origin === new URL(origin).origin
  const granted = new Set(['media', 'clipboard-sanitized-write'])
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    callback(granted.has(permission) && ours(details.requestingUrl) && (permission !== 'media' || ((details as import('electron').MediaAccessPermissionRequest).mediaTypes ?? []).every((type) => type === 'audio')))
  })
  session.defaultSession.setPermissionCheckHandler((contents, permission, requestingOrigin) => granted.has(permission) && ours(requestingOrigin))
}

// A site can refuse to share its images with other sites (Cross-Origin-Resource-Policy, which claude.ai sends for its
// logo in mail), leaving an empty box where a mail's or feed's picture belongs. Images only load once the user allows
// them, in a frame without scripts, so the policy header is stripped and the picture shows wherever it came from.
function showPictures() {
  const policy = ([name]: [ string, string[] ]) => name.toLowerCase() === 'cross-origin-resource-policy'
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const headers = Object.entries(details.responseHeaders ?? {})
    if (details.resourceType !== 'image' || !headers.some(policy)) return callback({ responseHeaders: details.responseHeaders })
    callback({ responseHeaders: Object.fromEntries(headers.filter((header) => !policy(header))) })
  })
}

// Open at login (Settings → General). macOS and Windows store the setting and also list it in Login Items and Startup
// apps. On Linux it is a .desktop file in the autostart folder, which runs the AppImage when there is one.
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

// Windows makes the user pick the default mail app in its Settings; makeDefault opens Default apps once Dispatch is listed there.
const mailApp = {
  isDefault: () => app.isDefaultProtocolClient('mailto'),
  makeDefault: () => {
    app.setAsDefaultProtocolClient('mailto')
    if (windows) shell.openExternal('ms-settings:defaultapps')
  },
}

// On a Mac the Dock keeps Dispatch running with every window closed, elsewhere the tray does; without a tray it quits.
app.on('window-all-closed', () => {
  if (!mac && !tray.exists()) app.quit()
})
