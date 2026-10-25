import { ImapFlow } from 'imapflow'
import { encodePath } from 'imapflow/lib/tools.js'
import { simpleParser } from 'mailparser'
import { getSecret, pgpIdentities, smimeIdentities, woken } from '../accounts/accounts.js'
import { graphFolders } from '../accounts/apis.js'
import * as cache from './cache.js'
import { keysOf, learn, learnGossip, learnKey, learnKeyFiles } from '../trust/keys.js'
import { listIdOf } from './lists.js'
import * as log from '../log.js'
import * as reach from './reach.js'
import { accessToken } from '../accounts/oauth.js'
import { forGmail, criteria as toCriteria, scope } from './query.js'
import * as pgp from '../trust/pgp.js'
import * as smime from '../trust/smime.js'
import { phrase, t } from '../words.js'

const PAGE = 50
const HTML_MOST = 1024 * 1024 // the most HTML a message's copy keeps, as encoded
const IMAGE_MOST = 512 * 1024 // the most an image of a message's own parts may be, as encoded, to be kept
const IMAGES_MOST = 2 * 1024 * 1024 // and all of one message's, as encoded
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
// What another user's folders are by their names, for servers that mark them for their owner alone (Dovecot marks a shared
// folder's special use for no one): as the folder's last part is called, without case.
const NAMED_ROLES = {
  sent: ['sent', 'sent items', 'sent messages', 'gesendet', 'gesendete elemente', 'gesendete objekte'],
  drafts: ['drafts', 'entwürfe'],
  archive: ['archive', 'archives', 'archiv'],
  spam: ['junk', 'spam', 'junk e-mail', 'junk email', 'junk-e-mail'],
  trash: ['trash', 'deleted items', 'deleted messages', 'papierkorb', 'gelöschte elemente', 'gelöschte objekte'],
}
const roleByName = (name) => Object.keys(NAMED_ROLES).find((role) => NAMED_ROLES[role].includes(name.toLowerCase())) ?? null

// The folder snoozed conversations wait in, which Dispatch makes; the second name is for hosts that keep the first for themselves.
const SNOOZED = ['Snoozed', 'Dispatch Snoozed']
// Envelope and flags, the headers that tie a message into its conversation and that say whether a list or a machine sent it,
// the Date header for the sender's offset from UTC,
// and the first 2 KB of the body for the preview line. Gmail, and hosts with OBJECTID, also say which thread a message is in,
// and Gmail which labels it has.
export const SUMMARY = {
  uid: true,
  flags: true,
  envelope: true,
  internalDate: true,
  threadId: true,
  labels: true,
  headers: ['content-type', 'content-transfer-encoding', 'references', 'list-id', 'list-unsubscribe', 'precedence', 'auto-submitted', 'date'],
  bodyParts: [{ key: 'TEXT', maxLength: 2048 }],
}
// The plain text kept of a message, as the sync fetches it and the watcher of new mail too: the start of its body.
export const BODY_MOST = 64 * 1024
export const BODY = { uid: true, headers: ['content-type', 'content-transfer-encoding'], bodyParts: [{ key: 'TEXT', maxLength: BODY_MOST }] }

// Mail that came through a list or that a machine sent, which the split inbox puts under Other.
const BULK = /^(?:list-id|list-unsubscribe):|^precedence:\s*(?:bulk|list|junk)\b|^auto-submitted:\s*(?!no\b)\S/im

/** Plain text is allowed only to this Mac, where a local bridge or test server listens. */
export const isLocal = (host) => ['localhost', '127.0.0.1', '::1'].includes(host)

/** How log lines name an account: by ID and server, not by address. */
const about = (account) => ({ account: account.id, host: account.imap?.host })

/**
 * Why the server would not send a message, in words, from what it answered, rather than ImapFlow's "Command failed"; the
 * error as it was when the server said nothing more.
 */
export function failedWhy(account, error) {
  const who = { google: 'Gmail', microsoft: 'Outlook' }[account.kind] ?? account.imap.host
  const said = String(error.responseText ?? '')
    .replace(/\[[A-Z-]+\]\s*|\s*\((?:Failure|Success)\)\s*$/g, '')
    .trim()
  const words = (text) => Object.assign(new Error(text), { code: error.code })
  if (/too many simultaneous connections/i.test(said))
    return words(t('{host} has too many connections open for {account} just now, from Dispatch and the other apps and devices that read it. Try again in a few minutes.', { host: who, account: account.email }))
  if (/temporary|try again later/i.test(said)) return words(t('{host} has a passing problem and didn’t send this message. Try again in a few minutes.', { host: who }))
  if (error.code === 'NoConnection') return words(t('{host} broke off the connection before it sent this message. Try again in a moment.', { host: who }))
  if (said) return words(t('{host} wouldn’t send this message: “{said}.”', { host: who, said: said.replace(/[.\s]+$/, '') }))
  return error
}

/** The folders mail goes to by itself, by their roles, as the sidebar names them. */
const ROLE_NAMES = { inbox: phrase('Inbox'), archive: phrase('Archive'), trash: phrase('Trash'), spam: phrase('Spam'), sent: phrase('Sent'), drafts: phrase('Drafts'), all: phrase('All Mail') }

/** The error for an account without a folder of the `role`. */
export const noFolder = (account, role) => new Error(t('{account} has no {folder} folder.', { account: account.email, folder: ROLE_NAMES[role] ? t(ROLE_NAMES[role]) : role }))

async function credentials(account) {
  return account.kind === 'password'
    ? { user: account.username || account.email, pass: getSecret(account.id) }
    : { user: account.email, accessToken: await accessToken(account) }
}

/** A connection of its own, beside the one requests share, as sync.js keeps for syncing. */
export const connection = (account, options) => connect(account, undefined, options)

async function connect(account, auth, options) {
  const { host, port } = account.imap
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
    throw error
  }
  reach.cameBack(account.id)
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

/** Finds out whether the account's server answers, over the shared connection, which connects again if it has to. */
export async function reconnect(account) {
  try {
    // NOOP succeeds whatever the server says; STATUS answers false when it cannot be asked.
    const client = await imap(account)
    answered(client, await client.status('INBOX', { messages: true }))
  } catch (error) {
    if (reach.unreachable(error)) reach.wentDown(account.id)
    throw error
  }
  reach.cameBack(account.id)
}

