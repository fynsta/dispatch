// What a driver acts with, put in the page as window.demo before it runs: captions and the keys pressed drawn over
// the app, a pointer that moves to what it clicks, typing a character at a time, and the composer's fields.
// Keys are dispatched as KeyboardEvents; ↵ on a focused button is a click, as synthetic keys don't press buttons.
// A draft's window of its own shows over the app as the Mac would show it (nextWindow, showWindow); inWindow(win) gives
// the same helpers for the page in it.
// While a helper acts, record.cjs films every frame; in the driver's other waits, a picture that stays still for long is cut.
window.demo = (() => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const $ = (selector) => document.querySelector(selector)

  /** What `ready()` gives once it gives something, asked every 100 ms; after `ms` it fails, saying it waited in vain for `what`. */
  async function until(what, ready, ms = 20000) {
    for (const end = Date.now() + ms; ; await sleep(100)) {
      const value = await ready()
      if (value) return value
      if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
    }
  }

  let acting = 0
  /** `fn`, filmed in full while it runs, as a caption held to be read is. */
  const act =
    (fn) =>
    async (...args) => {
      console.log(`demo-acting:${++acting}`)
      try {
        return await fn(...args)
      } finally {
        console.log(`demo-acting:${--acting}`)
      }
    }

  const layer = document.createElement('div')
  layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:99999;font-family:-apple-system,sans-serif'
  const pill = 'background:#f4f7fa;color:#11161a;font-weight:600;box-shadow:0 6px 24px rgba(0,0,0,.35);opacity:0'
  const caption = document.createElement('div')
  caption.style.cssText = `position:absolute;bottom:12px;left:50%;transform:translateX(-50%);padding:9px 20px;border-radius:999px;font-size:17px;white-space:nowrap;transition:opacity .25s;${pill}`
  const key = document.createElement('div')
  key.style.cssText = `position:absolute;bottom:62px;right:36px;padding:8px 18px;border-radius:12px;font-size:26px;min-width:40px;text-align:center;transition:opacity .2s;${pill}`
  const pointer = document.createElement('div')
  pointer.innerHTML = '<svg width="26" height="26" viewBox="0 0 24 24"><path d="M4 2l16 10-7 1.5L9.5 21z" fill="#fff" stroke="#111" stroke-width="1.5" stroke-linejoin="round"/></svg>'
  pointer.style.cssText = 'position:absolute;left:90%;top:90%;opacity:0;transition:left .7s cubic-bezier(.3,.8,.3,1),top .7s cubic-bezier(.3,.8,.3,1),transform .12s'
  layer.append(caption, key, pointer)
  document.documentElement.append(layer)

  /** Shows a caption along the bottom (an empty one hides it), then waits `hold` ms. */
  async function say(text, hold = 0) {
    caption.style.opacity = 0
    if (text) await sleep(250)
    caption.textContent = text
    caption.style.opacity = text ? 1 : 0
    await sleep(hold)
  }

  /** Shows `label` (such as ⌘↵) as the key pressed, and does `fire` while it shows. */
  async function press(label, fire) {
    key.textContent = label
    key.style.opacity = 1
    await sleep(350)
    fire()
    await sleep(700)
    key.style.opacity = 0
    await sleep(250)
  }

  /** The window, this one or a draft's, that `node` is in, for its own kinds of event. */
  const realm = (node) => (node.ownerDocument ?? node).defaultView ?? window
  /** A keydown on `target`, as typed: keydown(document.body, 'c'), keydown(el, 'Enter', { metaKey: true }). */
  const keydown = (target, k, modifiers = {}) => target.dispatchEvent(new (realm(target).KeyboardEvent)('keydown', { key: k, bubbles: true, cancelable: true, ...modifiers }))

  /**
   * Sets an input's value so React sees the change, with the caret at `caret` by then, as typing leaves it. The composer's
   * text (Editor.tsx) takes a value as a text area does, its Markdown.
   */
  function setValue(el, value, caret) {
    if (el.isContentEditable) el.value = value
    else Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value)
    // An email field has no caret to set, and throws when asked to.
    if (caret !== undefined && el.type !== 'email') el.setSelectionRange?.(caret, caret)
    el.dispatchEvent(new (realm(el).Event)('input', { bubbles: true }))
  }

  /**
   * Types `text` into an input or text area at its caret, a character at a time. In the composer's text each goes in as
   * typed there, so Markdown typed formats as it would (**so** turns bold), and ↵ is the key.
   */
  async function typeIn(el, text, speed = 40) {
    el.focus()
    if (el.isContentEditable) {
      for (const c of text) {
        if (c === '\n') keydown(el, 'Enter')
        else el.ownerDocument.execCommand('insertText', false, c)
        await sleep(c === '\n' ? 180 : speed)
      }
      return
    }
    // Each at the caret as it is by then: a field may take what was typed away, as a recipients field makes it a chip.
    for (const c of text) {
      const start = el.selectionStart ?? el.value.length
      setValue(el, el.value.slice(0, start) + c + el.value.slice(el.selectionEnd ?? start), start + c.length)
      await sleep(c === '\n' ? 180 : speed)
    }
  }

  /** Runs a command from ⌘K: opens the palette, types `command` and presses ↵ on what it finds first. */
  async function palette(command) {
    await press('⌘K', () => keydown(document.body, 'k', { metaKey: true }))
    const input = await until('the palette', () => $('.palette-input input'), 5000)
    await typeIn(input, command, 30)
    await sleep(300)
    await press('↵', () => keydown(input, 'Enter'))
  }

  /** Pastes into `el` what the clipboard would hold, by type: { 'text/plain': …, 'text/html': … }, as ⌘V would. */
  function paste(el, data) {
    const view = realm(el)
    const clipboard = new view.DataTransfer()
    for (const [type, value] of Object.entries(data)) clipboard.setData(type, value)
    el.focus()
    el.dispatchEvent(new view.ClipboardEvent('paste', { clipboardData: clipboard, bubbles: true, cancelable: true }))
  }

  /** Scrolls `el` into view where a list (the sidebar, say) has it below the fold of the window filmed. */
  async function reveal(el) {
    const before = el.getBoundingClientRect().top
    el.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    if (el.getBoundingClientRect().top !== before || before < 0 || before > innerHeight) await sleep(500)
  }

  /** Where `el` is in this page, also in a draft's window over it. */
  function rectOf(el) {
    const r = el.getBoundingClientRect()
    const frame = realm(el).frameElement
    if (!frame) return r
    const f = frame.getBoundingClientRect()
    return { left: r.left + f.left, top: r.top + f.top, width: r.width, height: r.height }
  }

  /** The drawn pointer alone moves no real mouse, so what shows on hover wouldn't: this moves the real one with it (see record.cjs). */
  const mouseTo = (x, y) => console.log(`demo-mouse:${x} ${y}`)
  /** Shows the drawn pointer with its tip at (x, y). */
  function placePointer(x, y) {
    pointer.style.opacity = 1
    pointer.style.left = `${x - 4}px`
    pointer.style.top = `${y - 2}px`
  }
  const pointerTo = (x, y) => (placePointer(x, y), mouseTo(x, y))
  function middleOf(el) {
    const r = rectOf(el)
    return [r.left + r.width / 2, r.top + r.height / 2]
  }

  /**
   * Moves the pointer onto `el`, scrolled into view, and the mouse with it, and rests there for `hold` ms: pointing alone
   * shows what shows on hover. `pointAt(null)` takes both away.
   */
  async function pointAt(el, hold = 900) {
    if (!el) {
      pointer.style.opacity = 0
      mouseTo(1, 1)
      return sleep(300)
    }
    await reveal(el)
    pointerTo(...middleOf(el))
    await sleep(hold)
  }

  /**
   * Scrolls with the wheel over `el`, `dy` down and `dx` across, as a trackpad gesture of its own does: a real wheel event
   * (see record.cjs), which scrolls what the browser picks under the pointer, where a synthetic one would scroll nothing.
   */
  async function wheel(el, dy, dx = 0) {
    const r = rectOf(el)
    // The middle of what shows of it, as a frame taller than the window has its own middle below it.
    const x = r.left + r.width / 2
    const y = (Math.max(r.top, 0) + Math.min(r.top + r.height, innerHeight)) / 2
    pointerTo(x, y)
    await sleep(300)
    console.log(`demo-wheel:${x} ${y} ${dx} ${dy}`)
    await sleep(600)
  }

  /**
   * Presses the pointer down on `el`'s middle with `more` (a button, keys held), as a click starts. Gives the mouse
   * event's fields, and whether mousedown went on, which a page cancels to keep focus where it is.
   */
  async function pressOn(el, more) {
    pointer.style.transform = 'scale(.85)'
    await sleep(120)
    pointer.style.transform = ''
    const [clientX, clientY] = middleOf(el)
    const at = { bubbles: true, cancelable: true, clientX, clientY, ...more }
    el.dispatchEvent(new (realm(el).PointerEvent)('pointerdown', { ...at, pointerType: 'mouse' }))
    return { at, pressed: el.dispatchEvent(new (realm(el).MouseEvent)('mousedown', at)) }
  }

  /** Moves the pointer onto `el` and clicks it; `hold` ({ altKey: true, label: '⌥' }, say) holds keys, as `drag` does. */
  async function click(el, hold = {}) {
    const { label, ...modifiers } = hold
    if (!el) throw new Error('Nothing to click')
    await pointAt(el)
    if (label) (key.textContent = label), (key.style.opacity = 1), await sleep(400)
    const { at, pressed } = await pressOn(el, modifiers)
    // A real click moves focus to what it clicks, so a focus ring follows it, unless pressing it says not to, as the
    // composer's toolbar does to keep the caret in the text.
    if (pressed) el.focus?.()
    if (Object.keys(modifiers).length) el.dispatchEvent(new (realm(el).MouseEvent)('click', at))
    else el.click()
    await sleep(500)
    if (label) key.style.opacity = 0
    pointer.style.opacity = 0
  }

  /** Moves the pointer onto `el` and right-clicks it, which opens its menu. */
  async function rightClick(el) {
    if (!el) throw new Error('Nothing to right-click')
    await pointAt(el)
    const { at } = await pressOn(el, { button: 2 })
    el.dispatchEvent(new (realm(el).MouseEvent)('contextmenu', at))
    await sleep(500)
  }

  /**
   * Presses on `el` and drags it `dx` across and `dy` down with the pointer, as a sash between panels is dragged. `hold`
   * ({ altKey: true, label: '⌥' }, say) holds keys through the drag, its label showing as a key pressed.
   */
  async function drag(el, dx, dy = 0, hold = {}) {
    const { label, ...modifiers } = hold
    if (!el) throw new Error('Nothing to drag')
    await pointAt(el)
    const [x, y] = middleOf(el)
    // `dx` may be a list of stops, gone through in one hold: [260, 0, 260] drags out, back and out again.
    const stops = Array.isArray(dx) ? dx : [dx]
    let at = [0, 0]
    const fire = (type) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, clientX: x + at[0], clientY: y + at[1], ...modifiers }))
    if (label) (key.textContent = label), (key.style.opacity = 1)
    const moving = pointer.style.transition
    pointer.style.transition = 'transform .12s'
    pointer.style.transform = 'scale(.85)'
    fire('pointerdown')
    for (const stop of stops) {
      const [fromX, fromY] = at
      const toY = stops.length > 1 ? 0 : dy
      for (let step = 1; step <= 30; step++) {
        at = [fromX + ((stop - fromX) * step) / 30, fromY + ((toY - fromY) * step) / 30]
        fire('pointermove')
        pointerTo(x + at[0], y + at[1])
        await sleep(25)
      }
      if (stops.length > 1) await sleep(500)
    }
    fire('pointerup')
    if (label) key.style.opacity = 0
    pointer.style.transform = ''
    await sleep(400)
    pointer.style.transition = moving
    pointer.style.opacity = 0
  }

  /**
   * Drags a file of this checkout in from outside the window, as from Finder, over each of `stops` (an element, or [x, y]),
   * and ends it: `'drop'` on the last, `'leave'` out past the window's right edge, or `'cancel'` where it is. Chromium
   * hit-tests it as a real drag, into a message's frame too (see record.cjs).
   */
  async function dragFile(path, stops, end = 'drop') {
    const points = stops.map((stop) => (Array.isArray(stop) ? stop : middleOf(stop)))
    const send = (type, [x, y]) => console.log(`demo-filedrag:${type} ${x} ${y} ${path}`)
    placePointer(...points[0])
    send('dragEnter', points[0])
    let at = points[0]
    for (const point of end === 'leave' ? [...points, [innerWidth + 20, points.at(-1)[1]]] : points) {
      const [fromX, fromY] = at
      for (let step = 1; step <= 20; step++) {
        at = [fromX + ((point[0] - fromX) * step) / 20, fromY + ((point[1] - fromY) * step) / 20]
        send('dragOver', at)
        placePointer(...at)
        await sleep(25)
      }
      await sleep(500)
    }
    send(end === 'drop' ? 'drop' : 'dragCancel', at)
    pointer.style.opacity = 0
    await sleep(400)
  }

  /** The helpers that look for things in a page, for this one or the page in a draft's window. */
  function scoped(doc) {
    const view = doc.defaultView
    const $ = (selector) => doc.querySelector(selector)
    /** The first button whose text, or label for an icon's, matches. */
    const button = (re) => [...doc.querySelectorAll('button')].find((b) => re.test(b.textContent) || re.test(b.getAttribute('aria-label') ?? ''))
    /** The conversation row whose text matches. */
    const row = (re) => [...doc.querySelectorAll('.list-row')].find((r) => re.test(r.textContent))
    /** What the menu open (a right-click's) offers, as its buttons say it. */
    const menu = () => [...doc.querySelectorAll('.context-menu button')].map((b) => b.textContent.trim())
    /** The open menu's item that says `label` first, or whose text matches it as a regular expression. */
    const menuItem = (label) => [...doc.querySelectorAll('.context-menu button')].find((b) => (label instanceof RegExp ? label.test(b.textContent) : b.textContent.startsWith(label)))
    /** What ⌘K offers now, each item's text. */
    const paletteItems = () => [...doc.querySelectorAll('.palette-item')].map((i) => i.textContent.trim())
    /** A composer field by its label: To, Cc, Bcc, Subject. */
    const field = (label) => [...doc.querySelectorAll('.composer .field')].find((f) => f.querySelector('span')?.textContent === label)?.querySelector('input')
    /** The recipients in To, Cc or Bcc as a line: each chip's name and address, then what is typed after them. */
    const recipients = (label) => {
      const input = field(label)
      const chips = [...(input?.parentElement.querySelectorAll('.recipient') ?? [])].map((c) => {
        const name = c.querySelector('.recipient-name').textContent
        return name === c.title ? name : `${name} <${c.title}>`
      })
      return [...chips, input?.value].filter(Boolean).join(', ')
    }
    /** The composer's text. */
    const body = () => $('.composer .rich-text')
    /** Puts the caret at the top of the composer's text, above the signature and any quote. */
    function top() {
      const b = body()
      b.focus()
      b.setSelectionRange(0, 0)
      return b
    }
    /** A keydown where focus is. */
    const keyHere = (k, modifiers) => keydown(doc.activeElement ?? doc.body, k, modifiers)

    /**
     * The file picker can't open offscreen (and a native dialog would land on the user's screen): from now on, a click
     * that opens the composer's picker chooses these files instead, as picking them would.
     */
    function pickFiles(...names) {
      const input = $('.composer input[type=file]')
      input.click = () => {
        const files = new view.DataTransfer()
        for (const n of names) files.items.add(new view.File([`Contents of ${n}`], n, { type: n.endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream' }))
        input.files = files.files
        input.dispatchEvent(new view.Event('change', { bubbles: true }))
      }
    }
    return { $, button, row, menu, menuItem, paletteItems, field, recipients, body, top, keyHere, pickFiles }
  }
  const { button, row, menu, menuItem, paletteItems, field, recipients, body, top, keyHere, pickFiles } = scoped(document)

  /** Starts a new message with C, and gives its text once the composer shows. */
  async function compose() {
    await press('C', () => keydown(document.body, 'c'))
    return until('the composer', body, 5000)
  }

  /** Waits out Undo send's five seconds after sending, and a moment for the message to go. */
  const sent = () => sleep(6500)

  // Drafts' windows of their own, and more main windows, as the backend opens and closes them in a demo
  // (DISPATCH_WINDOWS=page): each shows over the app as the Mac would show it, with its title bar, and the page in it is the window's.
  const token = sessionStorage.getItem('token') ?? ''
  const opened = []
  // Main windows, by ID: whether each was opened at something, which it shows alone.
  const mains = new Map()
  let given = 0
  const shown = new Map()
  const desk = document.createElement('div')
  desk.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:99990;font-family:-apple-system,sans-serif'
  document.documentElement.append(desk)
  new EventSource('/api/events').onmessage = (e) => {
    const event = JSON.parse(e.data)
    if (event.type === 'demo-notification') return event.gone ? hideNotification(event.id) : showNotification(event)
    if (event.type !== 'demo-window') return
    if (event.main) mains.set(event.id, Boolean(event.link))
    if (event.open) opened.push(event.id)
    else hideWindow(event.id)
  }

  /** The ID of the next window opened, a draft's or a main one, that this has not returned yet, once it is. */
  async function nextWindow(timeout = 10000) {
    await until('a window to open', () => opened.length > given, timeout)
    return opened[given++]
  }

  /**
   * Shows the window `id` at `place` ({ left, top, width, height }, in pixels), and returns its page's window once it
   * shows its composer, or a main window its list.
   */
  async function showWindow(id, { left, top, width, height }) {
    const dark = matchMedia('(prefers-color-scheme: dark)').matches
    const frame = document.createElement('div')
    frame.style.cssText = `position:absolute;left:${left}px;top:${top}px;width:${width}px;height:${height}px;display:flex;flex-direction:column;border-radius:11px;overflow:hidden;pointer-events:auto;box-shadow:0 0 0 1px ${dark ? 'rgba(255,255,255,.14)' : 'rgba(0,0,0,.18)'},0 22px 70px rgba(0,0,0,.45);opacity:0;transform:scale(.96);transition:opacity .25s,transform .25s`
    const bar = document.createElement('div')
    bar.style.cssText = `flex:none;height:28px;display:flex;align-items:center;justify-content:center;position:relative;background:${dark ? '#2b2f33' : '#ececec'};color:${dark ? '#d8dde2' : '#333'};font-size:13px;font-weight:600`
    bar.innerHTML = ['#ff5f57', '#febc2e', '#28c840'].map((c, i) => `<span style="position:absolute;left:${10 + i * 20}px;width:12px;height:12px;border-radius:50%;background:${c}"></span>`).join('') + '<span class="title">New message</span>'
    const page = document.createElement('iframe')
    page.style.cssText = `flex:1;border:0;width:100%;background:${dark ? '#12171b' : '#fff'}`
    const main = mains.has(id)
    page.src = `/?token=${encodeURIComponent(token)}&${main ? 'main' : 'window'}=${encodeURIComponent(id)}${mains.get(id) ? '&focus=1' : ''}`
    frame.append(bar, page)
    desk.append(frame)
    const title = setInterval(() => (bar.querySelector('.title').textContent = page.contentDocument?.title || (main ? 'Dispatch' : 'New message')), 100)
    shown.set(id, { frame, title })
    await until(main ? 'the window’s app' : 'the window’s composer', () => page.contentDocument?.querySelector(main ? '.content header' : '.composer .rich-text'), 10000)
    requestAnimationFrame(() => ((frame.style.opacity = 1), (frame.style.transform = 'none')))
    await sleep(400)
    return page.contentWindow
  }

  function hideWindow(id) {
    const entry = shown.get(id)
    if (!entry) return
    shown.delete(id)
    clearInterval(entry.title)
    entry.frame.style.opacity = 0
    entry.frame.style.transform = 'scale(.96)'
    setTimeout(() => entry.frame.remove(), 300)
  }
  // Notifications as the backend shows them in a demo run with NOTIFY=1, stacked in the top right corner as the Mac
  // stacks its banners; `notified` keeps each one's text, for the driver to return.
  const notified = []
  const banners = new Map()
  const stack = document.createElement('div')
  stack.style.cssText = 'position:absolute;top:12px;right:12px;width:360px;display:flex;flex-direction:column;gap:8px'
  desk.append(stack)

  function showNotification({ id, title, subtitle, body, icon, actions = [] }) {
    notified.push({ title, subtitle, body, actions })
    const dark = matchMedia('(prefers-color-scheme: dark)').matches
    const banner = document.createElement('div')
    banner.style.cssText = `display:flex;gap:10px;padding:12px 14px;border-radius:16px;backdrop-filter:blur(30px);background:${dark ? 'rgba(48,52,56,.86)' : 'rgba(246,246,246,.88)'};color:${dark ? '#f2f4f6' : '#1d1d1f'};box-shadow:0 0 0 1px ${dark ? 'rgba(255,255,255,.12)' : 'rgba(0,0,0,.08)'},0 10px 30px rgba(0,0,0,.25);font-size:13px;line-height:1.3;opacity:0;transform:translateX(40px);transition:opacity .3s,transform .3s`
    const escaped = (value) => value.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)
    const text = (value, style) => (value ? `<div style="${style}">${escaped(value)}</div>` : '')
    const muted = dark ? 'rgba(242,244,246,.6)' : 'rgba(29,29,31,.6)'
    banner.innerHTML =
      (icon ? `<img src="${icon}" style="flex:none;width:36px;height:36px;border-radius:50%">` : '') +
      `<div style="min-width:0;flex:1">` +
      `<div style="display:flex;justify-content:space-between;gap:8px">${text(title, 'font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap')}<span style="color:${muted};font-size:12px;flex:none">now</span></div>` +
      text(subtitle, 'font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap') +
      text(body, 'display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden') +
      (actions.length
        ? `<div style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap">${actions.map((a) => `<span style="padding:3px 10px;border-radius:7px;background:${dark ? 'rgba(255,255,255,.12)' : 'rgba(0,0,0,.07)'};font-size:12px">${escaped(a)}</span>`).join('')}</div>`
        : '') +
      '</div>'
    stack.prepend(banner)
    banners.set(id, banner)
    requestAnimationFrame(() => ((banner.style.opacity = 1), (banner.style.transform = 'none')))
  }

  function hideNotification(id) {
    const banner = banners.get(id)
    if (!banner) return
    banners.delete(id)
    banner.style.opacity = 0
    setTimeout(() => banner.remove(), 300)
  }

  /** The notifications shown so far, each { title, subtitle, body, actions }, oldest first. */
  const notifications = () => [...notified]

  /** Takes every notification away, as dismissing them would. */
  const dismissNotifications = () => [...banners.keys()].forEach(hideNotification)

  /** Whether the draft window `id` still shows. */
  const showing = (id) => shown.has(id)
  /** The helpers for the page in a draft's window, as showWindow returns it. */
  const inWindow = (win) => scoped(win.document)

  /** Saves what shows now as <name>.png, when run.sh is given DEMO_SHOTS, after letting it settle. */
  async function shot(name) {
    await sleep(600)
    console.log(`demo-shot:${name}`)
    await sleep(300)
  }

  // The PDFs printing and Save as PDF made, as record.cjs hands them over: their name, size and first page as an image.
  const pdfs = []
  let taken = 0
  const saved = (pdf) => pdfs.push(pdf)
  /** The next PDF made that this has not returned yet, once it is. */
  async function nextPdf(timeout = 15000) {
    await until('a PDF', () => pdfs.length > taken, timeout)
    return pdfs[taken++]
  }

  const sheet = document.createElement('div')
  sheet.style.cssText = 'position:absolute;inset:0;background:rgba(10,14,18,.72);display:flex;align-items:center;justify-content:center;opacity:0;transition:opacity .3s'
  const paper = document.createElement('img')
  paper.style.cssText = 'max-height:84%;max-width:70%;background:#fff;box-shadow:0 12px 48px rgba(0,0,0,.5);border-radius:2px;margin-bottom:40px'
  sheet.append(paper)
  layer.prepend(sheet)
  /** Shows a PDF's first page over the app, as on paper; `null` takes it away. */
  async function showPage(pdf) {
    if (pdf) paper.src = pdf.image
    sheet.style.opacity = pdf ? 1 : 0
    await sleep(350)
  }

  // What the page can't do itself (Docker, the stand-ins, files of this checkout), asked of record.cjs, which `answer`s.
  const asked = new Map()
  let asks = 0
  function ask(kind, payload = null) {
    const id = ++asks
    console.log(`demo-ask:${id} ${kind} ${JSON.stringify(payload)}`)
    return new Promise((resolve, reject) => asked.set(id, { resolve, reject }))
  }
  function answer(id, value, error) {
    const waiting = asked.get(id)
    asked.delete(id)
    if (error) waiting?.reject(new Error(error))
    else waiting?.resolve(value)
  }

  /** Cuts the mail servers off, as a lost connection would (`false`), or brings them back (`true`), and waits until it is so. */
  const network = (on) => ask('network', on)
  /** Delivers a message to `to`'s inbox on the test servers, as another mail server would: { to, from, subject, text or html, headers }. */
  const deliver = (message) => ask('deliver', message)

  function provider(path, method = 'GET') {
    if (!window.demoProviders) throw new Error('Google’s and Microsoft’s stand-ins need PROVIDERS=1')
    return ask('providers', { path, method })
  }

  /**
   * Reminders' lists as they are now, [{ name, reminders: [{ title, due, done, … }] }]; with `add`, { list, title, day },
   * after adding a reminder to the list named, as the iPhone would through iCloud.
   */
  const reminders = (add = null) => ask('reminders', add)
  /** The items Spotlight holds whose subject or text has `query` in it: [{ id, subject, from, text, … }]. */
  const spotlight = (query) => ask('spotlight', query)
  /** What a Shortcuts action reads: shortcut('unread'), shortcut('find', { q: 'is:unread', limit: '5' }), shortcut('accounts'). */
  const shortcut = (what, query = {}) => ask('shortcut', { what, query })

  /** A file of this checkout, by its path from the top, as a File named `name`, to drop or pick: an archive to import, say. */
  async function fileOf(path, name = path.split('/').at(-1), type = '') {
    const content = await ask('file', path)
    return new File([Uint8Array.from(atob(content), (c) => c.charCodeAt(0))], name, { type })
  }

  // Google's or Microsoft's consent page, which signing in again opens in the browser: with PROVIDERS=1 the stand-ins in
  // providers/ keep it, and this draws it over the app, as the browser would show it, for the driver to allow.
  const WORDS = {
    'https://mail.google.com/': 'Read, compose, send, and permanently delete all your email from Gmail',
    'https://outlook.office.com/IMAP.AccessAsUser.All': 'Read and write access to your mail using IMAP',
    'https://www.googleapis.com/auth/contacts': 'See, edit, download, and permanently delete your contacts',
    'https://www.googleapis.com/auth/contacts.readonly': 'See and download your contacts',
    'https://www.googleapis.com/auth/contacts.other.readonly': 'See and download contact info automatically saved in your "Other contacts"',
    'https://www.googleapis.com/auth/gmail.settings.basic': 'See, edit, create, or change your email settings and filters in Gmail',
    'https://www.googleapis.com/auth/calendar.events': 'View and edit events on all your calendars',
    'https://www.googleapis.com/auth/calendar.calendarlist.readonly': 'See the list of Google calendars you’re subscribed to',
    'https://graph.microsoft.com/Contacts.Read': 'Read your contacts',
    'https://graph.microsoft.com/Contacts.ReadWrite': 'Have full access to your contacts',
    'https://graph.microsoft.com/Calendars.ReadWrite': 'Have full access to your calendars',
    'https://graph.microsoft.com/Mail.Send': 'Send mail as you',
    'https://www.googleapis.com/auth/tasks': 'Create, edit, organize, and delete all your tasks',
    'https://graph.microsoft.com/Tasks.ReadWrite': 'Create, read, update, and delete your tasks and task lists',
  }
  /**
   * Waits for Dispatch to open a provider's sign-in page, shows its consent screen over the app, and clicks Allow (or,
   * with `allow: false`, Cancel, which leaves it waiting). Returns what was asked: { provider, email, scopes }.
   */
  async function consent({ allow = true, timeout = 15000 } = {}) {
    const signIn = await until('Dispatch to open a sign-in page', () => provider('/pending'), timeout)
    const google = signIn.provider === 'google'
    const page = document.createElement('div')
    page.style.cssText = 'position:absolute;inset:0;background:rgba(10,14,18,.55);display:flex;align-items:center;justify-content:center;pointer-events:auto;opacity:0;transition:opacity .3s'
    const font = google ? '"Google Sans",Roboto,-apple-system,sans-serif' : '"Segoe UI",-apple-system,sans-serif'
    page.innerHTML = `
      <div style="width:520px;background:#fff;color:#1f1f1f;border-radius:${google ? 28 : 4}px;box-shadow:0 12px 48px rgba(0,0,0,.45);font-family:${font};overflow:hidden">
        <div style="padding:8px 14px;background:#eef1f4;color:#555;font-size:12px;font-family:-apple-system,sans-serif">🔒 ${google ? 'accounts.google.com' : 'login.microsoftonline.com'}</div>
        <div style="padding:28px 36px 24px">
          <div style="font-size:15px;color:#444;margin-bottom:14px">${google ? 'Sign in with Google' : 'Microsoft'}</div>
          <div style="font-size:24px;margin-bottom:8px">${google ? 'Dispatch wants access to your Google Account' : 'Permissions requested'}</div>
          <div style="font-size:14px;color:#444;margin-bottom:20px">${signIn.email}</div>
          <div style="font-size:14px;color:#444;margin-bottom:10px">${google ? 'This will allow Dispatch to:' : 'Dispatch would like to:'}</div>
          ${signIn.scopes.map((s) => `<div style="font-size:15px;padding:10px 0;border-top:1px solid #e3e3e3">${WORDS[s] ?? s}</div>`).join('')}
          <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:24px">
            <button data-answer="cancel" style="font:inherit;font-size:14px;padding:9px 22px;border-radius:${google ? 999 : 2}px;border:1px solid #c4c7c5;background:#fff;color:${google ? '#0b57d0' : '#1f1f1f'}">Cancel</button>
            <button data-answer="allow" style="font:inherit;font-size:14px;padding:9px 22px;border-radius:${google ? 999 : 2}px;border:0;background:${google ? '#0b57d0' : '#0067b8'};color:#fff">${google ? 'Allow' : 'Accept'}</button>
          </div>
        </div>
      </div>`
    layer.insertBefore(page, caption)
    await sleep(50)
    page.style.opacity = 1
    await sleep(1200)
    const button = page.querySelector(`[data-answer=${allow ? 'allow' : 'cancel'}]`)
    button.onclick = () => allow && provider(`/allow?id=${signIn.id}`, 'POST')
    await click(button)
    page.style.opacity = 0
    await sleep(300)
    page.remove()
    return { provider: signIn.provider, email: signIn.email, scopes: signIn.scopes }
  }
  /**
   * Speaks for `seconds`, then pauses `after` seconds, as dictation hears it: the tone record.cjs puts in the page, in place
   * of a microphone. The seed's `voice.phrases` say what each phrase is heard as, in turn.
   */
  async function speak(seconds, after = 1.2) {
    window.dispatchSpeaking(true)
    await sleep(seconds * 1000)
    window.dispatchSpeaking(false)
    await sleep(after * 1000)
  }

  /**
   * Does in someone else's browser, which record.cjs keeps offscreen, what `action` says: { go: address }, { fill: {
   * selector: value } } or { click: selector }. Returns { url, text, image } of the page then, whose picture
   * showPage(saw) shows over the app.
   */
  const guest = (action) => ask('guest', action)

  /** The contacts saved at the providers' stand-ins so far: { account, provider, name, email, organization } each. */
  const savedContacts = () => provider('/created')
  /** Changes a contact at a provider's stand-in as a phone would: the one with `email` in `account`, given a `title` or a `mobile` number. */
  const contactChanged = ({ account, email, ...change }) => provider(`/contact?${new URLSearchParams({ account, email, ...change })}`, 'POST')

  return {
    ...{ sleep, until, $, shot, savedContacts, contactChanged, answer, guest, fileOf, reminders, spotlight, shortcut, keydown, keyHere, setValue, paste, button, row, menu, menuItem, paletteItems, field, recipients, body, top, pickFiles, saved, nextPdf, network, deliver, act, nextWindow, showing, inWindow, sent, notifications, dismissNotifications },
    ...Object.fromEntries(Object.entries({ say, press, typeIn, palette, reveal, pointAt, wheel, click, rightClick, drag, dragFile, showPage, showWindow, consent, speak, compose }).map(([name, fn]) => [name, act(fn)])),
  }
})()
