import { globalShortcut } from 'electron'
import { accelerator } from './menu.ts'

export function globalKeys(run: () => void) {
  let registered: string[] = []

  return {
    set(keys: string[]) {
      const wanted = keys.flatMap((key) => accelerator(key) ?? [])
      for (const key of registered) if (!wanted.includes(key)) globalShortcut.unregister(key)
      registered = wanted.filter((key) => registered.includes(key) || globalShortcut.register(key, run))
    },
  }
}
