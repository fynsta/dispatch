import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeWhole } from '../server/wholeFile.ts'

const SEALED_HERE = 1

const FILES: { name: string; keyed: boolean }[] = [
  { name: 'secrets.json', keyed: false },
  { name: 'smime.json', keyed: true },
  { name: 'pgp.json', keyed: true },
]

export function resealOld(dataDir: string, { open, seal }: { open: (sealed: Buffer) => string; seal: (text: string) => Buffer }) {
  const result = { resealed: 0, unopened: [] as string[] }
  for (const { name, keyed } of FILES) {
    const path = join(dataDir, name)
    let data: Record<string, any>
    try {
      data = JSON.parse(readFileSync(path, 'utf8'))
    } catch {
      continue
    }
    let changed = false
    for (const [id, entry] of Object.entries(data)) {
      const sealed = keyed ? entry?.key : entry
      if (typeof sealed !== 'string' || !sealed) continue
      const bytes = Buffer.from(sealed, 'base64')
      if (bytes[0] === SEALED_HERE) continue
      try {
        const again = seal(open(bytes)).toString('base64')
        data[id] = keyed ? { ...entry, key: again } : again
        changed = true
        result.resealed++
      } catch {
        result.unopened.push(id)
      }
    }
    if (!changed) continue
    writeWhole(path, JSON.stringify(data, null, 2))
  }
  return result
}
