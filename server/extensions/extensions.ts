import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readData, writeData } from '../files.ts'
import { dataDir } from '../platform.ts'
import { settings } from '../settings.ts'
import * as log from '../log.ts'
import type { Extension } from '../api/extensions.js'

/*
 * Extensions are folders holding manifest.json and main.js, which the window imports. Those that come with Dispatch are
 * in the checkout's extensions/, the user's own in the data folder's; one of the user's with the same ID takes the place
 * of Dispatch's. Each is off until turned on in Settings → Extensions (`extensions` in the settings).
 */

const BUNDLED = fileURLToPath(new URL('../../extensions', import.meta.url))
const DATA = 'extension-data.json'
const ID = /^[a-z0-9][a-z0-9-]*$/

function found(): Map<string, Extension & { dir: string }> {
  const on = settings().extensions ?? []
  const all = new Map<string, Extension & { dir: string }>()
  for (const [i, root] of [BUNDLED, join(dataDir(), 'extensions')].entries()) {
    if (!existsSync(root)) continue
    for (const name of readdirSync(root)) {
      const dir = join(root, name)
      try {
        const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
        if (manifest.id !== name || !ID.test(name) || !existsSync(join(dir, 'main.js'))) continue
        all.set(name, { id: name, name: String(manifest.name ?? name), description: String(manifest.description ?? ''), version: String(manifest.version ?? ''), bundled: i === 0, on: on.includes(name), dir })
      } catch (error) {
        if (existsSync(join(dir, 'manifest.json'))) log.warn('extensions: a manifest did not read', { extension: name, error })
      }
    }
  }
  return all
}

export const listExtensions = (): Extension[] => [...found().values()].map(({ dir: _, ...extension }) => extension)

/** The path of an extension's main.js while it is on, else null. */
export function scriptOf(id: string) {
  const extension = found().get(id)
  return extension?.on ? join(extension.dir, 'main.js') : null
}

export const dataOf = (id: string): unknown => readData(DATA, {})[id] ?? null

export const saveData = (id: string, value: unknown) => writeData(DATA, { ...readData(DATA, {}), [id]: value })
