// Films Dispatch in an offscreen window, which never shows on screen, while a driver script acts in the page.
// Run by scripts/demo/run.sh with DEMO_URL (the backend's page, with its token), DEMO_DRIVER and DEMO_FRAMES.
// Frames go to DEMO_FRAMES as numbered JPEGs, 25 a second of the video; what the driver returns is printed, so a run
// can check the state it showed. The page runs DEMO_SPEED times (3 unless set) faster than the video plays, its timers,
// clock and animations, and frames are taken as much more often, so a video films in a fraction of its length.
// Painting that fast needs the GPU; the JPEGs are made in windows beside this one, as the frames come.
// Where the driver only waits, as for a message to send or a PDF to be made, the picture still for more than a second
// is cut (DEMO_CUTS=0 keeps it); while a helper acts, such as say() holding a caption, every frame is kept.
// A driver that throws fails the run. With DEMO_SHOTS, each shot(name) the driver takes is saved there as <name>.png;
// DEMO_THEME (light or dark) and DEMO_SCALE (2 for Retina) set how the app looks; DEMO_SYSTEM (windows or linux) films it
// as it is there, with Ctrl for ⌘, by the system the page is told it runs on. DEMO_MEDIA, such as
// prefers-contrast:more or forced-colors:active, several with commas, films it as with those settings of the system.
// A video fills the main display's work area, as Dispatch would when used full screen; shots stay 1280×800, the
// website's size. DEMO_WIDTH and DEMO_HEIGHT set another.
// Dictation hears a tone made in the page, never a microphone; speak(seconds) in a driver sounds it.
// Downloads, such as Save as PDF, go to DEMO_SAVES without a save dialog, and so do the PDFs the backend writes there in
// place of printing (DISPATCH_PRINT_TO); each PDF that lands there is handed to the page, its first page as an image.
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
// A profile of its own each run: Chromium remembers a page's zoom by host, and a SCALE=2 run would zoom the next ones.
app.setPath('userData', path.join(DEMO_FRAMES, '..', 'recorder'))

/**
 * Put in the page before its scripts, as a string: runs its timers, clock and animation frames `speed` times faster.
 * Animations and transitions are sped up apart from this, through the DevTools protocol.
 */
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

/**
 * Put in the page before its scripts, as a string: the audio dictation hears in place of the microphone's (voice.ts),
 * a tone that sounds while `window.dispatchSpeaking(true)` says, as a voice would, and is silent otherwise.
 */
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

// The Shortcuts actions' way to Dispatch, built once with an Info.plist that points it at the demo backend's
// shortcuts.json, and run for each action that reads.
let shortcutHarness = null
function askShortcut(what, query) {
  const { execFile } = require('child_process')
  const run = (...args) => new Promise((resolve, reject) => execFile(args[0], args.slice(1), { maxBuffer: 1 << 24 }, (error, out) => (error && !out ? reject(error) : resolve(out))))
  shortcutHarness ??= (async () => {
    const work = path.join(DEMO_FRAMES, '..', 'shortcut')
    fs.mkdirSync(work, { recursive: true })
    const plist = path.join(work, 'Info.plist')
    fs.writeFileSync(plist, `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.fynsta.dispatch.demo-shortcut</string><key>DispatchConnection</key><string>${process.env.DEMO_SHORTCUTS}</string></dict></plist>`)
    const binary = path.join(work, 'shortcut')
    await run('xcrun', 'swiftc', '-parse-as-library', '-target', `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macos13`, '-Xlinker', '-sectcreate', '-Xlinker', '__TEXT', '-Xlinker', '__info_plist', '-Xlinker', plist, 'native/shortcuts/Dispatch.swift', 'scripts/demo/shortcut.swift', '-o', binary)
    return binary
  })()
  return shortcutHarness.then((binary) => run(binary, what, query)).then((out) => JSON.parse(out))
}

/**
 * Someone else's browser, offscreen: `go` opens an address, `fill` puts values in fields by their selector, `click`
 * clicks what a selector finds and waits for the page it leads to. Returns the address, the text and a picture of it.
 */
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
  // A page that asks for the browser's zone loads again with it.
  await settled()
  const image = await page.capturePage()
  return { url: page.getURL(), text: await page.executeJavaScript('document.body.innerText'), image: image.toDataURL() }
}

/** A hidden window that makes the JPEG of each frame it is sent, and says when it has. */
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

