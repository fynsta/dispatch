import { app, BrowserWindow, Menu, nativeTheme, Notification, session, shell } from 'electron'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startServer } from './server/index.js'
import { language, setLanguage, t } from './server/words.js'

// Without a window the backend serves the UI to a browser, for development.
const headless = process.env.DISPATCH_HEADLESS === '1'

app.setName('Dispatch')
let origin
let server
// A link that launched Dispatch comes before the server is up, and is opened once it is.
let launchedBy = null
// Notifications are kept until they close: one that is collected takes its buttons' handlers with it.
const notifications = new Set()

// Dispatch is offered for mail links by the CFBundleURLTypes that scripts/package.sh writes; it becomes the
// default only when asked to, from ⌘K, since macOS has the user confirm that and it is theirs to choose.
// dispatch: links are its own, for Shortcuts and scripts; the window reads them, and they only ever open something.
app.on('open-url', (event, url) => {
  const type = /^mailto:/i.test(url) ? 'mailto' : /^dispatch:/i.test(url) ? 'link' : null
  if (!type) return
  event.preventDefault()
  if (server) show({ type, url })
  else launchedBy = { type, url }
})

// Drafts in windows of their own, by the ID the server gave each; every other window but a page being printed is a main one.
const drafts = new Map()
const mainWindows = () => BrowserWindow.getAllWindows().filter((w) => ![...drafts.values()].includes(w))
let quitting = false
app.on('before-quit', () => (quitting = true))

/** Brings a window forward, opening one if none is, and hands the UI `event`, which waits for it to have loaded. */
function show(event) {
  const window = mainWindows()[0] ?? openWindow()
  window.show()
  window.focus()
  if (event) server.tell(event)
}

function openWindow() {
  const window = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 720,
    minHeight: 480,
    titleBarStyle: 'hiddenInset',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#12171b' : '#ffffff',
    webPreferences: { sandbox: true, contextIsolation: true },
  })
  keepLinksOut(window)
  offerSpelling(window)
  window.loadURL(origin)
  return window
}

/** Links in mail open in the browser, never inside the app. */
function keepLinksOut(window) {
  window.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event, url) => {
    if (new URL(url).origin === new URL(origin).origin) return
    event.preventDefault()
    shell.openExternal(url)
  })
}

/**
 * A right-click on a misspelled word, underlined where Settings → Writing has spelling on, offers macOS's suggestions for
 * it and to learn it; anywhere else, the right-click is the page's.
 */
