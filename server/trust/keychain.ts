import { helper } from '../system/helper.ts'
import { t } from '../text/words.ts'
import { MINUTE_MS } from '../text/dates.ts'

const keychain = helper(
  'dispatch-keychain',
  'DISPATCH_KEYCHAIN_HELPER',
  () => ({
    unreachable: (error) => t('Couldn’t ask the Keychain: {error}', { error }),
    slow: t('The Keychain took too long to answer.'),
    silent: t('The Keychain gave no answer.'),  }),
  2 * MINUTE_MS,
)

export const available = keychain.available

const run = (command: string, input?: object) => keychain.run(command, input).catch((error) => Promise.reject(error.code ? Object.assign(error, { keychain: error.code }) : error))

export type Listed = { certificate: string }

export async function identities() {
  return (await run('identities')).map((i: Listed) => Buffer.from(i.certificate, 'base64'))
}

export async function sign(certificate: Buffer, data: Buffer, algorithm: string) {
  return Buffer.from((await run('sign', { certificate: certificate.toString('base64'), data: data.toString('base64'), algorithm })).signature, 'base64')
}

export async function decrypt(certificate: Buffer, data: Buffer, algorithm: string) {
  return Buffer.from((await run('decrypt', { certificate: certificate.toString('base64'), data: data.toString('base64'), algorithm })).data, 'base64')
}

export async function certificates() {
  return (await run('certificates')).map((i: Listed) => Buffer.from(i.certificate, 'base64'))
}
