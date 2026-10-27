// Trust's routes (server/routes/trust.js): links, lookalikes, certificates and keys.
import type { Certificate, KeychainIdentity, PgpKey } from './accounts.js'
import type { Message } from './mail.js'
import type { App as AppOf } from './routes.js'

/**
 * What S/MIME or PGP says of a message: who signed it, and whether the signature holds, and whether it was encrypted and
 * could be opened; `problem` says what is wrong, in a sentence.
 */
export type Security = {
  signed?: { address: string | null; name: string | null; ok: boolean; problem?: string }
  encrypted?: { ok: boolean; problem?: string }
}
/**
 * The phishing list links are checked against: whether it is on, current (fetched and not run out) and how many links it
 * holds; `checked` and `expires` in milliseconds; `error` when the last fetch failed.
 */
export type LinkSafety = { enabled: boolean; source: 'PhishTank'; checked: number | null; expires: number | null; current: boolean; error: boolean; count: number }

export type Routes = {
  'GET /api/accounts/:id/smime': { answer: Certificate | null }
  // A certificate from the Keychain, by its ID, or a .p12 file, in base64, with its password.
  'POST /api/accounts/:id/smime': { body: { keychain?: string; file?: string; password?: string }; answer: Certificate }
  'PATCH /api/accounts/:id/smime': { body: { sign: boolean }; answer: Certificate }
  'DELETE /api/accounts/:id/smime': { answer: {} }
  // `here`: whether the Keychain can be asked at all.
  'GET /api/keychain/identities': { answer: { here: boolean; identities: KeychainIdentity[] } }
  'GET /api/accounts/:id/pgp': { answer: PgpKey | null }
  // A key made here for the account's address, or brought, armoured, with its passphrase.
  'POST /api/accounts/:id/pgp': { body: { generate?: boolean; key?: string; passphrase?: string }; answer: PgpKey }
  'PATCH /api/accounts/:id/pgp': { body: { sign: boolean }; answer: PgpKey }
  'GET /api/accounts/:id/pgp/public': { answer: { key: string | null } }
  'DELETE /api/accounts/:id/pgp': { answer: {} }
  // `addresses` separated by commas; `missing` those it can't be encrypted to, and `problem` why.
  'GET /api/encryption': { query: { account: string; addresses?: string }; answer: { method: 'smime' | 'pgp' | null; missing: string[]; problem: string | null } }
  // `found`: the addresses whose keys were found, and kept.
  'POST /api/keys/lookup': { body: { addresses: string[] }; answer: { found: string[] } }
  'GET /api/link-safety': { answer: LinkSafety }
  'POST /api/link-safety/refresh': { answer: LinkSafety }
  // The link, if the phishing list has it; none while link safety is off.
  'POST /api/link-safety/check': { body: { url: string }; answer: NonNullable<Message['unsafeLinks']> }
}
export type App = AppOf<Routes>
