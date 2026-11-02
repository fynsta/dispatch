import { app, BrowserWindow, dialog, Menu, nativeImage, nativeTheme, safeStorage, session, shell, systemPreferences, Tray } from 'electron'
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
import { notifier } from './desktop/notify.ts'
import { pdf, print, printToFolder } from './desktop/print.ts'

// Without a window the backend serves the UI to a browser, for development.
const headless = process.env.DISPATCH_HEADLESS === '1'
// On Windows and Linux Dispatch has the system's frame and menu bar, an icon in the tray that keeps it running with
// every window closed, and gets links as an argument; on a Mac, the Dock does that and links come as events.
const mac = process.platform === 'darwin'
const windows = process.platform === 'win32'
const icon = (name: string) => fileURLToPath(new URL(`./assets/${name}`, import.meta.url))

// `Dispatch --cli …` is the `dispatch` command, where there is no Node to run it (desktop/cli.ts): it runs, and the app
// goes, before anything of the app starts. Its module never finishes, so nothing below runs.
const cli = process.argv.indexOf('--cli')
if (cli >= 0) {
  app.dock?.hide()
  const { inTerminal } = await import('./server/cli.ts')
  app.exit(await inTerminal(process.argv.slice(cli + 1)))
  await new Promise(() => {})
}

app.setName('Dispatch')
// Windows shows notifications only from an app with an ID, the one its installer gives the shortcut.
if (windows) app.setAppUserModelId('com.fynsta.dispatch')
const store = !mac && !windows && passwordStore()
if (store) app.commandLine.appendSwitch('password-store', store)
export type Abilities = import('./server/api/desktop.js').Abilities
let origin: string
let server: import('./server/events.js').Senders & Record<string, any>
// A link that launched Dispatch comes before the server is up, and is opened once it is.
let launchedBy: import('./server/events.js').ServerEvent | null = null
const { notify, withdraw, remind, remindTask, tasksDue, alert } = notifier({ show, server: () => server, open: openFromMail })
const menu = menuBar({ show, openWindow, zoomBy, updates: () => updates, installCommand })

// Dispatch is offered for mail links by the CFBundleURLTypes that scripts/package.sh writes, and on Windows and Linux
// by what its installer registers (package.json's `build`); it becomes the default only when asked to, from ⌘K, since
// the system has the user confirm that and it is theirs to choose. dispatch: links are its own, for Shortcuts and
// scripts; the window reads them, and they only ever open something. Whether `url` was one of them.
function openLink(url: string) {
  const type = /^mailto:/i.test(url) ? 'mailto' : /^dispatch:/i.test(url) ? 'link' : null
  if (!type) return false
  if (server) show({ type, url })
  else launchedBy = { type, url }
  return true
}
app.on('open-url', (event, url) => openLink(url) && event.preventDefault())

// Handoff and Spotlight hand Dispatch an activity to carry on with: a conversation another Mac's Dispatch was reading
// (HANDOFF, by its Message-ID and account), or a message found in Spotlight, whose item is the dispatch: link that opens
// it (server/spotlight.ts). Both open as that link would. assets/Info.plist lists the two in NSUserActivityTypes.
const HANDOFF = 'com.fynsta.dispatch.conversation'
const SPOTLIGHT = 'com.apple.corespotlightitem'
/** `info` is as the system hands it. */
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
 * Offers the conversation read in the window in front to the user's other devices, `{ messageId, account, webpage }`:
 * another Mac's Dispatch opens it, and a device without Dispatch the webmail's page, where server/handoff.ts found one.
 * With nothing read, nothing is offered.
 */
function reading(what: Parameters<NonNullable<Abilities['reading']>>[0]) {
  if (!what) return app.invalidateCurrentActivity()
  app.setUserActivity(HANDOFF, { messageId: what.messageId, account: what.account }, what.webpage ?? undefined)
}

