import { BrowserWindow, Menu, nativeTheme } from 'electron'
import { t } from '../server/text/words.ts'

/** What every window of the app's page opens with: the theme's background while the page loads, and a sandbox. */
export const pageLook = () => ({
  backgroundColor: nativeTheme.shouldUseDarkColors ? '#12171b' : '#ffffff',
  webPreferences: { sandbox: true, contextIsolation: true },
})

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
