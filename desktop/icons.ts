import { nativeImage, net, WebContentsView } from 'electron'
import { hueFor, initialsOf } from '../server/colors.ts'
import type { Photo } from '../server/contacts/vcard.ts'
import { language } from '../server/words.ts'

// Notification icons: the sender's picture or initials for mail, a day tile in the calendar's color for an event, a tick
// in the list's color for a task. They are drawn on a canvas in a hidden page that no window list shows; the page is
// created on the first icon and closed after a minute without one. A notification waits at most WAIT for its icon and
// is shown without one after that.
const SIZE = 256
const WAIT = 2_000
const IDLE = 60_000
// Dispatch's blue (the app icon's), for a calendar or list without a color.
const BLUE = '#245acb'
// How long drawn pictures and initials are cached by address (ms).
const KEPT = 10 * 60_000

type Icon =
  | { kind: 'person'; picture?: string | null; hue: number; initials: string }
  | { kind: 'event'; color: string; weekday: string; day: string }
  | { kind: 'task'; color: string }

/** Draws one icon on a canvas of `size` inside the hidden page and returns it as a data: URL. */
async function draw({ size, ...spec }: Icon & { size: number }): Promise<string> {
  const canvas = new OffscreenCanvas(size, size)
  const g = (canvas.getContext('2d') as OffscreenCanvasRenderingContext2D)
  const font = (weight: number, px: number) => `${weight} ${px}px -apple-system, "Segoe UI", system-ui, sans-serif`
  const rounded = (x: number, y: number, w: number, h: number, r: number) => (g.beginPath(), g.roundRect(x, y, w, h, r))
  const centred = (text: string, y: number, weight: number, px: number, color: string) => {
    g.font = font(weight, px)
    g.fillStyle = color
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillText(text, size / 2, y)
  }
  if (spec.kind === 'person') {
    g.beginPath()
    g.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2)
    g.clip()
    const picture = spec.picture && (await createImageBitmap(await (await fetch(spec.picture)).blob()).catch(() => null))
    if (picture) {
      const scale = Math.max(size / picture.width, size / picture.height)
      g.drawImage(picture, (size - picture.width * scale) / 2, (size - picture.height * scale) / 2, picture.width * scale, picture.height * scale)
    } else {
      const fill = g.createLinearGradient(0, 0, 0, size)
      fill.addColorStop(0, `hsl(${spec.hue} 50% 62%)`)
      fill.addColorStop(1, `hsl(${spec.hue} 52% 44%)`)
      g.fillStyle = fill
      g.fillRect(0, 0, size, size)
      centred(spec.initials, size * 0.53, 600, size * 0.4, '#fff')
    }
  } else if (spec.kind === 'event') {
    // Looks like a desk calendar leaf: the weekday on a band in the calendar's color, the day of the month below.
    rounded(0, 0, size, size, size * 0.2)
    g.fillStyle = '#fff'
    g.fill()
    g.save()
    g.clip()
    g.fillStyle = spec.color
    g.fillRect(0, 0, size, size * 0.3)
    g.restore()
    // An outline keeps the leaf's shape visible on a light Notification Center.
    rounded(size * 0.01, size * 0.01, size * 0.98, size * 0.98, size * 0.19)
    g.strokeStyle = 'rgba(0, 0, 0, 0.14)'
    g.lineWidth = size * 0.02
    g.stroke()
    centred(spec.weekday, size * 0.16, 600, size * 0.15, '#fff')
    centred(spec.day, size * 0.65, 500, size * 0.48, '#1d1d1f')
  } else if (spec.kind === 'task') {
    rounded(0, 0, size, size, size * 0.2)
    g.fillStyle = spec.color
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
    reader.onload = () => resolve((reader.result as string))
    reader.readAsDataURL(blob)
  })
}

/** A picture as a data: URL the page can draw: Google's is fetched from its URL, Microsoft's and address books' are stored data. */
async function pictureData(address: string, pictureOf: PictureOf) {
  const picture = await pictureOf(address).catch(() => null)
  if (!picture) return null
  if ('data' in picture) return `data:${picture.type};base64,${Buffer.from(picture.data).toString('base64')}`
  const response = await net.fetch(picture.url)
  if (!response.ok) return null
  return `data:${response.headers.get('content-type') ?? 'image/jpeg'};base64,${Buffer.from(await response.arrayBuffer()).toString('base64')}`
}

const within = <T>(promise: Promise<T>, ms: number): Promise<T | undefined> => Promise.race([promise, new Promise<undefined>((resolve) => setTimeout(resolve, ms, undefined))])

type PictureOf = (address: string) => Promise<Photo | undefined>

/** `pictureOf` asks the server for the picture of an address: only its process knows the accounts and address books. */
export function iconMaker(pictureOf: PictureOf) {
  let view: WebContentsView | null = null
  let ready: Promise<Electron.WebContents> | null = null
  let idle: NodeJS.Timeout | undefined
  const people: Map<string, { icon: Promise<Electron.NativeImage | undefined>; at: number }> = new Map()

  function drawing() {
    clearTimeout(idle)
    idle = setTimeout(() => (view?.webContents.close(), (view = ready = null), people.clear()), IDLE)
    if (ready) return ready
    const made = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true } })
    view = made
    ready = made.webContents.loadURL('about:blank').then(() => made.webContents)
    return ready
  }

  async function icon(what: Icon) {
    try {
      const page = await drawing()
      const url = await page.executeJavaScript(`(${draw})(${JSON.stringify({ size: SIZE, ...what })})`)
      return nativeImage.createFromDataURL(url)
    } catch {
      return undefined
    }
  }

  /** A sender's icon: their picture if an account has one, else their initials on their color. */
  function person({ name, address }: { name?: string | null; address?: string | null }) {
    const key = (address || name || '').toLowerCase()
    const kept = people.get(key)
    if (kept && kept.at > Date.now() - KEPT) return within(kept.icon, WAIT)
    const label = name || address || '?'
    const made = (async () => icon({ kind: 'person', picture: address && (await pictureData(address, pictureOf).catch(() => null)), hue: hueFor(address || label), initials: initialsOf(label) || '?' }))()
    people.set(key, { icon: made, at: Date.now() })
    return within(made, WAIT)
  }

  /** An event's day tile in its calendar's color. */
  function event({ start, color }: { start: string; color?: string | null }) {
    const startDate = new Date(start)
    const locale = language() === 'de' ? 'de' : undefined
    return within(icon({ kind: 'event', color: color || BLUE, weekday: startDate.toLocaleDateString(locale, { weekday: 'short' }).replace('.', '').toUpperCase(), day: String(startDate.getDate()) }), WAIT)
  }

  /** A task's tick in its list's color. */
  const task = ({ color }: { color?: string | null }) => within(icon({ kind: 'task', color: color || BLUE }), WAIT)

  return { person, event, task }
}
