/*
 * What contacts' readers found, by key: an account's contact list, someone's picture, a directory's answer. It is kept in
 * contacts.db (db.ts) with how long it is fresh, so it answers at once, after a restart and offline too, while it is read again behind
 * (docs/COPY-FIRST.md); once that read finds something else, the windows are told (`people`). A read that fails gives
 * what was last found, or `fallback`, until it is tried again after `retry`.
 */
import { deserialize, serialize } from 'node:v8'
import * as db from './db.ts'
import { told } from './writing.ts'

/** How long a value is fresh before it is read again (`fresh`), how soon a failed read is tried again (`retry`), and what stands in for a failed first one. */
export type Keeping<T> = {
  fresh: number
  retry: number
  fallback: T
  found?: (value: T) => void
  failed?: (error: Error) => void
}

/** How often saved contacts, the accounts' and the address books', are asked again what changed. */
export const CONTACTS_EVERY = 5 * 60_000
/** How soon a contacts read that failed is tried again. */
export const RETRY = 10 * 60_000

type Entry<T> = { value: Promise<T>; until?: number; standing?: Promise<T> }

/** A store of values kept under `name` in contacts.db: `get` one, `expire` some so they are read again, or `drop` them with what they were. */
export function keeper(name: string) {
  const entries: Map<string, Entry<unknown>> = new Map()
  const awaited: Set<string> = new Set() // keys expired, whose next read is waited for rather than stood in for

  const stored = <T>(key: string) => {
    const row = db.kept(name, key)
    return row && { bytes: row.value, value: deserialize(row.value) as T, until: row.until }
  }

  /** What `read` finds for `key`, given the value last found, which answers meanwhile; while a read is under way, callers share it. */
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
    /** Reads the keys `which` picks again when next asked, waiting for the read; what they last found stands in if it fails. */
    expire(which: (key: string) => boolean) {
      for (const key of keys(which)) {
        entries.delete(key)
        awaited.add(key)
      }
    },
    /** Forgets the keys `which` picks, with what they last found. */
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
