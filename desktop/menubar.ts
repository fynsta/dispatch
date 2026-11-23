import { BrowserWindow, Menu, nativeImage, screen, Tray, type MenuItemConstructorOptions, type Rectangle } from 'electron'
import { clamp } from '../server/numbers.ts'
import { t } from '../server/text/words.ts'
import { pageLook } from './windows.ts'
import type { ServerEvent } from '../server/events.js'

type Template = MenuItemConstructorOptions[]

/** The popover's width and its greatest height in points; it is as tall as its mail up to that, and scrolls past it. */
export const POPOVER = { width: 380, height: 440 }

export const popoverSize = (tall: number) => ({ width: POPOVER.width, height: Math.min(Math.ceil(tall), POPOVER.height) })
/** Window in ms after the popover lost focus during which a click on the icon counts as the click that closed it. */
const CLOSING = 300

/** The tray tooltip text for the server's unread badge ("3" or "•"). */
export const unreadWords = (text: string) => (text === '•' ? t('Unread mail') : t('{n} unread', { n: text }))

/** The tray's right-click menu in Dispatch's language: the unread count (when there is one), then Open, Compose and Quit. */
export function trayTemplate({ unread, show }: { unread: string; show: (event?: ServerEvent) => void }): Template {
  return [
    ...(unread ? [{ label: unreadWords(unread), enabled: false }, { type: 'separator' } as const] : []),
    { label: t('Open Dispatch'), click: () => show() },
    { label: t('Compose'), click: () => show({ type: 'command', id: 'compose' }) },
    { type: 'separator' },
    { label: t('Quit Dispatch'), role: 'quit' },
  ]
}

/**
 * The popover position: centered under the tray icon, or above it when the icon is in the lower half of the screen
 * (Windows and most Linux desktops), clamped to the display's work area.
 */
export function popoverAt(icon: Rectangle, work: Rectangle, size = POPOVER) {
  const below = icon.y + icon.height / 2 < work.y + work.height / 2
  const x = Math.round(icon.x + icon.width / 2 - size.width / 2)
  const y = below ? icon.y + icon.height + 4 : icon.y - size.height - 4
  return {
    x: clamp(x, work.x + 8, work.x + work.width - size.width - 8),
    y: clamp(y, work.y + 4, work.y + work.height - size.height - 4),
  }
}

/** A 16-pixel red dot with an anti-aliased edge, the taskbar's overlay icon for unread mail on Windows. */
export function unreadDot() {
  const size = 16
  const pixels = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const cover = clamp(7.5 - Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2), 0, 1)
      // BGRA, premultiplied: #e5484d.
      pixels.set([0x4d, 0x48, 0xe5, 255].map((c) => Math.round(c * cover)), (y * size + x) * 4)
    }
  return nativeImage.createFromBitmap(pixels, { width: size, height: size })
}

/**
 * The tray icon's file in assets/: on a Mac the logo's stamp as a template image, which the menu bar tints, with a dot
 * while mail is unread (`unread` is the badge text); elsewhere the app icon.
 */
export const trayIcon = (mac: boolean, unread: string) => (!mac ? 'Dispatch.png' : unread ? 'TrayUnreadTemplate.png' : 'TrayTemplate.png')

/**
 * Dispatch's icon in the Mac menu bar, or in the tray elsewhere (where it is always present). When Settings → General turns the menu bar on, a click opens a popover with the newest unread
 * conversations (ui/src/menubar/) instead of the window. `address()` returns the page URL, to which the popover
 * adds its own query. `show` brings the window forward with an event to handle.
 */
export function trayItem({ icon, mac, windows, show, address }: { icon: (name: string) => string; mac: boolean; windows: boolean; show: (event?: ServerEvent) => void; address: () => string }) {
  let tray: Tray | null = null
  let on = false
  let badged = ''
  let popover: BrowserWindow | null = null
  let size = POPOVER
  // When the popover last hid on losing focus: a click on the icon blurs it first, so that click should only close it.
  let blurred = 0

  function menu() {
    if (mac) return
    tray?.setContextMenu(Menu.buildFromTemplate(trayTemplate({ unread: badged, show })))
  }

  // The Mac's template images come in the menu bar's size, with @2x beside them.
  function image() {
    const made = nativeImage.createFromPath(icon(trayIcon(mac, badged)))
    return mac ? made : made.resize({ width: windows ? 16 : 22 })
  }

  function create() {
    try {
      tray = new Tray(image())
    } catch {
      // On a Linux desktop without a tray, closing the last window quits.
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
    popover ??= made()
    place(popover)
    popover.show()
    popover.focus()
  }

  /** Puts the popover by the icon at its size, which the icon's place decides when it opens upward. */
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
      // A Mac panel takes keys without making Dispatch the active app, so the menu bar stays the app's in front.
      ...(mac && { type: 'panel' }),
      ...pageLook(),
    })
    window.loadURL(`${address()}&menubar=1`)
    window.on('blur', () => ((blurred = Date.now()), window.hide()))
    // Esc closes the page's window, which here only hides the popover until the icon is clicked again.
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

  /** Shows the unread count ("3", "•" or ""): as a dot on the icon on a Mac, and in the tooltip, and the menu elsewhere. */
  function badge(text: string) {
    const changed = Boolean(text) !== Boolean(badged)
    badged = text
    if (!tray) return
    if (mac && changed) tray.setImage(image())
    tray.setToolTip(text ? `Dispatch: ${unreadWords(text)}` : 'Dispatch')
    menu()
  }

  return {
    /** Off the Mac the tray is always present, since it keeps Dispatch running with every window closed. */
    start: () => !mac && create(),
    /** Applies the Settings → General menu bar switch: on a Mac the icon appears or disappears, elsewhere the click behavior changes. */
    enable(shown: boolean) {
      on = shown
      if (!mac) return
      if (shown && !tray) create()
      if (!shown && tray) (tray.destroy(), (tray = null), close())
    },
    badge,
    /** Makes the popover as tall as its page, `tall` points. */
    fit(tall: number) {
      size = popoverSize(tall)
      if (popover) place(popover)
    },
    /** Rebuilds the tray menu, such as after a language change. */
    menu,
    exists: () => tray !== null,
    /** On quit: destroys the popover, since closing it would only hide it and hold up the quit. */
    quit: close,
  }
}