function offerSpelling(window) {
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
function openDraft(id) {
  const before = [...drafts.values()].at(-1) ?? BrowserWindow.getFocusedWindow()
  const [x, y] = before ? before.getPosition().map((n) => n + 28) : []
  const window = new BrowserWindow({
    width: 680,
    height: 640,
    minWidth: 440,
    minHeight: 360,
    ...(before && { x, y }),
    title: t('New message'),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#12171b' : '#ffffff',
    webPreferences: { sandbox: true, contextIsolation: true },
  })
  keepLinksOut(window)
  offerSpelling(window)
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

function closeDraft(id) {
  const window = drafts.get(id)
  drafts.delete(id)
  if (window && !window.isDestroyed()) window.destroy()
}

/**
 * A notification per new message while Dispatch is in the background; one for all of them when many come at once.
 * A message's has Done, and Reply, which writes the reply into a reply in the window and sends it as the composer
 * does, after the delay in which Z takes it back. Without `sound` it comes quietly, as Settings → Notifications may say.
 */
function notify(account, messages, { sound = true } = {}) {
  if (BrowserWindow.getFocusedWindow() || !Notification.isSupported()) return
  const shown =
    messages.length > 3
      ? [{ title: t('{n} new messages', { n: messages.length }), body: account.email }]
      : messages.map((m) => ({ title: m.from.name || m.from.address || account.email, body: m.subject || t('(no subject)'), message: m }))
  for (const { title, body, message } of shown) {
    const notification = new Notification({
      title,
      body,
      silent: !sound,
      ...(message && { actions: [{ type: 'button', text: t('Done') }], hasReply: true, replyPlaceholder: t('Reply') }),
    })
    const item = message && { accountId: message.accountId, folder: message.folder, uid: message.uid, messageId: message.messageId }
    // Clicking brings Dispatch forward and opens the message.
    notification.on('click', () => show(message && { type: 'open', id: message.id }))
    notification.on('action', ({ actionIndex }) => actionIndex === 0 && markDone(account, item, body))
    notification.on('reply', ({ reply }) => reply.trim() && show({ type: 'reply', item, text: reply }))
    notification.on('close', () => notifications.delete(notification))
    notifications.add(notification)
    notification.show()
  }
}

/**
 * A reminder of an event about to start, even with the window in front, as a meeting is worth looking up for. One held
 * online has Join, which opens its link; clicking it shows the event in the calendar.
 */
function remind(occurrence, { sound = true } = {}) {
  if (!Notification.isSupported()) return
  const at = new Date(occurrence.start)
  const minutes = Math.round((at.getTime() - Date.now()) / 60_000)
  const time = at.toLocaleTimeString(language() === 'de' ? 'de' : undefined, { hour: 'numeric', minute: '2-digit' })
  const when = occurrence.allDay
    ? t('Today')
    : minutes <= 0
      ? t('Now, {time}', { time })
      : minutes === 1
        ? t('In 1 minute, {time}', { time })
        : t('In {n} minutes, {time}', { n: minutes, time })
  const notification = new Notification({
    title: occurrence.summary || t('Untitled event'),
    body: [when, occurrence.location].filter(Boolean).join(' · '),
    silent: !sound,
    ...(occurrence.meeting && { actions: [{ type: 'button', text: t('Join') }] }),
  })
  notification.on('click', () => show({ type: 'event', id: occurrence.id, start: occurrence.start }))
  notification.on('action', ({ actionIndex }) => actionIndex === 0 && occurrence.meeting && shell.openExternal(occurrence.meeting))
  notification.on('close', () => notifications.delete(notification))
  notifications.add(notification)
  notification.show()
}

/** Done from a notification: straight to the account's Done, without the window, which then shows the inbox without it. */
async function markDone(account, item, subject) {
  try {
    await server.move([item], 'archive')
    server.broadcast({ type: 'mail', accountId: account.id })
  } catch (e) {
    alert(t('“{subject}” could not be marked done: {error}', { subject, error: e.message }))
  }
}

/** News that cannot wait for the window, such as mail that was not sent; in the window the UI shows it itself. */
function alert(text) {
  if (BrowserWindow.getFocusedWindow() || !Notification.isSupported()) return
  const notification = new Notification({ title: 'Dispatch', body: text })
  notification.on('click', () => show())
  notification.on('close', () => notifications.delete(notification))
  notifications.add(notification)
  notification.show()
}

// The keys given other shortcuts in Settings → Shortcuts, by shortcut, as the UI keeps them; see ui/src/keys.ts.
let keys = {}

/** A key as the UI writes it, "⇧M" or "⌥⌘U", as the menu bar does, "Shift+M" or "Alt+Cmd+U"; a sequence such as "G I" has none. */
function acceleratorOf(key) {
  if (!key || key.includes(' ')) return undefined
  const words = { '⌃': 'Ctrl', '⌥': 'Alt', '⇧': 'Shift', '⌘': 'Cmd' }
  const named = { '↵': 'Enter', '⌫': 'Backspace', '⌦': 'Delete', '←': 'Left', '→': 'Right', '↑': 'Up', '↓': 'Down', '+': 'Plus' }
  const mods = /^[⌃⌥⇧⌘]*/.exec(key)[0]
  const rest = key.slice(mods.length)
  return [...[...mods].map((m) => words[m]), named[rest] ?? rest].join('+')
}

/**
 * The menu bar: the standard App, Edit and Window menus, and Dispatch's own commands, which the window runs as its
 * palette would. The window sees every key first and handles its own, so a shortcut that reaches the menu is one it
 * left alone, such as C typed into the composer: only a click on the item runs the command. The menu's own keys, such
 * as ⌘R for Refresh, are ones the window never handles, and run it either way, as long as they have ⌘ or ⌃. Each item
 * shows the key of its shortcut, `accelerator` unless Settings → Shortcuts gave it others.
 */
function setMenu() {
  const command = (label, id, accelerator, own = false) => {
    const key = id in keys ? acceleratorOf(keys[id].find((k) => !k.includes(' '))) : accelerator
    const commanded = /Cmd|Ctrl/.test(key ?? '')
    return { label, accelerator: key, click: (item, window, event) => (event?.triggeredByAccelerator && !(own && commanded)) || show({ type: 'command', id }) }
  }
  const separator = { type: 'separator' }
  // Electron names the standard items in English whatever the language, so in another they are named here.
  const english = language() === 'en'
  const standard = (role, label, submenu) => (english ? { role } : { role, label: t(label, { name: app.name }), ...(submenu && { submenu }) })
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        role: 'appMenu',
        submenu: [
          standard('about', 'About {name}'),
          separator,
          command(t('Settings…'), 'settings', 'CmdOrCtrl+,'),
          command(t('Appearance…'), 'appearance'),
          command(t('Signatures, Snippets and Templates…'), 'writing'),
          command(t('Send-as Addresses…'), 'identities'),
          separator,
          standard('services', 'Services'),
          separator,
          standard('hide', 'Hide {name}'),
          standard('hideOthers', 'Hide Others'),
          standard('unhide', 'Show All'),
          separator,
          standard('quit', 'Quit {name}'),
        ],
      },
      {
        label: t('File'),
        submenu: [
          command(t('Compose'), 'compose', 'C'),
          command(t('Search'), 'search', '/'),
          command(t('Save Search…'), 'save-search', 'CmdOrCtrl+S'),
          separator,
          command(t('Save as PDF…'), 'save-pdf'),
          command(t('Save as .eml…'), 'save-eml'),
          command(t('Save Conversation as mbox…'), 'save-mbox'),
          command(t('Print…'), 'print', 'CmdOrCtrl+P'),
          separator,
          command(t('Import Mail into This Folder…'), 'import-mail'),
          command(t('Export This Folder as mbox…'), 'export-folder'),
          separator,
          command(t('Add Account…'), 'add-account'),
          separator,
          standard('close', 'Close Window'),
        ],
      },
      standard('editMenu', 'Edit', [
        standard('undo', 'Undo'),
        standard('redo', 'Redo'),
        separator,
        standard('cut', 'Cut'),
        standard('copy', 'Copy'),
        standard('paste', 'Paste'),
        standard('pasteAndMatchStyle', 'Paste and Match Style'),
        standard('delete', 'Delete'),
        standard('selectAll', 'Select All'),
        separator,
        { label: t('Speech'), submenu: [standard('startSpeaking', 'Start Speaking'), standard('stopSpeaking', 'Stop Speaking')] },
      ]),
      {
        label: t('View'),
        submenu: [
          command(t('Command Palette'), 'palette', 'CmdOrCtrl+K'),
          command(t('Show or Hide Sidebar'), 'sidebar', 'Ctrl+Cmd+S'),
          command(t('Show or Hide Person Panel'), 'person-panel', 'I'),
          separator,
          command(t('Refresh'), 'refresh', 'Cmd+R', true),
          separator,
          standard('togglefullscreen', 'Toggle Full Screen'),
        ],
      },
      {
        label: t('Message'),
        submenu: [
          command(t('Move to Folder…'), 'move', 'V'),
          command(t('Snooze…'), 'snooze', 'H'),
          command(t('Mute or Unmute'), 'mute', 'Shift+M'),
          separator,
          command(t('Unsubscribe'), 'unsubscribe', 'Cmd+U'),
          command(t('Mark as Spam'), 'spam', '!'),
          separator,
          command(t('Show Original'), 'source', 'Alt+Cmd+U'),
        ],
      },
      standard('windowMenu', 'Window', [standard('minimize', 'Minimize'), standard('zoom', 'Zoom'), separator, standard('front', 'Bring All to Front')]),
      { ...standard('help', 'Help'), submenu: [command(t('Keyboard Shortcuts'), 'shortcuts', '?')] },
    ]),
  )
}

