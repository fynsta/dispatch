import { globalShortcut } from 'electron'
import { accelerator } from './menu.ts'

export function globalKey(run: () => void) {
  let registered: string | undefined

  // Electron throws for a character it has no key for, such as ü.
  function register(key: string) {
    try {
      return globalShortcut.register(key, run)
    } catch {
      return false
    }
  }

  return {
    set(key: string | null) {
      if (registered) globalShortcut.unregister(registered)
      const next = accelerator(key)
      registered = next && register(next) ? next : undefined
    },
  }
}
