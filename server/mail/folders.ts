// An account's folders: listing them with roles (including Exchange's and shared ones), and creating, renaming, sizing and deleting them.
import { encodePath } from 'imapflow/lib/tools.js'
import { graphFolders } from './graphmail.ts'
import * as cache from './cache.ts'
import * as cached from './cacheReading.ts'
import { cleaned, deletesForGood, EXCHANGE_NAMES, GMAIL_OWN, holdsFolders, OUTLOOK_ROLES, refusal, ROLE_NAMES } from './foldernames.ts'
import * as log from '../log.ts'
import * as reach from '../net/reach.ts'
import { t } from '../text/words.ts'
import { about, clients, imap, inMailbox, type MailAccount } from './imap.ts'
import type { ImapFlow, ListResponse, NamespaceObject, StatusObject } from 'imapflow'
import type { Folder, FolderSize } from '../api/mail.js'
import { phrase } from '../text/i18n.ts'

export type AccountFolder = Folder & { shared?: { role?: string | null } }

export type Tree = { list: AccountFolder[]; delimiter: string }

export const ROLES: Record<string, string> = {
  '\\Inbox': 'inbox',
  '\\Flagged': 'starred',
  '\\Sent': 'sent',
  '\\Drafts': 'drafts',
  '\\Archive': 'archive',
  '\\All': 'all',
  '\\Junk': 'spam',
  '\\Trash': 'trash',
}

// Role of another user's folder by its name (case-insensitive last path part), for servers that mark special use only
// for the owner (Dovecot gives a shared folder's special use to no one).
const NAMED_ROLES: Record<string, string[]> = {
  sent: ['sent', 'sent items', 'sent messages', 'gesendet', 'gesendete elemente', 'gesendete objekte'],
  drafts: ['drafts', 'entwürfe'],
  archive: ['archive', 'archives', 'archiv'],
  spam: ['junk', 'spam', 'junk e-mail', 'junk email', 'junk-e-mail'],
  trash: ['trash', 'deleted items', 'deleted messages', 'papierkorb', 'gelöschte elemente', 'gelöschte objekte'],
}

const roleByName = (name: string) => Object.keys(NAMED_ROLES).find((role) => NAMED_ROLES[role].includes(name.toLowerCase())) ?? null

// The folder snoozed conversations wait in, created by Dispatch; the second name is for hosts that reserve the first.
export const SNOOZED = ['Snoozed', 'Dispatch Snoozed']

/** The error for an account that has no folder with this `role`. */
export const noFolder = (account: MailAccount, role: string) => new Error(t('{account} has no {folder} folder.', { account: account.email, folder: ROLE_NAMES[role] ? t(ROLE_NAMES[role]) : role }))

export const folderCache: Map<string, AccountFolder[]> = new Map() // account id → folders

// The account's folders as last listed, in this run or the one before, with the changes waiting in the outbox.
const lastListed = (account: MailAccount): AccountFolder[] | null => folderCache.get(account.id) ?? cached.folderList(account.id)

/**
 * Who owns a folder shared by someone else: in the server's namespace of other users' folders (RFC 2342, used by
 * Dovecot and others), `owner` is the user it belongs to and `inbox` says whether it is their inbox; in a public folder
 * namespace there is no owner (`owner` null).
 */
export function sharedOf(client: ImapFlow | undefined, path: string): { owner: string | null; inbox: boolean } | null {
  const within = (namespaces: NamespaceObject[] | false | undefined) => (namespaces || []).find((n) => n.prefix && path.startsWith(n.prefix))
  const other = within(client?.namespaces?.other)
  if (other) {
    const [owner, ...rest] = path.slice(other.prefix.length).split(other.delimiter || '/')
    return { owner, inbox: rest.length === 0 }
  }
  if (within(client?.namespaces?.shared)) return { owner: null, inbox: false }
  return null
}

