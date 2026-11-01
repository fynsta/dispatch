// The copy of mail's database while it is open (cache.js opens and closes it), for the modules that keep their part of
// the copy in it (cacheGmail.js); null while closed.

/** @type {ReturnType<typeof import('../store.js').openStore> | null} */
let db = null

export const database = () => db
export const setDatabase = (opened) => void (db = opened)

export function inTransaction(work) {
  db.exec('BEGIN')
  try {
    const result = work()
    db.exec('COMMIT')
    return result
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}
