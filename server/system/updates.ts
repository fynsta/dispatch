/*
 * Self-update on Windows and Linux AppImage: electron-updater checks the GitHub releases named by `build.publish` in
 * package.json, downloads a newer one in the background and installs it when Dispatch quits or the user asks for a
 * restart. It never restarts by itself because a mail client may hold a draft.
 *
 * Not on macOS yet (an update installs only if the app is signed with a Developer ID) and not for a .deb (the package
 * manager owns updates). main.ts passes no updater there and Settings shows nothing.
 */
import * as scheduler from '../scheduler.ts'
import type { Updates } from '../api/desktop.js'

const SIX_HOURS = 6 * 3600_000
const AT_START = 30_000

/**
 * Creates the updater whose state /api/desktop and the 'update' event carry: `status` is 'idle', 'checking',
 * 'downloading' (with `percent`), 'ready' (release `next` awaits installation), 'current' (a check found nothing newer)
 * or 'error' (with `error`, only after a user-requested check); `version` is the running version.
 *
 * `autoUpdater` is electron-updater's; `automatic()` says whether Settings allows automatic checks; `onChange(state)`
 * is called on every change.
 */
export function createUpdates({ autoUpdater, version, automatic = () => true, onChange = () => {}, log = { info() {}, warn() {} } }: { autoUpdater: any; version: string; automatic?: () => boolean | Promise<boolean>; onChange?: (state: Updates) => void; log?: { info: (...args: any[]) => void; warn: (...args: any[]) => void } }) {
  let state: Updates = { status: 'idle', version }
  let loops: scheduler.Loop[] = []
  // Whether the user requested the current check; only then are failures and "nothing new" shown.
  let asked = false

  const set = (changes: Omit<Updates, 'version'>) => {
    state = { version, ...changes }
    onChange(state)
  }

  autoUpdater.autoDownload = true
  // The update installs on quit whenever that happens; the in-app restart is just a faster route.
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.allowPrerelease = false
  autoUpdater.logger = {
    info: (message: unknown) => log.info('update', { m: message }),
    warn: (message: unknown) => log.warn('update', { m: message }),
    error: (message: unknown) => log.warn('update', { m: message }),
    debug() {},
  }

  autoUpdater.on('checking-for-update', () => set({ status: 'checking' }))
  autoUpdater.on('update-available', (info: { version: string }) => set({ status: 'downloading', next: info.version, percent: 0 }))
  autoUpdater.on('download-progress', (progress: { percent: number }) => set({ status: 'downloading', next: state.next, percent: Math.round(progress.percent) }))
  autoUpdater.on('update-downloaded', (info: { version: string }) => set({ status: 'ready', next: info.version }))
  autoUpdater.on('update-not-available', () => {
    if (state.status !== 'ready') set({ status: asked ? 'current' : 'idle' })
    asked = false
  })
  autoUpdater.on('error', (error?: Error) => {
    log.warn('update: failed', { error: error?.message })
    // An automatic check fails quietly (offline, or no release yet).
    if (state.status !== 'ready') set(asked ? { status: 'error', error: error?.message ?? String(error) } : { status: 'idle' })
    asked = false
  })

  /** Checks for a newer release. Without `manual`, only when Settings allows automatic updates. */
  async function check({ manual = false } = {}) {
    if (state.status === 'checking' || state.status === 'downloading' || state.status === 'ready') return state
    if (!manual && !(await automatic())) return state
    asked = manual
    try {
      await autoUpdater.checkForUpdates()
    } catch {
      // The 'error' event already handled it.
    }
    return state
  }

  /** Quits and installs the downloaded update; false when none is ready. */
  function install() {
    if (state.status !== 'ready') return false
    // Silent install, then Dispatch reopens.
    autoUpdater.quitAndInstall(true, true)
    return true
  }

  /** Checks 30 seconds after Dispatch opens and every six hours while it runs. */
  function start() {
    stop()
    loops = [scheduler.after(AT_START, () => check()), scheduler.every(SIX_HOURS, () => check())]
  }

  const stop = () => loops.forEach((loop) => loop.stop())

  return { state: () => state, check, install, start, stop }
}
