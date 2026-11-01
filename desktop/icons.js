import { nativeImage, net, WebContentsView } from 'electron'
import { hueFor, initialsOf } from '../server/colors.js'
import { pictureOf } from '../server/contacts/pictures.js'
import { language } from '../server/words.js'

// The icons of notifications: someone's picture or initials for mail, a day's tile in the calendar's color for an event,
// a tick in the list's for a task. They are drawn on a canvas in a page of no window, which no window list counts, made at
// the first and closed once a minute passes without one; a notification waits no longer than WAIT for its icon, and comes
// without one after.
const SIZE = 256
const WAIT = 2_000
const IDLE = 60_000
// Dispatch's blue, as its icon has it, for a calendar or list of no color.
const BLUE = '#245acb'
// Pictures and initials drawn, by address, for as long as the window lasts.
const KEPT = 10 * 60_000

/** Draws one icon on a canvas of SIZE, in the page; given what `icon` says to draw, gives a data: URL. */
async function draw({ kind, size, ...it }) {
  const canvas = new OffscreenCanvas(size, size)
  const g = canvas.getContext('2d')
  const font = (weight, px) => `${weight} ${px}px -apple-system, "Segoe UI", system-ui, sans-serif`
  const rounded = (x, y, w, h, r) => (g.beginPath(), g.roundRect(x, y, w, h, r))
  const centred = (text, y, weight, px, color) => {
    g.font = font(weight, px)
    g.fillStyle = color
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillText(text, size / 2, y)
  }
  if (kind === 'person') {
    g.beginPath()
    g.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2)
    g.clip()
    const picture = it.picture && (await createImageBitmap(await (await fetch(it.picture)).blob()).catch(() => null))
    if (picture) {
      const scale = Math.max(size / picture.width, size / picture.height)
      g.drawImage(picture, (size - picture.width * scale) / 2, (size - picture.height * scale) / 2, picture.width * scale, picture.height * scale)
    } else {
      const fill = g.createLinearGradient(0, 0, 0, size)
      fill.addColorStop(0, `hsl(${it.hue} 50% 62%)`)
      fill.addColorStop(1, `hsl(${it.hue} 52% 44%)`)
      g.fillStyle = fill
      g.fillRect(0, 0, size, size)
      centred(it.initials, size * 0.53, 600, size * 0.4, '#fff')
    }
  } else if (kind === 'event') {
    // A leaf of a desk calendar: the weekday on a band of the calendar's color, the day of the month below.
    rounded(0, 0, size, size, size * 0.2)
    g.fillStyle = '#fff'
    g.fill()
    g.save()
    g.clip()
    g.fillStyle = it.color
    g.fillRect(0, 0, size, size * 0.3)
    g.restore()
    // An edge, so the leaf keeps its shape on a light Notification Center.
    rounded(size * 0.01, size * 0.01, size * 0.98, size * 0.98, size * 0.19)
    g.strokeStyle = 'rgba(0, 0, 0, 0.14)'
    g.lineWidth = size * 0.02
    g.stroke()
    centred(it.weekday, size * 0.16, 600, size * 0.15, '#fff')
    centred(it.day, size * 0.65, 500, size * 0.48, '#1d1d1f')
  } else if (kind === 'task') {
    rounded(0, 0, size, size, size * 0.2)
    g.fillStyle = it.color
    g.fill()
    g.strokeStyle = '#fff'
    g.lineWidth = size * 0.065
    g.lineCap = g.lineJoin = 'round'
    g.beginPath()
    g.arc(size / 2, size / 2, size * 0.3, 0, Math.PI * 2)
    g.stroke()
    g.beginPath()
    g.moveTo(size * 0.38, size * 0.51)
    g.lineTo(size * 0.47, size * 0.6)
    g.lineTo(size * 0.63, size * 0.42)
    g.stroke()
  }
  const blob = await canvas.convertToBlob({ type: 'image/png' })
  return await new Promise((resolve) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.readAsDataURL(blob)
  })
}

/** A picture as a data: URL the page can draw: Google's fetched from its address, Microsoft's and an address book's as kept. */
async function pictureData(address) {
  const picture = await pictureOf(address).catch(() => null)
  if (!picture) return null
  if (picture.data) return `data:${picture.type};base64,${Buffer.from(picture.data).toString('base64')}`
  const response = await net.fetch(picture.url)
  if (!response.ok) return null
  return `data:${response.headers.get('content-type') ?? 'image/jpeg'};base64,${Buffer.from(await response.arrayBuffer()).toString('base64')}`
}

const within = (promise, ms) => Promise.race([promise, new Promise((resolve) => setTimeout(resolve, ms, undefined))])

export function iconMaker() {
  let view = null
  let ready = null
  let idle = null
  const people = new Map()

  function drawing() {
    clearTimeout(idle)
    idle = setTimeout(() => (view?.webContents.close(), (view = ready = null), people.clear()), IDLE)
    if (ready) return ready
    view = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true } })
    ready = view.webContents.loadURL('about:blank').then(() => view.webContents)
    return ready
  }

  async function icon(what) {
    try {
      const page = await drawing()
      const url = await page.executeJavaScript(`(${draw})(${JSON.stringify({ size: SIZE, ...what })})`)
      return nativeImage.createFromDataURL(url)
    } catch {
      return undefined
    }
  }

  /** Whoever sent mail: their picture, where an account knows one, else their initials on their color. */
  function person({ name, address }) {
    const key = (address || name || '').toLowerCase()
    const kept = people.get(key)
    if (kept && kept.at > Date.now() - KEPT) return within(kept.icon, WAIT)
    const label = name || address || '?'
    const made = (async () => icon({ kind: 'person', picture: address && (await pictureData(address).catch(() => null)), hue: hueFor(address || label), initials: initialsOf(label) || '?' }))()
    people.set(key, { icon: made, at: Date.now() })
    return within(made, WAIT)
  }

  /** An event's day, in its calendar's color. */
  function event({ start, color }) {
    const at = new Date(start)
    const locale = language() === 'de' ? 'de' : undefined
    return within(icon({ kind: 'event', color: color || BLUE, weekday: at.toLocaleDateString(locale, { weekday: 'short' }).replace('.', '').toUpperCase(), day: String(at.getDate()) }), WAIT)
  }

  /** A task's tick, in its list's color. @param {{ color?: string }} task */
  const task = ({ color }) => within(icon({ kind: 'task', color: color || BLUE }), WAIT)

  return { person, event, task }
}
