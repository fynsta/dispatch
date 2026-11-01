import { randomUUID } from 'node:crypto'
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import * as log from './log.ts'
import { dataDir } from './platform.ts'

/*
 * The JSON files of the app data folder (accounts.json, settings.json, …), each read and written by the module it belongs
 * to. A file is parsed once and kept until it changes: by `writeData`, or on disk, which its size, time and inode tell.
 * What is read is frozen, as it is shared by every caller: change a copy and write that.
 */

const file = (name: string) => join(dataDir(), name)

const parsed: Map<string, { stamp: string; value: any }> = new Map()

const stampOf = (stats: import('node:fs').BigIntStats) => `${stats.ino}:${stats.size}:${stats.mtimeNs}`

function frozen<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const v of Object.values(value)) frozen(v)
  }
  return value
}

/**
 * A file of the app data, parsed; `fallback` when there is none yet. One that does not parse is moved aside, to
 * `<name>.broken-<time>`, so that the next write, starting from the fallback, does not take the only copy of what was in
 * it; any other failure to read it throws, rather than passing for an empty store that a write would then make so.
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
      // Not kept aside, writing over it would lose it: better to fail than to start empty.
      log.error('files: a file did not read, nor could it be kept aside', { file: name, error })
      throw error
    }
    return frozen(fallback)
  }
}

/**
 * Writes a file of the app data whole or not at all: to another file beside it, the user's alone, then renamed over it.
 */
export function writeData(name: string, value: unknown) {
  mkdirSync(dataDir(), { recursive: true })
  const path = file(name)
  const temporary = file(`.${name}.${process.pid}.${randomUUID()}.tmp`)
  const text = JSON.stringify(value, null, 2)
  const fd = openSync(temporary, 'w', 0o600)
  try {
    writeSync(fd, text)
    fsyncSync(fd)
  } catch (error) {
    closeSync(fd)
    unlinkSync(temporary)
    throw error
  }
  closeSync(fd)
  try {
    renameSync(temporary, path)
  } catch (error) {
    unlinkSync(temporary)
    throw error
  }
  parsed.set(path, { stamp: stampOf(statSync(path, { bigint: true })), value: frozen(JSON.parse(text)) })
}
