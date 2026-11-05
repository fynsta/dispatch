// contacts.db: what waits to be written to people's accounts and address books (writing.ts).
import { join } from 'node:path'
import { dataDir } from '../platform.ts'
import { lazyStore, openStore } from '../store.ts'
import { waitingTable } from '../queue.ts'
import { t } from '../words.ts'
import type { NewAction } from './writing.ts'

const VERSION = 1
// Changes queued in the order they were made, by the `line` they wait on (writing.ts); `action` is JSON, read by its
// kind's doer.
const SCHEMA = `
  CREATE TABLE waiting (seq INTEGER PRIMARY KEY AUTOINCREMENT, line TEXT NOT NULL, action TEXT NOT NULL);
`

export type WaitingRow = { seq: number; line: string; action: string }

/** Opens contacts.db in `dir` (default: the app data folder). */
export const { open, close, data } = lazyStore((dir: string = dataDir()) => openStore(join(dir, 'contacts.db'), { version: VERSION, schema: SCHEMA, newer: t('The contacts were saved by a newer Dispatch.') }))

/** What waits, by line. */
export const waiting = waitingTable<NewAction, WaitingRow>(data, 'line')

/** Queues `action` on its line; returns its seq. */
export const add = (action: NewAction) => Number(data().prepare('INSERT INTO waiting (line, action) VALUES (?, ?)').run(action.line, JSON.stringify(action)).lastInsertRowid)
