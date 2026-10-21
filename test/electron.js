// Electron as the server sees it in tests: app data in a fresh folder per test file, and a stand-in for the Keychain.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const userData = mkdtempSync(join(tmpdir(), 'dispatch-test-'))

export const app = { getPath: () => userData, setName() {}, whenReady: () => new Promise(() => {}), on() {}, dock: { setBadge() {}, hide() {} } }

// Sealed secrets must not read as the secret, so tests can tell they were sealed.
export const safeStorage = {
  encryptString: (text) => Buffer.from(`sealed:${Buffer.from(text).toString('hex')}`),
  decryptString: (sealed) => Buffer.from(sealed.toString().replace(/^sealed:/, ''), 'hex').toString(),
}

export const shell = { openExternal() {} }
export const nativeTheme = { shouldUseDarkColors: false }
export class BrowserWindow {}
export class Notification {}

/** Empties the app data folder. */
export function resetData() {
  for (const name of readdirSync(userData)) rmSync(join(userData, name), { recursive: true, force: true })
}

/** A file of the app data, parsed, or undefined. */
export function dataFile(name) {
  try {
    return JSON.parse(readFileSync(join(userData, name), 'utf8'))
  } catch {
    return undefined
  }
}

export default { app, safeStorage, shell, nativeTheme, BrowserWindow, Notification }