// Windows and Linux start Dispatch again for a link, with the link among its arguments: the second hands them to the
// first and quits. A headless backend runs beside others, for demos.
const linkIn = (argv: string[]) => argv.find((arg) => /^(mailto|dispatch):/i.test(arg))
const second = !mac && !headless && !app.requestSingleInstanceLock()
if (second) app.quit()
else if (!mac && !headless) {
  app.on('second-instance', (event, argv) => openLink(linkIn(argv) ?? '') || (server && show()))
  openLink(linkIn(process.argv) ?? '')
}

// Drafts in windows of their own, by the ID the server gave each; the main windows, by the ID each listens to the
// server's events with, in the order they opened; and the main window last in front.
const drafts: Map<string, BrowserWindow> = new Map()
const mains: Map<BrowserWindow, string> = new Map()
const mainWindows = () => BrowserWindow.getAllWindows().filter((w) => mains.has(w))
let foremost: BrowserWindow | null = null
// Those opened at one thing, which they show alone.
const focused = new WeakSet()
let quitting = false
app.on('before-quit', () => (quitting = true))

/**
 * Brings the main window last in front forward, opening one if none is, and hands its UI `event`, which waits for it to
 * have loaded. A command from the menu goes to whichever window that is; anything else, such as a link or a notification
 * clicked, to a whole one, not one showing a conversation or the calendar alone.
 */
function show(event?: import('./server/events.js').ServerEvent | null) {
  const whole = mainWindows().filter((w) => !focused.has(w))
  const among = event?.type === 'command' ? mainWindows() : whole
  const window = (foremost && among.includes(foremost) ? foremost : among[0]) ?? openWindow()
  window.show()
  window.focus()
  if (event) server.tell(event, mains.get(window))
}

// How large the windows draw, ⌘+ and ⌘− in View, as Chromium's zoom level, by half a level: each ⌘+ about a tenth larger. Kept
// in a file of its own, as Chromium keeps it by the server's address, whose port changes with each launch.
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

/**
 * Draws every main window and draft `by` steps larger, or smaller where negative; with none, as large as it was made.
 */
function zoomBy(by: number) {
  zoom = by ? Math.min(Math.max(zoomed() + by / 2, -3), 5) : 0
  for (const window of [...mainWindows(), ...drafts.values()]) window.webContents.setZoomLevel(zoom)
  try {
    writeFileSync(zoomFile(), JSON.stringify({ level: zoom }))
  } catch {
    // Not kept, it lasts until Dispatch quits.
  }
}

/**
 * A window's page draws as large as the others, each time it loads.
 */
function sized(window: BrowserWindow) {
  window.webContents.on('did-finish-load', () => window.webContents.setZoomLevel(zoomed()))
}

/**
 * A main window, known to the server by `id`. Beside another, it opens a little lower and to the right of the one in
 * front, and as large. With `link`, a dispatch: link, it goes there once it has loaded and shows that alone, without the
 * sidebar, as large as suits it: a conversation as a page to read, the calendar, Tasks and People wider. `told` when the
 * server has the link for it already.
 */
