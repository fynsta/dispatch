import { BrowserWindow, Menu, nativeImage, nativeTheme, screen, Tray } from 'electron'
import { t } from '../server/words.ts'

type Rectangle = import('electron').Rectangle
type Template = import('electron').MenuItemConstructorOptions[]

/** The popover's size, in points; its list scrolls. */
export const POPOVER = { width: 380, height: 440 }
/** How long after the popover lost focus a click on the icon is the one that took it away, in ms. */
const CLOSING = 300

/** What the server says of unread mail, "3" or "•", in words: the tray's tooltip. */
export const unreadWords = (text: string) => (text === '•' ? t('Unread mail') : t('{n} unread', { n: text }))

/** The tray's right-click menu, in the language Dispatch shows: the unread count where there is one, then Open, Compose and Quit. */
export function trayTemplate({ unread, show }: { unread: string; show: (event?: import('../server/events.js').ServerEvent) => void }): Template {
  return [
    ...(unread ? [{ label: unreadWords(unread), enabled: false }, { type: 'separator' } as const] : []),
    { label: t('Open Dispatch'), click: () => show() },
    { label: t('Compose'), click: () => show({ type: 'command', id: 'compose' }) },
    { type: 'separator' },
    { label: t('Quit Dispatch'), role: 'quit' },
  ]
}

/**
 * Where the popover goes: centered under the tray's icon, or above it where the icon is in the lower half of the screen,
 * as on Windows and most Linux desktops, and kept inside the display's work area.
 */
export function popoverAt(icon: Rectangle, work: Rectangle, size = POPOVER) {
  const below = icon.y + icon.height / 2 < work.y + work.height / 2
  const x = Math.round(icon.x + icon.width / 2 - size.width / 2)
  const y = below ? icon.y + icon.height + 4 : icon.y - size.height - 4
  return {
    x: Math.min(Math.max(x, work.x + 8), work.x + work.width - size.width - 8),
    y: Math.min(Math.max(y, work.y + 4), work.y + work.height - size.height - 4),
  }
}

/**
 * Dispatch's icon in the menu bar of a Mac, or in the tray elsewhere, where it always is: with the number unread beside it
 * on a Mac, and, where Settings → General turns the menu bar on, a click opens a popover with the newest unread
 * conversations (ui/src/menubar/) in place of the window. `address()` is the page's address, to which the popover adds
 * what it is. `show` brings the window forward with what to do.
 */
export function trayItem({ icon, mac, windows, show, address }: { icon: (name: string) => string; mac: boolean; windows: boolean; show: (event?: import('../server/events.js').ServerEvent) => void; address: () => string }) {
  let tray: Tray | null = null
  let on = false
  let badged = ''
  let popover: BrowserWindow | null = null
  // When the popover last hid as it lost focus: a click on the icon blurs it first, and that click is to close it.
  let blurred = 0

  function menu() {
    if (mac) return
    tray?.setContextMenu(Menu.buildFromTemplate(trayTemplate({ unread: badged, show })))
  }

  function create() {
    try {
      tray = new Tray(nativeImage.createFromPath(icon('Dispatch.png')).resize({ width: mac ? 18 : windows ? 16 : 22 }))
    } catch {
      // A Linux desktop without a tray: closing the last window quits.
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
    const icon = tray.getBounds()
    const { x, y } = popoverAt(icon, screen.getDisplayNearestPoint({ x: icon.x, y: icon.y }).workArea)
    popover.setPosition(x, y)
    popover.show()
    popover.focus()
  }

  function made() {
    const window = new BrowserWindow({
      ...POPOVER,
      show: false,
      frame: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#12171b' : '#ffffff',
      webPreferences: { sandbox: true, contextIsolation: true },
    })
    window.loadURL(`${address()}&menubar=1`)
    window.on('blur', () => ((blurred = Date.now()), window.hide()))
    // Esc closes the page's window, which only hides the popover until the icon is clicked again.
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

  /** The unread count, "3", "•" or "": beside the icon on a Mac, in the tooltip and the menu elsewhere. */
  function badge(text: string) {
    badged = text
    if (!tray) return
    if (mac) tray.setTitle(text)
    else tray.setToolTip(text ? `Dispatch: ${unreadWords(text)}` : 'Dispatch')
    menu()
  }

  return {
    /** Off the Mac the tray is always there, as it keeps Dispatch running with every window closed. */
    start: () => !mac && create(),
    /** Whether the menu bar shows Dispatch, as Settings → General says: on a Mac its icon comes and goes, elsewhere its click does. */
    enable(shown: boolean) {
      on = shown
      if (!mac) return
      if (shown && !tray) create()
      if (!shown && tray) (tray.destroy(), (tray = null), close())
    },
    badge,
    /** The menu again, in the language Dispatch shows. */
    menu,
    exists: () => tray !== null,
    /** As Dispatch quits: the popover goes, which closing would otherwise only hide, holding the quit up. */
    quit: close,
  }
}
