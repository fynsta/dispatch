const { app, BrowserWindow, ipcMain, nativeImage, nativeTheme, screen } = require('electron')
const fs = require('fs')
const path = require('path')

const { DEMO_URL, DEMO_DRIVER, DEMO_FRAMES, DEMO_SHOTS, DEMO_THEME, DEMO_SCALE, DEMO_WIDTH, DEMO_HEIGHT, DEMO_SPEED, DEMO_CUTS, DEMO_SYSTEM, DEMO_MEDIA } = process.env
const DEMO_SAVES = process.env.DEMO_SAVES || path.join(DEMO_FRAMES, '..', 'saved')
fs.mkdirSync(DEMO_SAVES, { recursive: true })
fs.rmSync(DEMO_FRAMES, { recursive: true, force: true })
fs.mkdirSync(DEMO_FRAMES, { recursive: true })
if (DEMO_SHOTS) fs.mkdirSync(DEMO_SHOTS, { recursive: true })
app.dock?.hide()
// Chromium remembers a page's zoom by host, and a SCALE=2 run would zoom the next ones.
app.setPath('userData', path.join(DEMO_FRAMES, '..', 'recorder'))
// Mail and feed pages load pictures only from the web's own ports, so the demo's feed site answers at feeds.test.
if (process.env.DEMO_FEEDS) {
  const pac = `function FindProxyForURL(url, host) { return host === 'feeds.test' ? 'PROXY ${new URL(process.env.DEMO_FEEDS).host}' : 'DIRECT' }`
  app.commandLine.appendSwitch('proxy-pac-url', `data:application/x-ns-proxy-autoconfig,${encodeURIComponent(pac)}`)
}

function fastClock(speed) {
  const real = performance.now.bind(performance)
  const origin = real()
  const now = () => origin + (real() - origin) * speed
  const epoch = Date.now() - origin
  const RealDate = Date
  const timeout = setTimeout
  const interval = setInterval
  const frame = requestAnimationFrame
  performance.now = now
  window.Date = class Date extends RealDate {
    constructor(...args) {
      super(...(args.length ? args : [epoch + now()]))
    }
    static now = () => Math.floor(epoch + now())
    static [Symbol.hasInstance] = (d) => d instanceof RealDate
  }
  window.setTimeout = (fn, ms = 0, ...args) => timeout(fn, ms / speed, ...args)
  window.setInterval = (fn, ms = 0, ...args) => interval(fn, ms / speed, ...args)
  window.requestAnimationFrame = (fn) => frame((t) => fn(origin + (t - origin) * speed))
}

function fakeVoice() {
  let gain = null
  window.dispatchDemoAudio = (context) => {
    const tone = context.createOscillator()
    tone.frequency.value = 180
    const wobble = context.createOscillator()
    wobble.frequency.value = 5
    const depth = context.createGain()
    depth.gain.value = 30
    wobble.connect(depth).connect(tone.frequency)
    gain = context.createGain()
    gain.gain.value = 0
    tone.connect(gain)
    tone.start()
    wobble.start()
    return gain
  }
  window.dispatchSpeaking = (on) => gain && gain.gain.setTargetAtTime(on ? 0.4 : 0, gain.context.currentTime, 0.02)
}

function run(file, args, input = '') {
  const { execFile } = require('child_process')
  return new Promise((resolve, reject) => {
    const child = execFile(file, args, { maxBuffer: 1 << 24 }, (error, out) => (error && !out ? reject(error) : resolve(out)))
    child.stdin.end(input)
  })
}

