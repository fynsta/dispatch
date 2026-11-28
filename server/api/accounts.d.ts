// Accounts' routes (server/routes/accounts.ts): adding, changing and removing accounts, server discovery, signing in.
import type { App as AppOf, Elsewhere } from './routes.js'
import type { HostId } from '../accounts/services.ts'
import type { PictogramId } from '../accounts/pictograms.ts'

/**
 * `label`, `color` (a hue) and `pictogram` are what the user set in Dispatch. `calendar` is the address of its calendars once
 * shown. `smime` and `pgp` hold the addresses its S/MIME certificate and PGP key are for and whether they sign new mail
 * by default, once it has them.
 */
export type Account = {
  id: string
  kind: 'google' | 'microsoft' | 'password'
  /** For a Microsoft shared mailbox: the ID of the Microsoft account it opens through (which has Full Access to it). */
  via?: string
  /** When Exchange last refused to send from a shared mailbox; cleared when a message from it goes through. */
  sendRefused?: string
  /** Since when a shared mailbox's messages go out on its behalf (Exchange refuses to send as it); cleared once one goes as it. */
  sendsOnBehalf?: string
  name: string
  email: string
  label?: string
  color?: number | null
  pictogram?: PictogramId | null
  calendar?: string | null
  /** Whether a Google or Microsoft account's tasks are shown; an IMAP account's come with its calendars. */
  tasks?: boolean
  smime?: { addresses: string[]; sign: boolean } | null
  pgp?: { addresses: string[]; sign: boolean } | null
}
/** An account's S/MIME certificate: its addresses, subject name, issuer and expiry. */
export type Certificate = { addresses: string[]; name: string | null; issuer: string | null; expires: string; sign: boolean; keychain?: boolean }
/** A certificate with a private key in the macOS Keychain, which an account can use without the key leaving it. */
export type KeychainIdentity = { id: string; addresses: string[]; name: string | null; issuer: string | null; expires: string }
/** An account's PGP key: fingerprint, addresses, name, creation date and expiry (null: never). */
export type PgpKey = { fingerprint: string; addresses: string[]; name: string | null; created: string; expires: string | null; sign: boolean }
/**
 * What Google or Microsoft allows an account besides mail, with the provider's `scopes` for it; `admin` when only an
 * organisation's admin can allow it.
 */
export type Permission = { id: string; what: string; scopes: string[]; granted: boolean; admin: boolean }
/** A name and address an account sends from: its own, a Gmail "Send mail as" address, a typed-in one, or a mailbox that shares folders with it. */
export type Identity = { name: string; email: string; source: 'account' | 'google' | 'manual' | 'shared' }
/** A mail server, IMAP or SMTP. */
export type Server = { host: string; port: number }
/** A host Dispatch recognizes, for its icon. */
export type HostService = { id: HostId; name: string }
/**
 * How to sign in to an address: Google, Microsoft, or a password plus the servers found for it (`found`: from
 * Thunderbird's provider database, not guessed). `note`, for a host that needs an app password in place of the usual
 * one, says where to make it. `service` is the host's identity, if known.
 */
export type Discovery = {
  kind: Account['kind']
  imap: Server
  smtp: Server
  found?: boolean
  note?: { note: string; url?: string }
  service?: HostService
}
/** A password account to add: its servers and login. */
export type NewAccount = { email: string; name: string; username: string; password: string; imap: Server; smtp: Server }
/** Progress of a browser sign-in: waiting, done (with the saved account), failed (with why), or unknown to Dispatch. */
export type SignIn = { status: 'waiting' | 'done' | 'failed' | 'unknown'; error?: string; accountId?: string }

export type Routes = {
  'GET /api/accounts': { answer: Account[] }
  // By account ID.
  'GET /api/identities': { answer: Record<string, Identity[]> }
  'POST /api/discover': { body: { email: string }; answer: Discovery }
  // Refused with `servers` set when the server settings are what to check. A posted `id` is ignored.
  'POST /api/accounts': { body: NewAccount & { id?: never }; answer: Account }
  'PATCH /api/accounts/:id': { body: Partial<Pick<Account, 'label' | 'name' | 'color' | 'pictogram'>>; answer: Account }
  // Adds a Microsoft shared mailbox as an account of its own.
  'POST /api/accounts/:id/shared': { body: { email: string; name?: string }; answer: Account }
  'GET /api/accounts/:id/permissions': { answer: Permission[] }
  // The largest message, in bytes, its server accepts, where it reports one.
  'GET /api/accounts/:id/largest': { answer: { largest: number | null } }
  'DELETE /api/accounts/:id': { answer: {} }
  // `ask`: IDs of the permissions to sign in again for; a new account requests those requested at sign-in.
  'POST /api/oauth': { body: { provider: 'google' | 'microsoft'; email?: string; ask?: string[] }; answer: { state: string; url: string } }
  'GET /api/oauth/:state': { answer: SignIn }
  // Where the provider sends the browser back to, without the token: a page that says whether it worked.
  'GET /oauth/callback': { query: { state?: string; code?: string; error?: string }; answer: Elsewhere }
}
export type App = AppOf<Routes>
