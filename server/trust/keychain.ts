import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { helperPath } from '../platform.ts'
import { t } from '../words.ts'

/*
 * S/MIME identities in the macOS Keychain (where Apple Mail keeps them), accessed through the Security framework by
 * the dispatch-keychain helper (native/keychain.swift), which is run once per request. Dispatch stores only the
 * certificate; the private key stays in the Keychain and is asked to sign or to unwrap a message's content key each
 * time, so macOS decides whether Dispatch may use it and prompts the user once ("Always Allow").
 *
 * DISPATCH_KEYCHAIN_HELPER replaces the helper, as tests and demos do (test/fake-keychain.ts).
 */

const TIMEOUT = 120_000

const helper = () => process.env.DISPATCH_KEYCHAIN_HELPER || helperPath('dispatch-keychain')

/** Whether the Keychain can be used: on a Mac with the helper installed. */
export const available = () => Boolean(process.env.DISPATCH_KEYCHAIN_HELPER) || (process.platform === 'darwin' && existsSync(helper()))

/** Runs the helper for `command` with `input` as JSON on stdin. Resolves with its JSON answer; rejects with its error, tagged `keychain` with the helper's code (`denied` when macOS refuses). */
function run(command: string, input?: object): Promise<any> {
  return new Promise((resolve, reject) => {
    let child: import('node:child_process').ChildProcessWithoutNullStreams
    try {
      const path = helper()
      // Test stand-ins are TypeScript scripts, run through Node because Windows can't run a script by its shebang.
      const script = path.endsWith('.ts')
      // The long timeout covers the Keychain's access prompt, which waits for the user.
      child = spawn(script ? process.execPath : path, script ? [path, command] : [command], { stdio: ['pipe', 'pipe', 'pipe'], timeout: TIMEOUT, env: script ? { ...process.env, ELECTRON_RUN_AS_NODE: '1' } : process.env })
    } catch (error) {
      return reject(new Error(t('Could not ask the Keychain: {error}', { error: (error as Error).message })))
    }
    let out = ''
    child.stdout.on('data', (chunk) => (out += chunk))
    child.on('error', (error) => reject(new Error(t('Could not ask the Keychain: {error}', { error: error.message }))))
    child.on('close', (status) => {
      let answer
      try {
        answer = JSON.parse(out)
      } catch {
        return reject(new Error(status === null ? t('The Keychain took too long to answer.') : t('The Keychain gave no answer.')))
      }
      if (status === 0) return resolve(answer)
      reject(Object.assign(new Error(answer.error ?? t('The Keychain refused.')), { keychain: answer.code ?? 'failed' }))
    })
    child.stdin.on('error', () => {})
    child.stdin.end(input === undefined ? '' : JSON.stringify(input))
  })
}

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
