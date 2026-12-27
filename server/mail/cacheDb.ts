import { transaction } from '../store.ts'
import type { DatabaseSync } from 'node:sqlite'

let db: DatabaseSync | null = null

export const database = () => db
export const setDatabase = (opened: typeof db) => void (db = opened)

export const uidsOf = (rows: unknown[]) => (rows as { uid: number }[]).map((row) => row.uid)

export const marks = (values: unknown[]) => values.map(() => '?').join(', ')

export const lacking = (missing: string) => (accountId: string, path: string, since: string, limit: number) =>
  uidsOf(db?.prepare(`SELECT uid FROM messages WHERE account = ? AND folder = ? AND ${missing} AND date >= ? ORDER BY date DESC LIMIT ?`).all(accountId, path, since, limit) ?? [])

export const counted = (row: unknown) => (row as { n: number } | undefined)?.n ?? 0

export function data() {
  if (!db) throw new Error('The copy of mail is closed')
  return db
}

export const inTransaction = <T>(work: (db: DatabaseSync) => T) => transaction(data(), work)