/** The user's rights in a shared folder as RFC 4314 MYRIGHTS letters (`lrs`: lookup, read, keep seen state), or null if the server doesn't say. */
async function rightsIn(client: ImapFlow, path: string) {
  if (!client.capabilities?.has('ACL')) return null
  let rights: string | null = null
  try {
    // A raw command needs the folder name as the host has it (modified UTF-7 on an IMAP4rev1 host); ImapFlow's own
    // commands encode it automatically.
    // ImapFlow's `exec`, which its types omit.
    const response = await (client as any).exec('MYRIGHTS', [{ type: 'STRING', value: encodePath(client, path) }], { untagged: { MYRIGHTS: async (u: { attributes?: { value?: unknown }[] }) => void (rights = String(u.attributes?.[1]?.value ?? '')) } })
    // Like ImapFlow's own commands: no other command is sent until this response is released.
    response.next()
  } catch {}
  return rights
}

// Whether queued folder creations, renames or deletions are waiting in the outbox for an account (see holdFolders in outbox.ts).
let foldersWait: (accountId: string) => boolean = (): boolean => false
export const holdFolders = (waiting: (accountId: string) => boolean) => (foldersWait = waiting)

// Each folder's STATUS as the last listing gave it, where the host gives it with LIST (LIST-STATUS), so the syncs that
// listing starts can tell an unchanged folder without a connection of their own. Not for the folder the listing
// connection had open, whose STATUS may be only what that connection has heard.
const STATUS_QUERY = { messages: true, uidNext: true, uidValidity: true, highestModseq: true }
const listedStatus: Map<string, { at: number; byPath: Map<string, StatusObject> }> = new Map() // account id → statuses

/** The folders' STATUS by path from a listing since `since`, empty if there was none or the host gave none. */
export function statusesListedSince(accountId: string, since: number) {
  const listed = listedStatus.get(accountId)
  return listed && listed.at >= since ? listed.byPath : new Map<string, StatusObject>()
}

export async function folders(account: MailAccount): Promise<AccountFolder[]> {
  // Folder changes waiting in the outbox are shown applied until the server has them.
  if (foldersWait(account.id) && lastListed(account)) return keptFolders(account)
  let list: ListResponse[]
  let client: ImapFlow
  try {
    client = await imap(account)
    // Without LIST-STATUS, ImapFlow would send a STATUS per folder.
    list = await client.list(client.capabilities.has('LIST-STATUS') ? { statusQuery: STATUS_QUERY } : {})
    const open = client.mailbox ? client.mailbox.path : null
    listedStatus.set(account.id, { at: Date.now(), byPath: new Map(list.flatMap((f) => (f.status && f.path !== open ? [[f.path, f.status]] : []))) })
  } catch (error) {
    // Without the server: the cached folder list as last fetched.
    const kept: AccountFolder[] | null = cached.folderList(account.id)
    if (!kept) throw error
    folderCache.set(account.id, kept)
    return kept
  }
  const result: AccountFolder[] = list
    .filter((f) => !f.flags.has('\\Noselect') && !f.flags.has('\\NonExistent'))
    // Gmail's [Gmail] holds its system folders, though some accounts list it as a selectable folder.
    .filter((f) => !(account.kind === 'google' && !f.path.includes(f.delimiter) && GMAIL_OWN.test(f.path)))
    .map((f) => {
      const shared = sharedOf(client, f.path)
      // ImapFlow gives Gmail's Important folder (marked \Important, RFC 8457) no special use; Gmail doesn't allow changing it.
      const role =
        f.path.toUpperCase() === 'INBOX' ? 'inbox' : (ROLES[f.specialUse ?? ''] ?? (f.flags.has('\\Important') ? 'important' : SNOOZED.includes(f.name) ? 'snoozed' : null))
      return {
        path: f.path,
        name: f.name,
        // Another user's Sent or Trash isn't the user's own: the role is theirs, which is where Done and Delete move their mail.
        role: shared ? null : role,
        // The parent folder the sidebar indents it under; it may be missing from the listing if it holds only folders.
        parent: placeOf(f.path, f.delimiter).parent,
        ...(shared && { shared: { ...shared, role: shared.inbox ? 'inbox' : (ROLES[f.specialUse ?? ''] ?? roleByName(f.name)) } }),
      }
    })
  for (const f of result) if (f.shared) f.rights = await rightsIn(client, f.path)
  const shown = outlookSnoozes(await mailFoldersOnly(account, isExchange(account, client) ? exchangeOwn(result) : result))
  const before = lastListed(account)
  folderCache.set(account.id, shown)
  cache.saveFolderList(account.id, shown, client.namespace?.delimiter ?? list.find((f) => f.delimiter)?.delimiter)
  if (before && JSON.stringify(before) !== JSON.stringify(shown)) listedOtherwise(account.id)
  return shown
}

