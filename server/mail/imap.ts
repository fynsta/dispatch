import { ImapFlow, type FetchQueryObject, type ImapFlowOptions, type MailboxObject } from 'imapflow'
import { accessToken } from '../accounts/oauth.ts'
import * as log from '../log.ts'
import { getSecret } from '../secrets.ts'
import * as reach from '../net/reach.ts'
import { isLoopback } from '../net/public-only.ts'
import { providerOf } from './providers.ts'
import { t } from '../text/words.ts'
import { accountName, loginOf } from '../accounts/names.ts'
import { expiring } from '../expiring.ts'
import type { Account } from '../accounts/accounts.ts'
import type { Server } from '../api/accounts.js'

// IMAP connections per account: one shared by requests, plus dedicated ones (like those sync.ts keeps).

/** An account as stored in accounts.json, with its servers and login username. */
export type MailAccount = Account & { username?: string; imap?: Server; smtp?: Server }

/** Log fields identifying an account: ID and server, never the address. */
export const about = (account: MailAccount) => ({ account: account.id, host: account.imap?.host })

async function credentials(account: MailAccount) {
  return account.kind === 'password'
    ? { user: loginOf(account), pass: getSecret(account.id) }
    : { user: account.email, accessToken: await accessToken(account) }
}

async function signIn(account: MailAccount, auth: ImapFlowOptions['auth'], options?: Partial<ImapFlowOptions>) {
  const { host, port } = (account.imap as Server)
  const client = new ImapFlow({
    host,
    port,
    secure: port === 993,
    // Other ports must upgrade with STARTTLS and never fall back to plain text (except locally).
    // Plain-text IMAP is allowed only to this machine (a mail bridge or test server).
    doSTARTTLS: port === 993 ? undefined : !isLoopback(host),
    auth,
    ...log.imapTrace(account),
    ...options,
  })
  // A dropped connection emits 'error', which would crash the process unhandled. The next request reconnects.
  client.on('error', (error) => log.warn('imap: connection failed', { ...about(account), error }))
  await client.connect()
  return client
}

// A host that reports too many connections (Gmail allows 15 across all apps) keeps counting connections that dropped
// unnoticed (sleep, network change) until it times them out. Reconnecting per folder during a sync would only get the
// same error, so no connection is attempted for the account for a few minutes.
const CROWDED_FOR = 3 * 60_000
const CROWDED = /too many simultaneous connections/i
const crowded = expiring<string, unknown>(CROWDED_FOR) // account id → the error

/** A dedicated connection separate from the shared one (sync.ts uses these). */
export async function connection(account: MailAccount, options?: Partial<ImapFlowOptions>) {
  const blocked = crowded.get(account.id)
  if (blocked) throw blocked
  let client
  const from = Date.now()
  // Failing to reach the server, or to renew a token without it, marks the account offline.
  try {
    client = await signIn(account, await credentials(account), options)
  } catch (error) {
    reach.missed(account.id, error, from)
    if (CROWDED.test(String((error as { responseText?: string }).responseText ?? ''))) crowded.set(account.id, error)
    throw error
  }
  reach.cameBack(account.id)
  return client
}

/** Checks the password by logging in, then disconnects. */
export async function verify(account: MailAccount, pass: string) {
  const client = await signIn(account, { user: loginOf(account), pass })
  await client.logout()
}

export const clients: Map<string, Promise<ImapFlow>> = new Map() // account id → Promise<ImapFlow>

export async function imap(account: MailAccount): Promise<ImapFlow> {
  const pending = clients.get(account.id)
  if (pending) {
    const client = await pending.catch(() => null)
    if (client?.usable) return client
    // Another request already replaced the dead connection.
    if (clients.get(account.id) !== pending) return imap(account)
  }
  const next = connection(account)
  clients.set(account.id, next)
  next.then(
    () => {
      log.recovered(`imap ${account.id}`)
      log.info('imap: connected', about(account))
    },
    (error) => {
      if (clients.get(account.id) === next) clients.delete(account.id)
      log.failing(`imap ${account.id}`, 'imap: could not connect', { ...about(account), error })
    },
  )
  return next
}

/** Closes the shared connection of a removed account and clears its crowded-host state. */
export async function disconnect(id: string) {
  const client = await clients.get(id)?.catch(() => null)
  clients.delete(id)
  crowded.delete(id)
  await logOut(client)
}

/** The mailbox currently selected on `client`. */
export const opened = (client: ImapFlow) => (client.mailbox as MailboxObject)

/** Logs a connection out, as one already gone needs nothing more. */
export const logOut = (client: ImapFlow | null | undefined) => client?.logout().catch(() => {})

/**
 * Does `work` over a connection of its own (see connection), logged out once it is done.
 */
export async function withConnection<T>(account: MailAccount, work: (client: ImapFlow) => Promise<T>) {
  const client = await connection(account)
  try {
    return await work(client)
  } finally {
    await logOut(client)
  }
}

export async function inMailbox<T>(account: MailAccount, path: string, work: (client: ImapFlow) => Promise<T>) {
  const client = await imap(account)
  const lock = await client.getMailboxLock(path)
  try {
    return await work(client)
  } finally {
    lock.release()
  }
}

/**
 * One message of the open folder by UID, or null where there is none. A connection that had the folder open before the
 * message arrived doesn't see it until it hears of it, which a NOOP makes it do.
 */
export async function fetchUid(client: ImapFlow, uid: number | string, query: FetchQueryObject) {
  const fetch = async () => (await client.fetchOne(String(uid), query, { uid: true })) || null
  return (await fetch()) ?? (await client.noop(), await fetch())
}

/** Expands an IMAP UID set such as 1:3,7 into a list. */
export const expand = (set: string) =>
  String(set)
    .split(',')
    .flatMap((part) => {
      const [start, end = start] = part.split(':').map(Number)
      return Array.from({ length: end - start + 1 }, (_, i) => start + i)
    })

/** The server's own explanation for a failed command in place of ImapFlow's generic "Command failed"; the original error if the server said nothing more. */
export function failedWhy(account: MailAccount, error: Error & { code?: string; responseText?: string }) {
  const who = providerOf(account).host ?? account.imap?.host
  const said = String(error.responseText ?? '')
    .replace(/\[[A-Z-]+\]\s*|\s*\((?:Failure|Success)\)\s*$/g, '')
    .trim()
  const words = (text: string) => Object.assign(new Error(text), { code: error.code })
  if (CROWDED.test(said))
    return words(t('{host} has too many connections open for {account} just now, from Dispatch and the other apps and devices that read it. Try again in a few minutes.', { host: who, account: accountName(account) }))
  if (/temporary|try again later/i.test(said)) return words(t('{host} has a passing problem and didn’t send this message. Try again in a few minutes.', { host: who }))
  if (error.code === 'NoConnection') return words(t('{host} broke off the connection before it sent this message. Try again in a moment.', { host: who }))
  if (said) return words(t('{host} wouldn’t send this message: “{said}.”', { host: who, said: said.replace(/[.\s]+$/, '') }))
  return error
}

/** Compacts UIDs into an IMAP sequence set ([1, 2, 3, 7] → "1:3,7") so long lists don't exceed hosts' command length limits. */
export function pack(uids: number[]) {
  const sorted = [...new Set(uids)].sort((a, b) => a - b)
  const parts = []
  for (let i = 0; i < sorted.length; i++) {
    const start = sorted[i]
    while (sorted[i + 1] === sorted[i] + 1) i++
    parts.push(start === sorted[i] ? String(start) : `${start}:${sorted[i]}`)
  }
  return parts.join(',')
}
