import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { writeWhole } from '../server/wholeFile.ts'

export function tell(dataDir: string, name: string, url: string, as: string, secret: string) {
  writeWhole(join(dataDir, name), JSON.stringify({ url: new URL(url).origin, [as]: secret, written: Date.now() }))
}

export function forget(dataDir: string, name: string, as: string, secret: string) {
  try {
    if (JSON.parse(readFileSync(join(dataDir, name), 'utf8'))[as] === secret) rmSync(join(dataDir, name))
  } catch {}
}
