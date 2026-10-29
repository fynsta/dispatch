import { app, BrowserWindow, dialog, Menu, nativeImage, nativeTheme, Notification, safeStorage, session, shell, systemPreferences, Tray } from 'electron'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { settings } from './server/accounts/accounts.js'
import { isPicture } from './server/feeds/feeds.js'
import { startServer } from './server/index.js'
import { safeName } from './server/mail/save-files.js'
import { createUpdates } from './server/updates.js'
import { language, setLanguage, t } from './server/words.js'

// Without a window the backend serves the UI to a browser, for development.
const headless = process.env.DISPATCH_HEADLESS === '1'
// On Windows and Linux Dispatch has the system's frame and menu bar, an icon in the tray that keeps it running with
// every window closed, and gets links as an argument; on a Mac, the Dock does that and links come as events.
const mac = process.platform === 'darwin'
const windows = process.platform === 'win32'
const icon = (name) => fileURLToPath(new URL(`./assets/${name}`, import.meta.url))

app.setName('Dispatch')
// Windows shows notifications only from an app with an ID, the one its installer gives the shortcut.
if (windows) app.setAppUserModelId('com.fynsta.dispatch')
let origin
/** @type {import('./server/events.js').Senders & Record<string, any>} */
let server
// A link that launched Dispatch comes before the server is up, and is opened once it is.
let launchedBy = null
// Notifications are kept until they close: one that is collected takes its buttons' handlers with it.
const notifications = new Set()

// Dispatch is offered for mail links by the CFBundleURLTypes that scripts/package.sh writes, and on Windows and Linux
// by what its installer registers (package.json's `build`); it becomes the default only when asked to, from ⌘K, since
// the system has the user confirm that and it is theirs to choose. dispatch: links are its own, for Shortcuts and
// scripts; the window reads them, and they only ever open something. Whether `url` was one of them.
function openLink(url) {
  const type = /^mailto:/i.test(url) ? 'mailto' : /^dispatch:/i.test(url) ? 'link' : null
  if (!type) return false
  if (server) show({ type, url })
  else launchedBy = { type, url }
  return true
}
app.on('open-url', (event, url) => openLink(url) && event.preventDefault())

