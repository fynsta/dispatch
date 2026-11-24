import { join } from 'node:path'
import { dataDir } from '../platform.ts'
import { lazyStore, openStore } from '../store.ts'
import { waitingTable } from '../queue.ts'
import { t } from '../text/words.ts'
import type { NewAction } from './writing.ts'

const VERSION = 2
const KEPT = `
  CREATE TABLE kept (keeper TEXT NOT NULL, key TEXT NOT NULL, value BLOB NOT NULL, until INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (keeper, key));
`
const SCHEMA = `
  CREATE TABLE waiting (seq INTEGER PRIMARY KEY AUTOINCREMENT, line TEXT NOT NULL, action TEXT NOT NULL);
  ${KEPT}
`

export type WaitingRow = { seq: number; line: string; action: string }

export const { open, close, data } = lazyStore((dir: string = dataDir()) => openStore(join(dir, 'contacts.db'), { version: VERSION, schema: SCHEMA, migrations: { 2: KEPT }, newer: t('The contacts were saved by a newer Dispatch.') }))

export const kept = (keeper: string, key: string) => data().prepare('SELECT value, until FROM kept WHERE keeper = ? AND key = ?').get(keeper, key) as { value: Uint8Array; until: number } | undefined

export const keptValue = (keeper: string, key: string) => kept(keeper, key)?.value

export const keep = (keeper: string, key: string, value: Uint8Array, until = 0) => void data().prepare('INSERT OR REPLACE INTO kept (keeper, key, value, until) VALUES (?, ?, ?, ?)').run(keeper, key, value, until)

export const keptUntil = (keeper: string, key: string, until: number) => void data().prepare('UPDATE kept SET until = ? WHERE keeper = ? AND key = ?').run(until, keeper, key)

export const keptKeys = (keeper: string) => (data().prepare('SELECT key FROM kept WHERE keeper = ?').all(keeper) as { key: string }[]).map((row) => row.key)

export function unkeep(keeper: string, keys: string[]) {
  const remove = data().prepare('DELETE FROM kept WHERE keeper = ? AND key = ?')
  for (const key of keys) remove.run(keeper, key)
}

export const waiting = waitingTable<NewAction, WaitingRow>(data, 'line')

export const add = (action: NewAction) => waiting.add(action.line, action)