// Quick Look reads files, so an attachment is written to a folder of Dispatch's own, emptied when it quits.
let previews
function quickLook(filename, content) {
  previews ??= mkdtempSync(join(tmpdir(), 'dispatch-quicklook-'))
  // A folder per file keeps its name, which Quick Look shows and reads its kind from.
  const folder = mkdtempSync(join(previews, 'file-'))
  const path = join(folder, basename(filename).replace(/^\.+/, '') || 'attachment')
  writeFileSync(path, content)
  ;(BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0])?.previewFile(path, basename(path))
}
// A page to print, as the UI makes it (print.ts), renders in a window that never shows, in a session of its own: without
// scripts, its document served by its own scheme, and loading from the web only the addresses it allows, those of mail
// whose images are shown. Nothing it does can navigate it elsewhere.
const PRINT_SCHEME = 'dispatch-print'
const printPages = new Map()
const normal = (url) => URL.canParse(url) && new URL(url).href
let printing
function printSession() {
  if (printing) return printing
  printing = session.fromPartition('dispatch-print')
  printing.protocol.handle(PRINT_SCHEME, (request) => {
    const html = printPages.get(new URL(request.url).hostname)?.html ?? ''
    // As the page itself says, but it cannot be talked out of: no scripts, frames or plugins.
    const policy = "default-src 'none'; img-src data: blob: http: https:; style-src 'unsafe-inline' http: https:; font-src data: http: https:"
    return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': policy } })
  })
  printing.webRequest.onBeforeRequest((details, callback) => {
    const page = [...printPages.values()].find((p) => p.contents === details.webContentsId)
    const ok = new RegExp(`^(${PRINT_SCHEME}|data|blob):`).test(details.url) || Boolean(page?.allowed.has(normal(details.url)))
    callback({ cancel: !ok })
  })
  printing.setPermissionRequestHandler((contents, permission, callback) => callback(false))
  return printing
}

