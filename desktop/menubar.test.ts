import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ BrowserWindow: class {}, Menu: {}, nativeImage: {}, nativeTheme: {}, screen: {}, Tray: class {} }))
const { popoverAt, popoverSize, POPOVER, trayIcon, trayTemplate, unreadWords } = await import('./menubar.ts')

describe('the tray icon', () => {
  it('is the stamp on a Mac, with a dot while mail is unread, and the app icon elsewhere', () => {
    expect([trayIcon(true, ''), trayIcon(true, '3'), trayIcon(true, '•')]).toEqual(['TrayTemplate.png', 'TrayUnreadTemplate.png', 'TrayUnreadTemplate.png'])
    expect(trayIcon(false, '3')).toBe('Dispatch.png')
  })
})

describe('the tray menu', () => {
  const show = vi.fn()

  it('opens, composes and quits', () => {
    const [open, compose, , quit] = trayTemplate({ unread: '', show })
    expect([open.label, compose.label, quit.role]).toEqual(['Open Dispatch', 'Compose', 'quit'])
    open.click?.(undefined as never, undefined, undefined as never)
    expect(show).toHaveBeenLastCalledWith()
    compose.click?.(undefined as never, undefined, undefined as never)
    expect(show).toHaveBeenLastCalledWith({ type: 'command', id: 'compose' })
  })

  it('says how many are unread first, and nothing when none are', () => {
    expect(trayTemplate({ unread: '3', show })[0]).toEqual({ label: '3 unread', enabled: false })
    expect(trayTemplate({ unread: '•', show })[0]).toEqual({ label: 'Unread mail', enabled: false })
    expect(trayTemplate({ unread: '', show })[0].label).toBe('Open Dispatch')
  })

  it('has unread words for a count and for a dot', () => {
    expect([unreadWords('12'), unreadWords('•')]).toEqual(['12 unread', 'Unread mail'])
  })
})

describe('where the popover goes', () => {
  const work = { x: 0, y: 25, width: 1440, height: 875 }

  it('hangs centered under an icon in the menu bar, clear of its edge', () => {
    expect(popoverAt({ x: 1000, y: 0, width: 24, height: 24 }, work)).toEqual({ x: 1012 - POPOVER.width / 2, y: 29 })
  })

  it('stays inside the screen where the icon is at its edge', () => {
    expect(popoverAt({ x: 1420, y: 0, width: 24, height: 24 }, work).x).toBe(1440 - POPOVER.width - 8)
    expect(popoverAt({ x: 0, y: 0, width: 24, height: 24 }, work).x).toBe(8)
  })

  it('is as tall as its mail, up to its greatest height', () => {
    expect(popoverSize(212.4)).toEqual({ width: POPOVER.width, height: 213 })
    expect(popoverSize(900).height).toBe(POPOVER.height)
  })

  it('rises above an icon in the lower half, as in the taskbar', () => {
    expect(popoverAt({ x: 1000, y: 870, width: 24, height: 30 }, work).y).toBe(870 - POPOVER.height - 4)
  })
})
