import * as scheduler from '../scheduler.ts'
import type { Updates } from '../api/desktop.ts'
import { HOUR_MS, SECOND_MS } from '../text/dates.ts'

const SIX_HOURS = 6 * HOUR_MS
const AT_START = 30 * SECOND_MS

export function createUpdates({ autoUpdater, version, automatic = () => true, onChange = () => {}, log = { info() {}, warn() {} } }: { autoUpdater: any; version: string; automatic?: () => boolean | Promise<boolean>; onChange?: (state: Updates) => void; log?: { info: (...args: any[]) => void; warn: (...args: any[]) => void } }) {
  let state: Updates = { status: 'idle', version }
  let loops: scheduler.Loop[] = []
  let asked = false

  const set = (changes: Omit<Updates, 'version'>) => {
    state = { version, ...changes }
    onChange(state)
  }

  autoUpdater.autoDownload = true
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
    if (state.status !== 'ready') set(asked ? { status: 'error', error: error?.message ?? String(error) } : { status: 'idle' })
    asked = false
  })

  async function check({ manual = false } = {}) {
    if (state.status === 'checking' || state.status === 'downloading' || state.status === 'ready') return state
    if (!manual && !(await automatic())) return state
    asked = manual
    try {
      await autoUpdater.checkForUpdates()
    } catch {
    }
    return state
  }

  function install() {
    if (state.status !== 'ready') return false
    autoUpdater.quitAndInstall(true, true)
    return true
  }

  function start() {
    stop()
    loops = [scheduler.after(AT_START, () => check()), scheduler.every(SIX_HOURS, () => check())]
  }

  const stop = () => loops.forEach((loop) => loop.stop())

  return { state: () => state, check, install, start, stop }
}