let printJobs = 0
/** Renders `html` out of sight and hands its window to `use`, closing it after. */
async function renderPage(html, allowed, use) {
  const id = `page${++printJobs}`
  const window = new BrowserWindow({
    show: false,
    width: 800,
    height: 1000,
    webPreferences: { session: printSession(), javascript: false, sandbox: true, contextIsolation: true, webgl: false },
  })
  printPages.set(id, { html, contents: window.webContents.id, allowed: new Set(allowed.map(normal).filter(Boolean)) })
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  try {
    // Loading ends once its images have, or failed to.
    await window.loadURL(`${PRINT_SCHEME}://${id}/`)
    return await use(window)
  } finally {
    printPages.delete(id)
    window.destroy()
  }
}

// Letter where it is the paper, A4 elsewhere; the print dialog can choose another.
const paper = () => (['US', 'CA', 'MX', 'PH', 'CL', 'CO', 'VE'].includes(app.getLocaleCountryCode()) ? 'Letter' : 'A4')
const pdf = (html, allowed) => renderPage(html, allowed, (window) => window.webContents.printToPDF({ pageSize: paper(), printBackground: true }))

/** Shows the print dialog for the page; the window goes once it is done with. */
function print(html, allowed) {
  return renderPage(html, allowed, (window) => new Promise((resolve) => window.webContents.print({ printBackground: true }, resolve)))
}

