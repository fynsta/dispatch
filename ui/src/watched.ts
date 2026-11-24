import { useSyncExternalStore } from 'react'

/** A value the whole window shares: `get` reads it, `set` changes it, and `use` draws a component again when it does. */
export function watched<T>(initial: T) {
  let value = initial
  const listeners = new Set<() => void>()
  const subscribe = (listener: () => void) => (listeners.add(listener), () => void listeners.delete(listener))
  const get = () => value
  return {
    get,
    set(next: T) {
      if (Object.is(next, value)) return
      value = next
      for (const listener of listeners) listener()
    },
    use: () => useSyncExternalStore(subscribe, get),
  }
}
