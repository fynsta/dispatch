import { readData, writeData } from './files.ts'
import { secrets } from './platform.ts'
import { t } from './words.ts'

// Passwords, OAuth refresh tokens and API keys, by the ID of what they are for: an account's, or another's, such as an AI
// provider's (see ai.ts). Each is sealed with what the platform gives, a key macOS keeps in the Keychain in the app.

export const seal = (text: string) => secrets().encryptString(text).toString('base64')
export const unseal = (sealed: string) => secrets().decryptString(Buffer.from(sealed, 'base64'))

const sealed = (): Record<string, string> => readData('secrets.json', {})

export function getSecret(id: string) {
  const kept = sealed()[id]
  if (!kept) throw new Error(t('No password or sign-in is saved for this account.'))
  return unseal(kept)
}

export function setSecret(id: string, secret: string) {
  writeData('secrets.json', { ...sealed(), [id]: seal(secret) })
}

/**
 * Sets a secret already sealed, so that sealing, which may fail, comes before anything is saved.
 */
export function setSealed(id: string, kept: string) {
  writeData('secrets.json', { ...sealed(), [id]: kept })
}

export const hasSecret = (id: string) => Boolean(sealed()[id])

export function removeSecret(id: string) {
  const { [id]: _, ...rest } = sealed()
  writeData('secrets.json', rest)
}
