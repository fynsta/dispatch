/*
 * Dispatch updating itself, on Windows and as an AppImage on Linux: electron-updater looks for a newer release among the
 * GitHub releases `build.publish` in package.json names, downloads it in the background, and installs it when Dispatch
 * quits, or when the user asks for the restart. It never restarts by itself: a mail client may hold a draft.
 *
 * Not on a Mac yet, where an update only installs if the app is signed with a Developer ID, and not for a .deb, which
 * the system's package manager owns. main.ts passes no updater there, and Settings shows nothing of it.
 */
import * as scheduler from './scheduler.ts'

const SIX_HOURS = 6 * 3600_000
const AT_START = 30_000

export type Updates = import('./events.js').Updates;

/**
 * What the app says of it, as /api/desktop and the 'update' event carry it: `status` is 'idle', 'checking',
 * 'downloading' (with `percent`), 'ready' (the release `next` waits to be installed), 'current' (a check found nothing newer),
 * or 'error' (with `error`, after a check the user asked for); `version` is the one running.
 *
 * `autoUpdater` is electron-updater's; `automatic()` says whether Settings lets Dispatch look by itself; `onChange(state)`
 * hears every change.
 */
export function createUpdates({ autoUpdater, version, automatic = () => true, onChange = () => {}, log = { info() {}, warn() {} } }: { autoUpdater: any; version: string; automatic?: () => boolean; onChange?: (state: Updates) => void; log?: { info: (...args: any[]) => void; warn: (...args: any[]) => void } }) {
  let state: Updates = { status: 'idle', version }
  let timer: scheduler.Loop | undefined
  // Whether the user asked for the check under way: only then does a failure or "nothing new" show.
  let asked = false

  const set = (changes: Omit<Updates, 'version'>) => {
    state = { version, ...changes }
    onChange(state)
  }

  autoUpdater.autoDownload = true
  // The update goes in as Dispatch quits, whenever that is; the restart in the app is only a faster way there.
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.allowPrerelease = false
  autoUpdater.logger = {
    info: (m: unknown) => log.info('update', { m }),
    warn: (m: unknown) => log.warn('update', { m }),
    error: (m: unknown) => log.warn('update', { m }),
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
    // A check nobody asked for fails quietly: offline, or no release yet.
    if (state.status !== 'ready') set(asked ? { status: 'error', error: error?.message ?? String(error) } : { status: 'idle' })
    asked = false
  })

  /** Looks for a newer release. Without `manual`, only when Settings lets Dispatch update by itself. */
  async function check({ manual = false } = {}) {
    if (state.status === 'checking' || state.status === 'downloading' || state.status === 'ready') return state
    if (!manual && !automatic()) return state
    asked = manual
    try {
      await autoUpdater.checkForUpdates()
    } catch {
      // The 'error' event has said it.
    }
    return state
  }

  /** Quits and installs what was downloaded; false when nothing was. */
  function install() {
    if (state.status !== 'ready') return false
    // Silent, and Dispatch opens again.
    autoUpdater.quitAndInstall(true, true)
    return true
  }

  /** Looks a little after Dispatch opens, and every six hours it stays open. */
  function start() {
    setTimeout(() => check(), AT_START).unref?.()
    timer?.stop()
    timer = scheduler.every(SIX_HOURS, () => check())
  }

  return { state: () => state, check, install, start, stop: () => timer?.stop() }
}
