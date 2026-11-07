import { helper } from '../system/helper.ts'
import { t } from '../text/words.ts'

/*
 * S/MIME identities in the macOS Keychain (where Apple Mail keeps them), accessed through the Security framework by
 * the dispatch-keychain helper (native/keychain.swift), which is run once per request. Dispatch stores only the
 * certificate; the private key stays in the Keychain and is asked to sign or to unwrap a message's content key each
 * time, so macOS decides whether Dispatch may use it and prompts the user once ("Always Allow").
 *
 * DISPATCH_KEYCHAIN_HELPER replaces the helper, as tests and demos do (test/fake-keychain.ts).
 */

// The long timeout covers the Keychain's access prompt, which waits for the user.
const keychain = helper(
  'dispatch-keychain',
  'DISPATCH_KEYCHAIN_HELPER',
  () => ({
    unreachable: (error) => t('Could not ask the Keychain: {error}', { error }),
    slow: t('The Keychain took too long to answer.'),
    silent: t('The Keychain gave no answer.'),
    refused: t('The Keychain refused.'),
  }),
  120_000,
)

/** Whether the Keychain can be used: on a Mac with the helper installed. */
export const available = keychain.available

/** Runs the helper for `command`; its refusals are tagged `keychain` with the helper's code (`denied` when macOS refuses). */
const run = (command: string, input?: object) => keychain.run(command, input).catch((error) => Promise.reject(error.code ? Object.assign(error, { keychain: error.code }) : error))

export type Listed = { certificate: string }

/** DER certificates of the Keychain's identities (certificates that have a private key). */
export async function identities() {
  return (await run('identities')).map((i: Listed) => Buffer.from(i.certificate, 'base64'))
}

/** Signs `data` with the private key of the identity for `certificate` (DER). `algorithm` is rsa-sha256, rsa-sha384, rsa-sha512 or ecdsa-sha256. */
export async function sign(certificate: Buffer, data: Buffer, algorithm: string) {
  return Buffer.from((await run('sign', { certificate: certificate.toString('base64'), data: data.toString('base64'), algorithm })).signature, 'base64')
}

/** Decrypts `data` with the private key of the identity for `certificate` (DER). `algorithm` is pkcs1, oaep-sha1 or oaep-sha256. */
export async function decrypt(certificate: Buffer, data: Buffer, algorithm: string) {
  return Buffer.from((await run('decrypt', { certificate: certificate.toString('base64'), data: data.toString('base64'), algorithm })).data, 'base64')
}

/** Every DER certificate in the Keychain, with or without a key; used to build identity chains. */
export async function certificates() {
  return (await run('certificates')).map((i: Listed) => Buffer.from(i.certificate, 'base64'))
}
