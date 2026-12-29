// Accounts' routes (server/routes/accounts.ts): adding, changing and removing accounts, server discovery, signing in.
import * as v from 'valibot'
import { PICTOGRAMS } from '../accounts/pictograms.ts'
import { HOSTS, type HostId } from '../accounts/services.ts'
import { elsewhere, nothing, type Contracts } from './contract.ts'

const Signing = v.object({ addresses: v.array(v.string()), sign: v.boolean() })
const Kind = v.picklist(['google', 'microsoft', 'password'])

/**
 * `label`, `color` (a hue) and `pictogram` are what the user set in Dispatch. `calendar` is the address of its calendars once
 * shown. `smime` and `pgp` hold the addresses its S/MIME certificate and PGP key are for and whether they sign new mail
 * by default, once it has them.
 */
export const Account = v.object({
  id: v.string(),
  kind: Kind,
  /** For a Microsoft shared mailbox: the ID of the Microsoft account it opens through (which has Full Access to it). */
  via: v.optional(v.string()),
  /** When Exchange last refused to send from a shared mailbox; cleared when a message from it goes through. */
  sendRefused: v.optional(v.string()),
  /** Since when a shared mailbox's messages go out on its behalf (Exchange refuses to send as it); cleared once one goes as it. */
  sendsOnBehalf: v.optional(v.string()),
  name: v.string(),
  email: v.string(),
  label: v.optional(v.string()),
  color: v.optional(v.nullable(v.number())),
  pictogram: v.optional(v.nullable(v.picklist(PICTOGRAMS.map((p) => p.id)))),
  calendar: v.optional(v.nullable(v.string())),
  /** Whether a Google or Microsoft account's tasks are shown; an IMAP account's come with its calendars. */
  tasks: v.optional(v.boolean()),
  smime: v.optional(v.nullable(Signing)),
  pgp: v.optional(v.nullable(Signing)),
})
export type Account = v.InferOutput<typeof Account>

/** An account's S/MIME certificate: its addresses, subject name, issuer and expiry. */
export const Certificate = v.object({ addresses: v.array(v.string()), name: v.nullable(v.string()), issuer: v.nullable(v.string()), expires: v.string(), sign: v.boolean(), keychain: v.optional(v.boolean()) })
export type Certificate = v.InferOutput<typeof Certificate>

/** A certificate with a private key in the macOS Keychain, which an account can use without the key leaving it. */
export const KeychainIdentity = v.object({ id: v.string(), addresses: v.array(v.string()), name: v.nullable(v.string()), issuer: v.nullable(v.string()), expires: v.string() })
export type KeychainIdentity = v.InferOutput<typeof KeychainIdentity>

/** An account's PGP key: fingerprint, addresses, name, creation date and expiry (null: never). */
export const PgpKey = v.object({ fingerprint: v.string(), addresses: v.array(v.string()), name: v.nullable(v.string()), created: v.string(), expires: v.nullable(v.string()), sign: v.boolean() })
export type PgpKey = v.InferOutput<typeof PgpKey>

/**
 * What Google or Microsoft allows an account besides mail, with the provider's `scopes` for it; `admin` when only an
 * organization's admin can allow it.
 */
export const Permission = v.object({ id: v.string(), what: v.string(), scopes: v.array(v.string()), granted: v.boolean(), admin: v.boolean() })
export type Permission = v.InferOutput<typeof Permission>

/** A name and address an account sends from: its own, a Gmail "Send mail as" address, a typed-in one, or a mailbox that shares folders with it. */
export const Identity = v.object({ name: v.string(), email: v.string(), source: v.picklist(['account', 'google', 'manual', 'shared']) })
export type Identity = v.InferOutput<typeof Identity>

/** A mail server, IMAP or SMTP. */
export const Server = v.object({ host: v.string(), port: v.number() })
export type Server = v.InferOutput<typeof Server>

/** A host Dispatch recognizes, for its icon. */
export const HostService = v.object({ id: v.picklist(Object.keys(HOSTS) as HostId[]), name: v.string() })
export type HostService = v.InferOutput<typeof HostService>

