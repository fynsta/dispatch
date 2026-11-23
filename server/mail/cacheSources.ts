import { randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { writeWhole } from '../wholeFile.ts'
import { gunzipSync, gzipSync } from 'node:zlib'

/*
 * Raw message source (attachments included) for recent mail, named by the `source` column in cache.ts. Each is a gzipped
 * file in cache/sources rather than a database blob: they add up to gigabytes, which SQLite doesn't give back to the disk
 * when rows are deleted. Several rows may name the same file (a moved message keeps it); sweepSources removes files no
 * row names.
 */

let dir: string | null = null

export function openSources(cacheDir: string) {
  dir = join(cacheDir, 'sources')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
}

export const closeSources = () => (dir = null)

/** Stores the bytes gzipped; returns the file name for the row and the compressed size. */
export function writeSource(bytes: Buffer) {
  const name = `${randomUUID()}.eml.gz`
  const data = gzipSync(bytes)
  writeWhole(join((dir as string), name), data)
  return { name, bytes: data.length }
}

/** The raw message stored under `name`; null if the file is gone. */
export function readSource(name: string) {
  try {
    return gunzipSync(readFileSync(join((dir as string), name)))
  } catch {
    return null
  }
}

/** Deletes the files not in `names`; returns how many. */
export function sweepSources(names: Set<string>) {
  if (!dir) return 0
  let gone = 0
  for (const file of readdirSync(dir)) {
    if (names.has(file)) continue
    rmSync(join(dir, file), { force: true })
    gone++
  }
  return gone
}
