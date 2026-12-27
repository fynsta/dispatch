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
import type { Server } from '../api/accounts.ts'
import { MINUTE_MS } from '../text/dates.ts'

export type MailAccount = Account & { username?: string; imap?: Server; smtp?: Server }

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
    doSTARTTLS: port === 993 ? undefined : !isLoopback(host),
    auth,
    ...log.imapTrace(account),
    ...options,
  })
  // A dropped connection emits 'error', which would crash the process unhandled.
  client.on('error', (error) => log.warn('imap: connection failed', { ...about(account), error }))
  await client.connect()
  return client
}

// A host that reports too many connections (Gmail allows 15 across all apps) keeps counting ones that dropped unnoticed until it times them out; reconnecting meanwhile gets the same error.
const CROWDED_FOR = 3 * MINUTE_MS
const CROWDED = /too many simultaneous connections/i
const crowded = expiring<string, unknown>(CROWDED_FOR)

export async function connection(account: MailAccount, options?: Partial<ImapFlowOptions>) {
  const blocked = crowded.get(account.id)
  if (blocked) throw blocked
  let client
  const from = Date.now()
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

export async function verify(account: MailAccount, pass: string) {
  const client = await signIn(account, { user: loginOf(account), pass })
  await client.logout()
}

export const clients: Map<string, Promise<ImapFlow>> = new Map()

export async function imap(account: MailAccount): Promise<ImapFlow> {
  const pending = clients.get(account.id)
  if (pending) {
    const client = await pending.catch(() => null)
    if (client?.usable) return client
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

export async function disconnect(id: string) {
  const client = await clients.get(id)?.catch(() => null)
  clients.delete(id)
  crowded.delete(id)
  await logOut(client)
}

export const opened = (client: ImapFlow) => (client.mailbox as MailboxObject)

export const logOut = (client: ImapFlow | null | undefined) => client?.logout().catch(() => {})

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

export async function sendCommand(client: ImapFlow, command: string, attributes: object[], untagged: Record<string, (answer: { attributes?: { value?: unknown }[] }) => Promise<void>> = {}) {
  // ImapFlow's types leave `exec` out.
  const response = await (client as any).exec(command, attributes, { untagged })
  response.next()
}

// A connection that had the folder open before the message arrived doesn't see it until a NOOP.
export async function fetchUid(client: ImapFlow, uid: number | string, query: FetchQueryObject) {
  const fetch = async () => (await client.fetchOne(String(uid), query, { uid: true })) || null
  return (await fetch()) ?? (await client.noop(), await fetch())
}

export const expand = (set: string) =>
  String(set)
    .split(',')
    .flatMap((part) => {
      const [start, end = start] = part.split(':').map(Number)
      return Array.from({ length: end - start + 1 }, (_, i) => start + i)
    })

export function failedWhy(account: MailAccount, error: Error & { code?: string; responseText?: string }) {
  const who = providerOf(account).host ?? account.imap?.host
  const said = String(error.responseText ?? '')
    .replace(/\[[A-Z-]+\]\s*|\s*\((?:Failure|Success)\)\s*$/g, '')
    .trim()
  const words = (text: string) => Object.assign(new Error(text), { code: error.code })
  if (CROWDED.test(said))
    return words(t('{host} has too many connections open for {account}. Try again in a few minutes.', { host: who, account: accountName(account) }))
  if (/temporary|try again later/i.test(said)) return words(t('{host} has a temporary problem and didn’t send this message. Try again in a few minutes.', { host: who }))
  if (error.code === 'NoConnection') return words(t('{host} broke off the connection before it sent this message. Try again in a moment.', { host: who }))
  if (said) return words(t('{host} refused to send this message: “{said}.”', { host: who, said: said.replace(/[.\s]+$/, '') }))
  return error
}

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
