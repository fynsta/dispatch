// Films Dispatch in an offscreen window, which never shows on screen, while a driver script acts in the page.
// Run by scripts/demo/run.sh with DEMO_URL (the backend's page, with its token), DEMO_DRIVER and DEMO_FRAMES.
// Frames go to DEMO_FRAMES as numbered JPEGs, 25 a second; what the driver returns is printed, so a run can check
// the state it showed. A driver that throws fails the run. With DEMO_SHOTS, each shot(name) the driver takes is saved
// there as <name>.png; DEMO_THEME (light or dark) and DEMO_SCALE (2 for Retina) set how the app looks.
// A video fills the main display's work area, as Dispatch would when used full screen; shots stay 1280×800, the
// website's size. DEMO_WIDTH and DEMO_HEIGHT set another.
// Downloads, such as Save as PDF, go to DEMO_SAVES without a save dialog, and so do the PDFs the backend writes there in
// place of printing (DISPATCH_PRINT_TO); each PDF that lands there is handed to the page, its first page as an image.
const { app, BrowserWindow, nativeImage, nativeTheme, screen } = require('electron')
const fs = require('fs')
const path = require('path')

const { DEMO_URL, DEMO_DRIVER, DEMO_FRAMES, DEMO_SHOTS, DEMO_THEME, DEMO_SCALE, DEMO_WIDTH, DEMO_HEIGHT } = process.env
const DEMO_SAVES = process.env.DEMO_SAVES || path.join(DEMO_FRAMES, '..', 'saved')
fs.mkdirSync(DEMO_SAVES, { recursive: true })
fs.rmSync(DEMO_FRAMES, { recursive: true, force: true })
fs.mkdirSync(DEMO_FRAMES, { recursive: true })
if (DEMO_SHOTS) fs.mkdirSync(DEMO_SHOTS, { recursive: true })
app.dock?.hide()
app.disableHardwareAcceleration()
// A profile of its own each run: Chromium remembers a page's zoom by host, and a SCALE=2 run would zoom the next ones.
app.setPath('userData', path.join(DEMO_FRAMES, '..', 'recorder'))

app.whenReady().then(async () => {
  if (DEMO_THEME) nativeTheme.themeSource = DEMO_THEME
  // An offscreen window paints at 1x: a larger one zoomed in lays out the same at DEMO_SCALE times the pixels.
  const scale = Number(DEMO_SCALE || 1)
  const area = DEMO_SHOTS ? { width: 1280, height: 800 } : screen.getPrimaryDisplay().workAreaSize
  // The video's encoder wants even sides.
  const even = (n) => Math.floor(n / 2) * 2
  const width = even(Number(DEMO_WIDTH || area.width))
  const height = even(Number(DEMO_HEIGHT || area.height))
  console.log(`Filming at ${width}×${height}${scale > 1 ? ` (×${scale})` : ''}.`)
  const options = { width: width * scale, height: height * scale, show: false, webPreferences: { offscreen: true, zoomFactor: scale } }
  const win = new BrowserWindow(options)
  win.webContents.setFrameRate(30)
  let latest = null
  win.webContents.on('paint', (_e, _dirty, image) => (latest = image))
  win.webContents.on('console-message', (event) => {
    const shot = /^demo-shot:([\w-]+)$/.exec(event.message ?? '')
    if (shot && DEMO_SHOTS && latest) fs.writeFileSync(path.join(DEMO_SHOTS, `${shot[1]}.png`), latest.toPNG())
    const network = /^demo-network:(on|off)$/.exec(event.message ?? '')
    if (network) switchNetwork(network[1] === 'on').then(() => win.webContents.executeJavaScript('window.demo.networked()'))
  })
  // Never a save dialog: it would open on the user's screen.
  win.webContents.session.on('will-download', (_e, item) => item.setSavePath(path.join(DEMO_SAVES, item.getFilename())))
  const handed = new Map()
  const watcher = setInterval(async () => {
    for (const name of fs.readdirSync(DEMO_SAVES).filter((n) => n.endsWith('.pdf'))) {
      const file = path.join(DEMO_SAVES, name)
      const size = fs.statSync(file).size
      // Handed over once it has stopped growing.
      if (handed.get(name) === 'done' || !size || handed.get(name) !== size) {
        if (handed.get(name) !== 'done') handed.set(name, size)
        continue
      }
      handed.set(name, 'done')
      try {
        const page = await nativeImage.createThumbnailFromPath(file, { width: 1100, height: 1400 })
        const pdf = { name, size, image: page.toDataURL() }
        console.log(`PDF made: ${name}, ${size} bytes`)
        await win.webContents.executeJavaScript(`window.demo.saved(${JSON.stringify(pdf)})`)
      } catch (e) {
        console.error(`Could not hand over ${name}:`, e)
      }
    }
  }, 250)
  await win.loadURL(DEMO_URL)
  win.webContents.setZoomFactor(scale)
  // The first sync and the splash take a moment.
  await new Promise((r) => setTimeout(r, 2500))
  let n = 0
  const timer = setInterval(() => {
    if (latest) fs.writeFileSync(path.join(DEMO_FRAMES, `${String(n++).padStart(5, '0')}.jpg`), latest.toJPEG(90))
  }, 40)
  let failed = false
  try {
    const helpers = fs.readFileSync(path.join(__dirname, 'helpers.js'), 'utf8')
    const driver = fs.readFileSync(DEMO_DRIVER, 'utf8')
    const result = await win.webContents.executeJavaScript(`${helpers}\n;(${driver.trim().replace(/;$/, '')})(window.demo).then(JSON.stringify)`)
    console.log('Driver returned:', result)
  } catch (e) {
    failed = true
    console.error('Driver failed:', e)
  }
  clearInterval(timer)
  clearInterval(watcher)
  console.log(`Recorded ${n} frames (${(n / 25).toFixed(1)} s).`)
  app.exit(failed ? 1 : 0)
})

/**
 * Takes the demo's Dovecot and Mailpit away, as a lost connection would: stopped, their ports refuse connections. Started
 * again, they keep the mail they had; Dovecot takes a moment before it answers.
 */
function switchNetwork(on) {
  const { execFile } = require('child_process')
  const names = ['dovecot', 'mailpit'].map((s) => `${process.env.DEMO_DOCKER}-${s}`)
  return new Promise((resolve, reject) =>
    execFile('docker', on ? ['start', ...names] : ['stop', '-t', '0', ...names], (error) => (error ? reject(error) : setTimeout(resolve, on ? 3000 : 500))),
  )
}
