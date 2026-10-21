import { app, BrowserWindow, nativeTheme, shell } from 'electron'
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
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#000323' : '#ffffff',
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
}

app.whenReady().then(async () => {
  if (headless) app.dock?.hide()
  const { url } = await startServer({
    port: headless ? 4517 : 0,
    token: process.env.DISPATCH_TOKEN,
    staticDir: fileURLToPath(new URL('./dist/ui', import.meta.url)),
    openExternal: (url) => shell.openExternal(url),
    onUnread: (count) => app.dock?.setBadge(count ? String(count) : ''),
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
