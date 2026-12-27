import { database } from './cacheDb.ts'

export const summaryOf = (accountId: string, key: string): string | null =>
  (database()?.prepare('SELECT text FROM summaries WHERE account = ? AND key = ?').get(accountId, key) as { text: string } | undefined)?.text ?? null

export function saveSummary(accountId: string, key: string, text: string) {
  database()?.prepare('INSERT OR REPLACE INTO summaries (account, key, text, made) VALUES (?, ?, ?, ?)').run(accountId, key, text, new Date().toISOString())
}

export function translationOf(accountId: string, key: string): string[] | null {
  const row = database()?.prepare('SELECT texts FROM translations WHERE account = ? AND key = ?').get(accountId, key) as { texts: string } | undefined
  return row ? JSON.parse(row.texts) : null
}

export function saveTranslation(accountId: string, key: string, texts: string[]) {
  database()?.prepare('INSERT OR REPLACE INTO translations (account, key, texts) VALUES (?, ?, ?)').run(accountId, key, JSON.stringify(texts))
}
