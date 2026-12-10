import { chmodSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync, type SQLInputValue, type SQLOutputValue } from 'node:sqlite'
import { fold } from './text/fold.ts'
import { watch } from './stalls.ts'

export type Migration = string | ((db: DatabaseSync) => void)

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

export type SqlFunction = (...values: SQLOutputValue[]) => SQLInputValue

export const foldSql: SqlFunction = (text) => (text == null ? null : fold(String(text)))

export function openStore(file: string, { version, schema, migrations = {}, rebuildable = false, keep = [], newer, functions = {} }: { version: number; schema: string; migrations?: Record<number, Migration>; rebuildable?: boolean; keep?: string[]; newer?: string; functions?: Record<string, SqlFunction> }) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const db = watch(new DatabaseSync(file))
  try {
    chmodSync(file, 0o600)
    for (const [name, run] of Object.entries(functions)) db.function(name, { deterministic: true }, run)
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL')
    const stored = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
    if (stored === version) return db
    const steps: (Migration | undefined)[] | null = stored === 0 || stored > version ? null : Array.from({ length: version - stored }, (_, i) => migrations[stored + i + 1])
    const rebuild = stored !== 0 && (!steps || steps.includes(undefined))
    if (rebuild && !rebuildable) throw new Error(stored > version ? newer : `${file} has no way from version ${stored} to ${version}`)
    transaction(db, () => {
      if (rebuild) {
        const tables = (db.prepare("SELECT name, type FROM pragma_table_list WHERE schema = 'main' AND type IN ('table', 'virtual', 'view') AND name NOT LIKE 'sqlite_%'").all() as { name: string, type: string }[])
        for (const { name, type } of tables) if (!keep.includes(name)) db.exec(`DROP ${type === 'view' ? 'VIEW' : 'TABLE'} IF EXISTS "${name}"`)
      }
      if (stored === 0 || rebuild) db.exec(schema)
      else for (const step of (steps as Migration[])) typeof step === 'function' ? step(db) : db.exec(step)
      db.exec(`PRAGMA user_version = ${version}`)
    })
    if (rebuild) db.exec('VACUUM')
    return db
  } catch (error) {
    db.close()
    throw error
  }
}
