import { readFileSync, renameSync, statSync, type BigIntStats } from 'node:fs'
import { join } from 'node:path'
import * as log from './log.ts'
import { dataDir } from './platform.ts'
import { writeWhole } from './wholeFile.ts'

/*
 * Reads and writes the JSON files in the app data folder (accounts.json, settings.json, …). A parsed file is cached until
 * `writeData` replaces it or the file changes on disk (detected by inode, size and mtime). Cached values are frozen
 * because every caller shares them: modify a copy and write that.
 */

const file = (name: string) => join(dataDir(), name)

const parsed: Map<string, { stamp: string; value: any }> = new Map()

const stampOf = (stats: BigIntStats) => `${stats.ino}:${stats.size}:${stats.mtimeNs}`

function frozen<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const v of Object.values(value)) frozen(v)
  }
  return value
}

/**
 * Returns the parsed file, or `fallback` when it doesn't exist. A file that fails to parse is renamed to
 * `<name>.broken-<time>` so the next write doesn't destroy the only copy. Any other read failure throws, because
 * returning an empty store would let a later write overwrite real data.
 */
export function readData(name: string, fallback: any): any {
  const path = file(name)
  let stats
  try {
    stats = statSync(path, { bigint: true })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return (parsed.delete(path), frozen(fallback))
    throw error
  }
  const stamp = stampOf(stats)
  const kept = parsed.get(path)
  if (kept?.stamp === stamp) return kept.value
  const text = readFileSync(path, 'utf8')
  try {
    const value = frozen(JSON.parse(text))
    parsed.set(path, { stamp, value })
    return value
  } catch {
    parsed.delete(path)
    const aside = `${name}.broken-${new Date().toISOString().replace(/[:.]/g, '-')}`
    try {
      renameSync(path, file(aside))
      log.warn('files: a file did not read, and is kept aside', { file: name, kept: aside })
    } catch (error) {
      // Failing is better than starting empty: the next write would overwrite the unreadable file.
      log.error('files: a file did not read, nor could it be kept aside', { file: name, error })
      throw error
    }
    return frozen(fallback)
  }
}

/** Writes the data file `name` atomically (see writeWhole). */
export function writeData(name: string, value: unknown) {
  const path = file(name)
  const text = JSON.stringify(value, null, 2)
  writeWhole(path, text)
  parsed.set(path, { stamp: stampOf(statSync(path, { bigint: true })), value: frozen(JSON.parse(text)) })
}