/**
 * How to sign in to an address: Google, Microsoft, or a password plus the servers found for it (`found`: from
 * Thunderbird's provider database, not guessed). `note`, for a host that needs an app password in place of the usual
 * one, says where to make it. `service` is the host's identity, if known.
 */
export const Discovery = v.object({
  kind: Kind,
  imap: Server,
  smtp: Server,
  found: v.optional(v.boolean()),
  note: v.optional(v.object({ note: v.string(), url: v.optional(v.string()) })),
  service: v.optional(HostService),
})
export type Discovery = v.InferOutput<typeof Discovery>

/** A password account to add: its servers and login. */
export const NewAccount = v.object({ email: v.string(), name: v.string(), username: v.string(), password: v.string(), imap: Server, smtp: Server })
export type NewAccount = v.InferOutput<typeof NewAccount>

/** Progress of a browser sign-in: waiting, done (with the saved account), failed (with why), or unknown to Dispatch. */
export const SignIn = v.object({ status: v.picklist(['waiting', 'done', 'failed', 'unknown']), error: v.optional(v.string()), accountId: v.optional(v.string()) })
export type SignIn = v.InferOutput<typeof SignIn>

/** `ask`: IDs of the permissions to sign in again for; a new account requests those requested at sign-in. */
export const SignInAsked = v.object({ provider: v.picklist(['google', 'microsoft']), email: v.optional(v.string()), ask: v.optional(v.array(v.string())) })
export type SignInAsked = v.InferOutput<typeof SignInAsked>

/** A browser sign-in begun: `url` is the provider's page, and `opened` whether the server opened it in a browser; where it didn't, the page asking does. */
export const StartedSignIn = v.object({ state: v.string(), url: v.string(), opened: v.boolean() })
export type StartedSignIn = v.InferOutput<typeof StartedSignIn>

/** How many bytes an account's mail takes on its server, and how many it may; on Gmail, with Drive and Photos. */
export const Storage = v.object({ used: v.number(), limit: v.number() })
export type Storage = v.InferOutput<typeof Storage>

export const routes = {
  'GET /api/accounts': { answer: v.array(Account) },
  // By account ID.
  'GET /api/identities': { answer: v.record(v.string(), v.array(Identity)) },
  'POST /api/discover': { body: v.object({ email: v.string() }), answer: Discovery },
  // Refused with `servers` set when the server settings are what to check.
  'POST /api/accounts': { body: NewAccount, answer: Account },
  'PATCH /api/accounts/:id': { body: v.partial(v.pick(Account, ['label', 'name', 'color', 'pictogram'])), answer: Account },
  // Adds a Microsoft shared mailbox as an account of its own.
  'POST /api/accounts/:id/shared': { body: v.object({ email: v.string(), name: v.optional(v.string()) }), answer: Account },
  'GET /api/accounts/:id/permissions': { answer: v.array(Permission) },
  // The largest message, in bytes, its server accepts, where it reports one.
  'GET /api/accounts/:id/largest': { answer: v.object({ largest: v.nullable(v.number()) }) },
  'GET /api/accounts/:id/storage': { answer: v.object({ storage: v.nullable(Storage) }) },
  'DELETE /api/accounts/:id': { answer: nothing },
  'POST /api/oauth': { body: SignInAsked, answer: StartedSignIn },
  'GET /api/oauth/:state': { answer: SignIn },
  // Finishes a sign-in from the address its browser ended on, where that browser can't reach `GET /oauth/callback`. `next`: the provider's page to sign in on once more.
  'POST /api/oauth/:state/callback': { body: v.object({ address: v.string() }), answer: v.object({ next: v.optional(v.string()) }) },
  // Where the provider sends the browser back to, without the token: a page that says whether it worked.
  'GET /oauth/callback': { query: v.object({ state: v.optional(v.string()), code: v.optional(v.string()), error: v.optional(v.string()), error_description: v.optional(v.string()) }), answer: elsewhere },
} satisfies Contracts
