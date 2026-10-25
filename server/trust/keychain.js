import { app } from 'electron'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { t } from '../words.js'

/*
 * S/MIME identities in the macOS Keychain, where Apple's Mail finds them, through the Security framework:
 * native/keychain.swift, built into the app as dispatch-keychain, which this runs for each thing it asks. Dispatch holds
 * only the certificate; the private key stays in the Keychain and is asked, for each signature and each message
 * opened, to sign and to unwrap the key the message came with, so macOS decides whether Dispatch may use it, and asks
 * the user, once, with "Always Allow".
 *
 * DISPATCH_KEYCHAIN_HELPER runs another helper in its place, as tests and demos do (test/fake-keychain.js).
 */

const TIMEOUT = 120_000
const HERE = dirname(fileURLToPath(import.meta.url))

function helper() {
  if (process.env.DISPATCH_KEYCHAIN_HELPER) return process.env.DISPATCH_KEYCHAIN_HELPER
  return app?.isPackaged ? join(process.resourcesPath, 'dispatch-keychain') : join(HERE, '..', '..', 'dist', 'helper', 'dispatch-keychain')
}

/** Whether the Keychain's identities can be used here: on a Mac, with the helper there. */
export const available = () => Boolean(process.env.DISPATCH_KEYCHAIN_HELPER) || (process.platform === 'darwin' && existsSync(helper()))

/** Runs the helper for `command` with `given` on its stdin; its answer, or its refusal thrown, `denied` for one macOS makes. */
function run(command, given) {
  return new Promise((resolve, reject) => {
    let child
    try {
      const path = helper()
      // A stand-in written in JavaScript runs through Node, as Windows can't run a script by its shebang.
      const script = path.endsWith('.js')
      // The time allows for the Keychain's own question, which waits for the user.
      child = spawn(script ? process.execPath : path, script ? [path, command] : [command], { stdio: ['pipe', 'pipe', 'pipe'], timeout: TIMEOUT, env: script ? { ...process.env, ELECTRON_RUN_AS_NODE: '1' } : process.env })
    } catch (error) {
      return reject(new Error(t('Could not ask the Keychain: {error}', { error: error.message })))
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
    child.stdin.end(given === undefined ? '' : JSON.stringify(given))
  })
}

/** The certificates (DER) of the Keychain's identities, those with a private key. */
export async function identities() {
  return (await run('identities')).map((i) => Buffer.from(i.certificate, 'base64'))
}

/** The signature, as bytes, of `data` with the private key of the identity whose certificate is `certificate` (DER), as `algorithm` says: rsa-sha256, rsa-sha384, rsa-sha512 or ecdsa-sha256. */
export async function sign(certificate, data, algorithm) {
  return Buffer.from((await run('sign', { certificate: certificate.toString('base64'), data: data.toString('base64'), algorithm })).signature, 'base64')
}

/** `data` opened with the private key of the identity whose certificate is `certificate` (DER), as `algorithm` says: pkcs1, oaep-sha1 or oaep-sha256. */
export async function decrypt(certificate, data, algorithm) {
  return Buffer.from((await run('decrypt', { certificate: certificate.toString('base64'), data: data.toString('base64'), algorithm })).data, 'base64')
}

/** Every certificate (DER) the Keychain holds, with or without a key, which an identity's chain is made of. */
export async function certificates() {
  return (await run('certificates')).map((i) => Buffer.from(i.certificate, 'base64'))
}
