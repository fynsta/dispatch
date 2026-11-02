import { ImapFlow } from 'imapflow'
import { accessToken } from '../accounts/oauth.ts'
import * as log from '../log.ts'
import { getSecret } from '../secrets.ts'
import * as reach from '../reach.ts'

// IMAP connections per account: one shared by requests, plus dedicated ones (like those sync.ts keeps).

/** An account as stored in accounts.json, with its servers and login username. */
export type MailAccount = import('../accounts/accounts.ts').Account & { username?: string; imap?: import('../api/accounts.js').Server; smtp?: import('../api/accounts.js').Server }

/** Plain-text IMAP is allowed only to the local machine (a mail bridge or test server). */
export const isLocal = (host: string) => ['localhost', '127.0.0.1', '::1'].includes(host)

/** Log fields identifying an account: ID and server, never the address. */
export const about = (account: MailAccount) => ({ account: account.id, host: account.imap?.host })

async function credentials(account: MailAccount) {
  return account.kind === 'password'
    ? { user: account.username || account.email, pass: getSecret(account.id) }
    : { user: account.email, accessToken: await accessToken(account) }
}

/** A dedicated connection separate from the shared one (sync.ts uses these). */
export const connection = (account: MailAccount, options?: Partial<import('imapflow').ImapFlowOptions>) => connect(account, undefined, options)

// A host that reports too many connections (Gmail allows 15 across all apps) keeps counting connections that dropped
// unnoticed (sleep, network change) until it times them out. Reconnecting per folder during a sync would only get the
// same error, so no connection is attempted for the account for a few minutes.
const CROWDED_FOR = 3 * 60_000
const crowded: Map<string, { until: number; error: unknown }> = new Map() // account id → { until, error }

async function connect(account: MailAccount, auth?: import('imapflow').ImapFlowOptions['auth'], options?: Partial<import('imapflow').ImapFlowOptions>) {
  const { host, port } = (account.imap as import('../api/accounts.js').Server)
  const blocked = crowded.get(account.id)
  if (blocked && Date.now() < blocked.until) throw blocked.error
  crowded.delete(account.id)
  let client
  // Failing to reach the server, or to renew a token without it, marks the account offline.
  try {
    client = new ImapFlow({
      host,
      port,
      secure: port === 993,
      // Other ports must upgrade with STARTTLS and never fall back to plain text (except locally).
      doSTARTTLS: port === 993 ? undefined : !isLocal(host),
      auth: auth ?? (await credentials(account)),
      ...log.imapTrace(account),
      ...options,
    })
    // A dropped connection emits 'error', which would crash the process unhandled. The next request reconnects.
    client.on('error', (error) => log.warn('imap: connection failed', { ...about(account), error }))
    await client.connect()
  } catch (error) {
    if (reach.unreachable(error)) reach.wentDown(account.id)
    if (/too many simultaneous connections/i.test(String((error as { responseText?: string }).responseText ?? ''))) crowded.set(account.id, { until: Date.now() + CROWDED_FOR, error })
    throw error
  }
  reach.cameBack(account.id)
  return client
}

/** Checks the password by logging in, then disconnects. */
export async function verify(account: MailAccount, pass: string) {
  const client = await connect(account, { user: account.username || account.email, pass })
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
  const next = connect(account)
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
export const opened = (client: ImapFlow) => (client.mailbox as import('imapflow').MailboxObject)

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
