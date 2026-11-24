import { readData, writeData } from './files.ts'
import { secrets } from './platform.ts'
import { t } from './text/words.ts'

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

export function setSealed(id: string, kept: string) {
  writeData('secrets.json', { ...sealed(), [id]: kept })
}

export const hasSecret = (id: string) => Boolean(sealed()[id])

export function removeSecret(id: string) {
  const { [id]: _, ...rest } = sealed()
  writeData('secrets.json', rest)
}
