// The open cache database (opened and closed by cache.ts), shared with cacheGmail.ts, cachePages.ts and outbox.ts; null
// while closed.
import { transaction } from '../store.ts'
import type { DatabaseSync } from 'node:sqlite'

let db: DatabaseSync | null = null

export const database = () => db
export const setDatabase = (opened: typeof db) => void (db = opened)

export const uidsOf = (rows: unknown[]) => (rows as { uid: number }[]).map((row) => row.uid)

/** Reads `n` from a `COUNT(*) AS n` row; 0 when there is no row. */
export const counted = (row: unknown) => (row as { n: number } | undefined)?.n ?? 0

/** The open database; throws while it is closed. */
export function data() {
  if (!db) throw new Error('The copy of mail is closed')
  return db
}

/** Runs `work` with the open database inside one transaction, or the one already open; rolls back if it throws. */
export const inTransaction = <T>(work: (db: DatabaseSync) => T) => transaction(data(), work)