// Handoff and Spotlight hand Dispatch an activity to carry on with: a conversation another Mac's Dispatch was reading
// (HANDOFF, by its Message-ID and account), or a message found in Spotlight, whose item is the dispatch: link that opens
// it (server/spotlight.js). Both open as that link would. assets/Info.plist lists the two in NSUserActivityTypes.
const HANDOFF = 'com.fynsta.dispatch.conversation'
const SPOTLIGHT = 'com.apple.corespotlightitem'
function activityLink(type, info) {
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
 * another Mac's Dispatch opens it, and a device without Dispatch the webmail's page, where server/handoff.js found one.
 * With nothing read, nothing is offered.
 */
function reading(what) {
  if (!what) return app.invalidateCurrentActivity()
  app.setUserActivity(HANDOFF, { messageId: what.messageId, account: what.account }, what.webpage ?? undefined)
}

// Windows and Linux start Dispatch again for a link, with the link among its arguments: the second hands them to the
// first and quits. A headless backend runs beside others, for demos.
const linkIn = (argv) => argv.find((arg) => /^(mailto|dispatch):/i.test(arg))
const second = !mac && !headless && !app.requestSingleInstanceLock()
if (second) app.quit()
else if (!mac && !headless) {
  app.on('second-instance', (event, argv) => openLink(linkIn(argv) ?? '') || (server && show()))
  openLink(linkIn(process.argv) ?? '')
}

// Drafts in windows of their own, by the ID the server gave each; the main windows, by the ID each listens to the
// server's events with, in the order they opened; and the main window last in front.
const drafts = new Map()
const mains = new Map()
const mainWindows = () => BrowserWindow.getAllWindows().filter((w) => mains.has(w))
let foremost = null
// Those opened at one thing, which they show alone.
const focused = new WeakSet()
let quitting = false
app.on('before-quit', () => (quitting = true))

/**
 * Brings the main window last in front forward, opening one if none is, and hands its UI `event`, which waits for it to
 * have loaded. A command from the menu goes to whichever window that is; anything else, such as a link or a notification
 * clicked, to a whole one, not one showing a conversation or the calendar alone.
 * @param {import('./server/events.js').ServerEvent | null} [event]
 */
function show(event) {
  const whole = mainWindows().filter((w) => !focused.has(w))
  const among = event?.type === 'command' ? mainWindows() : whole
  const window = (among.includes(foremost) ? foremost : among[0]) ?? openWindow()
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

/** Draws every main window and draft `by` steps larger, or smaller where negative; with none, as large as it was made. */
function zoomBy(by) {
  zoom = by ? Math.min(Math.max(zoomed() + by / 2, -3), 5) : 0
  for (const window of [...mainWindows(), ...drafts.values()]) window.webContents.setZoomLevel(zoom)
  try {
    writeFileSync(zoomFile(), JSON.stringify({ level: zoom }))
  } catch {
    // Not kept, it lasts until Dispatch quits.
  }
}

/** A window's page draws as large as the others, each time it loads. */
function sized(window) {
  window.webContents.on('did-finish-load', () => window.webContents.setZoomLevel(zoomed()))
}

/**
 * A main window, known to the server by `id`. Beside another, it opens a little lower and to the right of the one in
 * front, and as large. With `link`, a dispatch: link, it goes there once it has loaded and shows that alone, without the
 * sidebar, as large as suits it: a conversation as a page to read, the calendar, Tasks and People wider. `told` when the
 * server has the link for it already.
 */
function openWindow({ id = randomUUID(), link, told = false } = {}) {
  const before = mainWindows().includes(foremost) ? foremost : mainWindows().at(-1)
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
function keepHidden(window, event) {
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
function openFromMail(url) {
  if (!URL.canParse(url)) return
  const { protocol } = new URL(url)
  if (protocol === 'http:' || protocol === 'https:') shell.openExternal(url)
  else if (protocol === 'mailto:') openLink(url)
}

function keepLinksOut(window) {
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
    ...(!mac && { autoHideMenuBar: true, icon: icon('Dispatch.png') }),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#12171b' : '#ffffff',
    webPreferences: { sandbox: true, contextIsolation: true },
  })
  keepLinksOut(window)
  offerSpelling(window)
  sized(window)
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
 * A notification per new message while Dispatch is in the background; one for all of them when many come at once. A
 * message's shows its subject and the start of its text (on macOS the subject as its subtitle), and has Done, Snooze and
 * Delete, and Reply, which writes the reply into a reply in the window and sends it as the composer does, after the delay
 * in which Z takes it back. It goes once the message is read or leaves the inbox (`withdraw`). Without `sound` it comes
 * quietly, as Settings → Notifications may say.
 */
function notify(account, messages, { sound = true } = {}) {
  if (BrowserWindow.getFocusedWindow() || !Notification.isSupported()) return
  const shown =
    messages.length > 3
      ? [{ title: t('{n} new messages', { n: messages.length }), body: account.email }]
      : messages.map((m) => {
          const subject = m.subject || t('(no subject)')
          const from = m.from.name || m.from.address || account.email
          const title = m.vip ? `★ ${from}` : from
          return mac ? { title, subtitle: subject, body: m.preview ?? '', message: m } : { title, body: [subject, m.preview].filter(Boolean).join('\n'), message: m }
        })
  for (const { title, subtitle, body, message } of shown) {
    const notification = new Notification({
      title,
      ...(subtitle && { subtitle }),
      body,
      silent: !sound,
      ...(message && { actions: MAIL_ACTIONS.map(({ text }) => ({ type: 'button', text: text() })), hasReply: true, replyPlaceholder: t('Reply') }),
    })
    const item = message && { accountId: message.accountId, folder: message.folder, uid: message.uid, messageId: message.messageId }
    const subject = message && (message.subject || t('(no subject)'))
    // Clicking brings Dispatch forward and opens the message, in the split of the inbox it went to if any.
    notification.on('click', () => show(message && { type: 'open', id: message.id, accountId: message.accountId, messageId: message.messageId, ...(message.split && { split: message.split }) }))
    notification.on('action', ({ actionIndex }) => MAIL_ACTIONS[actionIndex] && mailAction({ ...item, threadId: message.threadId ?? null }, MAIL_ACTIONS[actionIndex], subject))
    notification.on('reply', ({ reply }) => reply.trim() && show({ type: 'reply', item, text: reply }))
    notification.on('close', () => (notifications.delete(notification), mailNotifications.get(keyOf(item)) === notification && mailNotifications.delete(keyOf(item))))
    notifications.add(notification)
    if (message) mailNotifications.set(keyOf(item), notification)
    notification.show()
  }
}

// A mail notification's buttons, in order, and what each does to its message (see the server's `mailAction`).
const MAIL_ACTIONS = [
  { text: () => t('Done'), action: 'done', failed: (words) => t('“{subject}” could not be marked done: {error}', words) },
  { text: () => t('Snooze'), action: 'snooze', failed: (words) => t('“{subject}” could not be snoozed: {error}', words) },
  { text: () => t('Delete'), action: 'delete', failed: (words) => t('“{subject}” could not be deleted: {error}', words) },
]

// The notification shown for each message, by account and UID, to take back once it is read.
const mailNotifications = new Map()
const keyOf = (item) => item && `${item.accountId}/${item.uid}`

/** Takes back the notification of a message read, here or anywhere else, or gone from the inbox. */
function withdraw(accountId, uid) {
  const notification = mailNotifications.get(keyOf({ accountId, uid }))
  if (!notification) return
  mailNotifications.delete(keyOf({ accountId, uid }))
  notification.close()
}

/** Done, Snooze or Delete from a notification: without the window, which then shows the inbox without the message. */
async function mailAction(item, { action, failed }, subject) {
  try {
    await server.mailAction(item, action)
  } catch (e) {
    alert(failed({ subject, error: e.message }))
  }
}

/**
 * A reminder of an event about to start, even with the window in front, as a meeting is worth looking up for. One held
 * online has Join, which opens its link, and each has Snooze, which reminds again five minutes on; clicking it shows the
 * event in the calendar.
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
  const buttons = [...(occurrence.meeting ? [{ text: t('Join'), run: () => openFromMail(occurrence.meeting) }] : []), { text: t('Snooze'), run: () => server.snoozeReminder(occurrence) }]
  const notification = new Notification({
    title: occurrence.summary || t('Untitled event'),
    body: [when, occurrence.location].filter(Boolean).join(' · '),
    silent: !sound,
    actions: buttons.map(({ text }) => ({ type: 'button', text })),
  })
  notification.on('click', () => show({ type: 'event', id: occurrence.id, start: occurrence.start }))
  notification.on('action', ({ actionIndex }) => buttons[actionIndex]?.run())
  notification.on('close', () => notifications.delete(notification))
  notifications.add(notification)
  notification.show()
}

/**
 * A task whose time to remind of it came, with Done and Tomorrow, which mark it done or move it a day on without the
 * window; clicking it shows it in Tasks.
 */
function remindTask(task, { sound = true } = {}) {
  if (!Notification.isSupported()) return
  const due = task.due && task.due.length > 10 ? new Date(task.due).toLocaleTimeString(language() === 'de' ? 'de' : undefined, { hour: 'numeric', minute: '2-digit' }) : null
  const notification = new Notification({
    title: task.title || t('Untitled task'),
    body: [due ? t('Due {time}', { time: due }) : t('Reminder'), task.mail?.subject].filter(Boolean).join(' · '),
    silent: !sound,
    actions: [
      { type: 'button', text: t('Done') },
      { type: 'button', text: t('Tomorrow') },
    ],
  })
  notification.on('click', () => show({ type: 'task', id: task.id }))
  notification.on('action', ({ actionIndex }) =>
    server.taskAction(task.id, actionIndex === 0 ? 'done' : 'tomorrow').catch((e) => alert(t('“{title}” could not be changed: {error}', { title: task.title, error: e.message }))),
  )
  notification.on('close', () => notifications.delete(notification))
  notifications.add(notification)
  notification.show()
}

/** Each morning, what is due today and what is overdue, which a click shows in Tasks' Today. */
function tasksDue(due, { sound = true } = {}) {
  if (!Notification.isSupported()) return
  const notification = new Notification({
    title: due.length === 1 ? t('1 task due today') : t('{n} tasks due today', { n: due.length }),
    body: due
      .slice(0, 3)
      .map((t) => t.title)
      .join(', ') + (due.length > 3 ? t(' and {n} more', { n: due.length - 3 }) : ''),
    silent: !sound,
  })
  notification.on('click', () => show({ type: 'task' }))
  notification.on('close', () => notifications.delete(notification))
  notifications.add(notification)
  notification.show()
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

/**
 * A key as the UI writes it, "⇧M" or "⌥⌘U", as the menu bar does, "Shift+M" or "Alt+Cmd+U"; a sequence such as "G I" has
 * none. Off the Mac ⌘ is Ctrl and ⌃ the Windows or Super key, as the UI takes them there.
 */
function acceleratorOf(key) {
  if (!key || key.includes(' ')) return undefined
  const words = { '⌃': mac ? 'Ctrl' : 'Super', '⌥': 'Alt', '⇧': 'Shift', '⌘': mac ? 'Cmd' : 'Ctrl' }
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
 * shows the key of its shortcut, `accelerator` unless Settings → Shortcuts gave it others. Windows and Linux would take
 * the keys before the window does, C from the composer among them, so there an item only shows the window's keys.
 *
 * On a Mac the settings are in the app menu; elsewhere, in File, with Quit, and About is in Help.
 */
function setMenu() {
  const separator = { type: 'separator' }
  const command = (label, id, accelerator, own = false, run = () => show({ type: 'command', id })) => {
    const key = id in keys ? acceleratorOf(keys[id].find((k) => !k.includes(' '))) : accelerator
    const commanded = /Cmd|Ctrl|Super/.test(key ?? '')
    const click = (item, window, event) => (event?.triggeredByAccelerator && !(own && commanded)) || run()
    return { label, accelerator: key, ...(!mac && { registerAccelerator: own }), click }
  }
  // A window opened here, without one in front to ask: another main window, or one at Calendar, Tasks or People.
  const opening = (label, id, accelerator, link) => command(label, id, accelerator, false, () => openWindow({ link }).focus())
  const newWindows = [
    opening(t('New Window'), 'window-new', 'CmdOrCtrl+N'),
    command(t('Open in New Window'), 'window-open', 'Shift+CmdOrCtrl+O'),
    separator,
    opening(t('Calendar in New Window'), 'window-calendar', undefined, 'dispatch://calendar'),
    opening(t('Tasks in New Window'), 'window-tasks', undefined, 'dispatch://tasks'),
    opening(t('People in New Window'), 'window-people', undefined, 'dispatch://people'),
  ]
  // Electron names the standard items in English whatever the language, so in another they are named here.
  const english = language() === 'en'
  const standard = (role, label, submenu) => (english ? { role } : { role, label: t(label, { name: app.name }), ...(submenu && { submenu }) })
  const settings = [
    command(t('Settings…'), 'settings', 'CmdOrCtrl+,'),
    command(t('Appearance…'), 'appearance'),
    command(t('Signatures, Snippets and Templates…'), 'writing'),
    command(t('Send-as Addresses…'), 'identities'),
  ]
  const file = [
    newWindows[0],
    command(t('Compose'), 'compose', 'C'),
    command(t('Search'), 'search', '/'),
    command(t('Save Search…'), 'save-search', 'CmdOrCtrl+S'),
    separator,
    command(t('Save as PDF…'), 'save-pdf'),
    command(t('Save as .eml…'), 'save-eml'),
    command(t('Save Conversation as mbox…'), 'save-mbox'),
    // ⇧⌘S is the sidebar's on Windows and Linux, so there Save all has no key unless Settings → Shortcuts gives it one.
    command(t('Save All Attachments…'), 'save-attachments', mac ? 'Shift+Cmd+S' : undefined),
    command(t('Print…'), 'print', 'CmdOrCtrl+P'),
    separator,
    command(t('Import Mail into This Folder…'), 'import-mail'),
    command(t('Export This Folder as mbox…'), 'export-folder'),
    separator,
    command(t('Add Account…'), 'add-account'),
    separator,
  ]
  const edit = [
    standard('undo', 'Undo'),
    standard('redo', 'Redo'),
    separator,
    standard('cut', 'Cut'),
    standard('copy', 'Copy'),
    standard('paste', 'Paste'),
    standard('pasteAndMatchStyle', 'Paste and Match Style'),
    standard('delete', 'Delete'),
    standard('selectAll', 'Select All'),
  ]
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(mac
        ? [
            {
              role: 'appMenu',
              submenu: [
                command(t('About {name}', { name: app.name }), 'about'),
                separator,
                ...settings,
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
            { label: t('File'), submenu: [...file, standard('close', 'Close Window')] },
          ]
        : [{ label: t('File'), submenu: [...file, ...settings, separator, standard('close', 'Close Window'), standard('quit', 'Quit {name}')] }]),
      standard('editMenu', 'Edit', [
        ...edit,
        // Speaking is the Mac's.
        ...(mac ? [separator, { label: t('Speech'), submenu: [standard('startSpeaking', 'Start Speaking'), standard('stopSpeaking', 'Stop Speaking')] }] : []),
      ]),
      {
        label: t('View'),
        submenu: [
          command(t('Command Palette'), 'palette', 'CmdOrCtrl+K'),
          command(t('Show or Hide Sidebar'), 'sidebar', mac ? 'Ctrl+Cmd+S' : 'Ctrl+Shift+S'),
          command(t('Show or Hide Person Panel'), 'person-panel', 'I'),
          separator,
          command(t('Refresh'), 'refresh', 'CmdOrCtrl+R', true),
          separator,
          // ⌘+ is ⇧⌘= where + is over =, so ⌘= zooms in too, unseen in the menu, as in Safari. Unseen, it still needs a
          // label: Electron throws for an item without one, and Dispatch would never open.
          { label: t('Actual Size'), accelerator: 'CmdOrCtrl+0', click: () => zoomBy(0) },
          { label: t('Zoom In'), accelerator: 'CmdOrCtrl+Plus', click: () => zoomBy(1) },
          { label: t('Zoom In'), accelerator: 'CmdOrCtrl+=', visible: false, acceleratorWorksWhenHidden: true, click: () => zoomBy(1) },
          { label: t('Zoom Out'), accelerator: 'CmdOrCtrl+-', click: () => zoomBy(-1) },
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
          command(t('Unsubscribe'), 'unsubscribe', 'CmdOrCtrl+U'),
          command(t('Mark as Spam'), 'spam', '!'),
          separator,
          command(t('Show Original'), 'source', 'Alt+CmdOrCtrl+U'),
        ],
      },
      // Its own items, in every language, with macOS's list of the windows below them. Off the Mac, Minimize has German of
      // its own, as macOS's names the Dock.
      {
        ...standard('windowMenu', 'Window'),
        submenu: mac
          ? [standard('minimize', 'Minimize'), standard('zoom', 'Zoom'), separator, ...newWindows.slice(1), separator, standard('front', 'Bring All to Front')]
          : [standard('minimize', 'Minimize Window'), separator, ...newWindows.slice(1)],
      },
      { ...standard('help', 'Help'), submenu: [command(t('Keyboard Shortcuts'), 'shortcuts', '?'), command(t('Report a Bug…'), 'report-bug'), ...(updates ? [{ label: t('Check for Updates…'), click: () => updates.check({ manual: true }) }] : []), ...(mac ? [] : [separator, command(t('About {name}', { name: app.name }), 'about')])] },
    ]),
  )
  setTrayMenu()
}

/**
 * Off the Mac, Dispatch's icon in the tray: a click brings the window forward, and its menu writes or quits. With it,
 * Dispatch keeps running with every window closed, for mail's notifications and events' reminders, as on a Mac.
 */
let tray = null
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
const badgeWords = (text) => (text === '•' ? t('Unread mail') : t('{n} unread', { n: text }))
function badge(text) {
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
let previews
function quickLook(filename, content) {
  previews ??= mkdtempSync(join(tmpdir(), 'dispatch-quicklook-'))
  // A folder per file keeps its name, which Quick Look shows and reads its kind from.
  const folder = mkdtempSync(join(previews, 'file-'))
  const path = join(folder, safeName(basename(filename)))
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
/** Opens a page in the browser behind Dispatch: macOS is asked not to bring the browser forward. */
function openBehind(url) {
  shell.openExternal(url, { activate: false })
}

async function printToFolder(html, allowed, title) {
  const folder = process.env.DISPATCH_PRINT_TO
  mkdirSync(folder, { recursive: true })
  const name = (n) => join(folder, `Printed ${basename(title).replace(/[/:]/g, ' ')}${n > 1 ? ` ${n}` : ''}.pdf`)
  let n = 1
  while (existsSync(name(n))) n++
  writeFileSync(name(n), await pdf(html, allowed))
}

/**
 * Asks where Save all saves a message's attachments, as Apple Mail's Save All… does: a folder, Downloads to begin with,
 * where a new one can be made. Resolves to its path, or to nothing if the user cancels.
 */
async function chooseFolder() {
  const options = {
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
  const folder = join(process.env.DISPATCH_PRINT_TO, 'Downloads')
  mkdirSync(folder, { recursive: true })
  return folder
}

/** For demos, where no window may show: a draft's window opens and closes in the page filmed, which the server tells. */
const windowsInPage = {
  open: (id) => server.broadcast({ type: 'demo-window', id, open: true }),
  close: (id) => server.broadcast({ type: 'demo-window', id, open: false }),
  view: (id, link) => server.broadcast({ type: 'demo-window', id, open: true, main: true, link }),
}

// Dispatch updates itself on Windows and as an AppImage on Linux (server/updates.js); not yet on a Mac, which wants a
// Developer ID signature, nor as a .deb, which the package manager owns. Its changes reach the windows as 'update' events.
// electron-updater is loaded only where it is used: it reads the app's own files as it loads.
let updates = null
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

// Dispatch's actions in Shortcuts (native/shortcuts/) find the server by shortcuts.json in the data folder: its address,
// without the window's token, and the key that only reads under /api/shortcuts/. Only this user can read it, and it goes
// when Dispatch quits, unless another Dispatch has written its own since. A headless backend, beside the app and sharing
// its data folder, leaves it alone unless DISPATCH_SHORTCUTS says, as tests do.
const shortcutsFile = () => join(app.getPath('userData'), 'shortcuts.json')
function tellShortcuts() {
  try {
    writeFileSync(shortcutsFile(), JSON.stringify({ url: new URL(origin).origin, key: server.shortcutsKey, written: Date.now() }), { mode: 0o600 })
  } catch (error) {
    console.warn('Shortcuts: could not write shortcuts.json', error)
  }
}
function forgetShortcuts() {
  try {
    if (JSON.parse(readFileSync(shortcutsFile(), 'utf8')).key === server?.shortcutsKey) rmSync(shortcutsFile())
  } catch {}
}

// Quick Look's files go; what was sent in Undo's seconds goes now, rather than when Dispatch opens again; and it logs out
// of the mail servers before it goes, for at most three seconds, as they count a connection only cut off against the
// account a while longer (Gmail allows 15, for every app). Sending has fifteen: one cut off is in Drafts at the next start.
let loggedOut = false
app.on('will-quit', (event) => {
  if (previews) rmSync(previews, { recursive: true, force: true })
  forgetShortcuts()
  if (loggedOut || !server) return
  event.preventDefault()
  loggedOut = true
  const longest = server.holding() ? 15_000 : 3000
  Promise.race([server.close(), new Promise((resolve) => setTimeout(resolve, longest))]).finally(() => app.quit())
})

app.whenReady().then(async () => {
  if (second) return
  if (headless) app.dock?.hide()
  updates = await updating()
  server = await startServer({
    platform: { dataDir: app.getPath('userData'), secrets: safeStorage, version: app.getVersion(), packaged: app.isPackaged },
    // DISPATCH_PORT lets a second backend run beside another, as scripts/demo does.
    port: headless ? Number(process.env.DISPATCH_PORT) || 4517 : 0,
    token: process.env.DISPATCH_TOKEN || undefined,
    staticDir: fileURLToPath(new URL('./dist/ui', import.meta.url)),
    openExternal: (url) => shell.openExternal(url),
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
          // Without a keyring, Linux encrypts secrets with a key that is the same for everyone, which Settings says.
          keyring: !(process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text'),
          mailApp: app.isPackaged ? mailApp : undefined,
          login: app.isPackaged ? login : undefined,
          theme: (theme) => (nativeTheme.themeSource = theme ?? 'system'),
          updates,
          keys: (changed) => ((keys = changed ?? {}), setMenu()),
          // The language Settings → General picks, or the system's, which the menu and notifications speak.
          language: (chosen) => (setLanguage(chosen, app.getPreferredSystemLanguages()), setMenu()),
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
  })
  origin = server.url
  hearOnlyHere()
  showPicturesOfFeeds()
  if (mac && (!headless || process.env.DISPATCH_SHORTCUTS === '1')) tellShortcuts()
  if (headless) {
    // The address without its token, which nothing prints: whoever starts it gives one in DISPATCH_TOKEN to open it with.
    console.log(`Dispatch backend ready: ${new URL(server.url).origin}/`)
    return
  }
  setMenu()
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
const MICROPHONE_SETTINGS = {
  darwin: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
  win32: 'ms-settings:privacy-microphone',
}
const RECOGNITION_SETTINGS = 'x-apple.systempreferences:com.apple.preference.security?Privacy_SpeechRecognition'

// Dispatch's own page may have the microphone, for dictation, without the camera or the screen, and write to the
// clipboard; no page anything else, such as opening another app for a link in mail.
function hearOnlyHere() {
  const ours = (url) => URL.canParse(url) && new URL(url).origin === new URL(origin).origin
  const granted = new Set(['media', 'clipboard-sanitized-write'])
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    callback(granted.has(permission) && ours(details.requestingUrl) && (permission !== 'media' || (details.mediaTypes ?? []).every((type) => type === 'audio')))
  })
  session.defaultSession.setPermissionCheckHandler((contents, permission, requestingOrigin) => granted.has(permission) && ours(requestingOrigin))
}

// A site may keep its pictures from other sites (Cross-Origin-Resource-Policy: same-site, as leebutterman.com sends), which
// leaves a feed's item without them. Only the pictures a feed's items carry are let through; mail's, and anything else, keep it.
function showPicturesOfFeeds() {
  const policy = ([name]) => name.toLowerCase() === 'cross-origin-resource-policy'
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const headers = Object.entries(details.responseHeaders ?? {})
    if (details.resourceType !== 'image' || !headers.some(policy) || !isPicture(details.url)) return callback({ responseHeaders: details.responseHeaders })
    callback({ responseHeaders: Object.fromEntries(headers.filter((header) => !policy(header))) })
  })
}

// Opening at login, as Settings → General asks; macOS and Windows keep it, and list it in their Login Items and Startup
// apps too. On Linux it is a file in the desktop's autostart folder, which runs the AppImage where it is one.
const autostart = () => join(app.getPath('appData'), 'autostart', 'dispatch.desktop')
const login =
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
