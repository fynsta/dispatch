import { ImapFlow } from 'imapflow'
import { accessToken } from '../accounts/oauth.ts'
import * as log from '../log.ts'
import { getSecret } from '../secrets.ts'
import * as reach from '../reach.ts'

// The connections to an account's IMAP server: the one requests share, and those of their own, as sync.js keeps.

/**
 * An account as accounts.json keeps it: with its servers and the username it signs in with.
 */
export type MailAccount = import('../accounts/accounts.ts').Account & { username?: string; imap?: import('../api/accounts.js').Server; smtp?: import('../api/accounts.js').Server }

/** Plain text is allowed only to this Mac, where a local bridge or test server listens. */
export const isLocal = (host: string) => ['localhost', '127.0.0.1', '::1'].includes(host)

/** How log lines name an account: by ID and server, not by address. */
export const about = (account: MailAccount) => ({ account: account.id, host: account.imap?.host })

async function credentials(account: MailAccount) {
  return account.kind === 'password'
    ? { user: account.username || account.email, pass: getSecret(account.id) }
    : { user: account.email, accessToken: await accessToken(account) }
}

/**
 * A connection of its own, beside the one requests share, as sync.js keeps for syncing.
 */
export const connection = (account: MailAccount, options?: Partial<import('imapflow').ImapFlowOptions>) => connect(account, undefined, options)

// A host that says too many connections are open, as Gmail does past 15 for every app, still counts the ones that went
// down unseen, as when the Mac slept or changed networks, until it times them out. Signing in again meanwhile, for each
// folder a sync goes through, only meets the same answer: no connection is tried for the account for a few minutes.
const CROWDED_FOR = 3 * 60_000
const crowded: Map<string, { until: number; error: unknown }> = new Map() // account id → { until, error }

async function connect(account: MailAccount, auth?: import('imapflow').ImapFlowOptions['auth'], options?: Partial<import('imapflow').ImapFlowOptions>) {
  const { host, port } = (account.imap as import('../api/accounts.js').Server)
  const wait = crowded.get(account.id)
  if (wait && Date.now() < wait.until) throw wait.error
  crowded.delete(account.id)
  let client
  // A connection that cannot reach the server, or a token that cannot be renewed without one, marks the account offline.
  try {
    client = new ImapFlow({
      host,
      port,
      secure: port === 993,
      // Any other port must upgrade with STARTTLS, never fall back to plain text.
      doSTARTTLS: port === 993 ? undefined : !isLocal(host),
      auth: auth ?? (await credentials(account)),
      ...log.imapTrace(account),
      ...options,
    })
    // A dropped connection emits 'error'; unhandled, that would end the process. The next request reconnects.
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

/**
 * Logs in with the given password without keeping the connection.
 */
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
    // Another request may already be reconnecting.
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

/**
 * Closes the shared connection of an account that is gone, and forgets that its host was crowded.
 */
export async function disconnect(id: string) {
  const client = await clients.get(id)?.catch(() => null)
  clients.delete(id)
  crowded.delete(id)
  await client?.logout().catch(() => {})
}

/** The folder open on `client`, as `inMailbox` and `mailboxOpen` leave it. */
export const opened = (client: ImapFlow) => (client.mailbox as import('imapflow').MailboxObject)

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
 * UIDs as the shortest IMAP set: [1, 2, 3, 7] as 1:3,7. A long list of them would make a command longer than some hosts take.
 */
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
