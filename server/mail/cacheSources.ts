import { randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { writeWhole } from '../wholeFile.ts'
import { gunzipSync, gzipSync } from 'node:zlib'
import { counted, database, inTransaction, lacking } from './cacheDb.ts'
import { share } from './cacheGmail.ts'

let dir: string | null = null

export function openSources(cacheDir: string) {
  dir = join(cacheDir, 'sources')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
}

export const closeSources = () => (dir = null)

export const sourcePath = (name: string) => join(dir as string, name)

function writeSource(bytes: Buffer) {
  const name = `${randomUUID()}.eml.gz`
  const data = gzipSync(bytes)
  writeWhole(sourcePath(name), data)
  return { name, bytes: data.length }
}

function readSource(name: string) {
  try {
    return gunzipSync(readFileSync(sourcePath(name)))
  } catch {
    return null
  }
}

export const wantingSources = lacking('source IS NULL')

export function putSources(accountId: string, path: string, sources: Map<number, Buffer | null>) {
  const db = database()
  if (!db || !sources.size) return
  const set = db.prepare('UPDATE messages SET source = ?, source_bytes = ? WHERE account = ? AND folder = ? AND uid = ?')
  inTransaction(() => {
    sources.forEach((bytes, uid) => {
      const kept = bytes ? writeSource(bytes) : { name: '', bytes: null }
      set.run(kept.name, kept.bytes, accountId, path, uid)
    })
    share(accountId, path, [...sources.keys()])
  })
}

const sourceName = (accountId: string, path: string, uid: number) =>
  (database()?.prepare('SELECT source FROM messages WHERE account = ? AND folder = ? AND uid = ?').get(accountId, path, uid) as { source: string | null } | undefined)?.source

export const hasSource = (accountId: string, path: string, uid: number) => Boolean(sourceName(accountId, path, uid))

export function keptSource(accountId: string, path: string, uid: number) {
  const name = sourceName(accountId, path, uid)
  return name ? readSource(name) : null
}

export const sourceBytes = () => counted(database()?.prepare("SELECT coalesce(sum(source_bytes), 0) AS n FROM (SELECT DISTINCT source, source_bytes FROM messages WHERE source <> '')").get())

export function dropOldSources(since: string) {
  database()?.prepare('UPDATE messages SET source = NULL, source_bytes = NULL WHERE date < ? AND source IS NOT NULL').run(since)
  sweepSources()
}

export function sweepSources() {
  const db = database()
  if (!db || !dir) return 0
  const held = new Set((db.prepare("SELECT DISTINCT source FROM messages WHERE source <> ''").all() as { source: string }[]).map((row) => row.source))
  const unheld = readdirSync(dir).filter((file) => !held.has(file))
  for (const file of unheld) rmSync(sourcePath(file), { force: true })
  return unheld.length
}