export async function forget(id) {
  const client = await clients.get(id)?.catch(() => null)
  clients.delete(id)
  folderCache.delete(id)
  graphMissing.delete(id)
  notMail.delete(id)
  contactCache.delete(id)
  unwatch(id)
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

/**
 * Whose a folder is, if another's: in the server's namespace of other users' folders (RFC 2342), as Dovecot and others
 * share them, `owner` the user it is under and `inbox` whether it is their inbox; in a namespace of public folders, no
 * one's (`owner` null).
 */
export function sharedOf(client, path) {
  const within = (namespaces) => (namespaces || []).find((n) => n.prefix && path.startsWith(n.prefix))
  const other = within(client?.namespaces?.other)
  if (other) {
    const [owner, ...rest] = path.slice(other.prefix.length).split(other.delimiter || '/')
    return { owner, inbox: rest.length === 0 }
  }
  if (within(client?.namespaces?.shared)) return { owner: null, inbox: false }
  return null
}

/**
 * What the user may do in a shared folder, as RFC 4314's MYRIGHTS letters (`lrs`: see it, read it, keep what was read),
 * or null where the server doesn't say.
 */
async function rightsIn(client, path) {
  if (!client.capabilities?.has('ACL')) return null
  let rights = null
  try {
    // A command sent as is takes the folder's name as the host has it, which ImapFlow's own commands encode for it:
    // in modified UTF-7 on an IMAP4rev1 host.
    const response = await client.exec('MYRIGHTS', [{ type: 'STRING', value: encodePath(client, path) }], { untagged: { MYRIGHTS: async (u) => void (rights = String(u.attributes?.[1]?.value ?? '')) } })
    // As ImapFlow's own commands do: until the answer is let go, no other command goes.
    response.next()
  } catch {}
  return rights
}

export async function folders(account) {
  let list
  let client
  try {
    client = await imap(account)
    list = await client.list()
  } catch (error) {
    // Without the server, the folders the copy of its mail has, as they were last listed.
    const kept = cache.folderList(account.id)
    if (!kept) throw error
    folderCache.set(account.id, kept)
    return kept
  }
  const result = list
    .filter((f) => !f.flags.has('\\Noselect') && !f.flags.has('\\NonExistent'))
    .map((f) => {
      const shared = sharedOf(client, f.path)
      const role = f.path.toUpperCase() === 'INBOX' ? 'inbox' : (ROLES[f.specialUse] ?? (SNOOZED.includes(f.name) ? 'snoozed' : null))
      return {
        path: f.path,
        name: f.name,
        // Another's Sent or Trash is no folder of the user's own: its role is theirs, where Done and Delete take their mail.
        role: shared ? null : role,
        // The folder it is in, which the sidebar indents it under; that one may not be listed, if it holds only folders.
        parent: f.delimiter && f.path.includes(f.delimiter) ? f.path.slice(0, f.path.lastIndexOf(f.delimiter)) : null,
        ...(shared && { shared: { ...shared, role: shared.inbox ? 'inbox' : (ROLES[f.specialUse] ?? roleByName(f.name)) } }),
      }
    })
  for (const f of result) if (f.shared) f.rights = await rightsIn(client, f.path)
  const shown = await mailFoldersOnly(account, isExchange(account, client) ? exchangeOwn(result) : result)
  folderCache.set(account.id, shown)
  cache.saveFolderList(account.id, shown, client.namespace?.delimiter ?? list.find((f) => f.delimiter)?.delimiter)
  return shown
}

const graphMissing = new Map() // account id → when Graph last couldn't list its folders
const notMail = new Map() // account id → the paths of folders Graph didn't list, when it was last asked

// Outlook's own folders, which Exchange keeps from being deleted or renamed, by Graph's names for them: the role each has,
// for those IMAP may not mark, and null for those Outlook shows only in its list of every folder, which Dispatch leaves out
// too. Exchange's Outbox holds only what Outlook itself has yet to send.
const OUTLOOK_ROLES = {
  inbox: 'inbox',
  drafts: 'drafts',
  sentitems: 'sent',
  deleteditems: 'trash',
  junkemail: 'spam',
  archive: 'archive',
  conversationhistory: 'history',
  outbox: null,
  syncissues: null,
  conflicts: null,
  localfailures: null,
  serverfailures: null,
}

// The folders Exchange makes in every mailbox, by Graph's names for them, under the names IMAP lists them by in English
// and German mailboxes, so they show in the language Dispatch shows rather than the mailbox's. Some are in another
// of them, as Conflicts is in Sync Issues.
const EXCHANGE_NAMES = {
  drafts: ['Drafts', 'Entwürfe'],
  sentitems: ['Sent Items', 'Gesendete Elemente'],
  deleteditems: ['Deleted Items', 'Gelöschte Elemente'],
  junkemail: ['Junk Email', 'Junk E-mail', 'Junk-E-Mail'],
  archive: ['Archive', 'Archiv'],
  outbox: ['Outbox', 'Postausgang'],
  conversationhistory: ['Conversation History', 'Unterhaltungsverlauf'],
  syncissues: ['Sync Issues', 'Synchronisierungsprobleme'],
  conflicts: ['Conflicts', 'Konflikte'],
  localfailures: ['Local Failures', 'Lokale Fehler'],
  serverfailures: ['Server Failures', 'Serverfehler'],
  rssfeeds: ['RSS Feeds', 'RSS-Feeds'],
  calendar: ['Calendar', 'Kalender'],
  contacts: ['Contacts', 'Kontakte'],
  tasks: ['Tasks', 'Aufgaben'],
  notes: ['Notes', 'Notizen'],
  journal: ['Journal'],
}
const IN_SYNC_ISSUES = ['conflicts', 'localfailures', 'serverfailures']

/** Whether the account's mailbox is Exchange's: a Microsoft account's, or one whose server greets as Exchange does, as on premises. */
export const isExchange = (account, client) => account.kind === 'microsoft' || /\bMicrosoft Exchange\b/i.test(client?.greeting ?? '')

/**
 * Exchange's own folders marked with Graph's names for them (`builtIn`), and the role Outlook gives each where IMAP
 * gives none, in a mailbox `isExchange` says is Exchange's.
 */
export function exchangeOwn(folders) {
  const named = (f) => Object.keys(EXCHANGE_NAMES).find((key) => EXCHANGE_NAMES[key].includes(f.name))
  const syncIssues = folders.find((f) => !f.parent && named(f) === 'syncissues')?.path
  return folders.map((f) => {
    const builtIn = named(f)
    const placed = IN_SYNC_ISSUES.includes(builtIn) ? syncIssues && f.parent === syncIssues : !f.parent
    if (!builtIn || !placed || f.role === 'inbox') return f
    return { ...f, builtIn, role: f.role ?? OUTLOOK_ROLES[builtIn] ?? null }
  })
}

/**
 * Outlook's IMAP lists every folder of the mailbox, its calendars, contacts, tasks, notes and journal too, with nothing
 * to tell them from mail; Microsoft Graph lists only the mail folders, so those are the ones Dispatch shows, with a role
 * for Outlook's own. Folders with a role stay whatever Graph says. A folder Graph hasn't seen yet, such as one just made,
 * has it asked again. Until Graph answers (the account's admin may not have allowed it), all of them.
 */
async function mailFoldersOnly(account, folders) {
  if (account.kind !== 'microsoft' || graphMissing.get(account.id) > Date.now() - 10 * 60_000) return folders
  try {
    const known = notMail.get(account.id)
    let graphed = await graphFolders(account, { fresh: !known })
    const unlisted = () => folders.filter((f) => !f.role && !graphed.byPath.has(f.path.toLowerCase()))
    if (known && unlisted().some((f) => !known.has(f.path))) graphed = await graphFolders(account, { fresh: true })
    graphMissing.delete(account.id)
    const hidden = new Set(unlisted().map((f) => f.path))
    notMail.set(account.id, hidden)
    return folders.flatMap((f) => {
      if (hidden.has(f.path)) return []
      const name = graphed.builtIn.get(graphed.byPath.get(f.path.toLowerCase()))
      if (!name) return [f]
      const role = OUTLOOK_ROLES[name]
      return role === null ? [] : [{ ...f, builtIn: name, role: f.role ?? role }]
    })
  } catch (error) {
    graphMissing.set(account.id, Date.now())
    log.warn('graph: could not list the mail folders', { ...about(account), error })
    return folders
  }
}

/** Whether `path` is a folder another user shares with the account. */
export async function isShared(account, path) {
  const list = folderCache.get(account.id) ?? (await folders(account).catch(() => []))
  return Boolean(list.find((f) => f.path === path)?.shared)
}

export async function folderFor(account, role) {
  const list = folderCache.get(account.id) ?? (await folders(account))
  return list.find((f) => f.role === role)?.path
}

// What Done, Delete and Spam call the folders they move to, in what is said when another user shares none.
const ROLE_WORDS = { inbox: phrase('inbox'), archive: phrase('Done folder'), trash: phrase('Trash'), spam: phrase('Spam folder') }

/**
 * Where mail in `path` goes for `role`: for mail in a folder another user shares, their folder of that role, which they
 * must share too, so it stays theirs; else the account's own.
 */
export async function destinationFor(account, path, role) {
  const list = folderCache.get(account.id) ?? (await folders(account))
  const from = list.find((f) => f.path === path)
  if (!from?.shared) return (await folderFor(account, role)) ?? (role === 'archive' ? await folderFor(account, 'all') : undefined)
  const theirs = list.find((f) => f.shared && f.shared.owner === from.shared.owner && f.shared.role === role)?.path
  if (!theirs) throw new Error(t('{owner} doesn’t share their {folder} with you, so this mail stays where it is.', { owner: from.shared.owner ?? t('Its owner'), folder: ROLE_WORDS[role] ? t(ROLE_WORDS[role]) : role }))
  return theirs
}

/** How many messages the account's Drafts has: from the copy once all of it is in, else as the server counts them; 0 with no Drafts. */
export async function draftCount(account) {
  const path = await folderFor(account, 'drafts')
  if (!path) return 0
  if (cache.folder(account.id, path)?.complete) return cache.count(account.id, path)
  const client = await imap(account)
  return (await client.status(path, { messages: true }))?.messages ?? 0
}

/**
 * The conversations the account's drafts answer, as the copy has its Drafts: by the Message-IDs each draft answers and, on
 * Gmail, its thread ID. A draft that answers nothing starts a conversation of its own, and is left out; on Gmail, which
 * threads a draft by its subject too, one in a conversation by its thread ID alone is kept.
 */
export async function draftReplies(account) {
  const path = await folderFor(account, 'drafts')
  if (!path) return []
  const google = account.kind === 'google'
  return cache
    .page(account.id, path, 0, 500)
    .filter((m) => m.parents.length || (google && m.threadId))
    .map((m) => ({ threadId: m.threadId, ids: m.parents }))
}

/** The account's Snoozed folder, made the first time a conversation is snoozed. */
export async function snoozeFolder(account) {
  const known = await folderFor(account, 'snoozed')
  if (known) return known
  const client = await imap(account)
  for (const name of SNOOZED) {
    const made = await client.mailboxCreate(name).catch((error) => {
      // Offline, outbox.js makes it once the server answers.
      if (reach.unreachable(error)) throw error
      log.warn('imap: could not make a folder', { ...about(account), name, error })
      return null
    })
    if (made) {
      await folders(account)
      return made.path
    }
  }
  throw new Error(t('{account} would not let Dispatch make a Snoozed folder.', { account: account.email }))
}

/** Whether `path` is the folder `folder` or one inside it, folders being separated by `delimiter`. */
const within = (path, folder, delimiter) => path === folder || path.startsWith(folder + delimiter)

/**
 * The account's folders, as listed now, and the character the server puts between a folder and the one it is in; while
 * its server cannot be reached, as last listed.
 */
export async function folderTree(account) {
  const list = await folders(account)
  const client = await clients.get(account.id)?.catch(() => null)
  const delimiter =
    (client?.usable && client.namespace?.delimiter) ||
    cache.folderDelimiter(account.id) ||
    (client?.usable && (await client.list()).find((f) => f.delimiter)?.delimiter) ||
    '/'
  return { list, delimiter }
}

/** The account's folders as last listed, or as changed since while its server could not be reached. */
export const keptFolders = (account) => folderCache.get(account.id) ?? cache.folderList(account.id) ?? []

/** Keeps a folder list changed while the server cannot be reached, as outbox.js changes it, until it is listed again. */
export function keepFolders(account, list) {
  folderCache.set(account.id, list)
  cache.saveFolderList(account.id, list)
}

/** A folder's name as typed, which must say something and may not have the delimiter in it, as that would make it two. */
function nameOf(name, delimiter) {
  const clean = String(name ?? '').trim()
  if (!clean) throw new Error(t('A folder needs a name.'))
  if (clean.includes(delimiter)) throw new Error(t('A folder’s name can’t have “{delimiter}” in it.', { delimiter }))
  return clean
}

/**
 * A folder of the user's own, which may be renamed, moved and deleted: not Inbox, Sent, Drafts, Trash, Spam, Archive,
 * All Mail or Snoozed, nor a folder that holds one of them.
 */
function ownFolder(account, { list, delimiter }, path) {
  const folder = list.find((f) => f.path === path)
  if (!folder) throw new Error(t('{account} has no folder “{folder}”.', { account: account.email, folder: path }))
  if (list.some((f) => f.role && within(f.path, path, delimiter))) throw new Error(t('{folder} is one of the folders mail goes to by itself, so it stays as it is.', { folder: folder.name }))
  return folder
}

/** Where a folder can be made or moved to: at the top (null), in the inbox, except on Gmail, or in a folder of the user's own. */
function parentOf(account, { list }, parent) {
  if (parent == null || parent === '') return null
  const folder = list.find((f) => f.path === parent)
  if (!folder) throw new Error(t('{account} has no folder “{folder}”.', { account: account.email, folder: parent }))
  if (folder.role && (folder.role !== 'inbox' || account.kind === 'google'))
    throw new Error(folder.role === 'inbox' ? t('Folders can’t go in the inbox here.') : t('Folders can’t go in {folder}.', { folder: folder.name }))
  return folder.path
}

/** The folder a new one named `name` would be, in the folder `parent` or at the top, as the list shows it: { path, name, role, parent }. */
export function newFolder(account, tree, name, parent = null) {
  const inside = parentOf(account, tree, parent)
  const clean = nameOf(name, tree.delimiter)
  const path = [inside, clean].filter(Boolean).join(tree.delimiter)
  if (tree.list.some((f) => f.path.toLowerCase() === path.toLowerCase())) throw new Error(t('There is a folder “{folder}” already.', { folder: path }))
  return { path, name: clean, role: null, parent: inside }
}

/** Makes a folder named `name`, in the folder `parent` or at the top; returns its path. */
export async function makeFolder(account, name, parent = null) {
  return makeFolderOnServer(account, newFolder(account, await folderTree(account), name, parent).path)
}

/** Makes the folder `path`, as newFolder says it, on the server; returns its path there. */
export async function makeFolderOnServer(account, path) {
  const made = await (await imap(account)).mailboxCreate(path)
  await folders(account)
  log.info('imap: made a folder', about(account))
  return made?.path ?? path
}

/**
 * What renaming a folder of the user's own to `name`, and with `parent` moving it into that folder or with `parent` null
 * to the top, would make of it: its new path, name and the folder it is in, and the paths of it and the folders in it
 * before and after, [{ from, to }], as IMAP renames those too.
 */
export function renamedFolder(account, tree, path, { name, parent } = {}) {
  const { list, delimiter } = tree
  const folder = ownFolder(account, tree, path)
  const inside = parent === undefined ? (folder.parent ?? null) : parentOf(account, tree, parent)
  if (inside && within(inside, path, delimiter)) throw new Error(t('A folder can’t go inside itself.'))
  const clean = nameOf(name ?? folder.name, delimiter)
  const to = [inside, clean].filter(Boolean).join(delimiter)
  if (to === path) return { path, name: folder.name, parent: folder.parent ?? null, moved: [] }
  // Only the case may change, as when “clients” becomes “Clients”.
  if (list.some((f) => f.path.toLowerCase() === to.toLowerCase() && f.path !== path)) throw new Error(t('There is a folder “{folder}” already.', { folder: to }))
  const moved = list.filter((f) => within(f.path, path, delimiter)).map((f) => ({ from: f.path, to: to + f.path.slice(path.length) }))
  return { path: to, name: clean, parent: inside, moved }
}

/**
 * Renames a folder of the user's own, as renamedFolder says; the copy on this Mac moves their messages with them.
 * Returns the folder's new path, and the folders' paths before and after, [{ from, to }].
 */
export async function renameFolder(account, path, change = {}) {
  const tree = await folderTree(account)
  const { path: to, moved } = renamedFolder(account, tree, path, change)
  if (to === path) return { path, moved: [] }
  await renameFolderOnServer(account, path, to)
  cache.renameFolder(account.id, path, to, tree.delimiter)
  await folders(account)
  log.info('imap: renamed a folder', { ...about(account), folders: moved.length })
  return { path: to, moved }
}

/** Renames the folder `from` to `to` on the server only, as when the copy was renamed while it could not be reached. */
export async function renameFolderOnServer(account, from, to) {
  // With the inbox open, no request has the folder open on this connection while it goes.
  await inMailbox(account, 'INBOX', (client) => client.mailboxRename(from, to))
}

/** The folders in `path`, itself first, deepest last. */
const subtree = ({ list, delimiter }, path) =>
  list
    .filter((f) => within(f.path, path, delimiter))
    .map((f) => f.path)
    .sort((a, b) => a.split(delimiter).length - b.split(delimiter).length)

/**
 * The folder and those in it: how many there are, and how many messages they hold; offline, as many as the copy has.
 * A folder of the user's own, or with `own` false any, such as Trash before Clear Trash.
 */
export async function folderSize(account, path, { own = true } = {}) {
  const tree = await folderTree(account)
  if (own) ownFolder(account, tree, path)
  const inside = subtree(tree, path)
  const kept = () => ({ folders: inside.length, messages: inside.reduce((sum, p) => sum + cache.count(account.id, p), 0) })
  if (reach.isDown(account.id)) return kept()
  try {
    const client = await imap(account)
    let messages = 0
    for (const p of inside) messages += (await client.status(p, { messages: true }))?.messages ?? 0
    return { folders: inside.length, messages }
  } catch (error) {
    if (!reach.unreachable(error)) throw error
    return kept()
  }
}

/** The paths deleting a folder of the user's own takes, it and those in it, the deepest first. */
export function doomedFolders(account, tree, path) {
  ownFolder(account, tree, path)
  return subtree(tree, path).reverse()
}

/**
 * Deletes a folder of the user's own and those in it, the deepest first, as some hosts won't delete a folder that has others
 * in it. Their messages go with them, but on Gmail, where a folder is a label, they stay in All Mail. Returns the paths deleted.
 */
export async function deleteFolder(account, path) {
  const doomed = doomedFolders(account, await folderTree(account), path)
  await deleteFoldersOnServer(account, doomed, (p) => cache.dropFolder(account.id, p))
  log.info('imap: deleted a folder', { ...about(account), folders: doomed.length })
  return doomed
}

/** Deletes the folders `paths` on the server, in that order, telling `gone` of each. */
export async function deleteFoldersOnServer(account, paths, gone = () => {}) {
  await inMailbox(account, 'INBOX', async (client) => {
    for (const p of paths) {
      await client.mailboxDelete(p).catch((error) => {
        // Exchange answers so for a folder with others in it that it doesn't list, such as Teams' in its own folders.
        if (/inferiors/i.test(error.responseText ?? '')) throw new Error(t('{account}’s server won’t delete {folder}: it holds folders the server doesn’t show.', { account: account.email, folder: p }))
        throw error
      })
      gone(p)
    }
  })
  await folders(account)
}

async function roleOf(account, path) {
  const list = folderCache.get(account.id) ?? (await folders(account))
  return list.find((f) => f.path === path)?.role ?? null
}

/**
 * The newest messages up to sequence number `end`, and where the next older page ends; or with `oldest` the oldest after
 * the UID `end` ("after:uid"), as mail moved away from the start of the folder moves the sequence numbers after it, and
 * the cursor of the next page. With how many come after the page, of `size` messages.
 */
export function page(account, path, end, oldest = false, size = PAGE) {
  return inMailbox(account, path, async (client) => {
    // A mailbox that stayed open may have grown since; NOOP brings its count up to date before the first page.
    if (end == null) await client.noop()
    const exists = client.mailbox.exists
    if (oldest) {
      if (exists < 1) return { messages: [], next: null, left: 0 }
      const from = end == null ? 1 : Number(String(end).slice('after:'.length)) + 1
      const uids = ((await client.search({ uid: `${from}:*` }, { uid: true })) || []).filter((uid) => uid >= from).sort((a, b) => a - b)
      const these = uids.slice(0, size)
      if (!these.length) return { messages: [], next: null, left: 0 }
      const fetched = await client.fetchAll(these.join(','), SUMMARY, { uid: true })
      const left = uids.length - these.length
      return { messages: await summaries(account, path, fetched), next: left ? `after:${these.at(-1)}` : null, left }
    }
    const last = Math.min(end ?? exists, exists)
    if (last < 1) return { messages: [], next: null, left: 0 }
    const first = Math.max(1, last - size + 1)
    const fetched = await client.fetchAll(`${first}:${last}`, SUMMARY)
    return { messages: await summaries(account, path, fetched), next: first > 1 ? first - 1 : null, left: first - 1 }
  })
}

/**
 * Searches, newest first, in the folders the query's `in:` names, or else in the folder `path` and wherever else mail is kept:
 * All Mail on Gmail, which reads the query itself; Inbox, Done and Sent elsewhere, where query.js makes IMAP SEARCH of it,
 * `me` there being one of `own`, the account's addresses. A message in two of the folders shows once, from the first, so
 * what is in the folder being looked at acts from there.
 */
export async function search(account, path, query, own = [], most = PAGE) {
  return (await searchPage(account, path, query, null, own, most)).messages
}

/**
 * A page of what `search` finds, the newest `most` of all its folders together, or with `at` the next: "imap:" and, by
 * folder, the UID it goes on below, null for from its newest; a folder done with is left out. Each folder gives its
 * newest `most` below that, of which the page takes those as new as the page's oldest, from each folder's newest down
 * to the first it leaves, which comes again on a later page. So the pages go back in time across the folders, as long
 * as each folder's UIDs do, and a message in two of them, being as old in both, comes on one page. Also the cursor of
 * the next page, and how many come after this one.
 */
export async function searchPage(account, path, query, at = null, own = [], most = PAGE) {
  const google = account.kind === 'google'
  const { text } = scope(query)
  const below = at ? JSON.parse(String(at).slice('imap:'.length)) : null
  const pages = []
  for (const { path: folder, also } of await searchFolders(account, path, query)) {
    if (below && !(folder in below)) continue
    const raw = [forGmail(text), also].filter(Boolean).join(' ')
    const page = await findIn(account, folder, google ? (raw ? { gmraw: raw } : { all: true }) : toCriteria(text, new Date(), own), below?.[folder], most)
    pages.push({ folder, ...page })
  }
  const newest = (a, b) => b.date.localeCompare(a.date) || b.uid - a.uid
  const all = pages.flatMap((p) => p.messages)
  const taken = new Set(all.toSorted(newest).slice(0, most))
  // A copy of one taken goes with it, so it doesn't come again on the next page.
  const ids = new Set([...taken].map((m) => m.messageId).filter(Boolean))
  for (const m of all) if (m.messageId && ids.has(m.messageId)) taken.add(m)
  const shown = []
  const next = {}
  let left = 0
  for (const { folder, messages, left: unfetched } of pages) {
    const run = messages.toSorted((a, b) => b.uid - a.uid)
    const upTo = run.findIndex((m) => !taken.has(m))
    const these = upTo === -1 ? run : run.slice(0, upTo)
    shown.push(...these)
    const rest = unfetched + run.length - these.length
    if (rest) (next[folder] = these.length ? these.at(-1).uid : (below?.[folder] ?? null)), (left += rest)
  }
  // A message in two of the folders shows once, from the first.
  const seen = new Set()
  const messages = shown.filter((m) => !m.messageId || (!seen.has(m.messageId) && seen.add(m.messageId))).sort(newest)
  return { messages, next: left ? `imap:${JSON.stringify(next)}` : null, left }
}

/**
 * Where a search looks: the folders the query's `in:` names, or else the folder `path` and, `wide`, every other folder
 * but Spam and Trash, as the copy on this Mac can; else All Mail on Gmail, Inbox, Done and Sent elsewhere.
 * Each is { path, also, outOf }, `also` what Gmail has to be told besides: it has no Done folder, only mail out of the inbox,
 * which is the mail of All Mail that is not also in the folder `outOf`.
 */
export async function searchFolders(account, path, query, { wide = false } = {}) {
  const google = account.kind === 'google'
  const list = folderCache.get(account.id) ?? (await folders(account))
  const { places, without } = scope(query)
  const named = (place) =>
    list.find((f) => f.role === place) ?? list.find((f) => [f.name, f.path].some((n) => n.toLowerCase() === place.toLowerCase()))
  // All Mail on Gmail has everything but Spam and Trash; Starred elsewhere is a view of other folders.
  const kept = list.filter((f) => (google ? f.role === 'all' : !['starred', 'spam', 'trash'].includes(f.role)))
  const binned = list.filter((f) => ['spam', 'trash'].includes(f.role))
  const where = (places ?? [null]).flatMap((place) => {
    if (!place && wide) return [{ path }, ...kept.map((f) => ({ path: f.path }))]
    if (!place) return [path, ...(google ? ['all'] : ['inbox', 'archive', 'sent']).map((role) => named(role)?.path)].map((p) => ({ path: p }))
    if (google && place === 'archive') return [{ path: named('all')?.path, also: '-in:inbox', outOf: 'INBOX' }]
    if (place === 'anywhere') return [...kept, ...binned].map((f) => ({ path: f.path }))
    const folder = named(place)
    if (!folder) throw new Error(t('{account} has no folder “{folder}”.', { account: account.email, folder: place }))
    return [{ path: folder.path }]
  })
  const ruledOut = new Set(without.map((place) => named(place)?.path))
  return where.filter((w, i) => w.path && !ruledOut.has(w.path) && where.findIndex((v) => v.path === w.path) === i)
}

/**
 * The whole conversation a thread in `path` belongs to, oldest first: found by Gmail's or the host's thread ID,
 * or else by the Message-IDs `ids` its messages have and refer to. Beside the folder itself it looks in All Mail on Gmail,
 * and elsewhere in Sent and Archive, where the replies and the earlier messages are.
 */
export async function conversation(account, path, { threadId, ids }) {
  const found = []
  for (const folder of await conversationFolders(account, path)) found.push(...(await inConversation(account, folder, { threadId, ids })))
  // A message in the folder and in All Mail, or in two folders, shows once, from where it was found first.
  const seen = new Set()
  return found
    .filter((m) => !m.messageId || (!seen.has(m.messageId) && seen.add(m.messageId)))
    .sort((a, b) => a.date.localeCompare(b.date) || a.uid - b.uid)
}

/** Where a conversation in `path` is looked for: there, and in All Mail on Gmail, elsewhere in Sent, Archive and Drafts. */
export async function conversationFolders(account, path) {
  const others = account.kind === 'google' ? ['all'] : ['sent', 'archive', 'drafts']
  return [...new Set([path, ...(await Promise.all(others.map((role) => folderFor(account, role))))].filter(Boolean))]
}

/** The messages of a conversation that are in `folder`, found by its thread ID or the Message-IDs `ids` its messages have and answer. */
export function inConversation(account, folder, { threadId, ids = [] }) {
  const byId = ids.slice(0, 40).flatMap((id) => [{ header: { 'message-id': id } }, { header: { references: id } }, { header: { 'in-reply-to': id } }])
  if (!threadId && !byId.length) return []
  return findIn(account, folder, threadId ? { threadId } : { or: byId }).then((found) => found.messages)
}

/** The messages in `folder` that came through a list, by its List-Id; the host's search finds the ID among the header's words. */
export async function inList(account, folder, id) {
  return (await findIn(account, folder, { header: { 'list-id': id } })).messages.filter((m) => m.list === id)
}

/**
 * The newest `most` of the messages in `folder` that match an ImapFlow search query, or those with a UID below `below`; how many
 * older ones there are, and the lowest UID of those found.
 */
function findIn(account, folder, query, below = null, most = PAGE) {
  return inMailbox(account, folder, async (client) => {
    const uids = ((await client.search(query, { uid: true })) || []).filter((uid) => !below || uid < below).sort((a, b) => a - b)
    const these = uids.slice(-most)
    const messages = these.length ? await summaries(account, folder, await client.fetchAll(pack(these), SUMMARY, { uid: true })) : []
    return { messages, left: uids.length - these.length, lowest: these[0] ?? null }
  })
}

/** UIDs as the shortest IMAP set: [1, 2, 3, 7] as 1:3,7. A long list of them would make a command longer than some hosts take. */
export function pack(uids) {
  const sorted = [...new Set(uids)].sort((a, b) => a - b)
  const parts = []
  for (let i = 0; i < sorted.length; i++) {
    const start = sorted[i]
    while (sorted[i + 1] === sorted[i] + 1) i++
    parts.push(start === sorted[i] ? String(start) : `${start}:${sorted[i]}`)
  }
  return parts.join(',')
}

/**
 * The messages in the inbox with a UID above `uid`, as the copy keeps them, if its UIDVALIDITY is still `uidvalidity`;
 * else none. Answers with the inbox's UIDVALIDITY and UIDNEXT too, as strings and a number.
 */
export function arrivedSince(account, uidvalidity, uid) {
  return inMailbox(account, 'INBOX', async (client) => {
    // UIDNEXT as SELECT said it may be old by now; after NOOP, STATUS says what it is.
    await client.noop()
    const status = await client.status('INBOX', { uidNext: true, uidValidity: true, messages: true })
    const now = { uidvalidity: String(status.uidValidity), uidNext: Number(status.uidNext) }
    if (now.uidvalidity !== uidvalidity || !status.messages || now.uidNext <= uid + 1) return { ...now, messages: [] }
    const fetched = await client.fetchAll(`${uid + 1}:*`, SUMMARY, { uid: true })
    // `n:*` always names the newest message, even one below n.
    return { ...now, messages: await summaries(account, 'INBOX', fetched.filter((m) => m.uid > uid && m.envelope), { full: true }) }
  })
}

/**
 * Messages as the list shows them. With `full`, as the copy on this Mac keeps them, also with whom they were copied to,
 * and whether they have attachments: a message with attachments is, nearly always, multipart/mixed.
 */
export function summaries(account, folder, fetched, { full = false } = {}) {
  const wokeAt = new Map(woken().filter((w) => w.accountId === account.id && w.folder === folder).map((w) => [w.messageId, w.at]))
  return Promise.all(
    fetched.map(async (m) => ({
      id: `${account.id}:${folder}:${m.uid}`,
      accountId: account.id,
      folder,
      uid: m.uid,
      messageId: m.envelope?.messageId ?? null,
      // The messages this one answers, nearest last; its conversation is found through them.
      parents: [...new Set([...references(m), m.envelope?.inReplyTo].filter(Boolean))],
      threadId: m.threadId ?? null,
      from: m.envelope?.from?.[0] ?? {},
      to: m.envelope?.to ?? [],
      subject: m.envelope?.subject ?? '',
      // Arrival time, as Gmail shows it: it agrees with the order pages are fetched in, which a sender's Date header need not.
      date: arrivedAt(m),
      // A message back from snoozing sorts by when it came back, as new mail would; it keeps its own date.
      woke: wokeAt.get(m.envelope?.messageId) ?? null,
      seen: m.flags?.has('\\Seen') ?? false,
      starred: m.flags?.has('\\Flagged') ?? false,
      draft: flagsOf(m).has('\\Draft'),
      answered: m.flags?.has('\\Answered') ?? false,
      forwarded: m.flags?.has('$Forwarded') ?? false,
      ...(m.labels && { labels: ownLabels(m.labels) }),
      bulk: isBulk(account, m),
      // The list it came through, by its List-Id, which a muted list is known by.
      ...withList(m),
      snippet: await snippet(m),
      ...(full && {
        cc: m.envelope?.cc ?? [],
        bcc: m.envelope?.bcc ?? [],
        replyTo: m.envelope?.replyTo ?? [],
        attachment: /^content-type:\s*multipart\/mixed/im.test(m.headers?.toString() ?? ''),
        zone: zoneIn(m.headers?.toString() ?? ''),
      }),
    })),
  )
}

/**
 * When a message arrived, as ISO text: the server's INTERNALDATE, which ImapFlow hands on as it came when it is no date it can read,
 * else the Date header, else the start of 1970, so that one such message does not fail the whole fetch it is in.
 */
const arrivedAt = (m) => {
  for (const when of [m.internalDate, m.envelope?.date]) {
    const date = new Date(when ?? NaN)
    if (!Number.isNaN(date.getTime())) return date.toISOString()
  }
  return new Date(0).toISOString()
}

const withList = (m) => {
  const list = listIdOf(m.headers?.toString() ?? '')
  return list ? { list } : {}
}

/**
 * A message's flags, with \\Draft for a draft Gmail labels so: in All Mail, where a conversation's messages are found,
 * Gmail gives a draft no \\Draft flag, only its label.
 */
export function flagsOf(m) {
  const flags = new Set(m.flags ?? [])
  if ([...(m.labels ?? [])].some((l) => l === '\\Draft' || l === '\\Drafts')) flags.add('\\Draft')
  return flags
}

/** The labels of the user's own of a Gmail message, by their folders' paths: not Gmail's \\Inbox, \\Important and the like. */
export const ownLabels = (labels) => [...labels].filter((l) => !l.startsWith('\\')).sort()

function isBulk(account, m) {
  const from = m.envelope?.from?.[0]?.address?.toLowerCase() ?? ''
  return from !== account.email && (BULK.test(m.headers?.toString() ?? '') || ROBOT.test(from))
}

/**
 * The sender's offset from UTC as their Date header gives it, "+0200", or '' where it gives none: "-0000" says it is
 * unknown, and of the zone names RFC 822 allowed only UT and GMT are still sent, both "+0000".
 */
export function zoneIn(headers) {
  const zone = headers.match(/^date:.*\s([+-]\d{4}|UTC?|GMT)\s*(?:\([^)]*\)\s*)?$/im)?.[1]?.toUpperCase() ?? ''
  return zone === '-0000' ? '' : /^[+-]/.test(zone) ? zone : zone && '+0000'
}

