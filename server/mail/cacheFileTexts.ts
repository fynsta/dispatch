import { gunzipSync, gzipSync } from 'node:zlib'
import { counted, database, inTransaction } from './cacheDb.ts'
import { fullTextMatch } from './cacheQuery.ts'
import { isSearchable } from './filekinds.ts'
import type { FileText } from './fileTextWorker.ts'
import { fold } from '../text/fold.ts'
import type { Token } from '../query.ts'

const dropUnheld = `
  DELETE FROM file_texts WHERE source = old.file_text AND NOT EXISTS (SELECT 1 FROM messages WHERE file_text <> '' AND file_text = old.file_text);`

export const FILE_TEXTS = `
  CREATE TABLE IF NOT EXISTS file_texts (id INTEGER PRIMARY KEY, source TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL, text BLOB NOT NULL);
  CREATE INDEX IF NOT EXISTS file_texts_by_source ON file_texts (source);
  CREATE INDEX IF NOT EXISTS messages_by_source ON messages (source) WHERE source <> '';
  CREATE INDEX IF NOT EXISTS messages_by_file_text ON messages (file_text) WHERE file_text <> '';
  CREATE INDEX IF NOT EXISTS messages_with_files_unread ON messages (date) WHERE source <> '' AND file_text IS NULL AND files <> '[]';
  CREATE VIRTUAL TABLE IF NOT EXISTS file_words USING fts5 (text, content = '', contentless_delete = 1, tokenize = 'unicode61 remove_diacritics 2');
  CREATE TRIGGER IF NOT EXISTS file_texts_removed AFTER DELETE ON file_texts BEGIN DELETE FROM file_words WHERE rowid = old.id; END;
  CREATE TRIGGER IF NOT EXISTS messages_with_files_removed AFTER DELETE ON messages WHEN old.file_text <> '' BEGIN ${dropUnheld} END;
  CREATE TRIGGER IF NOT EXISTS messages_files_dropped AFTER UPDATE OF file_text ON messages WHEN old.file_text <> '' AND new.file_text IS NOT old.file_text BEGIN ${dropUnheld} END;`

export type Unread = { source: string; files: number }

export function nextUnread(since: string): Unread | undefined {
  const row = database()
    ?.prepare("SELECT source, files FROM messages WHERE source <> '' AND file_text IS NULL AND files <> '[]' AND date >= ? ORDER BY date DESC LIMIT 1")
    .get(since) as { source: string; files: string } | undefined
  if (!row) return undefined
  const files = (JSON.parse(row.files) as { name: string; type: string }[]).filter(({ name, type }) => isSearchable({ filename: name, contentType: type }))
  return { source: row.source, files: files.length }
}

export function putFileTexts(source: string, files: FileText[]) {
  if (!database()) return
  inTransaction((db) => {
    const { changes } = db.prepare("UPDATE messages SET file_text = ? WHERE source <> '' AND source = ?").run(files.length ? source : '', source)
    if (!changes) return
    const add = db.prepare('INSERT INTO file_texts (source, name, type, text) VALUES (?, ?, ?, ?)')
    const index = db.prepare('INSERT INTO file_words (rowid, text) VALUES (?, ?)')
    for (const { name, type, text } of files) index.run(add.run(source, name, type, gzipSync(text)).lastInsertRowid, fold(text))
  })
}

export const fileTextBytes = () => counted(database()?.prepare('SELECT coalesce(sum(length(text)), 0) AS n FROM file_texts').get())

type Found = { file: FileText; token: Token }

export function foundInFiles({ rowid, file_text: source }: { rowid: number; file_text: string | null }, tokens: Token[]): Found | null {
  const db = database()
  if (!db || !source) return null
  // node:sqlite binds numbers as reals, and FTS5 ignores a rowid that isn't an integer.
  const inMessage = db.prepare('SELECT 1 FROM text WHERE rowid = CAST(? AS INTEGER) AND text MATCH ?')
  const inFile = db.prepare('SELECT name, type, text FROM file_texts WHERE source = ? AND id IN (SELECT rowid FROM file_words WHERE file_words MATCH ?) ORDER BY id LIMIT 1')
  for (const token of tokens) {
    const match = fullTextMatch(token.raw)
    if (!match || inMessage.get(rowid, match)) continue
    const file = inFile.get(source, match) as { name: string; type: string; text: Uint8Array } | undefined
    if (file) return { file: { ...file, text: gunzipSync(file.text).toString('utf8') }, token }
  }
  return null
}
