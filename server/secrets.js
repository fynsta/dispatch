import { readData, writeData } from './files.js'
import { secrets } from './platform.js'
import { t } from './words.js'

// Passwords, OAuth refresh tokens and API keys, by the ID of what they are for: an account's, or another's, such as an AI
// provider's (see ai.js). Each is sealed with what the platform gives, a key macOS keeps in the Keychain in the app.

export const seal = (text) => secrets().encryptString(text).toString('base64')
export const unseal = (sealed) => secrets().decryptString(Buffer.from(sealed, 'base64'))

const sealed = () => readData('secrets.json', {})

export function getSecret(id) {
  const kept = sealed()[id]
  if (!kept) throw new Error(t('No password or sign-in is saved for this account.'))
  return unseal(kept)
}

export function setSecret(id, secret) {
  writeData('secrets.json', { ...sealed(), [id]: seal(secret) })
}

/** Sets a secret already sealed, so that sealing, which may fail, comes before anything is saved. */
export function setSealed(id, kept) {
  writeData('secrets.json', { ...sealed(), [id]: kept })
}

export const hasSecret = (id) => Boolean(sealed()[id])

export function removeSecret(id) {
  const { [id]: _, ...rest } = sealed()
  writeData('secrets.json', rest)
}