function references(m) {
  const header = m.headers?.toString().match(/^references:(.*(?:\r?\n[ \t].*)*)/im)?.[1] ?? ''
  return header.match(/<[^<>\s]+>/g) ?? []
}

const snippet = async (m) => (await bodyText(m)).replace(/\s+/g, ' ').trim().slice(0, 240)

/**
 * The files a message carries, from its BODYSTRUCTURE: [{ name, size, type }], as the reader lists them, so without
 * the images an HTML part shows inline (the parts of multipart/related after its first) and an invitation's calendar part.
 */
export function filesIn(part, inline = false) {
  if (!part) return []
  if (part.childNodes) return part.childNodes.flatMap((child, i) => filesIn(child, inline || (part.type === 'multipart/related' && i > 0)))
  const name = part.dispositionParameters?.filename ?? part.parameters?.name
  // Apple Mail sends files as inline parts with a name, which the reader lists too.
  const attached = part.disposition === 'attachment' || (!inline && Boolean(name))
  if (!attached || (!name && part.type === 'text/calendar')) return []
  // A part's size is that of its encoding; base64 takes four bytes for three.
  const size = part.encoding === 'base64' ? Math.floor((part.size ?? 0) * 0.75) : (part.size ?? 0)
  return [{ name: name ?? 'attachment', size, type: part.type }]
}