function openWindow({ id = randomUUID(), link, told = false }: { id?: string; link?: string; told?: boolean } = {}) {
  const before = foremost && mainWindows().includes(foremost) ? foremost : mainWindows().at(-1)
  const [x, y] = before ? before.getPosition().map((n) => n + 28) : []
  const [width, height] = link ? (/^dispatch:\/*message/i.test(link) ? [860, 780] : [1060, 780]) : before ? before.getSize() : [1200, 800]
  const window = new BrowserWindow({
    width,
    height,
    ...(before && { x, y }),
    minWidth: link ? 480 : 720,
    minHeight: link ? 360 : 480,
    // Off the Mac, the system's frame, whose menu bar Alt shows.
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
  // Windows logs off or shuts down without before-quit, and a window kept would hold that up.
  window.on('query-session-end', () => (quitting = true))
  window.on('closed', () => mains.delete(window))
  window.loadURL(`${origin}&main=${encodeURIComponent(id)}${link ? '&focus=1' : ''}`)
  if (link && !told) server.tell({ type: 'link', url: link }, id)
  if (windows && badged) window.setOverlayIcon(dot(), badgeWords(badged))
  return window
}

/**
 * Closing the last whole main window hides it where Dispatch keeps running without one (the Dock, the tray), so it comes
 * back at once and as it was, rather than loading afresh. Out of full screen first, which would otherwise leave its space
 * behind.
 */
function keepHidden(window: BrowserWindow, event: Electron.Event) {
  if (quitting || (!mac && !tray) || focused.has(window) || mainWindows().some((w) => w !== window && !focused.has(w))) return
  event.preventDefault()
  if (!window.isFullScreen()) return window.hide()
  window.once('leave-full-screen', () => window.hide())
  window.setFullScreen(false)
}
const visibleMain = () => mainWindows().some((w) => w.isVisible())

/**
 * Links in mail open in the browser, never inside the app, and only web links do: a mailto: link starts a message in
 * Dispatch, and anything else (file:, smb:, vnc:, the settings of the system, a scheme another app registered) is
 * ignored, as one click on it in a message would open that app or file.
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
 * A right-click on a misspelled word, underlined where Settings → Writing has spelling on, offers macOS's suggestions for
 * it and to learn it; anywhere else, the right-click is the page's.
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
 * A draft in a window of its own, beside the main window and the other drafts, each a little lower and to the right of
 * the one before. Its title is the draft's subject. Closing it asks the draft to close as Esc does, which saves it to
 * Drafts first; a window that does not answer goes anyway.
 */
function openDraft(id: string) {
  const before = [...drafts.values()].at(-1) ?? BrowserWindow.getFocusedWindow()
  const [x, y] = before ? before.getPosition().map((n) => n + 28) : []
  const window = new BrowserWindow({
    width: 680,
    height: 640,
    minWidth: 440,
    minHeight: 360,
    ...(before && { x, y }),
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
 * Off the Mac, Dispatch's icon in the tray: a click brings the window forward, and its menu writes or quits. With it,
 * Dispatch keeps running with every window closed, for mail's notifications and events' reminders, as on a Mac.
 */
let tray: Tray | null = null
function keepInTray() {
  try {
    tray = new Tray(nativeImage.createFromPath(icon('Dispatch.png')).resize({ width: windows ? 16 : 22 }))
  } catch {
    // A Linux desktop without a tray: closing the last window quits.
    return
  }
  tray.setToolTip('Dispatch')
  setTrayMenu()
  tray.on('click', () => show())
}

/** The tray's menu, in the language Dispatch shows; set again as the menu bar is. */
function setTrayMenu() {
  tray?.setContextMenu(
    Menu.buildFromTemplate([
      { label: t('Open Dispatch'), click: () => show() },
      { label: t('Compose'), click: () => show({ type: 'command', id: 'compose' }) },
      { type: 'separator' },
      { label: t('Quit Dispatch'), role: 'quit' },
    ]),
  )
}

/**
 * What the server says of unread mail, "3", "•" or "": on the Dock icon; on Windows a dot on the taskbar's, on Linux the
 * count on the launcher's where it has one, and in the tray's tooltip on both.
 */
let badged = ''
const badgeWords = (text: string) => (text === '•' ? t('Unread mail') : t('{n} unread', { n: text }))
function badge(text: string) {
  badged = text
  if (mac) return app.dock?.setBadge(text)
  tray?.setToolTip(text ? `Dispatch: ${badgeWords(text)}` : 'Dispatch')
  if (windows) for (const window of mainWindows()) window.setOverlayIcon(text ? dot() : null, text ? badgeWords(text) : '')
  else app.setBadgeCount(Number(text) || 0)
}

/** A red dot for the taskbar's icon, 16 pixels across, its edge smoothed. */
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

// Quick Look reads files, so an attachment is written to a folder of Dispatch's own, emptied when it quits.
let previews: string | undefined
function quickLook(filename: string, content: Buffer) {
  previews ??= mkdtempSync(join(tmpdir(), 'dispatch-quicklook-'))
  // A folder per file keeps its name, which Quick Look shows and reads its kind from.
  const folder = mkdtempSync(join(previews, 'file-'))
  const path = join(folder, safeName(basename(filename)))
  writeFileSync(path, content)
  ;(BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0])?.previewFile(path, basename(path))
}

/**
 * Opens a page in the browser behind Dispatch: macOS is asked not to bring the browser forward.
 */
function openBehind(url: string) {
  shell.openExternal(url, { activate: false })
}

/**
 * Asks where Save all saves a message's attachments, as Apple Mail's Save All… does: a folder, Downloads to begin with,
 * where a new one can be made. Resolves to its path, or to nothing if the user cancels.
 */
async function chooseFolder() {
  const options: import('electron').OpenDialogOptions = {
    title: t('Save All Attachments'),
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

/**
 * For demos, where no window may show: a draft's window opens and closes in the page filmed, which the server tells.
 */
const windowsInPage: NonNullable<Abilities['windows']> = {
  open: (id) => server.broadcast({ type: 'demo-window', id, open: true }),
  close: (id) => server.broadcast({ type: 'demo-window', id, open: false }),
  view: (id, link) => server.broadcast({ type: 'demo-window', id, open: true, main: true, link }),
}

// Dispatch updates itself on Windows and as an AppImage on Linux (server/updates.ts); not yet on a Mac, which wants a
// Developer ID signature, nor as a .deb, which the package manager owns. Its changes reach the windows as 'update' events.
// electron-updater is loaded only where it is used: it reads the app's own files as it loads.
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

// What runs beside the app finds the server by a file in the data folder (desktop/connections.ts): Dispatch's actions in
// Shortcuts (native/shortcuts/) and Raycast by shortcuts.json, with the key that only reads under /api/shortcuts/, and
// the `dispatch` command (server/cli.ts) by cli.json, with the window's token. A headless backend, beside the app and
// sharing its data folder, writes neither unless DISPATCH_SHORTCUTS or DISPATCH_CLI says, as tests do.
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
 * Puts the `dispatch` command on the PATH, from Help, and says where it went. It runs server/cli.ts, which an asar
 * keeps unpacked beside it, and on a Mac or Linux without Node this app's own executable. An AppImage is mounted
 * afresh each time it starts, so only the AppImage itself is there to run again.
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

// Quick Look's files go; what was sent in Undo's seconds goes now, rather than when Dispatch opens again; and it logs out
// of the mail servers before it goes, for at most three seconds, as they count a connection only cut off against the
// account a while longer (Gmail allows 15, for every app). Sending has fifteen: one cut off is in Drafts at the next start.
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
  if (second) return
  if (headless) app.dock?.hide()
  updates = await updating()
  // Without a keyring, Electron seals nothing unless told to use the key every copy shares, which Settings warns of (keyring).
  const keyring = !(process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')
  if (!keyring) safeStorage.setUsePlainTextEncryption(true)
  server = await startServerProcess({
    platform: { dataDir: app.getPath('userData'), version: app.getVersion(), packaged: app.isPackaged },
    // DISPATCH_PORT lets a second backend run beside another, as scripts/demo does.
    port: headless ? Number(process.env.DISPATCH_PORT) || 4517 : 0,
    token: process.env.DISPATCH_TOKEN || undefined,
    staticDir: fileURLToPath(new URL('./dist/ui', import.meta.url)),
    openExternal: (url: string) => shell.openExternal(url),
    onBadge: badge,
    // Without a window there is nothing for a notification to bring forward.
    onNewMail: headless ? undefined : notify,
    onRead: headless ? undefined : withdraw,
    onReminder: headless ? undefined : remind,
    onTaskReminder: headless ? undefined : remindTask,
    onTasksDue: headless ? undefined : tasksDue,
    onAlert: headless ? undefined : alert,
    // Making the default mail app and opening at login need the app's own bundle: run from the repository it would be Electron's.
    // The theme set in Dispatch, which the window's frame, its mail and macOS's own menus follow, and the keys the menu shows.
    // Without a window, a PDF can still be made, and printing writes one to DISPATCH_PRINT_TO where a demo says so, as Save
    // all saves attachments there; a draft's window opens in the page filmed where DISPATCH_WINDOWS says so.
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
          // The language Settings → General picks, or the system's, which the menu and notifications speak.
          language: (chosen) => (setLanguage(chosen, app.getPreferredSystemLanguages()), menu.set(), setTrayMenu()),
          print,
          pdf,
          chooseFolder,
          // Behind, the page opens in the browser without bringing it forward, and Dispatch keeps the keyboard.
          open: (url, { behind }) => (behind ? openBehind(url) : shell.openExternal(url)),
          // The default browser's name: Chrome comes forward despite being asked not to, which Settings → Feeds says.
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
    // Without its server the window can do nothing; quitting lets the next start begin afresh.
    console.error(`Dispatch's server stopped (${code}).`)
    loggedOut = true
    app.quit()
  })
  origin = server.url
  hearOnlyHere()
  showPictures()
  tellConnections()
  if (headless) {
    // The address without its token, which nothing prints: whoever starts it gives one in DISPATCH_TOKEN to open it with.
    console.log(`Dispatch backend ready: ${new URL(server.url).origin}/`)
    return
  }
  menu.set()
  updates?.start()
  if (!mac) keepInTray()
  show(launchedBy)
  launchedBy = null
  app.on('activate', () => visibleMain() || show())
})

// Dictation's microphone, the first time ⌘D is pressed: macOS asks once, with the Info.plist's words, and then says what
// the user answered; Windows lets desktop apps have it or not, all of them, in its Privacy settings; Linux doesn't ask.
// 'granted', 'denied', 'restricted' or 'not-determined'.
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

// Dispatch's own page may have the microphone, for dictation, without the camera or the screen, and write to the
// clipboard; no page anything else, such as opening another app for a link in mail.
function hearOnlyHere() {
  const ours = (url: string) => URL.canParse(url) && new URL(url).origin === new URL(origin).origin
  const granted = new Set(['media', 'clipboard-sanitized-write'])
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    callback(granted.has(permission) && ours(details.requestingUrl) && (permission !== 'media' || ((details as import('electron').MediaAccessPermissionRequest).mediaTypes ?? []).every((type) => type === 'audio')))
  })
  session.defaultSession.setPermissionCheckHandler((contents, permission, requestingOrigin) => granted.has(permission) && ours(requestingOrigin))
}

// A site may keep its pictures from other sites (Cross-Origin-Resource-Policy, as claude.ai sends on its mail's logo),
// which leaves a box where a mail's or a feed's picture belongs. A picture loads only once images are on, in a frame
// without scripts, so the window shows it wherever it came from, as Gmail's proxy does.
function showPictures() {
  const policy = ([name]: [ string, string[] ]) => name.toLowerCase() === 'cross-origin-resource-policy'
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const headers = Object.entries(details.responseHeaders ?? {})
    if (details.resourceType !== 'image' || !headers.some(policy)) return callback({ responseHeaders: details.responseHeaders })
    callback({ responseHeaders: Object.fromEntries(headers.filter((header) => !policy(header))) })
  })
}

// Opening at login, as Settings → General asks; macOS and Windows keep it, and list it in their Login Items and Startup
// apps too. On Linux it is a file in the desktop's autostart folder, which runs the AppImage where it is one.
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

// Windows has the user pick the mail app in its Settings, which open at Default apps once Dispatch is listed there.
const mailApp = {
  isDefault: () => app.isDefaultProtocolClient('mailto'),
  makeDefault: () => {
    app.setAsDefaultProtocolClient('mailto')
    if (windows) shell.openExternal('ms-settings:defaultapps')
  },
}

// On a Mac the Dock keeps Dispatch running with every window closed, elsewhere the tray does; without one, it quits.
app.on('window-all-closed', () => {
  if (!mac && !tray) app.quit()
})
