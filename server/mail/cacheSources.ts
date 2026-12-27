import { randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { writeWhole } from '../wholeFile.ts'
import { gunzipSync, gzipSync } from 'node:zlib'

let dir: string | null = null

export function openSources(cacheDir: string) {
  dir = join(cacheDir, 'sources')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
}

export const closeSources = () => (dir = null)

export const sourcePath = (name: string) => join(dir as string, name)

export function writeSource(bytes: Buffer) {
  const name = `${randomUUID()}.eml.gz`
  const data = gzipSync(bytes)
  writeWhole(sourcePath(name), data)
  return { name, bytes: data.length }
}

export function readSource(name: string) {
  try {
    return gunzipSync(readFileSync(sourcePath(name)))
  } catch {
    return null
  }
}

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
