// Films Dispatch in an offscreen window, which never shows on screen, while a driver script acts in the page.
// Run by scripts/demo/run.sh with DEMO_URL (the backend's page, with its token), DEMO_DRIVER and DEMO_FRAMES.
// Frames go to DEMO_FRAMES as numbered JPEGs, 25 a second; what the driver returns is printed, so a run can check
// the state it showed. A driver that throws fails the run. With DEMO_SHOTS, each shot(name) the driver takes is saved
// there as <name>.png; DEMO_THEME (light or dark) and DEMO_SCALE (2 for Retina) set how the app looks.
const { app, BrowserWindow, nativeTheme } = require('electron')
const fs = require('fs')
const path = require('path')

const { DEMO_URL, DEMO_DRIVER, DEMO_FRAMES, DEMO_SHOTS, DEMO_THEME, DEMO_SCALE, DEMO_WIDTH = '1280', DEMO_HEIGHT = '800' } = process.env
fs.rmSync(DEMO_FRAMES, { recursive: true, force: true })
fs.mkdirSync(DEMO_FRAMES, { recursive: true })
if (DEMO_SHOTS) fs.mkdirSync(DEMO_SHOTS, { recursive: true })
app.dock?.hide()
app.disableHardwareAcceleration()

app.whenReady().then(async () => {
  if (DEMO_THEME) nativeTheme.themeSource = DEMO_THEME
  // An offscreen window paints at 1x: a larger one zoomed in lays out the same at DEMO_SCALE times the pixels.
  const scale = Number(DEMO_SCALE || 1)
  const options = { width: Number(DEMO_WIDTH) * scale, height: Number(DEMO_HEIGHT) * scale, show: false, webPreferences: { offscreen: true, zoomFactor: scale } }
  const win = new BrowserWindow(options)
  win.webContents.setFrameRate(30)
  let latest = null
  win.webContents.on('paint', (_e, _dirty, image) => (latest = image))
  win.webContents.on('console-message', (event) => {
    const shot = /^demo-shot:([\w-]+)$/.exec(event.message ?? '')
    if (shot && DEMO_SHOTS && latest) fs.writeFileSync(path.join(DEMO_SHOTS, `${shot[1]}.png`), latest.toPNG())
  })
  await win.loadURL(DEMO_URL)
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
  console.log(`Recorded ${n} frames (${(n / 25).toFixed(1)} s).`)
  app.exit(failed ? 1 : 0)
})