/** For demos, where no dialog may show: printing writes what it would print to DISPATCH_PRINT_TO, as a PDF. */
async function printToFolder(html, allowed, title) {
  const folder = process.env.DISPATCH_PRINT_TO
  mkdirSync(folder, { recursive: true })
  const name = (n) => join(folder, `Printed ${basename(title).replace(/[/:]/g, ' ')}${n > 1 ? ` ${n}` : ''}.pdf`)
  let n = 1
  while (existsSync(name(n))) n++
  writeFileSync(name(n), await pdf(html, allowed))
}

/** For demos, where no window may show: a draft's window opens and closes in the page filmed, which the server tells. */
const windowsInPage = {
  open: (id) => server.broadcast({ type: 'demo-window', id, open: true }),
  close: (id) => server.broadcast({ type: 'demo-window', id, open: false }),
}

app.on('will-quit', () => previews && rmSync(previews, { recursive: true, force: true }))

app.whenReady().then(async () => {
  if (headless) app.dock?.hide()
  server = await startServer({
    // DISPATCH_PORT lets a second backend run beside another, as scripts/demo does.
    port: headless ? Number(process.env.DISPATCH_PORT) || 4517 : 0,
    token: process.env.DISPATCH_TOKEN,
    staticDir: fileURLToPath(new URL('./dist/ui', import.meta.url)),
    openExternal: (url) => shell.openExternal(url),
    onBadge: (text) => app.dock?.setBadge(text),
    // Without a window there is nothing for a notification to bring forward.
    onNewMail: headless ? undefined : notify,
    onReminder: headless ? undefined : remind,
    onAlert: headless ? undefined : alert,
    // Making the default mail app and opening at login need the app's own bundle: run from the repository it would be Electron's.
    // The theme set in Dispatch, which the window's frame, its mail and macOS's own menus follow, and the keys the menu shows.
    // Without a window, a PDF can still be made, and printing writes one to DISPATCH_PRINT_TO where a demo says so; a
    // draft's window opens in the page filmed where DISPATCH_WINDOWS says so.
    desktop: headless
      ? { pdf, print: process.env.DISPATCH_PRINT_TO ? printToFolder : undefined, windows: process.env.DISPATCH_WINDOWS === 'page' ? windowsInPage : undefined }
      : {
          quickLook,
          mailApp: app.isPackaged ? mailApp : undefined,
          login: app.isPackaged ? login : undefined,
          theme: (theme) => (nativeTheme.themeSource = theme ?? 'system'),
          keys: (changed) => ((keys = changed ?? {}), setMenu()),
          // The language Settings → General picks, or the system's, which the menu and notifications speak.
          language: (chosen) => (setLanguage(chosen, app.getPreferredSystemLanguages()), setMenu()),
          print,
          pdf,
          // Behind, the page opens in the browser without bringing it forward, and Dispatch keeps the keyboard.
          open: (url, { behind }) => shell.openExternal(url, { activate: !behind }),
          windows: { open: openDraft, close: closeDraft, main: () => mainWindows().length || openWindow() },
        },
    keepLog: true,
    keepCache: true,
  })
  origin = server.url
  if (headless) {
    console.log(`Dispatch backend ready: ${server.url}`)
    return
  }
  setMenu()
  show(launchedBy)
  launchedBy = null
  app.on('activate', () => mainWindows().length || openWindow())
})

// Opening at login, as Settings → General asks; macOS keeps it, and lists it in its Login Items too.
const login = {
  on: () => app.getLoginItemSettings().openAtLogin,
  set: (on) => app.setLoginItemSettings({ openAtLogin: on }),
}

const mailApp = {
  isDefault: () => app.isDefaultProtocolClient('mailto'),
  makeDefault: () => app.setAsDefaultProtocolClient('mailto'),
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