/** The part of a message that is its HTML, from its BODYSTRUCTURE, or null: in multipart/alternative the HTML one, never an attachment. */
export function htmlPart(part) {
  if (!part || part.disposition === 'attachment') return null
  if (part.childNodes) {
    for (const child of part.childNodes) {
      const found = htmlPart(child)
      if (found) return found
    }
    return null
  }
  // A message that is one part has it as part 1.
  return part.type === 'text/html' ? { ...part, part: part.part ?? '1' } : null
}

/**
 * The HTML of messages on a connection with their folder open, by UID: decoded, without the images it shows from its
 * other parts, and '' for a message without HTML or with more than HTML_MOST of it.
 */
export async function htmlOf(client, uids) {
  const html = new Map(uids.map((uid) => [uid, '']))
  const parts = new Map()
  for (const m of await client.fetchAll(pack(uids), { uid: true, bodyStructure: true }, { uid: true })) {
    const part = htmlPart(m.bodyStructure)
    if (part && (part.size ?? 0) <= HTML_MOST) parts.set(m.uid, part)
  }
  // Messages whose HTML is the same part are fetched together.
  const byPart = Map.groupBy(parts.keys(), (uid) => parts.get(uid).part)
  for (const [key, list] of byPart) {
    for (const m of await client.fetchAll(pack(list), { uid: true, bodyParts: [{ key, maxLength: HTML_MOST }] }, { uid: true })) {
      const body = m.bodyParts?.values().next().value
      const part = parts.get(m.uid)
      if (!body || !part) continue
      const headers = `Content-Type: text/html; charset="${part.parameters?.charset ?? 'utf-8'}"\r\nContent-Transfer-Encoding: ${part.encoding ?? '7bit'}\r\n\r\n`
      const parsed = await simpleParser(Buffer.concat([Buffer.from(headers), body])).catch(() => null)
      html.set(m.uid, parsed?.html || '')
    }
  }
  return html
}

