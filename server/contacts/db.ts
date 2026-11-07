// contacts.db: what waits to be written to people's accounts and address books (writing.ts), and the copy of what
// was read of them (kept.ts).
import { join } from 'node:path'
import { dataDir } from '../platform.ts'
import { lazyStore, openStore } from '../store.ts'
import { waitingTable } from '../queue.ts'
import { t } from '../text/words.ts'
import type { NewAction } from './writing.ts'

const VERSION = 2
// What a keeper (kept.ts) last found by its key, as v8 serializes it, and until when (ms) it needn't be read again.
const KEPT = `
  CREATE TABLE kept (keeper TEXT NOT NULL, key TEXT NOT NULL, value BLOB NOT NULL, until INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (keeper, key));
`
// Changes queued in the order they were made, by the `line` they wait on (writing.ts); `action` is JSON, read by its
// kind's doer.
const SCHEMA = `
  CREATE TABLE waiting (seq INTEGER PRIMARY KEY AUTOINCREMENT, line TEXT NOT NULL, action TEXT NOT NULL);
  ${KEPT}
`

export type WaitingRow = { seq: number; line: string; action: string }

/** Opens contacts.db in `dir` (default: the app data folder). */
export const { open, close, data } = lazyStore((dir: string = dataDir()) => openStore(join(dir, 'contacts.db'), { version: VERSION, schema: SCHEMA, migrations: { 2: KEPT }, newer: t('The contacts were saved by a newer Dispatch.') }))

/** What `keeper` keeps for `key`, serialized, and until when it is fresh; undefined when nothing is. */
export const kept = (keeper: string, key: string) => data().prepare('SELECT value, until FROM kept WHERE keeper = ? AND key = ?').get(keeper, key) as { value: Uint8Array; until: number } | undefined

/** What `keeper` keeps for `key`, serialized; undefined when nothing is. */
export const keptValue = (keeper: string, key: string) => kept(keeper, key)?.value

/** Keeps `value` for `key`, fresh `until` (ms) if given. */
export const keep = (keeper: string, key: string, value: Uint8Array, until = 0) => void data().prepare('INSERT OR REPLACE INTO kept (keeper, key, value, until) VALUES (?, ?, ?, ?)').run(keeper, key, value, until)

/** Marks what `keeper` keeps for `key` fresh until `until` (ms). */
export const keptUntil = (keeper: string, key: string, until: number) => void data().prepare('UPDATE kept SET until = ? WHERE keeper = ? AND key = ?').run(until, keeper, key)

/** The keys `keeper` keeps a value for. */
export const keptKeys = (keeper: string) => (data().prepare('SELECT key FROM kept WHERE keeper = ?').all(keeper) as { key: string }[]).map((row) => row.key)

/** Forgets what `keeper` keeps for `keys`. */
export function unkeep(keeper: string, keys: string[]) {
  const remove = data().prepare('DELETE FROM kept WHERE keeper = ? AND key = ?')
  for (const key of keys) remove.run(keeper, key)
}

/** What waits, by line. */
export const waiting = waitingTable<NewAction, WaitingRow>(data, 'line')

/** Queues `action` on its line; returns its seq. */
export const add = (action: NewAction) => waiting.add(action.line, action)
