#!/usr/bin/env node
import { constants, createPrivateKey, createSign, privateDecrypt } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import forge from 'node-forge'
import { answer, refuse, request } from './helper-stand-in.ts'

export function keychainFile(file, identities = [], { deny = false, others = [] } = {}) {
  writeFileSync(file, JSON.stringify({ identities: identities.map((i) => ({ certificate: i.certificate.toString('base64'), key: i.key.toString('base64') })), others: others.map((c) => c.toString('base64')), deny, uses: 0 }, null, 2))
  return file
}

function main() {
  const file = process.env.DISPATCH_FAKE_KEYCHAIN
  const state = JSON.parse(readFileSync(file, 'utf8'))
  const command = process.argv[2]
  if (command === 'identities') return answer(state.identities.map((i) => ({ certificate: i.certificate })))
  if (command === 'certificates') return answer([...state.identities.map((i) => i.certificate), ...(state.others ?? [])].map((certificate) => ({ certificate })))
  const asked = request()
  const identity = state.identities.find((i) => i.certificate === asked.certificate) ?? refuse('That certificate isn’t in the Keychain.', 'missing')
  if (state.deny) refuse('macOS didn’t let Dispatch use this certificate’s key.', 'denied')
  writeFileSync(file, JSON.stringify({ ...state, uses: (state.uses ?? 0) + 1 }, null, 2))
  const key = createPrivateKey({ key: Buffer.from(identity.key, 'base64'), format: 'der', type: 'pkcs8' })
  const data = Buffer.from(asked.data ?? '', 'base64')
  if (command === 'sign') {
    const [kind, hash] = String(asked.algorithm).split('-')
    if (!['rsa', 'ecdsa'].includes(kind)) refuse('That kind of signature isn’t supported.')
    return answer({ signature: createSign(hash).update(data).sign({ key, dsaEncoding: 'der' }).toString('base64') })
  }
  if (command === 'decrypt') {
    if (asked.algorithm === 'pkcs1') {
      const rsa = forge.pki.privateKeyFromAsn1(forge.asn1.fromDer(forge.util.createBuffer(Buffer.from(identity.key, 'base64').toString('binary'))))
      return answer({ data: Buffer.from(rsa.decrypt(data.toString('binary'), 'RSAES-PKCS1-V1_5'), 'binary').toString('base64') })
    }
    const oaepHash = { 'oaep-sha1': 'sha1', 'oaep-sha256': 'sha256' }[asked.algorithm] ?? refuse('That kind of encryption isn’t supported.')
    return answer({ data: privateDecrypt({ key, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash }, data).toString('base64') })
  }
  refuse('Unknown command.')
}

if (import.meta.main) main()