/** The Content-ID of a part without its angle brackets, in lower case, as `cid:` names it. */
const contentId = (part) => part.id?.replace(/^<|>$/g, '').trim().toLowerCase() || null

/** The image parts of a message that its HTML names by `cid:` and mailparser shows (image/png and the like, not image/svg+xml), from its BODYSTRUCTURE, within IMAGE_MOST each and IMAGES_MOST all told. */
export function imageParts(part, html) {
  const lower = html.toLowerCase()
  const found = []
  const walk = (p) => {
    if (p.childNodes) return p.childNodes.forEach(walk)
    const cid = contentId(p)
    if (!cid || !/^image\/\w+$/i.test(p.type ?? '') || (p.size ?? 0) > IMAGE_MOST) return
    if (found.some((f) => f.cid === cid) || !(lower.includes(`cid:${cid}`) || lower.includes(`cid:${encodeURIComponent(cid)}`))) return
    found.push({ cid, part: p.part ?? '1', type: p.type, encoding: p.encoding ?? '7bit', size: p.size ?? 0 })
  }
  if (part) walk(part)
  let total = 0
  return found.filter((f) => (total += f.size) <= IMAGES_MOST)
}

/**
 * The images the HTML of messages shows from their own parts, on a connection with their folder open: `wanting` is
 * [{ uid, html }], and the answer maps each UID to [{ cid, type, data }], decoded; empty for a message with none.
 * Remote images are not fetched: only parts of the message itself.
 */
export async function imagesOf(client, wanting) {
  const images = new Map(wanting.map((w) => [w.uid, []]))
  const html = new Map(wanting.map((w) => [w.uid, w.html]))
  const parts = new Map()
  for (const m of await client.fetchAll(pack(wanting.map((w) => w.uid)), { uid: true, bodyStructure: true }, { uid: true })) {
    const found = imageParts(m.bodyStructure, html.get(m.uid) ?? '')
    if (found.length) parts.set(m.uid, found)
  }
  // Messages with the same parts are fetched together.
  const byParts = Map.groupBy(parts.keys(), (uid) => parts.get(uid).map((p) => p.part).join(','))
  for (const [keys, list] of byParts) {
    const bodyParts = keys.split(',').map((key) => ({ key }))
    for (const m of await client.fetchAll(pack(list), { uid: true, bodyParts }, { uid: true })) {
      for (const p of parts.get(m.uid) ?? []) {
        const body = m.bodyParts?.get(p.part)
        if (!body) continue
        const data = p.encoding.toLowerCase() === 'base64' ? Buffer.from(body.toString('latin1'), 'base64') : body
        if (data.length <= IMAGE_MOST) images.get(m.uid).push({ cid: p.cid, type: p.type, data })
      }
    }
  }
  return images
}

/** The plain text of a message fetched with the start of its body, as SUMMARY and BODY fetch it. */
export async function bodyText(m) {
  const text = m.bodyParts?.values().next().value
  if (!text) return ''
  // The content-type headers tell the parser how the truncated body is encoded and split into parts.
  // Some servers leave out the blank line that ends them, without which the body would read as more headers.
  const headers = (m.headers?.toString() ?? '').trimEnd()
  const parsed = await simpleParser(Buffer.concat([Buffer.from(`${headers}\r\n\r\n`), text]), PARSING).catch(() => null)
  // HTML mail's text names its images and links in brackets, which say nothing; a mailto link's is the bare address.
  return (parsed?.text ?? '').replace(/\[(?:(?:https?|mailto|cid):[^\]]*|[^\s[\]@]+@[^\s[\]]+)\]/g, '')
}

// A delivery report's part stays an attachment, for bounce.js, rather than showing as text at the end of the message.
const PARSING = { keepDeliveryStatus: true }

/**
 * The full message, parsed, with its `flags`, which opening marks as read; a `peek`, fetching it ahead of being opened, does not. Mail signed
 * or encrypted with S/MIME or PGP is parsed as it reads inside, and `security` says what smime.js or pgp.js found; null
 * for other mail.
 */
