// The open cache database (opened and closed by cache.ts), shared with cacheGmail.ts and cachePages.ts; null while closed.

let db: import('node:sqlite').DatabaseSync | null = null

export const database = () => db
export const setDatabase = (opened: typeof db) => void (db = opened)

export const uidsOf = (rows: unknown[]) => (rows as { uid: number }[]).map((row) => row.uid)

/** Reads `n` from a `COUNT(*) AS n` row; 0 when there is no row. */
export const counted = (row: unknown) => (row as { n: number } | undefined)?.n ?? 0

/** Runs `work` with the open database inside one transaction; rolls back if it throws. */
export function inTransaction<T>(work: (db: import('node:sqlite').DatabaseSync) => T) {
  if (!db) throw new Error('The copy of mail is closed')
  db.exec('BEGIN')
  try {
    const result = work(db)
    db.exec('COMMIT')
    return result
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}
