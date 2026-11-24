import { BrowserWindow, Menu, nativeTheme } from 'electron'
import { readFileSync } from 'node:fs'
import { writeWhole } from '../server/wholeFile.ts'
import { clamp } from '../server/numbers.ts'
import { PAGE_COLORS } from '../server/colors.ts'
import { t } from '../server/text/words.ts'

export const pageLook = () => ({
  backgroundColor: PAGE_COLORS[nativeTheme.shouldUseDarkColors ? 'dark' : 'light'],
  webPreferences: { sandbox: true, contextIsolation: true },
})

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
  function by(steps: number) {
    kept = steps ? clamp(level() + steps / 2, -3, 5) : 0
    try {
      writeWhole(file(), JSON.stringify({ level: kept }))
    } catch {
    }
    return kept
  }
  return { level, by }
}

type Needs = {
  mac: boolean
  icon: string
  origin: () => string
  openFromMail: (url: string) => unknown
  zoomLevel: () => number
  takeKeysFrom: (window: BrowserWindow) => unknown
}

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

  // Chromium keys its own zoom by the server's address, whose port changes every launch.
  const sized = (window: BrowserWindow) => window.webContents.on('did-finish-load', () => window.webContents.setZoomLevel(zoomLevel()))

  return function appWindow(options: Electron.BrowserWindowConstructorOptions, after?: BrowserWindow | null) {
    const [x, y] = after ? after.getPosition().map((n) => n + 28) : []
    const window = new BrowserWindow({
      ...options,
      ...(after && { x, y }),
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