export function message(account, path, uid, { peek = false } = {}) {
  return inMailbox(account, path, async (client) => {
    const fetched = await client.fetchOne(String(uid), { source: true, flags: true }, { uid: true })
    if (!fetched?.source) throw new Error(t('This message is gone; it may have been moved.'))
    if (!peek && !fetched.flags?.has('\\Seen')) {
      await client.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true })
      cache.setFlag(account.id, path, [Number(uid)], '\\Seen', true)
    }
    const keys = smimeIdentities()
    const opened = await smime.open(fetched.source, { keys, anchors: keys.flatMap((k) => k.certificates.slice(1)) })
    // A signature that holds brings the certificate to encrypt mail to its signer with.
    if (opened.signer) learn(opened.signer)
    // Its flags go with it, which say whether a read receipt was sent for it.
    const { flags } = fetched
    if (opened.security) return withKeys(Object.assign(await simpleParser(opened.source, PARSING), { security: opened.security, flags }))
    const own = pgpIdentities()
    const { source, security, autocrypt, gossip } = await pgp.open(fetched.source, { keys: own.map((k) => k.key), keysFor: (address) => [...keysOf(address), ...own.filter((k) => k.addresses.includes(address)).map((k) => k.publicKey)] })
    // So does an Autocrypt header, for PGP.
    if (autocrypt) await learnKey(autocrypt.address, autocrypt.key)
    // And the keys of the others it went to, which it says in the Autocrypt-Gossip headers inside.
    for (const { address, key } of gossip) await learnGossip(address, key)
    return withKeys(Object.assign(await simpleParser(source, PARSING), { security, flags }))
  })
}

/** The message, having kept the key a file attached to it, a .asc, brings for its sender. */
async function withKeys(parsed) {
  await learnKeyFiles(parsed.from?.value?.[0]?.address?.toLowerCase(), parsed.attachments)
  return parsed
}

/** The message as it came, headers and all, without marking it read. */
export function source(account, path, uid) {
  return inMailbox(account, path, async (client) => {
    const fetched = await client.fetchOne(String(uid), { source: true }, { uid: true })
    if (!fetched?.source) throw new Error(t('This message is gone; it may have been moved.'))
    return sourceText(fetched.source)
  })
}

