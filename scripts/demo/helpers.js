// What a driver acts with, put in the page as window.demo before it runs: captions and the keys pressed drawn over
// the app, a pointer that moves to what it clicks, typing a character at a time, and the composer's fields.
// Keys are dispatched as KeyboardEvents; ↵ on a focused button is a click, as synthetic keys don't press buttons.
// While a helper acts, record.cjs films every frame; in the driver's other waits, a picture that stays still for long is cut.
window.demo = (() => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const $ = (selector) => document.querySelector(selector)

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

  /** A keydown on `target`, as typed: keydown(document.body, 'c'), keydown(el, 'Enter', { metaKey: true }). */
  const keydown = (target, k, modifiers = {}) => target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...modifiers }))
  /** A keydown where focus is. */
  const keyHere = (k, modifiers) => keydown(document.activeElement ?? document.body, k, modifiers)

  /** Sets an input's value so React sees the change. */
  function setValue(el, value) {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }

  /** Types `text` into an input or text area at its caret, a character at a time. */
  async function typeIn(el, text, speed = 40) {
    el.focus()
    const start = el.selectionStart ?? el.value.length
    const before = el.value.slice(0, start)
    const after = el.value.slice(el.selectionEnd ?? start)
    for (let i = 1; i <= text.length; i++) {
      setValue(el, before + text.slice(0, i) + after)
      el.setSelectionRange?.(before.length + i, before.length + i)
      await sleep(text[i - 1] === '\n' ? 180 : speed)
    }
  }

  /** Scrolls `el` into view where a list (the sidebar, say) has it below the fold of the window filmed. */
  async function reveal(el) {
    const before = el.getBoundingClientRect().top
    el.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    if (el.getBoundingClientRect().top !== before || before < 0 || before > innerHeight) await sleep(500)
  }

  /** Moves the pointer onto `el`, scrolled into view. */
  async function pointAt(el) {
    await reveal(el)
    const r = el.getBoundingClientRect()
    pointer.style.opacity = 1
    pointer.style.left = `${r.left + r.width / 2 - 4}px`
    pointer.style.top = `${r.top + r.height / 2 - 2}px`
    await sleep(900)
  }

  /** Moves the pointer onto `el` and clicks it. */
  async function click(el) {
    if (!el) throw new Error('Nothing to click')
    await pointAt(el)
    pointer.style.transform = 'scale(.85)'
    await sleep(120)
    pointer.style.transform = ''
    el.click()
    await sleep(500)
    pointer.style.opacity = 0
  }

  /** The first button whose text matches. */
  const button = (re) => [...document.querySelectorAll('button')].find((b) => re.test(b.textContent))
  /** The conversation row whose text matches. */
  const row = (re) => [...document.querySelectorAll('.row')].find((r) => re.test(r.textContent))
  /** A composer field by its label: To, Cc, Bcc, Subject. */
  const field = (label) => [...document.querySelectorAll('.composer .field')].find((f) => f.querySelector('span')?.textContent === label)?.querySelector('input')
  /** The composer's text. */
  const body = () => $('.composer textarea')
  /** Puts the caret at the top of the composer's text, above the signature and any quote. */
  function top() {
    const b = body()
    b.focus()
    b.setSelectionRange(0, 0)
    return b
  }

  /**
   * The file picker can't open offscreen (and a native dialog would land on the user's screen): from now on, a click
   * that opens the composer's picker chooses these files instead, as picking them would.
   */
  function pickFiles(...names) {
    const input = $('.composer input[type=file]')
    input.click = () => {
      const files = new DataTransfer()
      for (const n of names) files.items.add(new File([`Contents of ${n}`], n, { type: n.endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream' }))
      input.files = files.files
      input.dispatchEvent(new Event('change', { bubbles: true }))
    }
  }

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
    for (let waited = 0; pdfs.length === taken; waited += 100) {
      if (waited > timeout) throw new Error('No PDF was made')
      await sleep(100)
    }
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

  // The mail servers going away and coming back, as record.cjs does it and says when it is done.
  let switched = null
  /** Cuts the mail servers off, as a lost connection would (`false`), or brings them back (`true`), and waits until it is so. */
  async function network(on) {
    const done = new Promise((resolve) => (switched = resolve))
    console.log(`demo-network:${on ? 'on' : 'off'}`)
    await done
  }
  const networked = () => switched?.()

  return {
    ...{ sleep, $, shot, keydown, keyHere, setValue, button, row, field, body, top, pickFiles, saved, nextPdf, network, networked, act },
    ...Object.fromEntries(Object.entries({ say, press, typeIn, reveal, pointAt, click, showPage }).map(([name, fn]) => [name, act(fn)])),
  }
})()
