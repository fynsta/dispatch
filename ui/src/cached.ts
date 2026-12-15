import { expiring } from '../../server/expiring.ts'
import { MINUTE_MS } from '../../server/text/dates.ts'

const every = new Set<() => void>()

export const forgetCached = () => every.forEach((forget) => forget())

export function cached<T>(fetch: () => Promise<T>, failed: T) {
  const kept = expiring<0, Promise<T>>(10 * MINUTE_MS)
  every.add(() => kept.delete(0))
  return {
    load() {
      let list = kept.get(0)
      if (!list) kept.set(0, (list = fetch().catch(() => (kept.delete(0), failed))))
      return list
    },
    forget: () => void kept.delete(0),
  }
}