/** A message's bytes as text to read: UTF-8, or where they are not, as 8-bit mail in an older charset is, Windows-1252, which has ä and é where UTF-8 shows �. */
export function sourceText(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

/**
 * Every message in `path`, or those with `uids`, as it came, with `internalDate` and `flags`, without marking them read: over a
 * connection of its own, so that reading out a large folder holds up nothing else.
 */
export async function* sources(account, path, uids) {
  const client = await connection(account)
  try {
    const lock = await client.getMailboxLock(path, { readOnly: true })
    try {
      if (!client.mailbox.exists || uids?.length === 0) return
      yield* client.fetch(uids ? pack(uids) : '1:*', { uid: true, source: true, internalDate: true, flags: true }, { uid: Boolean(uids) })
    } finally {
      lock.release()
    }
  } finally {
    await client.logout().catch(() => {})
  }
}

/**
 * Puts mail from files into `path`, as mailfiles.js reads it: each message read and flagged as it was, dated as it was
 * sent, but none whose Message-ID its folder has already, so that importing a file again adds only what is new. Over a
 * connection of its own, like `sources`. `onProgress(imported)` hears of each one. One the server refuses is counted in
 * `failed`; a connection lost ends the import, saying how far it got.
 *
 * Messages with `folders`, from Outlook's archives, go into a folder named after the file, `name`, with the archive's
 * folders made again in it: inside `path` where that is a folder of the user's own, else at the top, as folders cannot go
 * in Inbox, Sent and the others. A folder of that name already there is used again. Its path is answered as `folder`,
 * and as `shown` the folder in it that took the most mail.
 */
export async function importInto(account, path, messages, { onProgress, name } = {}) {
  const client = await connection(account)
  const counts = { imported: 0, skipped: 0, failed: 0 }
  const into = new Map() // folder → how many went in
  let archive
  try {
    const list = await client.list()
    const there = new Set(list.map((f) => f.path))
    const delimiter = list.find((f) => f.path === path)?.delimiter ?? list.find((f) => f.delimiter)?.delimiter ?? '/'
    const shown = list.find((f) => f.path === path)
    const own = shown && !shown.specialUse && shown.path.toUpperCase() !== 'INBOX' && !SNOOZED.includes(shown.name)
    // A folder's name may not have the delimiter in it, which would make it two.
    const clean = (folder) => folder.replaceAll(delimiter, ' ').trim() || 'Folder'
    const stem = clean(String(name ?? '').replace(/\.[^.]*$/, '') || 'Imported mail')
    const folderOf = (m) => {
      if (!m.folders) return path
      archive ??= own ? `${path}${delimiter}${stem}` : stem
      return [archive, ...m.folders.map(clean)].join(delimiter)
    }

    // Each folder is made, and those it is in, which a server may otherwise leave as names that hold only folders.
    const made = async (folder) => {
      const parts = folder.split(delimiter)
      for (let i = archive ? archive.split(delimiter).length : parts.length; i <= parts.length; i++) {
        const path = parts.slice(0, i).join(delimiter)
        if (there.has(path) && !list.find((f) => f.path === path)?.flags.has('\\Noselect')) continue
        await client.mailboxCreate(path).catch((error) => {
          if (!/exist/i.test(`${error.responseText ?? ''} ${error.serverResponseCode ?? ''}`)) throw error
        })
        there.add(path)
      }
    }
    const have = new Map() // folder → Message-IDs in it
    const known = async (folder) => {
      if (have.has(folder)) return have.get(folder)
      const ids = new Set()
      if (!there.has(folder) || list.find((f) => f.path === folder)?.flags.has('\\Noselect')) {
        await made(folder)
      } else {
        await client.mailboxOpen(folder, { readOnly: true })
        if (client.mailbox.exists) for await (const m of client.fetch('1:*', { envelope: true })) if (m.envelope?.messageId) ids.add(m.envelope.messageId)
        await client.mailboxClose()
      }
      have.set(folder, ids)
      return ids
    }

    for await (const m of messages) {
      const folder = folderOf(m)
      // The archive's folder shows, even where none of its mail is at its top.
      if (archive && !have.has(archive)) await known(archive)
      const ids = await known(folder)
      if (m.messageId && ids.has(m.messageId)) {
        counts.skipped++
        continue
      }
      try {
        const flags = [m.seen && '\\Seen', m.flagged && '\\Flagged'].filter(Boolean)
        if (!(await client.append(folder, m.raw, flags, m.date))) throw new Error(t('The server did not take it.'))
        if (m.messageId) ids.add(m.messageId)
        into.set(folder, (into.get(folder) ?? 0) + 1)
        counts.imported++
        onProgress?.(counts.imported)
      } catch (error) {
        if (!client.usable) throw Object.assign(new Error(t('{n} messages were imported before {account} could no longer be reached.', { n: counts.imported, account: account.email })), counts)
        counts.failed++
        log.warn('import: a message was refused', { ...about(account), error })
      }
    }
  } finally {
    await client.logout().catch(() => {})
  }
  // The folders made show once listed again.
  if (archive) await folders(account).catch((error) => log.warn('import: could not list the folders again', { ...about(account), error }))
  log.info('import: done', { ...about(account), ...counts, archive: Boolean(archive) })
  // The folder that took the most mail is the one to show, as the archive's own folder may hold only folders.
  const most = [...into].reduce((a, b) => (b[1] > a[1] ? b : a), [archive, 0])[0]
  return archive ? { ...counts, folder: archive, shown: most } : counts
}

/** The headers that say how to unsubscribe from a message's list, without marking it read. */
export function listHeaders(account, path, uid) {
  return inMailbox(account, path, async (client) => {
    const fetched = await client.fetchOne(String(uid), { headers: ['list-unsubscribe', 'list-unsubscribe-post'] }, { uid: true })
    if (!fetched) throw new Error(t('This message is gone; it may have been moved.'))
    return fetched.headers?.toString() ?? ''
  })
}

/** Brings this connection's view of `path` up to date: a message that the watching connection saw arrive is not in it until then. */
export const refresh = (account, path) => inMailbox(account, path, (client) => client.noop())

export async function setFlag(account, path, uids, flag, value) {
  await inMailbox(account, path, async (client) =>
    answered(client, await (value ? client.messageFlagsAdd(pack(uids), [flag], { uid: true }) : client.messageFlagsRemove(pack(uids), [flag], { uid: true }))),
  )
  cache.setFlag(account.id, path, uids.map(Number), flag, value)
}

/**
 * Moves `messages` ({ uid, messageId }) to the folder with `to.role`, or to `to.path`; messages already in Trash are deleted for good.
 * Returns what `restore` needs to move them back, or null when they cannot come back.
 */
export async function move(account, path, messages, to) {
  // On Gmail, Done takes the Inbox label off, wherever it is done: moving out of a label's folder would take that label off
  // instead, and out of Starred the star, leaving the mail in the inbox. So the inbox's copies go, found by their Message-IDs;
  // without any, the mail is done already.
  if (isGmailDone(account, path, to) && (await roleOf(account, path)) !== 'snoozed') {
    const inInbox = await inMailbox(account, 'INBOX', async (client) =>
      (await Promise.all(messages.map(async (m) => ({ uid: await uidOf(client, m.messageId), messageId: m.messageId })))).filter((m) => m.uid),
    )
    return inInbox.length ? move(account, 'INBOX', inInbox, to) : null
  }
  // Gmail has no Archive folder: moving to All Mail removes the Inbox label, which is how Gmail archives.
  const destination = to.path ?? (await destinationFor(account, path, to.role))
  if (!destination) throw noFolder(account, to.role)
  const uids = pack(messages.map((m) => m.uid))
  return inMailbox(account, path, async (client) => {
    if (destination === path) {
      if (to.role === 'trash') {
        await expunge(client, messages.map((m) => m.uid))
        cache.remove(account.id, path, messages.map((m) => m.uid))
      }
      return null
    }
    const { uidMap } = await moveOn(client, uids, destination)
    // Hosts without UIDPLUS do not say where the messages went; restore then finds them by Message-ID.
    const moved = messages.map((m) => ({ was: m.uid, uid: uidMap?.get(m.uid), messageId: m.messageId }))
    cache.copy(account.id, path, destination, moved.map((m) => ({ from: m.was, to: m.uid })))
    return { accountId: account.id, from: destination, to: path, messages: moved }
  })
}

/**
 * Whether a move is Done on Gmail from somewhere other than the inbox: from a label's folder, Starred or Important. Snoozed
 * mail is out of the inbox, and is done by leaving Snoozed.
 */
export const isGmailDone = (account, path, to) => account.kind === 'google' && to.role === 'archive' && !to.path && path !== 'INBOX'

/** Deletes every message in `path` for good, as Clear Trash does, and returns how many went. */
export async function emptyFolder(account, path) {
  return inMailbox(account, path, async (client) => {
    const uids = (await client.search({ all: true }, { uid: true })) || []
    if (uids.length) await expunge(client, uids)
    cache.remove(account.id, path, uids)
    return uids.length
  })
}

/**
 * Adds Gmail labels to conversations and takes others off, by their folders' paths, without moving them: each conversation,
 * { threadId, ids }, is found in All Mail by Gmail's thread ID or else its messages' Message-IDs, so every message of it
 * gets them, as Gmail labels a conversation. A label taken off takes the conversation out of that label's folder.
 */
export async function label(account, conversations, { add = [], remove = [] }) {
  if (account.kind !== 'google') throw new Error(t('{account} has folders, not labels.', { account: account.email }))
  const all = await folderFor(account, 'all')
  if (!all) throw new Error(t('{account} has no All Mail.', { account: account.email }))
  await inMailbox(account, all, async (client) => {
    const uids = []
    for (const { threadId, ids = [] } of conversations) {
      const byId = ids.filter(Boolean).map((id) => ({ header: { 'message-id': id } }))
      const query = threadId ? { threadId } : byId.length > 1 ? { or: byId } : byId[0]
      if (query) uids.push(...((await client.search(query, { uid: true })) || []))
    }
    if (!uids.length) return
    if (add.length) answered(client, await client.messageFlagsAdd(pack(uids), add, { uid: true, useLabels: true }))
    if (remove.length) answered(client, await client.messageFlagsRemove(pack(uids), remove, { uid: true, useLabels: true }))
  })
  cache.label(account.id, conversations, { add, remove })
}

/** Moves messages back to where `move` took them from, and returns their UIDs there as { was, uid }. */
export async function restore(account, { from, to, messages }) {
  // On Gmail, archived mail is still in All Mail; it goes back by getting its label again, not by leaving All Mail.
  const role = await roleOf(account, to)
  const label = account.kind === 'google' && from === (await folderFor(account, 'all')) && (role === 'inbox' || role === null) ? (role === 'inbox' ? '\\Inbox' : to) : null
  const restored = await inMailbox(account, from, async (client) => {
    const located = await Promise.all(messages.map(async (m) => ({ ...m, uid: m.uid ?? (await uidOf(client, m.messageId)) })))
    const present = located.filter((m) => m.uid)
    if (!present.length) return []
    const uids = pack(present.map((m) => m.uid))
    if (label) {
      answered(client, await client.messageFlagsAdd(uids, [label], { uid: true, useLabels: true }))
      return present.map((m) => ({ was: m.was, from: m.uid, messageId: m.messageId }))
    }
    const { uidMap } = await moveOn(client, uids, to)
    return present.map((m) => ({ was: m.was, from: m.uid, uid: uidMap?.get(m.uid), messageId: m.messageId }))
  })
  if (restored.some((m) => !m.uid)) {
    await inMailbox(account, to, async (client) => {
      for (const m of restored) m.uid ??= await uidOf(client, m.messageId)
    })
  }
  // With a label the message stays in All Mail as well.
  cache.copy(account.id, from, to, restored.map((m) => ({ from: m.from, to: m.uid })), { keep: Boolean(label) })
  return restored.map(({ was, uid }) => ({ was, uid: uid ?? null }))
}

/**
 * Moves messages, by their UIDs as an IMAP set, from the folder open on `client` to `destination`, and answers with ImapFlow's
 * { uidMap } of their new UIDs, if the host says them. A host without MOVE has them copied and then deleted here, by `expunge`,
 * rather than as ImapFlow would, whose EXPUNGE could take other messages with them.
 */
async function moveOn(client, uids, destination) {
  if (has(client, 'MOVE')) {
    const result = answered(client, await client.messageMove(uids, destination, { uid: true }))
    if (result === false) throw new Error(t('The server would not move the messages.'))
    return result ?? {}
  }
  const copied = answered(client, await client.messageCopy(uids, destination, { uid: true }))
  if (!copied) throw new Error(t('The server would not move the messages.'))
  await expunge(client, uids)
  return copied
}

/**
 * Deletes messages for good, by their UIDs (a list, or an IMAP set), from the folder open on `client`; throws if the server
 * refuses. With UIDPLUS, UID EXPUNGE takes only them. Without it, EXPUNGE takes every message marked \Deleted, also those
 * another app marked and has yet to expunge itself: those lose the mark while it runs, and get it back after.
 */
async function expunge(client, uids) {
  const refused = () => new Error(t('The server would not delete the messages.'))
  if (has(client, 'UIDPLUS')) {
    if (answered(client, await client.messageDelete(typeof uids === 'string' ? uids : pack(uids), { uid: true })) === false) throw refused()
    return
  }
  const ours = new Set(typeof uids === 'string' ? expand(uids) : uids.map(Number))
  const others = ((await client.search({ deleted: true }, { uid: true })) || []).filter((uid) => !ours.has(uid))
  if (others.length && answered(client, await client.messageFlagsRemove(pack(others), ['\\Deleted'], { uid: true })) === false) throw refused()
  try {
    if (answered(client, await client.messageDelete(pack([...ours]), { uid: true })) === false) throw refused()
  } finally {
    if (others.length && client.usable) await client.messageFlagsAdd(pack(others), ['\\Deleted'], { uid: true }).catch(() => {})
  }
}

/** Whether the host has an extension, which IMAP4rev2, once enabled, has as its own: MOVE and UIDPLUS among them. */
const has = (client, name) => client.capabilities.has(name) || Boolean(client.enabled?.has('IMAP4REV2'))

/** An IMAP set of UIDs, such as 1:3,7, as a list. */
const expand = (set) =>
  String(set)
    .split(',')
    .flatMap((part) => {
      const [start, end = start] = part.split(':').map(Number)
      return Array.from({ length: end - start + 1 }, (_, i) => start + i)
    })

/**
 * ImapFlow answers a command that failed with false, also one whose connection dropped: that one throws, as the server
 * could not be reached, so that what it was to do waits rather than passing for done (see outbox.js).
 */
function answered(client, result) {
  if (result === false && !client.usable) throw Object.assign(new Error('Connection not available'), { code: 'NoConnection' })
  return result
}

/** The UID of the message with `messageId` in `path`, if it is there. */
export const uidFor = (account, path, messageId) => inMailbox(account, path, (client) => uidOf(client, messageId))

async function uidOf(client, messageId) {
  if (!messageId) return undefined
  const uids = (await client.search({ header: { 'message-id': messageId } }, { uid: true })) || []
  return uids.at(-1)
}

export async function unread(account) {
  // Once the inbox is all in the copy, which syncs as the server tells of a change there, the copy counts, offline too.
  if (cache.folder(account.id, 'INBOX')?.complete) return cache.unseen(account.id, 'INBOX')
  const client = await imap(account)
  // With the inbox open, the server answers STATUS from what this connection has seen of it, and the connection
  // only hears of new mail at its next command or once it idles again, 15 seconds after its last one. NOOP is that command.
  if (client.mailbox?.path === 'INBOX') await client.noop()
  return (await client.status('INBOX', { unseen: true }))?.unseen ?? 0
}

/**
 * Puts a message from Sent back in the inbox, unread, as a reminder: a copy of it, or on Gmail the Inbox label.
 * Returns whether the message was in Sent.
 */
export async function sentToInbox(account, messageId) {
  const sent = await folderFor(account, 'sent')
  if (!sent || !messageId) return false
  const found = await inMailbox(account, sent, async (client) => {
    const uid = await uidOf(client, messageId)
    if (!uid) return false
    if (account.kind === 'google') await client.messageFlagsAdd(String(uid), ['\\Inbox'], { uid: true, useLabels: true })
    else await client.messageCopy(String(uid), 'INBOX', { uid: true })
    return true
  })
  if (!found) return false
  await inMailbox(account, 'INBOX', async (client) => {
    await client.noop()
    const uid = await uidOf(client, messageId)
    if (uid) await client.messageFlagsRemove(String(uid), ['\\Seen'], { uid: true })
  })
  return true
}

/** Whether someone else has answered the message with `messageId`, in the inbox or wherever mail goes once done. */
export async function answeredBySomeone(account, messageId) {
  const places = ['INBOX', await folderFor(account, account.kind === 'google' ? 'all' : 'archive')].filter(Boolean)
  for (const folder of new Set(places)) {
    const found = await inConversation(account, folder, { ids: [messageId] })
    if (found.some((m) => m.messageId !== messageId && m.parents.includes(messageId) && m.from.address?.toLowerCase() !== account.email)) return true
  }
  return false
}

export async function saveToSent(account, raw) {
  const sent = await folderFor(account, 'sent')
  if (sent) await (await imap(account)).append(sent, raw, ['\\Seen'])
}

/**
 * Saves a draft to the Drafts folder, in place of its earlier version `previous` ({ folder, uid, uidvalidity }), and
 * returns where it is.
 */
export async function saveDraft(account, raw, previous) {
  const folder = await folderFor(account, 'drafts')
  if (!folder) throw noFolder(account, 'drafts')
  let { uid, uidValidity } = await (await imap(account)).append(folder, raw, ['\\Draft', '\\Seen'])
  // A host without UIDPLUS doesn't say the UID it gave; the draft is the newest with its Message-ID.
  if (!uid) {
    const messageId = messageIdOf(raw)
    if (messageId) ({ uid, uidValidity } = await inMailbox(account, folder, async (client) => ({ uid: await uidOf(client, messageId), uidValidity: client.mailbox.uidValidity })))
  }
  if (previous) await discardDraft(account, previous).catch((error) => log.warn('drafts: could not delete the earlier version', { ...about(account), error }))
  return { folder, uid: uid ?? null, ...(uid && uidValidity && { uidvalidity: String(uidValidity) }) }
}

/** The Message-ID in a message's header, if it has one. */
function messageIdOf(raw) {
  const text = Buffer.from(raw).toString('latin1')
  const end = text.search(/\r?\n\r?\n/)
  return (end < 0 ? text : text.slice(0, end)).match(/^message-id:\s*(<[^>\s]+>)/im)?.[1]
}

/**
 * Deletes a saved draft. Gmail would keep a message deleted from Drafts in All Mail, so there it goes through Trash.
 * With `uidvalidity`, only while the folder is still the one the UID was given in: in one made anew, it is another message.
 */
export async function discardDraft(account, { folder, uid, uidvalidity }) {
  if (!uid) return
  const trash = account.kind === 'google' ? await folderFor(account, 'trash') : null
  let anew = false
  const moved = await inMailbox(account, folder, async (client) => {
    if ((anew = Boolean(uidvalidity) && String(client.mailbox.uidValidity) !== String(uidvalidity))) return
    return trash ? moveOn(client, String(uid), trash) : expunge(client, [Number(uid)])
  })
  if (anew) return log.warn('drafts: the folder was made anew, so the draft is no longer there to delete', { ...about(account), folder })
  cache.remove(account.id, folder, [Number(uid)])
  // Out of Drafts it is discarded; one left in Gmail's Trash goes from there in 30 days.
  const inTrash = trash ? moved.uidMap?.get(Number(uid)) : undefined
  if (inTrash) {
    await inMailbox(account, trash, (client) => expunge(client, [inTrash])).catch((error) => log.warn('drafts: could not delete a discarded draft from Trash', { ...about(account), error }))
  }
}

const contactCache = new Map() // account id → { at, people }
const ROBOT = /^(no-?reply|do-?not-?reply|mailer-daemon|postmaster|bounce|notifications?)\b/i

/** The people in the newest 500 messages of Sent, whom the account wrote to, and of the inbox, who wrote to it, with how often. */
export async function contacts(account) {
  const cached = contactCache.get(account.id)
  if (cached && cached.at > Date.now() - 15 * 60_000) return cached.people
  const people = new Map()
  const count = (person, weight) => {
    const address = person.address?.toLowerCase()
    if (!address || address === account.email || ROBOT.test(address)) return
    const known = people.get(address) ?? { name: '', address, weight: 0 }
    known.name ||= person.name ?? ''
    known.weight += weight
    people.set(address, known)
  }
  const recent = async (path) =>
    path
      ? inMailbox(account, path, async (client) =>
          client.mailbox.exists ? client.fetchAll(`${Math.max(1, client.mailbox.exists - 499)}:*`, { envelope: true }) : [],
        )
      : []
  for (const m of await recent(await folderFor(account, 'sent'))) [...(m.envelope?.to ?? []), ...(m.envelope?.cc ?? [])].forEach((p) => count(p, 3))
  for (const m of await recent('INBOX')) (m.envelope?.from ?? []).forEach((p) => count(p, 1))
  const list = [...people.values()]
  contactCache.set(account.id, { at: Date.now(), people: list })
  return list
}

const watchers = new Map() // account id → { client, timer, failures }

/**
 * Keeps a second connection idling in the inbox and passes `onNew` the messages that arrive there, read or not (mail read
 * elsewhere is muted and filtered as any), and the inbox's
 * UIDVALIDITY, which answers with those that stay in the inbox; they are kept in the copy with their text and HTML.
 * Those that came while the connection was down, once it is made again, come the same way, with `late` set;
 * `onChange` hears of every change the server announces there: mail that arrives or goes, and flags.
 */
export function watch(account, onNew, onChange) {
  if (watchers.has(account.id)) return
  const watcher = { client: null, timer: null, failures: 0, known: null, validity: null }
  watchers.set(account.id, watcher)
  // A connection that fails again waits longer before the next try, up to ten minutes.
  const retry = (error) => {
    if (watchers.get(account.id) !== watcher) return
    watcher.client = null
    clearTimeout(watcher.timer)
    const wait = Math.min(30_000 * 2 ** watcher.failures++, 10 * 60_000)
    watcher.timer = setTimeout(start, wait)
    if (error) log.warn('watcher: could not connect', { ...about(account), retry: `${wait / 1000}s`, error })
    else log.info('watcher: connection closed', { ...about(account), retry: `${wait / 1000}s` })
  }
  // New messages are fetched one batch at a time, in the order the server announced them.
  let queue = Promise.resolve()
  async function start() {
    let client = null
    try {
      // Some hosts drop a connection that idles for long; breaking IDLE every few minutes keeps it open.
      // The server only announces mail during IDLE, which ImapFlow otherwise starts 15 seconds after the last command:
      // this connection goes back to it at once, after opening the inbox and after fetching what arrived.
      client = await connect(account, undefined, { maxIdleTime: 4 * 60_000, autoIdleDelay: 0 })
      if (watchers.get(account.id) !== watcher) return client.logout().catch(() => {})
      watcher.client = client
      client.on('close', () => retry())
      client.on('expunge', () => onChange?.(account))
      client.on('flags', () => onChange?.(account))
      // The highest UID heard of, which a connection made after this one went down starts from. New mail is fetched by UID
      // above it: by the time it is fetched, mail that left before it may have changed its sequence numbers.
      const fetchNew = async (fetch, late) => {
        // ImapFlow's answer also holds rows the server sent unasked, as a flag changed meanwhile: a UID and flags, no message.
        const found = (await fetch()).filter((m) => m.envelope)
        if (!found.length) return
        const top = found.reduce((most, m) => Math.max(most, m.uid), watcher.known ?? 0)
        const arrived = await summaries(account, 'INBOX', found, { full: true })
        log.info('watcher: new mail', { ...about(account), arrived: found.length, unread: arrived.filter((m) => !m.seen).length, ...(late && { late }) })
        // `onNew` answers with what stays in the inbox, once muted and filtered mail has left it, read or not.
        const stayed = await onNew(account, arrived, { uidvalidity: String(client.mailbox.uidValidity), ...(late && { late }) })
        // Only once it is handled: what could not be is fetched again with the next that arrives, not forgotten.
        watcher.known = top
        const kept = Array.isArray(stayed) ? arrived.filter((m) => stayed.some((s) => s.uid === m.uid)) : arrived
        await keepArrived(account, client, kept)
      }
      client.on('exists', ({ count, prevCount }) => {
        onChange?.(account)
        if (count <= prevCount) return
        queue = queue
          .then(() => fetchNew(async () => (watcher.known === null ? await client.fetchAll(`${prevCount + 1}:${count}`, SUMMARY) : (await client.fetchAll(`${watcher.known + 1}:*`, SUMMARY, { uid: true })).filter((m) => m.uid > watcher.known))))
          .catch((error) => log.warn('watcher: could not handle new mail', { ...about(account), error }))
      })
      const inbox = await client.mailboxOpen('INBOX')
      // Signed in is not yet watching: a host that lets it in and fails on the inbox goes on being tried after longer waits.
      watcher.failures = 0
      // What came while the connection before this one was down is handled as new mail is, but `late`, for it to be told of
      // only if it is recent. Not in an inbox whose UIDs have changed since: they say nothing then.
      const { known: was, validity } = watcher
      watcher.validity = String(inbox?.uidValidity)
      if (inbox?.uidNext) watcher.known = Number(inbox.uidNext) - 1
      if (was != null && validity === watcher.validity && watcher.known > was) {
        queue = queue
          .then(() => fetchNew(async () => (await client.fetchAll(`${was + 1}:*`, SUMMARY, { uid: true })).filter((m) => m.uid > was), true))
          .catch((error) => log.warn('watcher: could not handle mail that came while it was down', { ...about(account), error }))
      }
      log.info('watcher: watching the inbox', about(account))
    } catch (error) {
      // A connection made that could not open the inbox is closed, not left for the server to count against the account.
      client?.removeAllListeners('close')
      client?.logout().catch(() => {})
      retry(error)
    }
  }
  start()
}

/** Logs out every connection: the ones requests share and the ones idling in inboxes, as when Dispatch quits. */
export async function closeAll() {
  const shared = [...clients.values()]
  clients.clear()
  for (const id of [...watchers.keys()]) unwatch(id)
  await Promise.all(shared.map((pending) => pending.then((client) => client.logout()).catch(() => {})))
}

/**
 * Keeps mail that just arrived in the copy, with its text and HTML, over the connection that heard of it, which is open
 * anyway: the sync's may not be, as when the host refuses more connections, and the message then opens without asking the
 * server. Only into a copy of the same inbox (UIDVALIDITY); what can't be fetched here the sync fetches later.
 */
async function keepArrived(account, client, arrived) {
  if (!arrived.length || cache.folder(account.id, 'INBOX')?.uidvalidity !== String(client.mailbox.uidValidity)) return
  try {
    cache.put(account.id, 'INBOX', arrived)
    const uids = arrived.map((m) => m.uid)
    const bodies = new Map(uids.map((uid) => [uid, '']))
    for (const m of await client.fetchAll(pack(uids), BODY, { uid: true })) bodies.set(m.uid, (await bodyText(m)).slice(0, BODY_MOST))
    cache.putBodies(account.id, 'INBOX', bodies)
    cache.putHtml(account.id, 'INBOX', await htmlOf(client, uids))
  } catch (error) {
    log.warn('watcher: could not keep new mail', { ...about(account), error })
  }
}

function unwatch(id) {
  const watcher = watchers.get(id)
  if (!watcher) return
  watchers.delete(id)
  clearTimeout(watcher.timer)
  watcher.client?.logout().catch(() => {})
}
