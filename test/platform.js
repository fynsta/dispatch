// The platform the server runs on in tests (server/platform.js): app data in a fresh folder per test file, and a stand-in
// for the Keychain. test/server-setup.js gives it to the server.
import { lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const userData = mkdtempSync(join(tmpdir(), 'dispatch-test-'))

export const platform = {
  dataDir: userData,
  // Sealed secrets must not read as the secret, so tests can tell they were sealed.
  secrets: {
    encryptString: (text) => Buffer.from(`sealed:${Buffer.from(text).toString('hex')}`),
    decryptString: (sealed) => Buffer.from(sealed.toString().replace(/^sealed:/, ''), 'hex').toString(),
  },
  version: '0.0.0',
  packaged: false,
}

/**
 * Removes `path`, all but the files the server still has open: Windows won't delete those, and elsewhere they would go
 * on in files no longer there, so either way their databases stay as they were.
 */
export function remove(path) {
  try {
    rmSync(path, { recursive: true, force: true })
  } catch (e) {
    if (e.code !== 'EPERM' && e.code !== 'EBUSY') throw e
    if (lstatSync(path).isDirectory()) for (const name of readdirSync(path)) remove(join(path, name))
  }
}

/** Empties the app data folder. */
export function resetData() {
  for (const name of readdirSync(userData)) remove(join(userData, name))
}

/** A file of the app data, parsed, or undefined. */
export function dataFile(name) {
  try {
    return JSON.parse(readFileSync(join(userData, name), 'utf8'))
  } catch {
    return undefined
  }
}
