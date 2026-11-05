/*
 * What contacts' readers found, by key, kept for a while: an account's contact list, someone's picture, a directory's
 * answer. A read that fails gives what was last found, or `fallback`, until it is tried again after `retry`.
 */

/** How long a value is kept (`fresh`), how soon a failed read is tried again (`retry`), and what stands in for a failed first one. */
export type Keeping<T> = {
  fresh: number
  retry: number
  fallback: T
  /** The last value stands in while it is read again, rather than the read being waited for. */
  standIn?: boolean
  found?: (value: T) => void
  failed?: (error: Error) => void
}

type Entry<T> = { value: Promise<T>; until?: number; standing?: Promise<T> }

/** A store of kept values: `get` one, `expire` some so they are read again, or `drop` them with what they were. */
export function keeper() {
  const entries: Map<string, Entry<unknown>> = new Map()
  const last: Map<string, unknown> = new Map() // key → the value last found, given to the next read and standing in for a failed one

  /** What `read` finds for `key`, given the value last found; while a read is under way, callers share it. */
  function get<T>(key: string, read: (last: T | undefined) => Promise<T>, { fresh, retry, fallback, standIn = false, found, failed }: Keeping<T>): Promise<T> {
    const entry = entries.get(key) as Entry<T> | undefined
    if (entry && entry.until === undefined) return entry.standing ?? entry.value
    if (entry && entry.until! > Date.now()) return entry.value
    const before = last.has(key) ? { value: last.get(key) as T } : undefined
    const next: Entry<T> = {
      standing: standIn && entry && before ? Promise.resolve(before.value) : undefined,
      value: read(before?.value).then(
        (value) => {
          next.until = Date.now() + fresh
          last.set(key, value)
          found?.(value)
          return value
        },
        (error) => {
          next.until = Date.now() + retry
          failed?.(error)
          return before ? before.value : fallback
        },
      ),
    }
    entries.set(key, next)
    return next.standing ?? next.value
  }

  return {
    get,
    /** Reads the keys `which` picks again when next asked, waiting for the read; what they last found stands in if it fails. */
    expire(which: (key: string) => boolean) {
      for (const key of entries.keys()) if (which(key)) entries.delete(key)
    },
    /** Forgets the keys `which` picks, with what they last found. */
    drop(which: (key: string) => boolean) {
      for (const key of entries.keys()) if (which(key)) entries.delete(key)
      for (const key of last.keys()) if (which(key)) last.delete(key)
    },
  }
}
