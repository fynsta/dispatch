window.demo = (() => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const $ = (selector) => document.querySelector(selector)

  async function until(what, ready, ms = 20000) {
    for (const end = Date.now() + ms; ; await sleep(100)) {
      const value = await ready()
      if (value) return value
      if (Date.now() > end) throw new Error(`Waited in vain for ${what}`)
    }
  }

  let acting = 0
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

  async function say(text, hold = 0) {
    caption.style.opacity = 0
    if (text) await sleep(250)
    caption.textContent = text
    caption.style.opacity = text ? 1 : 0
    await sleep(hold)
  }

  function showKey(label) {
    key.textContent = label
    key.style.opacity = 1
  }
  const hideKey = () => (key.style.opacity = 0)

  async function press(label, fire) {
    showKey(label)
    await sleep(350)
    fire()
    await sleep(700)
    hideKey()
    await sleep(250)
  }

  const isDark = () => matchMedia('(prefers-color-scheme: dark)').matches
  const between = ([fromX, fromY], [toX, toY], share) => [fromX + (toX - fromX) * share, fromY + (toY - fromY) * share]

  const realm = (node) => (node.ownerDocument ?? node).defaultView ?? window
  const keydown = (target, k, modifiers = {}) => target.dispatchEvent(new (realm(target).KeyboardEvent)('keydown', { key: k, bubbles: true, cancelable: true, ...modifiers }))

  function setValue(el, value, caret) {
    if (el.isContentEditable) el.value = value
    else Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value)
    if (caret !== undefined && el.type !== 'email') el.setSelectionRange?.(caret, caret)
    el.dispatchEvent(new (realm(el).Event)('input', { bubbles: true }))
  }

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
    for (const c of text) {
      const start = el.selectionStart ?? el.value.length
      setValue(el, el.value.slice(0, start) + c + el.value.slice(el.selectionEnd ?? start), start + c.length)
      await sleep(c === '\n' ? 180 : speed)
    }
  }

  async function palette(command) {
    await press('⌘K', () => keydown(document.body, 'k', { metaKey: true }))
    const input = await until('the palette', () => $('.palette-input input'), 5000)
    await typeIn(input, command, 30)
    await sleep(300)
    await press('↵', () => keydown(input, 'Enter'))
  }

  function paste(el, data) {
    const view = realm(el)
    const clipboard = new view.DataTransfer()
    for (const [type, value] of Object.entries(data)) clipboard.setData(type, value)
    el.focus()
    el.dispatchEvent(new view.ClipboardEvent('paste', { clipboardData: clipboard, bubbles: true, cancelable: true }))
  }

  async function reveal(el) {
    const before = el.getBoundingClientRect().top
    el.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    if (el.getBoundingClientRect().top !== before || before < 0 || before > innerHeight) await sleep(500)
  }

  function rectOf(el) {
    const r = el.getBoundingClientRect()
    const frame = realm(el).frameElement
    if (!frame) return r
    const f = frame.getBoundingClientRect()
    return { left: r.left + f.left, top: r.top + f.top, width: r.width, height: r.height }
  }

  const mouse = (type, x, y, button) => console.log(`demo-mouse:${x} ${y} ${type} ${button}`)
  const mouseTo = (x, y) => mouse('mouseMoved', x, y, 'none')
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

  async function wheel(el, dy, dx = 0) {
    const r = rectOf(el)
    const x = r.left + r.width / 2
    const y = (Math.max(r.top, 0) + Math.min(r.top + r.height, innerHeight)) / 2
    pointerTo(x, y)
    await sleep(300)
    console.log(`demo-wheel:${x} ${y} ${dx} ${dy}`)
    await sleep(600)
  }

  async function pressOn(el, more) {
    pointer.style.transform = 'scale(.85)'
    await sleep(120)
    pointer.style.transform = ''
    const [clientX, clientY] = middleOf(el)
    const at = { bubbles: true, cancelable: true, clientX, clientY, ...more }
    el.dispatchEvent(new (realm(el).PointerEvent)('pointerdown', { ...at, pointerType: 'mouse' }))
    return { at, pressed: el.dispatchEvent(new (realm(el).MouseEvent)('mousedown', at)) }
  }

  async function click(el, hold = {}) {
    const { label, ...modifiers } = hold
    if (!el) throw new Error('Nothing to click')
    await pointAt(el)
    if (label) showKey(label), await sleep(400)
    const { at, pressed } = await pressOn(el, modifiers)
    if (pressed) el.focus?.({ focusVisible: false })
    if (Object.keys(modifiers).length) el.dispatchEvent(new (realm(el).MouseEvent)('click', at))
    else el.click()
    await sleep(500)
    if (label) hideKey()
    pointer.style.opacity = 0
  }

  async function rightClick(el) {
    if (!el) throw new Error('Nothing to right-click')
    await pointAt(el)
    const { at } = await pressOn(el, { button: 2 })
    el.dispatchEvent(new (realm(el).MouseEvent)('contextmenu', at))
    await sleep(500)
  }

  async function drag(el, dx, dy = 0, hold = {}) {
    const { label, ...modifiers } = hold
    if (!el) throw new Error('Nothing to drag')
    await pointAt(el)
    const [x, y] = middleOf(el)
    const stops = Array.isArray(dx) ? dx : [dx]
    let at = [0, 0]
    const fire = (type) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, clientX: x + at[0], clientY: y + at[1], ...modifiers }))
    if (label) showKey(label)
    const moving = pointer.style.transition
    pointer.style.transition = 'transform .12s'
    pointer.style.transform = 'scale(.85)'
    fire('pointerdown')
    for (const stop of stops) {
      const from = at
      const to = [stop, stops.length > 1 ? 0 : dy]
      for (let step = 1; step <= 30; step++) {
        at = between(from, to, step / 30)
        fire('pointermove')
        pointerTo(x + at[0], y + at[1])
        await sleep(25)
      }
      if (stops.length > 1) await sleep(500)
    }
    fire('pointerup')
    if (label) hideKey()
    pointer.style.transform = ''
    await sleep(400)
    pointer.style.transition = moving
    pointer.style.opacity = 0
  }

  async function sweep(start, ...stops) {
    pointerTo(...start)
    await sleep(500)
    mouse('mousePressed', ...start, 'left')
    let at = start
    for (const stop of stops) {
      const from = at
      for (let step = 1; step <= 30; step++) {
        at = between(from, stop, step / 30)
        placePointer(...at)
        mouse('mouseMoved', ...at, 'left')
        await sleep(25)
      }
      await sleep(500)
    }
    mouse('mouseReleased', ...at, 'left')
    pointer.style.opacity = 0
    await sleep(400)
  }

  async function dragFile(path, stops, end = 'drop') {
    const points = stops.map((stop) => (Array.isArray(stop) ? stop : middleOf(stop)))
    const send = (type, [x, y]) => console.log(`demo-filedrag:${type} ${x} ${y} ${path}`)
    placePointer(...points[0])
    send('dragEnter', points[0])
    let at = points[0]
    for (const point of end === 'leave' ? [...points, [innerWidth + 20, points.at(-1)[1]]] : points) {
      const from = at
      for (let step = 1; step <= 20; step++) {
        at = between(from, point, step / 20)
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

  function scoped(doc) {
    const view = doc.defaultView
    const $ = (selector) => doc.querySelector(selector)
    const button = (re) => [...doc.querySelectorAll('button')].find((b) => re.test(b.textContent) || re.test(b.getAttribute('aria-label') ?? ''))
    const row = (re) => [...doc.querySelectorAll('.list-row')].find((r) => re.test(r.textContent))
    const heading = () => doc.querySelector('header h1, header .back-to-list > span')?.firstChild?.textContent ?? ''
    const menu = () => [...doc.querySelectorAll('.context-menu button')].map((b) => b.textContent.trim())
    const menuItem = (label) => [...doc.querySelectorAll('.context-menu button')].find((b) => (label instanceof RegExp ? label.test(b.textContent) : b.textContent.startsWith(label)))
    const paletteItems = () => [...doc.querySelectorAll('.palette-item')].map((i) => i.textContent.trim())
    const field = (label) => [...doc.querySelectorAll('.composer .field')].find((f) => f.querySelector('span')?.textContent === label)?.querySelector('input')
    const recipients = (label) => {
      const input = field(label)
      const chips = [...(input?.parentElement.querySelectorAll('.recipient') ?? [])].map((c) => {
        const name = c.querySelector('.recipient-name').textContent
        return name === c.title ? name : `${name} <${c.title}>`
      })
      return [...chips, input?.value].filter(Boolean).join(', ')
    }
    const body = () => $('.composer .rich-text')
    function top() {
      const b = body()
      b.focus()
      b.setSelectionRange(0, 0)
      return b
    }
    const keyHere = (k, modifiers) => keydown(doc.activeElement ?? doc.body, k, modifiers)

    function pickFiles(...names) {
      const input = $('.composer input[type=file]')
      input.click = () => {
        const files = new view.DataTransfer()
        for (const n of names) files.items.add(new view.File([`Contents of ${n}`], n, { type: n.endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream' }))
        input.files = files.files
        input.dispatchEvent(new view.Event('change', { bubbles: true }))
      }
    }
    return { $, button, row, heading, menu, menuItem, paletteItems, field, recipients, body, top, keyHere, pickFiles }
  }
  const { button, row, heading, menu, menuItem, paletteItems, field, recipients, body, top, keyHere, pickFiles } = scoped(document)

  async function compose() {
    await press('C', () => keydown(document.body, 'c'))
    return until('the composer', body, 5000)
  }

  const sent = () => sleep(6500)

  const token = sessionStorage.getItem('token') ?? ''
  const opened = []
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

  async function nextWindow(timeout = 10000) {
    await until('a window to open', () => opened.length > given, timeout)
    return opened[given++]
  }

  async function showWindow(id, { left, top, width, height }) {
    const dark = isDark()
    const frame = document.createElement('div')
    frame.style.cssText = `position:absolute;left:${left}px;top:${top}px;width:${width}px;height:${height}px;display:flex;flex-direction:column;border-radius:11px;overflow:hidden;pointer-events:auto;box-shadow:0 0 0 1px ${dark ? 'rgba(255,255,255,.14)' : 'rgba(0,0,0,.18)'},0 22px 70px rgba(0,0,0,.45);opacity:0;transform:scale(.96);transition:opacity .25s,transform .25s`
    const bar = document.createElement('div')
    bar.style.cssText = `flex:none;height:28px;display:flex;align-items:center;justify-content:center;position:relative;background:${dark ? '#2b2f33' : '#ececec'};color:${dark ? '#d8dde2' : '#333'};font-size:13px;font-weight:600`
    bar.innerHTML = ['#ff5f57', '#febc2e', '#28c840'].map((c, i) => `<span style="position:absolute;left:${10 + i * 20}px;width:12px;height:12px;border-radius:50%;background:${c}"></span>`).join('') + '<span class="title">New message</span>'
    const page = document.createElement('iframe')
    page.style.cssText = `flex:1;border:0;width:100%;background:${dark ? '#12171b' : '#fff'}`
    const main = mains.has(id)
    page.src = `/?token=${encodeURIComponent(token)}&${main ? 'main' : 'window'}=${encodeURIComponent(id)}${mains.get(id) ? '&poppedOut=1' : ''}`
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
  const notified = []
  const banners = new Map()
  const stack = document.createElement('div')
  stack.style.cssText = 'position:absolute;top:12px;right:12px;width:360px;display:flex;flex-direction:column;gap:8px'
  desk.append(stack)

  function showNotification({ id, title, subtitle, body, icon, actions = [] }) {
    notified.push({ title, subtitle, body, actions })
    const dark = isDark()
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

  const notifications = () => [...notified]

  const dismissNotifications = () => [...banners.keys()].forEach(hideNotification)

  const showing = (id) => shown.has(id)
  const inWindow = (win) => scoped(win.document)

  async function shot(name) {
    await sleep(600)
    console.log(`demo-shot:${name}`)
    await sleep(300)
  }

  const pdfs = []
  let taken = 0
  const saved = (pdf) => pdfs.push(pdf)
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
  async function showPage(pdf) {
    if (pdf) paper.src = pdf.image
    sheet.style.opacity = pdf ? 1 : 0
    await sleep(350)
  }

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

  const network = (on) => ask('network', on)
  const deliver = (message) => ask('deliver', message)

  function provider(path, method = 'GET') {
    if (!window.demoProviders) throw new Error('Google’s and Microsoft’s stand-ins need PROVIDERS=1')
    return ask('providers', { path, method })
  }

  const reminders = (add = null) => ask('reminders', add)
  const spotlight = (query) => ask('spotlight', query)
  const shortcut = (what, query = {}) => ask('shortcut', { what, query })

  async function fileOf(path, name = path.split('/').at(-1), type = '') {
    const content = await ask('file', path)
    return new File([Uint8Array.from(atob(content), (c) => c.charCodeAt(0))], name, { type })
  }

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
  async function speak(seconds, after = 1.2) {
    window.dispatchSpeaking(true)
    await sleep(seconds * 1000)
    window.dispatchSpeaking(false)
    await sleep(after * 1000)
  }

  function menuBarPopover() {
    const frame = Object.assign(document.createElement('iframe'), { src: '/?menubar=1' })
    Object.assign(frame.style, { position: 'fixed', top: '16px', right: '16px', width: '380px', height: 0, maxHeight: '440px', border: 0, borderRadius: '10px', zIndex: 9999, boxShadow: '0 0 0 1px #8886, 0 12px 40px #0004' })
    document.body.append(frame)
    setInterval(() => (frame.style.height = `${Math.ceil(frame.contentDocument?.querySelector('.menubar')?.getBoundingClientRect().height ?? 0)}px`), 30)
    return frame
  }

  const guest = (action) => ask('guest', action)

  const savedContacts = () => provider('/created')
  const slowDown = (delays) => provider(`/slow-down?${new URLSearchParams(delays)}`, 'POST')
  const contactChanged = ({ account, email, ...change }) => provider(`/contact?${new URLSearchParams({ account, email, ...change })}`, 'POST')

  return {
    ...{ sleep, until, $, shot, savedContacts, contactChanged, slowDown, answer, guest, fileOf, reminders, spotlight, shortcut, keydown, keyHere, setValue, paste, button, row, heading, menu, menuItem, paletteItems, field, recipients, body, top, pickFiles, saved, nextPdf, network, deliver, act, nextWindow, showing, inWindow, sent, notifications, dismissNotifications, menuBarPopover },
    ...Object.fromEntries(Object.entries({ say, press, typeIn, palette, reveal, pointAt, wheel, click, rightClick, drag, sweep, dragFile, showPage, showWindow, consent, speak, compose }).map(([name, fn]) => [name, act(fn)])),
  }
})()
