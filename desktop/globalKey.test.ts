import { beforeEach, describe, expect, it, vi } from 'vitest'

const globalShortcut = { register: vi.fn((_key: string, _run: () => void) => true), unregister: vi.fn() }
vi.mock('electron', () => ({ app: {}, globalShortcut, Menu: {} }))
const { globalKey } = await import('./globalKey.ts')

const held = process.platform === 'darwin' ? 'Cmd' : 'Ctrl'
beforeEach(() => vi.clearAllMocks())

describe('the key that works from any app', () => {
  it('runs what it was given', () => {
    const run = vi.fn()
    globalKey(run).set('⌥⌘B')
    const [key, pressed] = globalShortcut.register.mock.lastCall!
    expect(key).toBe(`Alt+${held}+B`)
    expect(run).not.toHaveBeenCalled()
    pressed()
    expect(run).toHaveBeenCalledOnce()
  })

  it('gives way to the next one', () => {
    const key = globalKey(vi.fn())
    key.set('⌥⌘B')
    expect(globalShortcut.unregister).not.toHaveBeenCalled()
    key.set('⌥⌘N')
    expect(globalShortcut.unregister.mock.calls).toEqual([[`Alt+${held}+B`]])
    expect(globalShortcut.register).toHaveBeenLastCalledWith(`Alt+${held}+N`, expect.any(Function))
  })

  it('is let go once there is none', () => {
    const key = globalKey(vi.fn())
    key.set('⌥⌘B')
    key.set(null)
    key.set(null)
    expect(globalShortcut.unregister.mock.calls).toEqual([[`Alt+${held}+B`]])
    expect(globalShortcut.register).toHaveBeenCalledOnce()
  })

  it('is none where Electron has no name for it', () => {
    globalShortcut.register.mockImplementationOnce(() => {
      throw new TypeError('conversion failure')
    })
    const key = globalKey(vi.fn())
    expect(() => key.set('⌥⌘ü')).not.toThrow()
    key.set('⌥⌘B')
    expect(globalShortcut.unregister).not.toHaveBeenCalled()
    expect(globalShortcut.register).toHaveBeenLastCalledWith(`Alt+${held}+B`, expect.any(Function))
  })
})
