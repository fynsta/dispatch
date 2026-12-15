import { deserialize, serialize } from 'node:v8'
import * as db from './db.ts'
import { told } from './writing.ts'
import { MINUTE_MS } from '../text/dates.ts'

export type Keeping<T> = {
  fresh: number
  retry: number
  fallback: T
  found?: (value: T) => void
  failed?: (error: Error) => void
}

export const CONTACTS_EVERY = 5 * MINUTE_MS
export const RETRY_FAILED_READ_AFTER = 10 * MINUTE_MS

type Entry<T> = { value: Promise<T>; until?: number; standing?: Promise<T> }

export function keeper(name: string) {
  const entries: Map<string, Entry<unknown>> = new Map()
  const awaited: Set<string> = new Set()

  const stored = <T>(key: string) => {
    const row = db.kept(name, key)
    return row && { bytes: row.value, value: deserialize(row.value) as T, until: row.until }
  }

  function get<T>(key: string, read: (last: T | undefined) => Promise<T>, { fresh, retry, fallback, found, failed }: Keeping<T>): Promise<T> {
    const entry = entries.get(key) as Entry<T> | undefined
    if (entry && entry.until === undefined) return entry.standing ?? entry.value
    if (entry && entry.until! > Date.now()) return entry.value
    const before = stored<T>(key)
    const waited = awaited.delete(key)
    if (!entry && !waited && before && before.until > Date.now()) {
      entries.set(key, { value: Promise.resolve(before.value), until: before.until })
      return Promise.resolve(before.value)
    }
    const next: Entry<T> = {
      standing: before && !waited ? Promise.resolve(before.value) : undefined,
      value: read(before?.value).then(
        (value) => {
          next.until = Date.now() + fresh
          const bytes = serialize(value)
          if (!before || !Buffer.from(before.bytes).equals(bytes)) {
            db.keep(name, key, bytes, next.until)
            if (next.standing) told()
          } else db.keptUntil(name, key, next.until)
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

  const keys = (which: (key: string) => boolean) => [...new Set([...entries.keys(), ...db.keptKeys(name)])].filter(which)

  return {
    get,
    expire(which: (key: string) => boolean) {
      for (const key of keys(which)) {
        entries.delete(key)
        awaited.add(key)
      }
    },
    drop(which: (key: string) => boolean) {
      const dropped = keys(which)
      for (const key of dropped) {
        entries.delete(key)
        awaited.delete(key)
      }
      db.unkeep(name, dropped)
    },
  }
}
