import { BrowserWindow, Menu, nativeTheme } from 'electron'
import { readFileSync } from 'node:fs'
import { writeWhole } from '../server/wholeFile.ts'
import { clamp } from '../server/numbers.ts'
import { PAGE_COLORS } from '../server/colors.ts'
import { t } from '../server/text/words.ts'

/** What every window of the app's page opens with: the theme's background while the page loads, and a sandbox. */
export const pageLook = () => ({
  backgroundColor: PAGE_COLORS[nativeTheme.shouldUseDarkColors ? 'dark' : 'light'],
  webPreferences: { sandbox: true, contextIsolation: true },
})

/**
 * The windows' zoom (⌘+ and ⌘− in View) as a Chromium zoom level, changed by half a level per step (about 10% larger
 * each ⌘+). Kept in `file` because Chromium keys its own zoom by the server's address, whose port changes every launch.
 */
export function keptZoom(file: () => string) {
  let kept: number | null = null
  function level() {
    try {
      kept ??= Number(JSON.parse(readFileSync(file(), 'utf8')).level) || 0
    } catch {
      kept = 0
    }
    return kept
  }
  /** Zooms by `steps` (negative zooms out), or back to the default size with 0, and returns the new level. */
  function by(steps: number) {
    kept = steps ? clamp(level() + steps / 2, -3, 5) : 0
    try {
      writeWhole(file(), JSON.stringify({ level: kept }))
    } catch {
      // Not kept; the zoom lasts until Dispatch quits.
    }
    return kept
  }
  return { level, by }
}

type Needs = {
  mac: boolean
  icon: string
  /** The app's page's address, where the window may navigate. */
  origin: () => string
  /** Opens a link clicked in the page outside it (main.ts's openFromMail). */
  openFromMail: (url: string) => unknown
  zoomLevel: () => number
  takeKeysFrom: (window: BrowserWindow) => unknown
}

/**
 * Makes the app's main and draft windows: `appWindow(options, after)` opens one, cascaded a little lower and to the right
 * of `after` where there is one, with links kept out of it, spelling suggestions, the zoom and the menu's keys.
 */
export function appWindows({ mac, icon, origin, openFromMail, zoomLevel, takeKeysFrom }: Needs) {
  function keepLinksOut(window: BrowserWindow) {
    window.webContents.setWindowOpenHandler(({ url }) => {
      openFromMail(url)
      return { action: 'deny' }
    })
    window.webContents.on('will-navigate', (event, url) => {
      if (URL.canParse(url) && new URL(url).origin === new URL(origin()).origin) return
      event.preventDefault()
      openFromMail(url)
    })
  }

  /**
   * Right-clicking a misspelled word (underlined when Settings → Writing has spelling on) offers macOS's suggestions and
   * Learn Spelling; right-clicks elsewhere are left to the page.
   */
  function offerSpelling(window: BrowserWindow) {
    window.webContents.on('context-menu', (event, { misspelledWord, dictionarySuggestions }) => {
      if (!misspelledWord) return
      const contents = window.webContents
      Menu.buildFromTemplate([
        ...dictionarySuggestions.map((word) => ({ label: word, click: () => contents.replaceMisspelling(word) })),
        ...(dictionarySuggestions.length ? [] : [{ label: t('No Guesses Found'), enabled: false }]),
        { type: 'separator' },
        { label: t('Learn Spelling'), click: () => contents.session.addWordToSpellCheckerDictionary(misspelledWord) },
      ]).popup({ window })
    })
  }

  /** Applies the current zoom to a window's page every time it loads. */
  const sized = (window: BrowserWindow) => window.webContents.on('did-finish-load', () => window.webContents.setZoomLevel(zoomLevel()))

  return function appWindow(options: Electron.BrowserWindowConstructorOptions, after?: BrowserWindow | null) {
    const [x, y] = after ? after.getPosition().map((n) => n + 28) : []
    const window = new BrowserWindow({
      ...options,
      ...(after && { x, y }),
      // Off the Mac, the system's frame; Alt shows its menu bar.
      ...(!mac && { autoHideMenuBar: true, icon }),
      ...pageLook(),
    })
    keepLinksOut(window)
    offerSpelling(window)
    sized(window)
    takeKeysFrom(window)
    return window
  }
}
