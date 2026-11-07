import { chmodSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fold } from './text/fold.ts'
import { watch } from './stalls.ts'

/*
 * The single way Dispatch opens its own SQLite files (mail.db, calendars.db, tasks.db, feeds.db) and migrates them to
 * the version this build reads (PRAGMA user_version). A file from an older version is migrated in place, one step at a
 * time. When no migration path exists, or the file is from a newer version, only a `rebuildable` store (one whose rows
 * can all be re-fetched from elsewhere) is dropped and recreated. A store holding data that exists only here (the user's
 * own tasks, changes not yet sent to a server) is never rebuildable, and such tables inside a rebuildable store are
 * listed in `keep` and survive the rebuild.
 */

export type Migration = string | ((db: DatabaseSync) => void)

/** Runs `work(db)` in one transaction, rolled back if it throws; inside one already open, it is part of that one. */
export function transaction<T>(db: DatabaseSync, work: (db: DatabaseSync) => T): T {
  if (db.isTransaction) return work(db)
  db.exec('BEGIN')
  try {
    const result = work(db)
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

/**
 * A store opened by `opener` on first use: `open(...args)` opens it with `opener`'s arguments, `data()` with its
 * defaults; `close()` closes it until next use; `inTransaction(work)` runs `work(db)` in one transaction.
 */
export function lazyStore<A extends unknown[]>(opener: (...args: A) => DatabaseSync) {
  let db: DatabaseSync | null = null
  const open = (...args: A) => (db ??= opener(...args))
  const data = () => db ?? open(...([] as unknown[] as A))
  return {
    open,
    data,
    close() {
      db?.close()
      db = null
    },
    inTransaction: <T>(work: (db: DatabaseSync) => T) => transaction(data(), work),
  }
}

/**
 * Opens `file` (created with mode 0600 in a 0700 folder, statements timed via stalls.ts) and migrates it to `version`.
 * A new file gets `schema`. An older one runs each of `migrations` (keyed by the version it produces; SQL or a function
 * given the database) in one transaction. With no path, or a newer file version, a `rebuildable` store drops all tables
 * except `keep`'s and applies `schema` again (so it must create the kept tables IF NOT EXISTS); any other store throws,
 * with `newer` as the message for a newer version. `fold` registers the SQL function fold() (fold.ts). Journaling is WAL.
 */
export function openStore(file: string, { version, schema, migrations = {}, rebuildable = false, keep = [], newer, fold: folds = false }: { version: number; schema: string; migrations?: Record<number, Migration>; rebuildable?: boolean; keep?: string[]; newer?: string; fold?: boolean }) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const db = watch(new DatabaseSync(file))
  try {
    chmodSync(file, 0o600)
    if (folds) db.function('fold', { deterministic: true }, (text) => (text == null ? null : fold((text as string))))
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL')
    const stored = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
    if (stored === version) return db
    const steps: (Migration | undefined)[] | null = stored === 0 || stored > version ? null : Array.from({ length: version - stored }, (_, i) => migrations[stored + i + 1])
    const rebuild = stored !== 0 && (!steps || steps.includes(undefined))
    if (rebuild && !rebuildable) throw new Error(stored > version ? newer : `${file} has no way from version ${stored} to ${version}`)
    db.exec('BEGIN')
    try {
      if (rebuild) {
        // Dropping a full-text virtual table drops its shadow tables; dropping a table drops its indexes and triggers.
        const tables = (db.prepare("SELECT name, type FROM pragma_table_list WHERE schema = 'main' AND type IN ('table', 'virtual', 'view') AND name NOT LIKE 'sqlite_%'").all() as { name: string, type: string }[])
        for (const { name, type } of tables) if (!keep.includes(name)) db.exec(`DROP ${type === 'view' ? 'VIEW' : 'TABLE'} IF EXISTS "${name}"`)
      }
      if (stored === 0 || rebuild) db.exec(schema)
      else for (const step of (steps as Migration[])) typeof step === 'function' ? step(db) : db.exec(step)
      db.exec(`PRAGMA user_version = ${version}`)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    // Return the dropped tables' space to the disk.
    if (rebuild) db.exec('VACUUM')
    return db
  } catch (error) {
    db.close()
    throw error
  }
}
