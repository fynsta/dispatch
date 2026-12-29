import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { readData, writeData } from '../files.ts'
import { appFile, dataDir } from '../platform.ts'
import { settings } from '../settings.ts'
import { language } from '../text/words.ts'
import * as log from '../log.ts'
import type { Extension } from '../api/extensions.ts'

const DATA = 'extension-data.json'
const ID = /^[a-z0-9][a-z0-9-]*$/

function found(): Map<string, Extension & { dir: string }> {
  const on = settings().extensions
  const all = new Map<string, Extension & { dir: string }>()
  for (const [i, root] of [appFile('extensions'), join(dataDir(), 'extensions')].entries()) {
    if (!existsSync(root)) continue
    for (const name of readdirSync(root)) {
      const dir = join(root, name)
      try {
        const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
        if (manifest.id !== name || !ID.test(name) || !existsSync(join(dir, 'main.js'))) continue
        const words = { ...manifest, ...manifest[language()] }
        all.set(name, { id: name, name: String(words.name ?? name), description: String(words.description ?? ''), version: String(manifest.version ?? ''), bundled: i === 0, on: on.includes(name), dir })
      } catch (error) {
        if (existsSync(join(dir, 'manifest.json'))) log.warn('extensions: a manifest did not read', { extension: name, error })
      }
    }
  }
  return all
}

export const listExtensions = (): Extension[] => [...found().values()].map(({ dir: _, ...extension }) => extension)

export function scriptOf(id: string) {
  const extension = found().get(id)
  return extension?.on ? join(extension.dir, 'main.js') : null
}

export const dataOf = (id: string): unknown => readData(DATA, {})[id] ?? null

export const saveData = (id: string, value: unknown) => writeData(DATA, { ...readData(DATA, {}), [id]: value })
