#!/usr/bin/env node
/*
 * A stand-in for dispatch-keychain (native/keychain.swift), for tests and demos, which may not open the user's own
 * Keychain: the same commands, answered from a JSON file that DISPATCH_FAKE_KEYCHAIN names, { identities: [{
 * certificate: base64 DER, key: base64 PKCS#8 DER }], others: [base64 DER], deny } where `deny` makes every use of a key fail as macOS does
 * when the user says no. It counts uses in `uses`, which tests read.
 *
 * DISPATCH_KEYCHAIN_HELPER=test/fake-keychain.ts runs it in place of the helper; `keychainFile` makes such a file.
 */
import { constants, createPrivateKey, createSign, privateDecrypt } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import forge from 'node-forge'

/** Writes a file the stand-in answers from, with `identities`, each { certificate, key } as DER buffers. */
export function keychainFile(file, identities = [], { deny = false, others = [] } = {}) {
  writeFileSync(file, JSON.stringify({ identities: identities.map((i) => ({ certificate: i.certificate.toString('base64'), key: i.key.toString('base64') })), others: others.map((c) => c.toString('base64')), deny, uses: 0 }, null, 2))
  return file
}

function main() {
  const file = process.env.DISPATCH_FAKE_KEYCHAIN
  const state = JSON.parse(readFileSync(file, 'utf8'))
  const answer = (value) => (process.stdout.write(JSON.stringify(value)), process.exit(0))
  const refuse = (error, code = 'failed') => (process.stdout.write(JSON.stringify({ error, code })), process.exit(1))
  const input = () => {
    try {
      const text = readFileSync(0, 'utf8')
      return text ? JSON.parse(text) : {}
    } catch {
      return {}
    }
  }
  const command = process.argv[2]
  if (command === 'identities') return answer(state.identities.map((i) => ({ certificate: i.certificate })))
  if (command === 'certificates') return answer([...state.identities.map((i) => i.certificate), ...(state.others ?? [])].map((certificate) => ({ certificate })))
  const request = input()
  const identity = state.identities.find((i) => i.certificate === request.certificate) ?? refuse('That certificate isn’t in the Keychain.', 'missing')
  if (state.deny) refuse('macOS didn’t let Dispatch use this certificate’s key.', 'denied')
  writeFileSync(file, JSON.stringify({ ...state, uses: (state.uses ?? 0) + 1 }, null, 2))
  const key = createPrivateKey({ key: Buffer.from(identity.key, 'base64'), format: 'der', type: 'pkcs8' })
  const data = Buffer.from(request.data ?? '', 'base64')
  if (command === 'sign') {
    const [kind, hash] = String(request.algorithm).split('-')
    if (!['rsa', 'ecdsa'].includes(kind)) refuse('That kind of signature isn’t supported.')
    return answer({ signature: createSign(hash).update(data).sign({ key, dsaEncoding: 'der' }).toString('base64') })
  }
  if (command === 'decrypt') {
    if (request.algorithm === 'pkcs1') {
      // Node refuses PKCS #1 v1.5 decryption where its OpenSSL is old.
      const rsa = forge.pki.privateKeyFromAsn1(forge.asn1.fromDer(forge.util.createBuffer(Buffer.from(identity.key, 'base64').toString('binary'))))
      return answer({ data: Buffer.from(rsa.decrypt(data.toString('binary'), 'RSAES-PKCS1-V1_5'), 'binary').toString('base64') })
    }
    const oaepHash = { 'oaep-sha1': 'sha1', 'oaep-sha256': 'sha256' }[request.algorithm] ?? refuse('That kind of encryption isn’t supported.')
    return answer({ data: privateDecrypt({ key, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash }, data).toString('base64') })
  }
  refuse('Unknown command.')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
