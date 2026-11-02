// Accounts' routes (server/routes/accounts.js): adding, changing and removing them, discovering servers, signing in.
import type { App as AppOf } from './routes.js'

/**
 * `label` and `color` are what the user set in Dispatch: what to call the account, and its hue; `calendar` the address of
 * its calendars, once Dispatch shows them; `smime` and `pgp` the addresses its S/MIME certificate and its PGP key are for,
 * and whether new mail from them is signed, once it has them.
 */
export type Account = {
  id: string
  kind: 'google' | 'microsoft' | 'password'
  /** A Microsoft shared mailbox's: the ID of the Microsoft account it opens through, which has Full Access to it. */
  via?: string
  /** When Exchange last refused to send from a shared mailbox, until a message from it goes. */
  sendRefused?: string
  /** Since when a shared mailbox's messages go on its behalf, Exchange refusing to send as it, until one goes as it. */
  sendsOnBehalf?: string
  name: string
  email: string
  label?: string
  color?: number | null
  calendar?: string | null
  /** Whether a Google or Microsoft account's tasks are shown; an IMAP account's come with its calendars. */
  tasks?: boolean
  smime?: { addresses: string[]; sign: boolean } | null
  pgp?: { addresses: string[]; sign: boolean } | null
}
/** An account's S/MIME certificate: the addresses it is for, the name in it, who issued it, when it expires. */
export type Certificate = { addresses: string[]; name: string | null; issuer: string | null; expires: string; sign: boolean; keychain?: boolean }
/** A certificate with a private key in the macOS Keychain, which an account can use where it stays. */
export type KeychainIdentity = { id: string; addresses: string[]; name: string | null; issuer: string | null; expires: string }
/** An account's PGP key: its fingerprint, the addresses and name in it, when it was made and expires (null: never). */
export type PgpKey = { fingerprint: string; addresses: string[]; name: string | null; created: string; expires: string | null; sign: boolean }
/**
 * What Google or Microsoft allows an account besides its mail, by the provider's `scopes` for it; `admin` where only an
 * organisation's admin may allow it.
 */
export type Permission = { id: string; what: string; scopes: string[]; granted: boolean; admin: boolean }
/** A name and address an account sends from: its own, a Gmail "Send mail as" address, one typed in, or a mailbox that shares folders with it. */
export type Identity = { name: string; email: string; source: 'account' | 'google' | 'manual' | 'shared' }
/** A mail server, IMAP or SMTP. */
export type Server = { host: string; port: number }
/** Who keeps a host Dispatch knows, for its icon: 'icloud', 'yahoo', 'aol', 'fastmail', 'gmx', 'webde'. */
export type HostService = { id: 'icloud' | 'yahoo' | 'aol' | 'fastmail' | 'gmx' | 'webde'; name: string }
/**
 * How to sign in to an address: Google, Microsoft, or a password and the servers found for it (`found`: by Thunderbird's
 * provider database, not guessed). `note`: what the host takes in place of its usual password, such as an app password
 * (`appPassword`), and where to make it. `service`: who the host is, if Dispatch knows it.
 */
export type Discovery = {
  kind: Account['kind']
  imap: Server
  smtp: Server
  found?: boolean
  note?: { note: string; url?: string; appPassword?: boolean }
  service?: HostService
}
/** An account signed in to with a password: its servers and what it signs in with there. */
export type NewAccount = { email: string; name: string; username: string; password: string; imap: Server; smtp: Server }
/** Where a sign-in in the browser is: waiting, done with the account it saved, failed with why, or not one Dispatch knows. */
export type SignIn = { status: 'waiting' | 'done' | 'failed' | 'unknown'; error?: string; accountId?: string }

export type Routes = {
  'GET /api/accounts': { answer: Account[] }
  // By account ID.
  'GET /api/identities': { answer: Record<string, Identity[]> }
  'POST /api/discover': { body: { email: string }; answer: Discovery }
  // Refused with `servers` where the server settings are what to check. An `id` posted is dropped.
  'POST /api/accounts': { body: NewAccount & { id?: never }; answer: Account }
  'PATCH /api/accounts/:id': { body: Partial<Pick<Account, 'label' | 'name' | 'color'>>; answer: Account }
  // A Microsoft shared mailbox, as an account of its own.
  'POST /api/accounts/:id/shared': { body: { email: string; name?: string }; answer: Account }
  'GET /api/accounts/:id/permissions': { answer: Permission[] }
  // The largest message, in bytes, its server takes, where it says.
  'GET /api/accounts/:id/largest': { answer: { largest: number | null } }
  'DELETE /api/accounts/:id': { answer: {} }
  // `ask`: the IDs of the permissions to sign in again for; a new account asks for those it asks at sign-in.
  'POST /api/oauth': { body: { provider: 'google' | 'microsoft'; email?: string; ask?: string[] }; answer: { state: string; url: string } }
  'GET /api/oauth/:state': { answer: SignIn }
}
export type App = AppOf<Routes>
