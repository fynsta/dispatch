import { app, BrowserWindow, nativeTheme, Notification, shell } from 'electron'
import { fileURLToPath } from 'node:url'
import { startServer } from './server/index.js'

// Without a window the backend serves the UI to a browser, for development.
const headless = process.env.DISPATCH_HEADLESS === '1'

app.setName('Dispatch')
let origin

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
  // Links in mail open in the browser, never inside the app.
  window.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event, url) => {
    if (new URL(url).origin === new URL(origin).origin) return
    event.preventDefault()
    shell.openExternal(url)
  })
  window.loadURL(origin)
  return window
}

/** A notification per new message while Dispatch is in the background; one for all of them when many come at once. */
function notify(account, messages, broadcast) {
  if (BrowserWindow.getFocusedWindow() || !Notification.isSupported()) return
  const shown =
    messages.length > 3
      ? [{ title: `${messages.length} new messages`, body: account.email }]
      : messages.map((m) => ({ title: m.from.name || m.from.address || account.email, body: m.subject || '(no subject)', id: m.id }))
  for (const { title, body, id } of shown) {
    const notification = new Notification({ title, body, silent: false })
    // Clicking brings Dispatch forward and opens the message.
    notification.on('click', () => {
      const window = BrowserWindow.getAllWindows()[0] ?? openWindow()
      window.show()
      window.focus()
      if (id) broadcast({ type: 'open', id })
    })
    notification.show()
  }
}

/** News that cannot wait for the window, such as mail that was not sent; in the window the UI shows it itself. */
function alert(text) {
  if (BrowserWindow.getFocusedWindow() || !Notification.isSupported()) return
  const notification = new Notification({ title: 'Dispatch', body: text })
  notification.on('click', () => (BrowserWindow.getAllWindows()[0] ?? openWindow()).show())
  notification.show()
}

app.whenReady().then(async () => {
  if (headless) app.dock?.hide()
  const { url, broadcast } = await startServer({
    port: headless ? 4517 : 0,
    token: process.env.DISPATCH_TOKEN,
    staticDir: fileURLToPath(new URL('./dist/ui', import.meta.url)),
    openExternal: (url) => shell.openExternal(url),
    onUnread: (count) => app.dock?.setBadge(count ? String(count) : ''),
    // Without a window there is nothing for a notification to bring forward.
    onNewMail: headless ? undefined : (account, messages) => notify(account, messages, broadcast),
    onAlert: headless ? undefined : alert,
    keepLog: true,
    keepCache: true,
  })
  origin = url
  if (headless) {
    console.log(`Dispatch backend ready: ${url}`)
    return
  }
  openWindow()
  app.on('activate', () => BrowserWindow.getAllWindows().length || openWindow())
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