let shortcutHarness = null
function askShortcut(what, query) {
  shortcutHarness ??= (async () => {
    const work = path.join(DEMO_FRAMES, '..', 'shortcut')
    fs.mkdirSync(work, { recursive: true })
    const plist = path.join(work, 'Info.plist')
    fs.writeFileSync(plist, `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.fynsta.dispatch.demo-shortcut</string><key>DispatchConnection</key><string>${process.env.DEMO_SHORTCUTS}</string></dict></plist>`)
    const binary = path.join(work, 'shortcut')
    await run('xcrun', ['swiftc', '-parse-as-library', '-target', `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macos13`, '-Xlinker', '-sectcreate', '-Xlinker', '__TEXT', '-Xlinker', '__info_plist', '-Xlinker', plist, 'native/shortcuts/Dispatch.swift', 'scripts/demo/shortcut.swift', '-o', binary])
    return binary
  })()
  return shortcutHarness.then((binary) => run(binary, [what, JSON.stringify(query)])).then((out) => JSON.parse(out))
}

async function reminders(add) {
  if (add) await run('node', [path.join(__dirname, 'remind.mjs'), JSON.stringify(add)])
  return JSON.parse(fs.readFileSync(process.env.DISPATCH_FAKE_REMINDERS, 'utf8')).lists
}

async function spotlight(query) {
  const ids = JSON.parse(await run('node', ['test/fake-spotlight.ts', 'find'], JSON.stringify({ query })))
  const { items } = JSON.parse(fs.readFileSync(process.env.DISPATCH_FAKE_SPOTLIGHT, 'utf8'))
  return ids.map((id) => items[id])
}

function checkoutFile(file) {
  const where = path.resolve(file)
  if (!where.startsWith(process.cwd() + path.sep) || !fs.existsSync(where)) throw new Error(`No file ${file} in this checkout`)
  return fs.readFileSync(where).toString('base64')
}

let guestWin = null
async function asGuest({ go, fill, click }) {
  if (!guestWin) guestWin = new BrowserWindow({ width: 860, height: 1000, show: false, webPreferences: { offscreen: true } })
  const page = guestWin.webContents
  const settled = () => new Promise((resolve) => setTimeout(resolve, 900))
  if (go) await guestWin.loadURL(go).catch(() => {})
  if (fill) await page.executeJavaScript(`for (const [s, v] of Object.entries(${JSON.stringify(fill)})) document.querySelector(s).value = v`)
  if (click) {
    const loaded = new Promise((resolve) => page.once('did-finish-load', resolve))
    await page.executeJavaScript(`document.querySelector(${JSON.stringify(click)}).click()`)
    await loaded
  }
  await settled()
  const image = await page.capturePage()
  return { url: page.getURL(), text: await page.executeJavaScript('document.body.innerText'), image: image.toDataURL() }
}

const answers = {
  network: (on) => switchNetwork(on),
  deliver: (message) => run('node', [path.join(__dirname, 'deliver.mjs'), JSON.stringify(message)]),
  providers: ({ path: asked, method }) =>
    fetch(`http://127.0.0.1:${process.env.DEMO_PROVIDERS}${asked}`, { method })
      .then((r) => r.json())
      .catch((e) => ({ error: e.message })),
  file: checkoutFile,
  reminders,
  spotlight,
  shortcut: ({ what, query }) => askShortcut(what, query).catch((e) => ({ error: e.message })),
  guest: (action) => asGuest(action).catch((e) => ({ error: e.message })),
}

async function encoder() {
  const win = new BrowserWindow({ show: false, webPreferences: { nodeIntegration: true, contextIsolation: false, sandbox: false } })
  const listen = () => {
    const { ipcRenderer, nativeImage } = require('electron')
    ipcRenderer.on('demo-encode', (_e, bitmap, size, file) => {
      require('fs').writeFileSync(file, nativeImage.createFromBitmap(bitmap, size).toJPEG(90))
      ipcRenderer.send('demo-encoded')
    })
  }
  await win.loadURL(`data:text/html,<script>(${encodeURIComponent(listen)})()</script>`)
  return win
}

app.commandLine.appendSwitch('disable-audio-output')

