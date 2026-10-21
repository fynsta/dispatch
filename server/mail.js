import { ImapFlow } from 'imapflow'
import { simpleParser } from 'mailparser'
import { getSecret } from './accounts.js'
import { accessToken } from './oauth.js'

const PAGE = 50
const ROLES = {
  '\\Inbox': 'inbox',
  '\\Flagged': 'starred',
  '\\Sent': 'sent',
  '\\Drafts': 'drafts',
  '\\Archive': 'archive',
  '\\All': 'all',
  '\\Junk': 'spam',
  '\\Trash': 'trash',
}
// Envelope and flags, plus the first 2 KB of the body for the preview line.
const SUMMARY = {
  uid: true,
  flags: true,
  envelope: true,
  internalDate: true,
  headers: ['content-type', 'content-transfer-encoding'],
  bodyParts: [{ key: 'TEXT', maxLength: 2048 }],
}

/** Plain text is allowed only to this Mac, where a local bridge or test server listens. */
export const isLocal = (host) => ['localhost', '127.0.0.1', '::1'].includes(host)

async function credentials(account) {
  return account.kind === 'password'
    ? { user: account.username || account.email, pass: getSecret(account.id) }
    : { user: account.email, accessToken: await accessToken(account) }
}

async function connect(account, auth) {
  const { host, port } = account.imap
  const client = new ImapFlow({
    host,
    port,
    secure: port === 993,
    // Any other port must upgrade with STARTTLS, never fall back to plain text.
    doSTARTTLS: port === 993 ? undefined : !isLocal(host),
    auth: auth ?? (await credentials(account)),
    logger: false,
  })
  // A dropped connection emits 'error'; unhandled, that would end the process. The next request reconnects.
  client.on('error', () => {})
  await client.connect()
  return client
}

/** Logs in with the given password without keeping the connection. */
export async function verify(account, pass) {
  const client = await connect(account, { user: account.username || account.email, pass })
  await client.logout()
}

const clients = new Map() // account id → Promise<ImapFlow>

async function imap(account) {
  const pending = clients.get(account.id)
  if (pending) {
    const client = await pending.catch(() => null)
    if (client?.usable) return client
    // Another request may already be reconnecting.
    if (clients.get(account.id) !== pending) return imap(account)
  }
  const next = connect(account)
  clients.set(account.id, next)
  next.catch(() => clients.get(account.id) === next && clients.delete(account.id))
  return next
}

export async function forget(id) {
  const client = await clients.get(id)?.catch(() => null)
  clients.delete(id)
  folderCache.delete(id)
  await client?.logout().catch(() => {})
}

async function inMailbox(account, path, work) {
  const client = await imap(account)
  const lock = await client.getMailboxLock(path)
  try {
    return await work(client)
  } finally {
    lock.release()
  }
}

const folderCache = new Map() // account id → folders

export async function folders(account) {
  const list = await (await imap(account)).list()
  const result = list
    .filter((f) => !f.flags.has('\\Noselect') && !f.flags.has('\\NonExistent'))
    .map((f) => ({ path: f.path, name: f.name, role: f.path.toUpperCase() === 'INBOX' ? 'inbox' : (ROLES[f.specialUse] ?? null) }))
  folderCache.set(account.id, result)
  return result
}

export async function folderFor(account, role) {
  const list = folderCache.get(account.id) ?? (await folders(account))
  return list.find((f) => f.role === role)?.path
}

/** The newest messages up to sequence number `end`, and where the next older page ends. */
export function page(account, path, end) {
  return inMailbox(account, path, async (client) => {
    const exists = client.mailbox.exists
    const last = Math.min(end ?? exists, exists)
    if (last < 1) return { messages: [], next: null }
    const first = Math.max(1, last - PAGE + 1)
    const fetched = await client.fetchAll(`${first}:${last}`, SUMMARY)
    return { messages: await summaries(account, path, fetched), next: first > 1 ? first - 1 : null }
  })
}

/** Gmail is searched with its own query syntax across All Mail; other hosts with IMAP's text search in the folder. */
export async function search(account, path, query) {
  const google = account.kind === 'google'
  const folder = google ? ((await folderFor(account, 'all')) ?? path) : path
  return inMailbox(account, folder, async (client) => {
    const uids = (await client.search(google ? { gmraw: query } : { text: query }, { uid: true })) || []
    if (!uids.length) return []
    return summaries(account, folder, await client.fetchAll(uids.slice(-PAGE).join(','), SUMMARY, { uid: true }))
  })
}

function summaries(account, folder, fetched) {
  return Promise.all(
    fetched.map(async (m) => ({
      id: `${account.id}:${folder}:${m.uid}`,
      accountId: account.id,
      folder,
      uid: m.uid,
      from: m.envelope?.from?.[0] ?? {},
      to: m.envelope?.to ?? [],
      subject: m.envelope?.subject ?? '',
      // Arrival time, as Gmail shows it: it agrees with the order pages are fetched in, which a sender's Date header need not.
      date: new Date(m.internalDate ?? m.envelope?.date).toISOString(),
      seen: m.flags?.has('\\Seen') ?? false,
      starred: m.flags?.has('\\Flagged') ?? false,
      snippet: await snippet(m),
    })),
  )
}

async function snippet(m) {
  const text = m.bodyParts?.values().next().value
  if (!text) return ''
  // The content-type headers tell the parser how the truncated body is encoded and split into parts.
  // Some servers leave out the blank line that ends them, without which the body would read as more headers.
  const headers = (m.headers?.toString() ?? '').trimEnd()
  const parsed = await simpleParser(Buffer.concat([Buffer.from(`${headers}\r\n\r\n`), text])).catch(() => null)
  return (parsed?.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 240)
}

/** The full message, parsed, which opening marks as read. */
export function message(account, path, uid) {
  return inMailbox(account, path, async (client) => {
    const fetched = await client.fetchOne(String(uid), { source: true }, { uid: true })
    if (!fetched?.source) throw new Error('This message is gone; it may have been moved.')
    await client.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true })
    return simpleParser(fetched.source)
  })
}

export function setFlag(account, path, uids, flag, value) {
  return inMailbox(account, path, (client) =>
    value ? client.messageFlagsAdd(uids.join(','), [flag], { uid: true }) : client.messageFlagsRemove(uids.join(','), [flag], { uid: true }),
  )
}

/** Moves messages to the folder with `role`; messages already in Trash are deleted for good. */
export async function move(account, path, uids, role) {
  // Gmail has no Archive folder: moving to All Mail removes the Inbox label, which is how Gmail archives.
  const destination = (await folderFor(account, role)) ?? (role === 'archive' ? await folderFor(account, 'all') : undefined)
  if (!destination) throw new Error(`${account.email} has no ${role} folder.`)
  await inMailbox(account, path, async (client) => {
    if (destination !== path) await client.messageMove(uids.join(','), destination, { uid: true })
    else if (role === 'trash') await client.messageDelete(uids.join(','), { uid: true })
  })
}

export async function unread(account) {
  return (await (await imap(account)).status('INBOX', { unseen: true }))?.unseen ?? 0
}

export async function saveToSent(account, raw) {
  const sent = await folderFor(account, 'sent')
  if (sent) await (await imap(account)).append(sent, raw, ['\\Seen'])
}