// The film keeps no sound, and a page's video or tone would otherwise play out loud on the Mac while it is made: audio
// goes to a fake device that keeps time but reaches no speaker.
app.commandLine.appendSwitch('disable-audio-output')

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
  const speed = Number(DEMO_SPEED || 3)
  win.webContents.setFrameRate(Math.min(240, Math.ceil(30 * speed)))
  const debug = win.webContents.debugger
  debug.attach()
  // A page first, so that there is one to put the clock in before Dispatch's own.
  await win.loadURL('about:blank')
  if (speed !== 1) {
    await debug.sendCommand('Page.enable')
    await debug.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: `(${fastClock})(${speed})` })
  }
  // Dictation hears a voice made in the page, never the microphone: a tone, silent until the driver speak()s.
  await debug.sendCommand('Page.enable')
  await debug.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: `(${fakeVoice})()` })
  const platform = { windows: 'Win32', linux: 'Linux x86_64' }[DEMO_SYSTEM]
  if (platform) {
    await debug.sendCommand('Page.enable')
    await debug.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(Navigator.prototype, 'platform', { get: () => '${platform}' })` })
  }
  if (DEMO_MEDIA) {
    const features = DEMO_MEDIA.split(',').map((f) => f.split(':').map((s) => s.trim())).map(([name, value]) => ({ name, value }))
    await debug.sendCommand('Emulation.setEmulatedMedia', { features })
  }
  let latest = null
  // When the picture last changed. A blinking caret paints a sliver, and doesn't count.
  let changed = Date.now()
  win.webContents.on('paint', (_e, dirty, image) => {
    latest = image
    if (dirty.width > 4 * scale && dirty.height > 4 * scale) changed = Date.now()
  })
  let acting = 0
  win.webContents.on('console-message', (event) => {
    const shot = /^demo-shot:([\w-]+)$/.exec(event.message ?? '')
    if (shot && DEMO_SHOTS && latest) fs.writeFileSync(path.join(DEMO_SHOTS, `${shot[1]}.png`), latest.toPNG())
    const network = /^demo-network:(on|off)$/.exec(event.message ?? '')
    if (network) switchNetwork(network[1] === 'on').then(() => win.webContents.executeJavaScript('window.demo.networked()'))
    // Mail arriving in a test inbox, which deliver.mjs appends to Dovecot as another mail server would deliver it.
    const deliver = /^demo-deliver:(.+)$/.exec(event.message ?? '')
    if (deliver)
      require('child_process').execFile('node', [path.join(__dirname, 'deliver.mjs'), deliver[1]], { env: process.env }, (error) => {
        if (error) console.error(`Could not deliver: ${error.message}`)
        win.webContents.executeJavaScript('window.demo.delivered()')
      })
    // What the driver asks Google's and Microsoft's stand-ins (PROVIDERS=1), which the page's policy keeps it from asking itself.
    const ask = /^demo-providers:(\d+) (GET|POST) (\S+)$/.exec(event.message ?? '')
    if (ask)
      fetch(`http://127.0.0.1:${process.env.DEMO_PROVIDERS}${ask[3]}`, { method: ask[2] })
        .then((r) => r.json())
        .catch((e) => ({ error: e.message }))
        .then((body) => win.webContents.executeJavaScript(`window.demo.answered(${ask[1]}, ${JSON.stringify(body)})`))
    // A file of this checkout the driver asks for, such as an archive to import, which the page cannot read itself.
    const file = /^demo-file:(\d+) (.+)$/.exec(event.message ?? '')
    if (file) {
      const where = path.resolve(file[2])
      const content = where.startsWith(process.cwd() + path.sep) ? fs.readFileSync(where).toString('base64') : null
      win.webContents.executeJavaScript(`window.demo.fileRead(${file[1]}, ${JSON.stringify(content)})`)
    }
    // Apple's Reminders as the stand-in keeps them, read, and with a reminder added as the iPhone would.
    const reminders = /^demo-reminders:(\d+) (.+)$/.exec(event.message ?? '')
    if (reminders) {
      const state = JSON.parse(fs.readFileSync(process.env.DEMO_REMINDERS, 'utf8'))
      const add = JSON.parse(reminders[2])
      if (add) {
        const at = new Date()
        at.setDate(at.getDate() + (add.day ?? 0))
        const due = add.day == null ? null : at.toLocaleDateString('sv')
        state.lists.find((l) => l.name === add.list)?.reminders.push({ remote: `PHONE-${Date.now()}`, title: add.title, notes: '', due, important: false, done: null, created: new Date().toISOString(), remind: null, repeat: null, url: null })
        fs.writeFileSync(process.env.DEMO_REMINDERS, JSON.stringify(state, null, 2))
      }
      win.webContents.executeJavaScript(`window.demo.remindersRead(${reminders[1]}, ${JSON.stringify(state.lists)})`)
    }
    // What Spotlight holds of a search, as the stand-in keeps it (test/fake-spotlight.js).
    const spotlight = /^demo-spotlight:(\d+) (.*)$/.exec(event.message ?? '')
    if (spotlight) {
      const file = process.env.DISPATCH_FAKE_SPOTLIGHT
      const items = fs.existsSync(file) ? Object.values(JSON.parse(fs.readFileSync(file, 'utf8')).items) : []
      const query = spotlight[2].toLowerCase()
      const found = items.filter((item) => `${item.subject}\n${item.text}`.toLowerCase().includes(query))
      win.webContents.executeJavaScript(`window.demo.spotlightRead(${spotlight[1]}, ${JSON.stringify(found)})`)
    }
    // What a Shortcuts action reads, asked as the actions ask it (scripts/demo/shortcut.swift).
    const shortcut = /^demo-shortcut:(\d+) (\S+) (.*)$/.exec(event.message ?? '')
    if (shortcut)
      askShortcut(shortcut[2], shortcut[3])
        .catch((e) => ({ error: e.message }))
        .then((answer) => win.webContents.executeJavaScript(`window.demo.shortcutRead(${shortcut[1]}, ${JSON.stringify(answer)})`))
    // A page as someone else's browser shows it, such as a booking page, in a window of its own: what the driver did
    // there, and its picture to show over the app.
    const guest = /^demo-guest:(\d+) (.+)$/.exec(event.message ?? '')
    if (guest)
      asGuest(JSON.parse(guest[2]))
        .catch((e) => ({ error: e.message }))
        .then((saw) => win.webContents.executeJavaScript(`window.demo.guestSaw(${guest[1]}, ${JSON.stringify(saw)})`))
    // A real mouse move, so that what shows on hover shows: the drawn pointer alone moves none.
    const mouse = /^demo-mouse:([\d.]+) ([\d.]+)$/.exec(event.message ?? '')
    if (mouse) debug.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: Number(mouse[1]), y: Number(mouse[2]) })
    const wheel = /^demo-wheel:([\d.]+) ([\d.]+) (-?[\d.]+) (-?[\d.]+)$/.exec(event.message ?? '')
    if (wheel) debug.sendCommand('Input.dispatchMouseEvent', { type: 'mouseWheel', x: Number(wheel[1]), y: Number(wheel[2]), deltaX: Number(wheel[3]), deltaY: Number(wheel[4]) })
    // A file of this checkout dragged in from outside, as from Finder, which Chromium hit-tests as a real drag: into frames too.
    const fileDrag = /^demo-filedrag:(dragEnter|dragOver|drop|dragCancel) (-?[\d.]+) (-?[\d.]+) (.+)$/.exec(event.message ?? '')
    if (fileDrag) {
      const [, type, x, y, file] = fileDrag
      debug.sendCommand('Input.dispatchDragEvent', { type, x: Number(x), y: Number(y), data: { items: [], files: [path.resolve(file)], dragOperationsMask: 1 } }).catch((e) => console.error(`Could not drag: ${e.message}`))
    }
    const act = /^demo-acting:(\d+)$/.exec(event.message ?? '')
    if (act) acting = Number(act[1])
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
  if (speed !== 1) {
    await debug.sendCommand('Animation.enable')
    await debug.sendCommand('Animation.setPlaybackRate', { playbackRate: speed })
  }
  // The first sync and the splash take a moment.
  await new Promise((r) => setTimeout(r, 2500))
  // A frame every 40 ms of the page's time. One taken late is the one it should have been, so the video keeps time.
  const every = 40 / speed
  const stillFor = DEMO_CUTS === '0' ? Infinity : 1000 / speed
  const frame = (n) => path.join(DEMO_FRAMES, `${String(n).padStart(5, '0')}.jpg`)
  // Making a JPEG takes longer than a frame lasts at speed: windows beside this one make them, each in a process of its own.
  const encoders = await Promise.all([1, 2, 3].map(encoder))
  let encoding = 0
  ipcMain.on('demo-encoded', () => encoding--)
  // A frame the same as one before is a copy of that one's file, once it is made.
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
    // `servers`: the ports of the Dovecot and Mailpit in Docker, for a driver that adds the account itself, and the addresses
    // of Radicale and OpenLDAP, for one that adds address books, and of the seed's feeds (feeds.mjs), for one that follows one;
    // `dispatch`, the address and token of the Dispatch server a seed with `server` runs, for one that links to it.
    const dispatch = process.env.DEMO_SERVER ? { url: process.env.DEMO_SERVER, token: process.env.DEMO_SERVER_TOKEN } : null
    const servers = JSON.stringify({ imap: Number(process.env.DEMO_IMAP) || null, smtp: Number(process.env.DEMO_SMTP) || null, dav: process.env.DEMO_DAV || null, ldap: process.env.DEMO_LDAP || null, feeds: process.env.DEMO_FEEDS || null, dispatch })
    // `demoProviders`: whether Google's and Microsoft's stand-ins are there, with PROVIDERS=1, for consent().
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

/**
 * Takes the demo's Dovecot and Mailpit away, as a lost connection would: stopped, their ports refuse connections. Started
 * again, they keep the mail they had; Dovecot takes a moment before it answers.
 */
function switchNetwork(on) {
  const { execFile } = require('child_process')
  const names = ['dovecot', 'mailpit', 'radicale'].map((s) => `${process.env.DEMO_DOCKER}-${s}`)
  return new Promise((resolve, reject) =>
    execFile('docker', on ? ['start', ...names] : ['stop', '-t', '0', ...names], (error) => (error ? reject(error) : setTimeout(resolve, on ? 3000 : 500))),
  )
}