let listedOtherwise: (accountId: string) => void = () => {}
/** Tells `changed` of each account whose folders the server lists otherwise than they were shown. */
export const onFoldersChanged = (changed: (accountId: string) => void) => (listedOtherwise = changed)

const relisting: Set<string> = new Set()

/** The folders as last listed, at once, while the server lists them again behind (see onFoldersChanged); the server's list where none is kept yet. */
export async function shownFolders(account: MailAccount): Promise<AccountFolder[]> {
  const kept = lastListed(account)
  if (!kept) return folders(account)
  if (!relisting.has(account.id)) {
    relisting.add(account.id)
    folders(account).catch(() => {}).finally(() => relisting.delete(account.id))
  }
  return kept
}

export const graphMissing: Map<string, number> = new Map() // account id → time Graph last failed to list its folders

export const notMail: Map<string, Set<string>> = new Map() // account id → paths of folders absent from Graph's last listing

const IN_SYNC_ISSUES = ['conflicts', 'localfailures', 'serverfailures']

/** Whether the mailbox is on Exchange: a Microsoft account, or a server whose greeting identifies Exchange (on-premises). */
export const isExchange = (account: MailAccount, client: ImapFlow | undefined) => account.kind === 'microsoft' || /\bMicrosoft Exchange\b/i.test(client?.greeting ?? '')

/** In an Exchange mailbox, marks Exchange's built-in folders with Graph's name (`builtIn`) and gives each the role Outlook uses where IMAP gives none. */
export function exchangeOwn(folders: AccountFolder[]) {
  const named = (f: AccountFolder) => Object.keys(EXCHANGE_NAMES).find((key) => EXCHANGE_NAMES[key].includes(f.name))
  const syncIssues = folders.find((f) => !f.parent && named(f) === 'syncissues')?.path
  return folders.map((f) => {
    const builtIn = named(f)
    const placed = IN_SYNC_ISSUES.includes((builtIn as string)) ? syncIssues && f.parent === syncIssues : !f.parent
    if (!builtIn || !placed || f.role === 'inbox') return f
    return { ...f, builtIn, role: f.role ?? OUTLOOK_ROLES[builtIn] ?? null }
  })
}

/**
 * Snoozing in Outlook moves mail into its Scheduled folder; snoozing in Dispatch does the same, so Outlook lists it as
 * snoozed too, and a Snoozed folder Dispatch made before is then a plain folder.
 */
function outlookSnoozes(folders: AccountFolder[]) {
  if (!folders.some((f) => f.builtIn === 'scheduled')) return folders
  return folders.map((f) => (f.role === 'snoozed' && f.builtIn !== 'scheduled' ? { ...f, role: null } : f))
}

/**
 * Outlook's IMAP lists every mailbox folder, including calendars, contacts, tasks, notes and journal, with nothing to
 * distinguish them from mail folders. Graph lists only mail folders, so Dispatch shows those, with roles for Outlook's
 * built-in ones. Folders with a role stay regardless of Graph. A folder Graph doesn't know yet (e.g. just created)
 * triggers another Graph request. Until Graph answers (the account's admin may not have allowed it), all folders show.
 */
