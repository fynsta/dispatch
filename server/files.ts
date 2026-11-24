import { readFileSync, renameSync, statSync, type BigIntStats } from 'node:fs'
import { join } from 'node:path'
import * as log from './log.ts'
import { dataDir } from './platform.ts'
import { writeWhole } from './wholeFile.ts'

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
      log.error('files: a file did not read, nor could it be kept aside', { file: name, error })
      throw error
    }
    return frozen(fallback)
  }
}

export function writeData(name: string, value: unknown) {
  const path = file(name)
  const text = JSON.stringify(value, null, 2)
  writeWhole(path, text)
  parsed.set(path, { stamp: stampOf(statSync(path, { bigint: true })), value: frozen(JSON.parse(text)) })
}

