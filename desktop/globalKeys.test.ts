import { beforeEach, describe, expect, it, vi } from 'vitest'

const globalShortcut = { register: vi.fn((_key: string, _run: () => void) => true), unregister: vi.fn() }
vi.mock('electron', () => ({ app: {}, globalShortcut, Menu: {} }))
const { globalKeys } = await import('./globalKeys.ts')

const held = process.platform === 'darwin' ? 'Cmd' : 'Ctrl'
const [B, N] = [`Alt+${held}+B`, `Alt+${held}+N`]
const registered = () => globalShortcut.register.mock.calls.map(([key]) => key)
const unregistered = () => globalShortcut.unregister.mock.calls.map(([key]) => key)
beforeEach(() => vi.clearAllMocks())

describe('the keys that work from any app', () => {
  it('each run what they were given', () => {
    const run = vi.fn()
    globalKeys(run).set(['⌥⌘B', '⌥⌘N'])
    expect(registered()).toEqual([B, N])
    expect(run).not.toHaveBeenCalled()
    for (const [, pressed] of globalShortcut.register.mock.calls) pressed()
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('give way to the next ones, and those that stay are left alone', () => {
    const keys = globalKeys(vi.fn())
    keys.set(['⌥⌘B'])
    keys.set(['⌥⌘B'])
    keys.set(['⌥⌘B', '⌥⌘N'])
    expect(registered()).toEqual([B, N])
    expect(unregistered()).toEqual([])
    keys.set(['⌥⌘N'])
    expect(registered()).toEqual([B, N])
    expect(unregistered()).toEqual([B])
  })

  it('are let go once there are none', () => {
    const keys = globalKeys(vi.fn())
    keys.set(['⌥⌘B'])
    keys.set([])
    keys.set([])
    expect(unregistered()).toEqual([B])
  })

  it('are tried again after another app held them', () => {
    globalShortcut.register.mockReturnValueOnce(false)
    const keys = globalKeys(vi.fn())
    keys.set(['⌥⌘B'])
    keys.set(['⌥⌘B'])
    expect(registered()).toEqual([B, B])
    expect(unregistered()).toEqual([])
  })
})