async function mailFoldersOnly(account: MailAccount, folders: AccountFolder[]): Promise<AccountFolder[]> {
  if (account.kind !== 'microsoft' || (graphMissing.get(account.id) as number) > Date.now() - 10 * 60_000) return folders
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
      const name = graphed.builtIn.get((graphed.byPath.get(f.path.toLowerCase()) as string))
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

/** The account's folders as last listed; listed now when they never were. */
export const knownFolders = async (account: MailAccount) => lastListed(account) ?? (await folders(account))

/** Whether `path` is a folder another user shares with the account. */
export async function isShared(account: MailAccount, path: string) {
  const list = await knownFolders(account).catch(() => [])
  return Boolean(list.find((f) => f.path === path)?.shared)
}

export async function folderFor(account: MailAccount, role: string) {
  const list = await knownFolders(account)
  return list.find((f) => f.role === role)?.path
}

// How Done, Delete and Spam name their destination folders in the message shown when another user shares none.
const ROLE_WORDS: Record<string, string> = { inbox: phrase('inbox'), archive: phrase('Done folder'), trash: phrase('Trash'), spam: phrase('Spam folder') }

/**
 * The destination folder for `role` (Done, Delete, Spam) for mail in `path`: for a folder another user shares, their
 * folder with that role, which they must share too so the mail stays theirs; otherwise the account's own.
 */
export async function destinationFor(account: MailAccount, path: string, role: string) {
  const list = await knownFolders(account)
  const from = list.find((f) => f.path === path)
  // Mail deleted from Trash or Spam is removed permanently: its Trash destination is the folder it is already in, which mail.move and the outbox treat as delete.
  if (role === 'trash' && deletesForGood(from?.role ?? from?.shared?.role)) return path
  if (!from?.shared) return (await folderFor(account, role)) ?? (role === 'archive' ? await folderFor(account, 'all') : undefined)
  const shared = from.shared
  const theirs = list.find((f) => f.shared && f.shared.owner === shared.owner && f.shared.role === role)?.path
  if (!theirs) throw new Error(t('{owner} doesn’t share their {folder} with you, so this mail stays where it is.', { owner: shared.owner ?? t('Its owner'), folder: ROLE_WORDS[role] ? t(ROLE_WORDS[role]) : role }))
  return theirs
}

/** The account's Snoozed folder, created the first time a conversation is snoozed. */
export async function snoozeFolder(account: MailAccount) {
  const known = await folderFor(account, 'snoozed')
  if (known) return known
  const client = await imap(account)
  for (const name of SNOOZED) {
    const made = await client.mailboxCreate(name).catch((error) => {
      // Offline, outbox.ts creates it once the server answers.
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

/** Whether `path` is `folder` itself or inside it, with levels separated by `delimiter`. */
export const within = (path: string, folder: string, delimiter: string) => path === folder || path.startsWith(folder + delimiter)

/** A folder's name and the path of the folder it is in (null at the top), split at the last `delimiter`: a dot in a name is part of it. */
export function placeOf(path: string, delimiter: string | null | undefined) {
  const at = delimiter ? path.lastIndexOf(delimiter) : -1
  return at < 0 ? { name: path, parent: null } : { name: path.slice(at + (delimiter as string).length), parent: path.slice(0, at) }
}

/** What separates a folder from the one it is in, on the account's server as last listed. */
export const delimiterOf = (accountId: string) => cache.folderDelimiter(accountId) ?? '/'

/** A folder's name: its last path segment on the account's server. */
export const nameIn = (path: string, accountId: string) => placeOf(path, delimiterOf(accountId)).name

/** The account's folders as `knownFolders` has them, plus the hierarchy delimiter the server uses. */
export async function folderTree(account: MailAccount): Promise<Tree> {
  const list = await knownFolders(account)
  const kept = cache.folderDelimiter(account.id)
  if (kept) return { list, delimiter: kept }
  const client = await clients.get(account.id)?.catch(() => null)
  const delimiter =
    (client?.usable && client.namespace?.delimiter) ||
    (client?.usable && (await client.list()).find((f) => f.delimiter)?.delimiter) ||
    '/'
  return { list, delimiter }
}

/** The account's folders as last listed, with any changes made since while the server was unreachable. */
export const keptFolders = (account: MailAccount): AccountFolder[] => lastListed(account) ?? []

/** Stores a folder list modified by outbox.ts while the server is unreachable, until the next real listing replaces it. */
export function keepFolders(account: MailAccount, list: AccountFolder[]) {
  folderCache.set(account.id, list)
  cache.saveFolderList(account.id, list)
}

/** A typed folder name, cleaned, for a folder in `parent`; throws the reason if the server would refuse it (see foldernames.ts). */
function nameOf(account: MailAccount, { list, delimiter }: Tree, name: string, parent: string | null, itself: string | null = null) {
  const refused = refusal({ kind: account.kind, list, delimiter, name, parent, itself })
  if (refused) throw new Error(t(refused.text, refused.values))
  return cleaned(name)
}

/** Whether the folder is the user's own (may be renamed, moved and deleted): not Inbox, Sent, Drafts, Trash, Spam, Archive, All Mail or Snoozed, nor a folder containing one of them. */
function ownFolder(account: MailAccount, { list, delimiter }: Tree, path: string) {
  const folder = list.find((f) => f.path === path)
  if (!folder) throw new Error(t('{account} has no folder “{folder}”.', { account: account.email, folder: path }))
  if (list.some((f) => f.role && within(f.path, path, delimiter))) throw new Error(t('{folder} is one of the folders mail goes to by itself, so it stays as it is.', { folder: folder.name }))
  return folder
}

/** Valid parents for creating or moving a folder: the top level (null), the inbox (except on Gmail), or a folder of the user's own. */
export function parentOf(account: MailAccount, { list }: Pick<Tree, 'list'>, parent: string | null | undefined) {
  if (parent == null || parent === '') return null
  const folder = list.find((f) => f.path === parent)
  if (!folder) throw new Error(t('{account} has no folder “{folder}”.', { account: account.email, folder: parent }))
  if (!holdsFolders(account, folder))
    throw new Error(folder.role === 'inbox' ? t('Folders can’t go in the inbox here.') : t('Folders can’t go in {folder}.', { folder: folder.name }))
  return folder.path
}

/** What a new folder `name` under `parent` (or at the top) would look like in the list: { path, name, role, parent }. */
export function newFolder(account: MailAccount, tree: Tree, name: string, parent: string | null = null) {
  const inside = parentOf(account, tree, parent)
  const clean = nameOf(account, tree, name, inside)
  const path = [inside, clean].filter(Boolean).join(tree.delimiter)
  return { path, name: clean, role: null, parent: inside }
}

/** Creates a folder `name` under `parent` (or at the top); returns its path. */
export async function makeFolder(account: MailAccount, name: string, parent: string | null = null) {
  return makeFolderOnServer(account, newFolder(account, await folderTree(account), name, parent).path)
}

/** Creates the folder `path` (as described by newFolder) on the server; returns its path there. */
export async function makeFolderOnServer(account: MailAccount, path: string) {
  const made = await (await imap(account)).mailboxCreate(path)
  await folders(account)
  log.info('imap: made a folder', about(account))
  return made?.path ?? path
}

/**
 * The result of renaming a user folder to `name` (and moving it under `parent`, or to the top when `parent` is null): its
 * new path, name and parent, plus [{ from, to }] path changes for it and its subfolders, since IMAP renames those too.
 */
export function renamedFolder(account: MailAccount, tree: Tree, path: string,{ name, parent }: { name?: string; parent?: string | null } = {}) {
  const { list, delimiter } = tree
  const folder = ownFolder(account, tree, path)
  const inside = parent === undefined ? (folder.parent ?? null) : parentOf(account, tree, parent)
  if (inside && within(inside, path, delimiter)) throw new Error(t('A folder can’t go inside itself.'))
  // A case-only change (“clients” to “Clients”) is allowed.
  const clean = nameOf(account, tree, name ?? folder.name, inside, path)
  const to = [inside, clean].filter(Boolean).join(delimiter)
  if (to === path) return { path, name: folder.name, parent: folder.parent ?? null, moved: [] }
  const moved = list.filter((f) => within(f.path, path, delimiter)).map((f) => ({ from: f.path, to: to + f.path.slice(path.length) }))
  return { path: to, name: clean, parent: inside, moved }
}

/**
 * Renames a user folder as renamedFolder describes; the cache moves its messages along. Returns the folder's new path and
 * [{ from, to }] path changes for the folder and its subfolders.
 */
export async function renameFolder(account: MailAccount, path: string, change: { name?: string; parent?: string | null } = {}) {
  const tree = await folderTree(account)
  const { path: to, moved } = renamedFolder(account, tree, path, change)
  if (to === path) return { path, moved: [] }
  await renameFolderOnServer(account, path, to)
  cache.renameFolder(account.id, path, to, tree.delimiter)
  await folders(account)
  log.info('imap: renamed a folder', { ...about(account), folders: moved.length })
  return { path: to, moved }
}

/** Renames the folder `from` to `to` on the server only, e.g. to apply a rename made in the cache while the server was unreachable. */
export async function renameFolderOnServer(account: MailAccount, from: string, to: string) {
  // Select the inbox first so no request has the folder being renamed open on this connection.
  await inMailbox(account, 'INBOX', (client) => client.mailboxRename(from, to))
}

/** The folder `path` and all folders inside it, itself first and the deepest last. */
export const subtree = ({ list, delimiter }: Tree, path: string) =>
  list
    .filter((f) => within(f.path, path, delimiter))
    .map((f) => f.path)
    .sort((a, b) => a.split(delimiter).length - b.split(delimiter).length)

/**
 * Counts the folder and those inside it, and the messages they hold (offline: as many as the cache has). Only for a
 * user's own folder, or any folder with `own` false (e.g. Trash before Clear Trash).
 */
export async function folderSize(account: MailAccount, path: string, { own = true } = {}): Promise<FolderSize> {
  const tree = await folderTree(account)
  if (own) ownFolder(account, tree, path)
  const inside = subtree(tree, path)
  const kept = () => ({ folders: inside.length, messages: inside.reduce((sum: number, p) => sum + cache.count(account.id, p), 0) })
  if (reach.isDown(account.id)) return kept()
  try {
    const client = await imap(account)
    let messages = 0
    for (const p of inside) messages += (await client.status(p, { messages: true }) || null)?.messages ?? 0
    return { folders: inside.length, messages }
  } catch (error) {
    if (!reach.unreachable(error)) throw error
    return kept()
  }
}

/** The paths to delete when removing a user folder (itself and its subfolders), deepest first. */
export function doomedFolders(account: MailAccount, tree: Tree, path: string) {
  ownFolder(account, tree, path)
  return subtree(tree, path).reverse()
}

/**
 * Deletes a user folder and its subfolders, deepest first, because some hosts refuse to delete a folder that has
 * subfolders. Their messages go with them, except on Gmail, where a folder is a label and the messages stay in All Mail.
 * Returns the paths deleted.
 */
export async function deleteFolder(account: MailAccount, path: string) {
  const doomed = doomedFolders(account, await folderTree(account), path)
  await deleteFoldersOnServer(account, doomed, (p) => cache.dropFolder(account.id, p))
  log.info('imap: deleted a folder', { ...about(account), folders: doomed.length })
  return doomed
}

/** Deletes the folders `paths` on the server in order, calling `gone` for each. */
export async function deleteFoldersOnServer(account: MailAccount, paths: string[], gone: (path: string) => void = () => {}) {
  await inMailbox(account, 'INBOX', async (client) => {
    for (const p of paths) {
      await client.mailboxDelete(p).catch((error: { responseText?: string }) => {
        // Exchange returns this for a folder that has subfolders it doesn't list (e.g. Teams' own folders).
        if (/inferiors/i.test(error.responseText ?? '')) throw new Error(t('{account}’s server won’t delete {folder}: it holds folders the server doesn’t show.', { account: account.email, folder: p }))
        throw error
      })
      gone(p)
    }
  })
  await folders(account)
}

export async function roleOf(account: MailAccount, path: string) {
  const list = await knownFolders(account)
  return list.find((f) => f.path === path)?.role ?? null
}
