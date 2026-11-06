import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { createUpdates } from './updates.ts'

/** electron-updater's autoUpdater as updates.js uses it: it says what it finds with events, once checkForUpdates runs. */
function fakeUpdater(run) {
  const autoUpdater = Object.assign(new EventEmitter(), {
    checkForUpdates: vi.fn(async () => run(autoUpdater)),
    quitAndInstall: vi.fn(),
  })
  return autoUpdater
}

const setup = (run, options = {}) => {
  const autoUpdater = fakeUpdater(run)
  const changes = []
  const updates = createUpdates({ autoUpdater, version: '0.2.0', onChange: (state) => changes.push(state.status), ...options })
  return { autoUpdater, updates, changes }
}

describe('updating', () => {
  it('downloads in the background, installs when Dispatch quits, and restarts only when asked', async () => {
    const { autoUpdater, updates, changes } = setup((u) => {
      u.emit('checking-for-update')
      u.emit('update-available', { version: '0.3.0' })
      u.emit('download-progress', { percent: 41.6 })
      u.emit('update-downloaded', { version: '0.3.0' })
    })
    expect(autoUpdater.autoDownload).toBe(true)
    expect(autoUpdater.autoInstallOnAppQuit).toBe(true)
    await updates.check()
    expect(changes).toEqual(['checking', 'downloading', 'downloading', 'ready'])
    expect(updates.state()).toEqual({ status: 'ready', version: '0.2.0', next: '0.3.0' })
    expect(autoUpdater.quitAndInstall).not.toHaveBeenCalled()
    expect(updates.install()).toBe(true)
    expect(autoUpdater.quitAndInstall).toHaveBeenCalledWith(true, true)
  })

  it('does not look again while one is downloaded, and installs nothing before that', async () => {
    const { autoUpdater, updates } = setup((u) => u.emit('update-downloaded', { version: '0.3.0' }))
    expect(updates.install()).toBe(false)
    await updates.check()
    await updates.check({ manual: true })
    expect(autoUpdater.checkForUpdates).toHaveBeenCalledTimes(1)
  })

  it('looks by itself only where Settings lets it, but always when asked', async () => {
    let allowed = false
    const { autoUpdater, updates } = setup((u) => u.emit('update-not-available'), { automatic: () => allowed })
    await updates.check()
    expect(autoUpdater.checkForUpdates).not.toHaveBeenCalled()
    await updates.check({ manual: true })
    expect(autoUpdater.checkForUpdates).toHaveBeenCalledTimes(1)
    allowed = true
    await updates.check()
    expect(autoUpdater.checkForUpdates).toHaveBeenCalledTimes(2)
  })

  it('waits for the server to say whether Settings allows it', async () => {
    const { autoUpdater, updates } = setup((u) => u.emit('update-not-available'), { automatic: async () => false })
    await updates.check()
    expect(autoUpdater.checkForUpdates).not.toHaveBeenCalled()
  })

  it('says nothing is new, or that it failed, only to a check the user asked for', async () => {
    const quiet = setup((u) => u.emit('update-not-available'))
    await quiet.updates.check()
    expect(quiet.updates.state().status).toBe('idle')
    await quiet.updates.check({ manual: true })
    expect(quiet.updates.state().status).toBe('current')

    const failing = setup((u) => u.emit('error', new Error('offline')))
    await failing.updates.check()
    expect(failing.updates.state()).toEqual({ status: 'idle', version: '0.2.0' })
    await failing.updates.check({ manual: true })
    expect(failing.updates.state()).toEqual({ status: 'error', version: '0.2.0', error: 'offline' })
  })

  it('survives a check that throws', async () => {
    const { autoUpdater, updates } = setup(() => {
      throw new Error('no release')
    })
    await expect(updates.check({ manual: true })).resolves.toBeDefined()
    expect(autoUpdater.checkForUpdates).toHaveBeenCalled()
  })
})
