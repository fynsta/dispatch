import { chmodSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fold } from './fold.js'
import { watch } from './stalls.js'

/*
 * The one way Dispatch opens an SQLite file of its own (mail.db, calendars.db, tasks.db, feeds.db) and brings it to the
 * version this one reads, PRAGMA user_version. A file made by an older version is changed in place, a migration at a time;
 * where there is no way from its version, or it was made by a newer one, only a store whose every row comes back from
 * somewhere else is `rebuildable`: dropped and made again. A store that holds what is only here, such as the user's own
 * tasks or changes not yet sent to a server, is never rebuildable, and those tables of a rebuildable one that do are
 * `keep`: they stay as they are while the rest is made again.
 */

/**
 * Opens `file`, made with mode 0600 in a folder of 0700, its statements timed (see stalls.js), and brings it to `version`:
 * a new file takes `schema`; an older one each of `migrations`, by the version it makes from the one before, SQL or a
 * function given the database, all in one transaction. Without a way there, or from a newer version, a `rebuildable` store
 * drops its tables but `keep`'s and takes `schema` again, which makes the kept ones IF NOT EXISTS; any other throws,
 * `newer` for a newer version. `fold` gives SQL fold.js's fold(). Each is written ahead to a log.
 * @param {string} file
 * @param {{ version: number, schema: string, migrations?: Record<number, string | ((db: DatabaseSync) => void)>, rebuildable?: boolean, keep?: string[], newer?: string, fold?: boolean }} options
 */
export function openStore(file, { version, schema, migrations = {}, rebuildable = false, keep = [], newer, fold: folds = false }) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const db = watch(new DatabaseSync(file))
  try {
    chmodSync(file, 0o600)
    if (folds) db.function('fold', { deterministic: true }, (text) => (text == null ? null : fold(text)))
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL')
    const was = db.prepare('PRAGMA user_version').get().user_version
    if (was === version) return db
    const steps = was === 0 || was > version ? null : Array.from({ length: version - was }, (_, i) => migrations[was + i + 1])
    const rebuild = was !== 0 && (!steps || steps.includes(undefined))
    if (rebuild && !rebuildable) throw new Error(was > version ? newer : `${file} has no way from version ${was} to ${version}`)
    db.exec('BEGIN')
    try {
      if (rebuild) {
        // A full-text index is a virtual table, whose shadow tables go with it; a table's indexes and triggers go with it too.
        const tables = db.prepare("SELECT name, type FROM pragma_table_list WHERE schema = 'main' AND type IN ('table', 'virtual', 'view') AND name NOT LIKE 'sqlite_%'").all()
        for (const { name, type } of tables) if (!keep.includes(name)) db.exec(`DROP ${type === 'view' ? 'VIEW' : 'TABLE'} IF EXISTS "${name}"`)
      }
      if (was === 0 || rebuild) db.exec(schema)
      else for (const step of steps) typeof step === 'function' ? step(db) : db.exec(step)
      db.exec(`PRAGMA user_version = ${version}`)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    // What was dropped is given back to the disk.
    if (rebuild) db.exec('VACUUM')
    return db
  } catch (error) {
    db.close()
    throw error
  }
}
