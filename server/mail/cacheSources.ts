import { randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'

/*
 * Messages as they came, attachments and all, that the copy keeps of recent mail (see cache.js's
 * `source` column, which names each): a gzipped file apiece in cache/sources, beside the database rather than in it, as
 * they come to gigabytes, which a database doesn't give back once they are let go of. Several rows may name the same
 * file, as a message moved keeps it; a file no row names any more goes with sweepSources.
 */

let dir: string | null = null

export function openSources(cacheDir: string) {
  dir = join(cacheDir, 'sources')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
}

export const closeSources = () => (dir = null)

/**
 * Keeps a message's bytes; gives the name its row keeps and the bytes it takes.
 */
export function writeSource(bytes: Buffer) {
  const name = `${randomUUID()}.eml.gz`
  const data = gzipSync(bytes)
  writeFileSync(join((dir as string), name), data, { mode: 0o600 })
  return { name, bytes: data.length }
}

/**
 * A message's bytes as kept under `name`; null if the file is gone.
 */
export function readSource(name: string) {
  try {
    return gunzipSync(readFileSync(join((dir as string), name)))
  } catch {
    return null
  }
}

/**
 * Lets go of the files not in `names`; returns how many.
 */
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
