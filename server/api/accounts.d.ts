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
/** A name and address an account sends from: its own, a Gmail "Send mail as" address, or one typed in. */
export type Identity = { name: string; email: string; source: 'account' | 'google' | 'manual' }

export type Routes = {}
export type App = AppOf<Routes>