app.whenReady().then(async () => {
  if (DEMO_THEME) nativeTheme.themeSource = DEMO_THEME
  const scale = Number(DEMO_SCALE || 1)
  const area = DEMO_SHOTS ? { width: 1280, height: 800 } : screen.getPrimaryDisplay().workAreaSize
  const width = Number(DEMO_WIDTH || area.width)
  const height = Number(DEMO_HEIGHT || area.height)
  console.log(`Filming at ${width}×${height}${scale > 1 ? ` (×${scale})` : ''}.`)
  const options = { width: width * scale, height: height * scale, show: false, webPreferences: { offscreen: true, zoomFactor: scale } }
  const win = new BrowserWindow(options)
  const speed = Number(DEMO_SPEED || 3)
  win.webContents.setFrameRate(Math.min(240, Math.ceil(30 * speed)))
  const debug = win.webContents.debugger
  debug.attach()
  await win.loadURL('about:blank')
  await debug.sendCommand('Page.enable')
  // An offscreen window never has focus, so Chromium sends no focus or blur events in it.
  await debug.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true })
  if (speed !== 1) await debug.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: `(${fastClock})(${speed})` })
  await debug.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: `(${fakeVoice})()` })
  const platform = { windows: 'Win32', linux: 'Linux x86_64' }[DEMO_SYSTEM]
  if (platform) await debug.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(Navigator.prototype, 'platform', { get: () => '${platform}' })` })
  if (DEMO_MEDIA) {
    const features = DEMO_MEDIA.split(',').map((f) => f.split(':').map((s) => s.trim())).map(([name, value]) => ({ name, value }))
    await debug.sendCommand('Emulation.setEmulatedMedia', { features })
  }
  win.webContents.on('render-process-gone', (_e, { reason, exitCode }) => {
    console.error(`Driver failed: the page is gone (${reason}, ${exitCode})`)
    app.exit(1)
  })
  let latest = null
  let changed = Date.now()
  win.webContents.on('paint', (_e, dirty, image) => {
    latest = image
    if (dirty.width > 4 * scale && dirty.height > 4 * scale) changed = Date.now()
  })
  let acting = 0
  win.webContents.on('console-message', (event) => {
    const shot = /^demo-shot:([\w-]+)$/.exec(event.message ?? '')
    if (shot && DEMO_SHOTS && latest) fs.writeFileSync(path.join(DEMO_SHOTS, `${shot[1]}.png`), latest.toPNG())
    const asked = /^demo-ask:(\d+) (\w+) (.*)$/s.exec(event.message ?? '')
    if (asked) {
      const [, id, kind, payload] = asked
      const tell = (value, error) => win.webContents.executeJavaScript(`window.demo.answer(${id}, ${JSON.stringify(value ?? null)}, ${JSON.stringify(error ?? null)})`)
      Promise.resolve()
        .then(() => answers[kind](JSON.parse(payload)))
        .then((value) => tell(value), (e) => tell(null, e.message))
    }
    const mouse = /^demo-mouse:([\d.]+) ([\d.]+) (mouseMoved|mousePressed|mouseReleased) (none|left)$/.exec(event.message ?? '')
    if (mouse) debug.sendCommand('Input.dispatchMouseEvent', { x: Number(mouse[1]), y: Number(mouse[2]), type: mouse[3], button: mouse[4], clickCount: 1 })
    const wheel = /^demo-wheel:([\d.]+) ([\d.]+) (-?[\d.]+) (-?[\d.]+)$/.exec(event.message ?? '')
    if (wheel) debug.sendCommand('Input.dispatchMouseEvent', { type: 'mouseWheel', x: Number(wheel[1]), y: Number(wheel[2]), deltaX: Number(wheel[3]), deltaY: Number(wheel[4]) })
    const fileDrag = /^demo-filedrag:(dragEnter|dragOver|drop|dragCancel) (-?[\d.]+) (-?[\d.]+) (.+)$/.exec(event.message ?? '')
    if (fileDrag) {
      const [, type, x, y, file] = fileDrag
      debug.sendCommand('Input.dispatchDragEvent', { type, x: Number(x), y: Number(y), data: { items: [], files: [path.resolve(file)], dragOperationsMask: 1 } }).catch((e) => console.error(`Could not drag: ${e.message}`))
    }
    const act = /^demo-acting:(\d+)$/.exec(event.message ?? '')
    if (act) acting = Number(act[1])
  })
  win.webContents.session.on('will-download', (_e, item) => item.setSavePath(path.join(DEMO_SAVES, item.getFilename())))
  const handed = new Map()
  const watcher = setInterval(async () => {
    for (const name of fs.readdirSync(DEMO_SAVES).filter((n) => n.endsWith('.pdf'))) {
      const file = path.join(DEMO_SAVES, name)
      const size = fs.statSync(file).size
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
  if (speed !== 1) {
    await debug.sendCommand('Animation.enable')
    await debug.sendCommand('Animation.setPlaybackRate', { playbackRate: speed })
  }
  await new Promise((r) => setTimeout(r, 2500))
  const every = 40 / speed
  const stillFor = DEMO_CUTS === '0' ? Infinity : 1000 / speed
  const frame = (n) => path.join(DEMO_FRAMES, `${String(n).padStart(5, '0')}.jpg`)
  const encoders = await Promise.all([1, 2, 3].map(encoder))
  let encoding = 0
  ipcMain.on('demo-encoded', () => encoding--)
  const copies = []
  let n = 0
  let cut = 0
  let due = Date.now()
  let first = 0
  let of = null
  const timer = setInterval(() => {
    for (const now = Date.now(); latest && due <= now; due += every) {
      if (!acting && now - changed > stillFor) {
        cut++
        continue
      }
      if (of === latest) copies.push([first, n])
      else {
        ;[first, of] = [n, latest]
        encoding++
        encoders[n % encoders.length].webContents.send('demo-encode', latest.toBitmap(), latest.getSize(), frame(n))
      }
      n++
    }
  }, every / 2)
  const start = Date.now()
  let failed = false
  try {
    const helpers = fs.readFileSync(path.join(__dirname, 'helpers.js'), 'utf8')
    const driver = fs.readFileSync(DEMO_DRIVER, 'utf8')
    const dispatch = process.env.DEMO_SERVER ? { url: process.env.DEMO_SERVER, token: process.env.DEMO_SERVER_TOKEN } : null
    const servers = JSON.stringify({ imap: Number(process.env.DEMO_IMAP) || null, smtp: Number(process.env.DEMO_SMTP) || null, dav: process.env.DEMO_DAV || null, ldap: process.env.DEMO_LDAP || null, feeds: process.env.DEMO_FEEDS || null, dispatch })
    const result = await win.webContents.executeJavaScript(`window.demoProviders = ${Boolean(process.env.DEMO_PROVIDERS)}\n;${helpers}\n;(${driver.trim().replace(/;$/, '')})({ ...window.demo, servers: ${servers} }).then(JSON.stringify)`)
    console.log('Driver returned:', result)
  } catch (e) {
    failed = true
    console.error('Driver failed:', e)
  }
  clearInterval(timer)
  clearInterval(watcher)
  while (encoding) await new Promise((r) => setTimeout(r, 50))
  for (const [from, to] of copies) fs.linkSync(frame(from), frame(to))
  const seconds = (frames) => (frames / 25).toFixed(1)
  console.log(`Recorded ${n} frames (${seconds(n)} s) in ${((Date.now() - start) / 1000).toFixed(1)} s${cut ? `, ${seconds(cut)} s of waiting cut` : ''}.`)
  app.exit(failed ? 1 : 0)
})

function switchNetwork(on) {
  const { execFile } = require('child_process')
  const names = ['dovecot', 'mailpit', 'radicale'].map((s) => `${process.env.DEMO_DOCKER}-${s}`)
  return new Promise((resolve, reject) =>
    execFile('docker', on ? ['start', ...names] : ['stop', '-t', '0', ...names], (error) => (error ? reject(error) : setTimeout(resolve, on ? 3000 : 500))),
  )
}
