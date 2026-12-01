import { lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const userData = mkdtempSync(join(tmpdir(), 'dispatch-test-'))

export const platform = {
  dataDir: userData,
  appDir: fileURLToPath(new URL('..', import.meta.url)),
  secrets: {
    encryptString: (text) => Buffer.from(`sealed:${Buffer.from(text).toString('hex')}`),
    decryptString: (sealed) => Buffer.from(sealed.toString().replace(/^sealed:/, ''), 'hex').toString(),
  },
  version: '0.0.0',
  packaged: false,
}

export function remove(path) {
  try {
    rmSync(path, { recursive: true, force: true })
  } catch (e) {
    if (e.code !== 'EPERM' && e.code !== 'EBUSY') throw e
    if (lstatSync(path).isDirectory()) for (const name of readdirSync(path)) remove(join(path, name))
  }
}

export function resetData() {
  for (const name of readdirSync(userData)) remove(join(userData, name))
}

export function dataFile(name) {
  try {
    return JSON.parse(readFileSync(join(userData, name), 'utf8'))
  } catch {
    return undefined
  }
}
