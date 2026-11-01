// The copy of mail's database while it is open (cache.js opens and closes it), for the modules that keep their part of
// the copy in it (cacheGmail.js, cachePages.js); null while closed.

let db: import('node:sqlite').DatabaseSync | null = null

export const database = () => db
export const setDatabase = (opened: typeof db) => void (db = opened)

/** The UIDs of rows of `messages`. */
export const uidsOf = (rows: unknown[]) => (rows as { uid: number }[]).map((r) => r.uid)

/** How many rows a count of them (`n`) found; 0 while the copy is closed. */
export const counted = (row: unknown) => (row as { n: number } | undefined)?.n ?? 0

/**
 * Does `work` with the open database in one transaction.
 */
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
