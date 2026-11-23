import { expiring } from '../../server/expiring.ts'

/** A list fetched once and kept ten minutes, `failed` while it can't be; `forget` has the next `load` fetch it again. */
export function cached<T>(fetch: () => Promise<T>, failed: T) {
  const kept = expiring<0, Promise<T>>(10 * 60_000)
  return {
    load() {
      let list = kept.get(0)
      if (!list) kept.set(0, (list = fetch().catch(() => (kept.delete(0), failed))))
      return list
    },
    forget: () => void kept.delete(0),
  }
}
