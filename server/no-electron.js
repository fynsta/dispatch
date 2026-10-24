// Electron as the server sees it when it runs on a server of its own, in plain Node (standalone.js): the app data in
// DISPATCH_DATA, and secrets sealed with a key the server is given, as the Keychain's key seals them on the Mac.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { t } from './words.js'

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const data = process.env.DISPATCH_DATA || '/data'

export const app = { getPath: () => data, getVersion: () => version, getName: () => 'Dispatch', isPackaged: false }

/**
 * The key, 32 bytes in base64, from DISPATCH_KEY_FILE (as Docker's secrets give it) or DISPATCH_KEY. Kept apart from the
 * data, so that a copy of the data alone doesn't open the accounts. Read once, the first time a secret is.
 */
let key
export function keyOf(env = process.env) {
  const text = env.DISPATCH_KEY_FILE ? readFileSync(env.DISPATCH_KEY_FILE, 'utf8') : env.DISPATCH_KEY
  if (!text?.trim()) throw new Error('No key to seal passwords with: set DISPATCH_KEY or DISPATCH_KEY_FILE to 32 random bytes in base64, as `openssl rand -base64 32` makes.')
  const bytes = Buffer.from(text.trim(), 'base64')
  if (bytes.length !== 32) throw new Error(`The key is ${bytes.length} bytes; it must be 32, in base64, as \`openssl rand -base64 32\` makes.`)
  return bytes
}

// AES-256-GCM: a version byte, the IV, the tag and the text, so a sealed secret that was changed doesn't open.
const VERSION = 1
export const safeStorage = {
  encryptString(text) {
    key ??= keyOf()
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, iv)
    const sealed = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
    return Buffer.concat([Buffer.from([VERSION]), iv, cipher.getAuthTag(), sealed])
  },
  decryptString(sealed) {
    key ??= keyOf()
    if (sealed[0] !== VERSION) throw new Error(t('A password was sealed elsewhere, as on a Mac, and doesn’t open here: add the account again.'))
    const decipher = createDecipheriv('aes-256-gcm', key, sealed.subarray(1, 13))
    decipher.setAuthTag(sealed.subarray(13, 29))
    return Buffer.concat([decipher.update(sealed.subarray(29)), decipher.final()]).toString('utf8')
  },
  isEncryptionAvailable: () => true,
}

export const shell = { openExternal() {} }
export const nativeTheme = { shouldUseDarkColors: false }

export default { app, safeStorage, shell, nativeTheme }
