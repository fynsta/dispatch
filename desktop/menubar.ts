import { BrowserWindow, Menu, nativeImage, screen, Tray, type MenuItemConstructorOptions, type Rectangle } from 'electron'
import { clamp } from '../server/numbers.ts'
import { t } from '../server/text/words.ts'
import { pageLook } from './windows.ts'
import type { ServerEvent } from '../server/events.ts'

type Template = MenuItemConstructorOptions[]

export const POPOVER = { width: 380, height: 440 }

export const popoverSize = (tall: number) => ({ width: POPOVER.width, height: Math.min(Math.ceil(tall), POPOVER.height) })
const CLOSING = 300

export const unreadWords = (text: string) => (text === '•' ? t('Unread mail') : t('{n} unread', { n: text }))

export function trayTemplate({ unread, show }: { unread: string; show: (event?: ServerEvent) => void }): Template {
  return [
    ...(unread ? [{ label: unreadWords(unread), enabled: false }, { type: 'separator' } as const] : []),
    { label: t('Open Dispatch'), click: () => show() },
    { label: t('Compose'), click: () => show({ type: 'command', id: 'compose' }) },
    { type: 'separator' },
    { label: t('Quit Dispatch'), role: 'quit' },
  ]
}

export function popoverAt(icon: Rectangle, work: Rectangle, size = POPOVER) {
  const below = icon.y + icon.height / 2 < work.y + work.height / 2
  const x = Math.round(icon.x + icon.width / 2 - size.width / 2)
  const y = below ? icon.y + icon.height + 4 : icon.y - size.height - 4
  return {
    x: clamp(x, work.x + 8, work.x + work.width - size.width - 8),
    y: clamp(y, work.y + 4, work.y + work.height - size.height - 4),
  }
}

export function unreadDot() {
  const size = 16
  const pixels = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const cover = clamp(7.5 - Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2), 0, 1)
      pixels.set([0x4d, 0x48, 0xe5, 255].map((c) => Math.round(c * cover)), (y * size + x) * 4)
    }
  return nativeImage.createFromBitmap(pixels, { width: size, height: size })
}

export const trayIcon = (unread: string) => (unread ? 'TrayUnreadTemplate.png' : 'TrayTemplate.png')

export function trayItem({ icon, appIcon, mac, windows, show, address }: { icon: (name: string) => string; appIcon: string; mac: boolean; windows: boolean; show: (event?: ServerEvent) => void; address: () => string }) {
  let tray: Tray | null = null
  let on = false
  let badged = ''
  let popover: BrowserWindow | null = null
  let size = POPOVER
  let blurred = 0
  let opening = false

  function menu() {
    if (mac) return
    tray?.setContextMenu(Menu.buildFromTemplate(trayTemplate({ unread: badged, show })))
  }

  function image() {
    const made = nativeImage.createFromPath(icon(mac ? trayIcon(badged) : appIcon))
    return mac ? made : made.resize({ width: windows ? 16 : 22 })
  }

  function create() {
    try {
      tray = new Tray(image())
    } catch {
      tray = null
      return
    }
    tray.setToolTip('Dispatch')
    tray.on('click', () => (on ? toggle() : show()))
    if (mac) tray.on('right-click', () => tray?.popUpContextMenu(Menu.buildFromTemplate(trayTemplate({ unread: badged, show }))))
    menu()
    badge(badged)
  }

  function toggle() {
    if (popover?.isVisible()) return popover.hide()
    if (!tray || Date.now() - blurred < CLOSING) return
    if (popover) return open(popover)
    popover = made()
    opening = true
  }

  function open(window: BrowserWindow) {
    opening = false
    place(window)
    window.show()
    window.focus()
  }

  function place(window: BrowserWindow) {
    if (!tray) return
    const icon = tray.getBounds()
    window.setBounds({ ...popoverAt(icon, screen.getDisplayNearestPoint({ x: icon.x, y: icon.y }).workArea, size), ...size })
  }

  function made() {
    const window = new BrowserWindow({
      ...size,
      show: false,
      frame: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      ...(mac && { type: 'panel' }),
      ...pageLook(),
    })
    window.loadURL(`${address()}&menubar=1`)
    window.on('blur', () => ((blurred = Date.now()), window.hide()))
    window.on('close', (event) => {
      if (popover !== window) return
      event.preventDefault()
      window.hide()
    })
    window.on('closed', () => popover === window && (popover = null))
    return window
  }

  function close() {
    const window = popover
    popover = null
    window?.destroy()
  }

  function badge(text: string) {
    const changed = Boolean(text) !== Boolean(badged)
    badged = text
    if (!tray) return
    if (mac && changed) tray.setImage(image())
    tray.setToolTip(text ? `Dispatch: ${unreadWords(text)}` : 'Dispatch')
    menu()
  }

  return {
    start: () => !mac && create(),
    enable(shown: boolean) {
      on = shown
      if (!mac) return
      if (shown && !tray) create()
      if (!shown && tray) (tray.destroy(), (tray = null), close())
    },
    badge,
    fit(tall: number) {
      size = popoverSize(tall)
      if (!popover) return
      if (opening) return open(popover)
      place(popover)
    },
    menu,
    exists: () => tray !== null,
    quit: close,
  }
}
