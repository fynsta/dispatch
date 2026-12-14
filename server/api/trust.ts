// Trust's routes (server/routes/trust.ts): link safety, certificates and keys.
import * as v from 'valibot'
import { Certificate, KeychainIdentity, PgpKey } from './accounts.ts'
import { nothing, type Contracts } from './contract.ts'
import { UnsafeLink } from './mail.ts'

/**
 * The state of the phishing list links are checked against: whether it is on, current (fetched and unexpired) and how
 * many links it holds. `checked` and `expires` are in milliseconds; `error` is true when the last fetch failed.
 */
export const LinkSafety = v.object({
  enabled: v.boolean(),
  source: v.literal('PhishTank'),
  checked: v.nullable(v.number()),
  expires: v.nullable(v.number()),
  current: v.boolean(),
  error: v.boolean(),
  count: v.number(),
})
export type LinkSafety = v.InferOutput<typeof LinkSafety>

export const routes = {
  'GET /api/accounts/:id/smime': { answer: v.nullable(Certificate) },
  // A Keychain certificate by ID, or a .p12 file (base64) with its password.
  'POST /api/accounts/:id/smime': { body: v.object({ keychain: v.optional(v.string()), file: v.optional(v.string()), password: v.optional(v.string()) }), answer: Certificate },
  'PATCH /api/accounts/:id/smime': { body: v.object({ sign: v.boolean() }), answer: Certificate },
  'DELETE /api/accounts/:id/smime': { answer: nothing },
  // `here`: whether the Keychain is available at all.
  'GET /api/keychain/identities': { answer: v.object({ here: v.boolean(), identities: v.array(KeychainIdentity) }) },
  'GET /api/accounts/:id/pgp': { answer: v.nullable(PgpKey) },
  // Generates a key for the account's address, or imports an ASCII-armoured key with its passphrase.
  'POST /api/accounts/:id/pgp': { body: v.object({ generate: v.optional(v.boolean()), key: v.optional(v.string()), passphrase: v.optional(v.string()) }), answer: PgpKey },
  'PATCH /api/accounts/:id/pgp': { body: v.object({ sign: v.boolean() }), answer: PgpKey },
  'GET /api/accounts/:id/pgp/public': { answer: v.object({ key: v.nullable(v.string()) }) },
  'DELETE /api/accounts/:id/pgp': { answer: nothing },
  // `addresses` is comma-separated; `missing` lists those it can't be encrypted to and `problem` says why.
  'GET /api/encryption': {
    query: v.object({ account: v.string(), addresses: v.optional(v.string()) }),
    answer: v.object({ method: v.nullable(v.picklist(['smime', 'pgp'])), missing: v.array(v.string()), problem: v.nullable(v.string()) }),
  },
  // `found`: the addresses whose keys were found and stored.
  'POST /api/keys/lookup': { body: v.object({ addresses: v.array(v.string()) }), answer: v.object({ found: v.array(v.string()) }) },
  'GET /api/link-safety': { answer: LinkSafety },
  'POST /api/link-safety/refresh': { answer: LinkSafety },
  // The URL if the phishing list contains it; empty while link safety is off.
  'POST /api/link-safety/check': { body: v.object({ url: v.string() }), answer: v.array(UnsafeLink) },
} satisfies Contracts
