// The folders of a mail account: listing them with their roles, Exchange's and shared ones, and making, renaming, sizing and deleting them.
import { encodePath } from 'imapflow/lib/tools.js'
import { graphFolders } from '../accounts/apis.ts'
import * as cache from './cache.ts'
import { cleaned, deletesForGood, GMAIL_OWN, refusal } from './foldernames.ts'
import * as log from '../log.ts'
import * as reach from '../reach.ts'
import { phrase, t } from '../words.ts'
import { about, clients, imap, inMailbox } from './imap.ts'

export type MailAccount = import('./imap.ts').MailAccount

export type ImapFlow = import('imapflow').ImapFlow

export type AccountFolder = import('../api/mail.js').Folder & { shared?: { role?: string | null } }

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

// What another user's folders are by their names, for servers that mark them for their owner alone (Dovecot marks a shared
// folder's special use for no one): as the folder's last part is called, without case.
export const NAMED_ROLES: Record<string, string[]> = {
  sent: ['sent', 'sent items', 'sent messages', 'gesendet', 'gesendete elemente', 'gesendete objekte'],
  drafts: ['drafts', 'entwürfe'],
  archive: ['archive', 'archives', 'archiv'],
  spam: ['junk', 'spam', 'junk e-mail', 'junk email', 'junk-e-mail'],
  trash: ['trash', 'deleted items', 'deleted messages', 'papierkorb', 'gelöschte elemente', 'gelöschte objekte'],
}

export const roleByName = (name: string) => Object.keys(NAMED_ROLES).find((role) => NAMED_ROLES[role].includes(name.toLowerCase())) ?? null

// The folder snoozed conversations wait in, which Dispatch makes; the second name is for hosts that keep the first for themselves.
export const SNOOZED = ['Snoozed', 'Dispatch Snoozed']

/**
 * The folders mail goes to by itself, by their roles, as the sidebar names them.
 */
export const ROLE_NAMES: Record<string, string> = { inbox: phrase('Inbox'), archive: phrase('Archive'), trash: phrase('Trash'), spam: phrase('Spam'), sent: phrase('Sent'), drafts: phrase('Drafts'), all: phrase('All Mail') }

/** The error for an account without a folder of the `role`. */
export const noFolder = (account: MailAccount, role: string) => new Error(t('{account} has no {folder} folder.', { account: account.email, folder: ROLE_NAMES[role] ? t(ROLE_NAMES[role]) : role }))

export const folderCache: Map<string, AccountFolder[]> = new Map() // account id → folders

/**
 * Whose a folder is, if another's: in the server's namespace of other users' folders (RFC 2342), as Dovecot and others
 * share them, `owner` the user it is under and `inbox` whether it is their inbox; in a namespace of public folders, no
 * one's (`owner` null).
 */
export function sharedOf(client: ImapFlow | undefined, path: string): { owner: string | null; inbox: boolean } | null {
  const within = (namespaces: import('imapflow').NamespaceObject[] | false | undefined) => (namespaces || []).find((n) => n.prefix && path.startsWith(n.prefix))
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
export async function rightsIn(client: ImapFlow, path: string) {
  if (!client.capabilities?.has('ACL')) return null
  let rights: string | null = null
  try {
    // A command sent as is takes the folder's name as the host has it, which ImapFlow's own commands encode for it:
    // in modified UTF-7 on an IMAP4rev1 host.
    // ImapFlow's own `exec`, which its types leave out.
    const response = await (client as any).exec('MYRIGHTS', [{ type: 'STRING', value: encodePath(client, path) }], { untagged: { MYRIGHTS: async (u: { attributes?: { value?: unknown }[] }) => void (rights = String(u.attributes?.[1]?.value ?? '')) } })
    // As ImapFlow's own commands do: until the answer is let go, no other command goes.
    response.next()
  } catch {}
  return rights
}

// Whether folders made, renamed or deleted wait in the outbox for an account, as outbox.js says (holdFolders).
let foldersWait: (accountId: string) => boolean = (): boolean => false
export const holdFolders = (waiting: (accountId: string) => boolean) => (foldersWait = waiting)

export async function folders(account: MailAccount): Promise<AccountFolder[]> {
  // Folders made, renamed or deleted that wait in the outbox are listed as it changed them, until the server has them.
  if (foldersWait(account.id) && (folderCache.has(account.id) || cache.folderList(account.id))) return keptFolders(account)
  let list: import('imapflow').ListResponse[]
  let client: ImapFlow
  try {
    client = await imap(account)
    list = await client.list()
  } catch (error) {
    // Without the server, the folders the copy of its mail has, as they were last listed.
    const kept: AccountFolder[] | null = cache.folderList(account.id)
    if (!kept) throw error
    folderCache.set(account.id, kept)
    return kept
  }
  const result: AccountFolder[] = list
    .filter((f) => !f.flags.has('\\Noselect') && !f.flags.has('\\NonExistent'))
    // Gmail's [Gmail], which holds its own folders, though some accounts have it as one that can be opened.
    .filter((f) => !(account.kind === 'google' && !f.path.includes(f.delimiter) && GMAIL_OWN.test(f.path)))
    .map((f) => {
      const shared = sharedOf(client, f.path)
      // ImapFlow gives Gmail's Important, marked \Important (RFC 8457), no special use; Gmail won't change it.
      const role =
        f.path.toUpperCase() === 'INBOX' ? 'inbox' : (ROLES[f.specialUse ?? ''] ?? (f.flags.has('\\Important') ? 'important' : SNOOZED.includes(f.name) ? 'snoozed' : null))
      return {
        path: f.path,
        name: f.name,
        // Another's Sent or Trash is no folder of the user's own: its role is theirs, where Done and Delete take their mail.
        role: shared ? null : role,
        // The folder it is in, which the sidebar indents it under; that one may not be listed, if it holds only folders.
        parent: f.delimiter && f.path.includes(f.delimiter) ? f.path.slice(0, f.path.lastIndexOf(f.delimiter)) : null,
        ...(shared && { shared: { ...shared, role: shared.inbox ? 'inbox' : (ROLES[f.specialUse ?? ''] ?? roleByName(f.name)) } }),
      }
    })
  for (const f of result) if (f.shared) f.rights = await rightsIn(client, f.path)
  const shown = await mailFoldersOnly(account, isExchange(account, client) ? exchangeOwn(result) : result)
  folderCache.set(account.id, shown)
  cache.saveFolderList(account.id, shown, client.namespace?.delimiter ?? list.find((f) => f.delimiter)?.delimiter)
  return shown
}

export const graphMissing: Map<string, number> = new Map() // account id → when Graph last couldn't list its folders

export const notMail: Map<string, Set<string>> = new Map() // account id → the paths of folders Graph didn't list, when it was last asked

// Outlook's own folders, which Exchange keeps from being deleted or renamed, by Graph's names for them: the role each has,
// for those IMAP may not mark, and null for those Outlook shows only in its list of every folder, which Dispatch leaves out
// too. Exchange's Outbox holds only what Outlook itself has yet to send.
export const OUTLOOK_ROLES: Record<string, string | null> = {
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
export const EXCHANGE_NAMES: Record<string, string[]> = {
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

export const IN_SYNC_ISSUES = ['conflicts', 'localfailures', 'serverfailures']

/** Whether the account's mailbox is Exchange's: a Microsoft account's, or one whose server greets as Exchange does, as on premises. */
export const isExchange = (account: MailAccount, client: ImapFlow | undefined) => account.kind === 'microsoft' || /\bMicrosoft Exchange\b/i.test(client?.greeting ?? '')

/**
 * Exchange's own folders marked with Graph's names for them (`builtIn`), and the role Outlook gives each where IMAP
 * gives none, in a mailbox `isExchange` says is Exchange's.
 */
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
 * Outlook's IMAP lists every folder of the mailbox, its calendars, contacts, tasks, notes and journal too, with nothing
 * to tell them from mail; Microsoft Graph lists only the mail folders, so those are the ones Dispatch shows, with a role
 * for Outlook's own. Folders with a role stay whatever Graph says. A folder Graph hasn't seen yet, such as one just made,
 * has it asked again. Until Graph answers (the account's admin may not have allowed it), all of them.
 */
export async function mailFoldersOnly(account: MailAccount, folders: AccountFolder[]): Promise<AccountFolder[]> {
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

/**
 * Whether `path` is a folder another user shares with the account.
 */
export async function isShared(account: MailAccount, path: string) {
  const list = folderCache.get(account.id) ?? (await folders(account).catch(() => []))
  return Boolean(list.find((f) => f.path === path)?.shared)
}

export async function folderFor(account: MailAccount, role: string) {
  const list = folderCache.get(account.id) ?? (await folders(account))
  return list.find((f) => f.role === role)?.path
}

// What Done, Delete and Spam call the folders they move to, in what is said when another user shares none.
export const ROLE_WORDS: Record<string, string> = { inbox: phrase('inbox'), archive: phrase('Done folder'), trash: phrase('Trash'), spam: phrase('Spam folder') }

/**
 * Where mail in `path` goes for `role`: for mail in a folder another user shares, their folder of that role, which they
 * must share too, so it stays theirs; else the account's own.
 */
export async function destinationFor(account: MailAccount, path: string, role: string) {
  const list = folderCache.get(account.id) ?? (await folders(account))
  const from = list.find((f) => f.path === path)
  // Mail deleted in Trash or Spam goes for good: Trash for it is where it is, which mail.move and the outbox take as deleting it.
  if (role === 'trash' && deletesForGood(from?.role ?? from?.shared?.role)) return path
  if (!from?.shared) return (await folderFor(account, role)) ?? (role === 'archive' ? await folderFor(account, 'all') : undefined)
  const shared = from.shared
  const theirs = list.find((f) => f.shared && f.shared.owner === shared.owner && f.shared.role === role)?.path
  if (!theirs) throw new Error(t('{owner} doesn’t share their {folder} with you, so this mail stays where it is.', { owner: shared.owner ?? t('Its owner'), folder: ROLE_WORDS[role] ? t(ROLE_WORDS[role]) : role }))
  return theirs
}

/**
 * The account's Snoozed folder, made the first time a conversation is snoozed.
 */
export async function snoozeFolder(account: MailAccount) {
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

/**
 * Whether `path` is the folder `folder` or one inside it, folders being separated by `delimiter`.
 */
export const within = (path: string, folder: string, delimiter: string) => path === folder || path.startsWith(folder + delimiter)

/**
 * The account's folders, as listed now, and the character the server puts between a folder and the one it is in; while
 * its server cannot be reached, as last listed.
 */
export async function folderTree(account: MailAccount): Promise<Tree> {
  const list = await folders(account)
  const client = await clients.get(account.id)?.catch(() => null)
  const delimiter =
    (client?.usable && client.namespace?.delimiter) ||
    cache.folderDelimiter(account.id) ||
    (client?.usable && (await client.list()).find((f) => f.delimiter)?.delimiter) ||
    '/'
  return { list, delimiter }
}

/**
 * The account's folders as last listed, or as changed since while its server could not be reached.
 */
export const keptFolders = (account: MailAccount): AccountFolder[] => folderCache.get(account.id) ?? cache.folderList(account.id) ?? []

/**
 * Keeps a folder list changed while the server cannot be reached, as outbox.js changes it, until it is listed again.
 */
export function keepFolders(account: MailAccount, list: AccountFolder[]) {
  folderCache.set(account.id, list)
  cache.saveFolderList(account.id, list)
}

/**
 * A folder's name as typed, cleaned, for a folder in `parent`; throws why the server would refuse it (foldernames.js).
 */
function nameOf(account: MailAccount, { list, delimiter }: Tree, name: string, parent: string | null, itself: string | null = null) {
  const refused = refusal({ kind: account.kind, list, delimiter, name, parent, itself })
  if (refused) throw new Error(t(refused.text, refused.values))
  return cleaned(name)
}

/**
 * A folder of the user's own, which may be renamed, moved and deleted: not Inbox, Sent, Drafts, Trash, Spam, Archive,
 * All Mail or Snoozed, nor a folder that holds one of them.
 */
export function ownFolder(account: MailAccount, { list, delimiter }: Tree, path: string) {
  const folder = list.find((f) => f.path === path)
  if (!folder) throw new Error(t('{account} has no folder “{folder}”.', { account: account.email, folder: path }))
  if (list.some((f) => f.role && within(f.path, path, delimiter))) throw new Error(t('{folder} is one of the folders mail goes to by itself, so it stays as it is.', { folder: folder.name }))
  return folder
}

/**
 * Where a folder can be made or moved to: at the top (null), in the inbox, except on Gmail, or in a folder of the user's own.
 */
export function parentOf(account: MailAccount, { list }: Pick<Tree, 'list'>, parent: string | null | undefined) {
  if (parent == null || parent === '') return null
  const folder = list.find((f) => f.path === parent)
  if (!folder) throw new Error(t('{account} has no folder “{folder}”.', { account: account.email, folder: parent }))
  if (folder.role && (folder.role !== 'inbox' || account.kind === 'google'))
    throw new Error(folder.role === 'inbox' ? t('Folders can’t go in the inbox here.') : t('Folders can’t go in {folder}.', { folder: folder.name }))
  return folder.path
}

/**
 * The folder a new one named `name` would be, in the folder `parent` or at the top, as the list shows it: { path, name, role, parent }.
 */
export function newFolder(account: MailAccount, tree: Tree, name: string, parent: string | null = null) {
  const inside = parentOf(account, tree, parent)
  const clean = nameOf(account, tree, name, inside)
  const path = [inside, clean].filter(Boolean).join(tree.delimiter)
  return { path, name: clean, role: null, parent: inside }
}

/**
 * Makes a folder named `name`, in the folder `parent` or at the top; returns its path.
 */
export async function makeFolder(account: MailAccount, name: string, parent: string | null = null) {
  return makeFolderOnServer(account, newFolder(account, await folderTree(account), name, parent).path)
}

/**
 * Makes the folder `path`, as newFolder says it, on the server; returns its path there.
 */
export async function makeFolderOnServer(account: MailAccount, path: string) {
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
export function renamedFolder(account: MailAccount, tree: Tree, path: string,{ name, parent }: { name?: string; parent?: string | null } = {}) {
  const { list, delimiter } = tree
  const folder = ownFolder(account, tree, path)
  const inside = parent === undefined ? (folder.parent ?? null) : parentOf(account, tree, parent)
  if (inside && within(inside, path, delimiter)) throw new Error(t('A folder can’t go inside itself.'))
  // Only the case may change, as when “clients” becomes “Clients”.
  const clean = nameOf(account, tree, name ?? folder.name, inside, path)
  const to = [inside, clean].filter(Boolean).join(delimiter)
  if (to === path) return { path, name: folder.name, parent: folder.parent ?? null, moved: [] }
  const moved = list.filter((f) => within(f.path, path, delimiter)).map((f) => ({ from: f.path, to: to + f.path.slice(path.length) }))
  return { path: to, name: clean, parent: inside, moved }
}

/**
 * Renames a folder of the user's own, as renamedFolder says; the copy on this Mac moves their messages with them.
 * Returns the folder's new path, and the folders' paths before and after, [{ from, to }].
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

/**
 * Renames the folder `from` to `to` on the server only, as when the copy was renamed while it could not be reached.
 */
export async function renameFolderOnServer(account: MailAccount, from: string, to: string) {
  // With the inbox open, no request has the folder open on this connection while it goes.
  await inMailbox(account, 'INBOX', (client) => client.mailboxRename(from, to))
}

/**
 * The folders in `path`, itself first, deepest last.
 */
export const subtree = ({ list, delimiter }: Tree, path: string) =>
  list
    .filter((f) => within(f.path, path, delimiter))
    .map((f) => f.path)
    .sort((a, b) => a.split(delimiter).length - b.split(delimiter).length)

/**
 * The folder and those in it: how many there are, and how many messages they hold; offline, as many as the copy has.
 * A folder of the user's own, or with `own` false any, such as Trash before Clear Trash.
 */
export async function folderSize(account: MailAccount, path: string, { own = true } = {}): Promise<import('../api/mail.js').FolderSize> {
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

/**
 * The paths deleting a folder of the user's own takes, it and those in it, the deepest first.
 */
export function doomedFolders(account: MailAccount, tree: Tree, path: string) {
  ownFolder(account, tree, path)
  return subtree(tree, path).reverse()
}

/**
 * Deletes a folder of the user's own and those in it, the deepest first, as some hosts won't delete a folder that has others
 * in it. Their messages go with them, but on Gmail, where a folder is a label, they stay in All Mail. Returns the paths deleted.
 */
export async function deleteFolder(account: MailAccount, path: string) {
  const doomed = doomedFolders(account, await folderTree(account), path)
  await deleteFoldersOnServer(account, doomed, (p) => cache.dropFolder(account.id, p))
  log.info('imap: deleted a folder', { ...about(account), folders: doomed.length })
  return doomed
}

/**
 * Deletes the folders `paths` on the server, in that order, telling `gone` of each.
 */
export async function deleteFoldersOnServer(account: MailAccount, paths: string[], gone: (path: string) => void = () => {}) {
  await inMailbox(account, 'INBOX', async (client) => {
    for (const p of paths) {
      await client.mailboxDelete(p).catch((error: { responseText?: string }) => {
        // Exchange answers so for a folder with others in it that it doesn't list, such as Teams' in its own folders.
        if (/inferiors/i.test(error.responseText ?? '')) throw new Error(t('{account}’s server won’t delete {folder}: it holds folders the server doesn’t show.', { account: account.email, folder: p }))
        throw error
      })
      gone(p)
    }
  })
  await folders(account)
}

export async function roleOf(account: MailAccount, path: string) {
  const list = folderCache.get(account.id) ?? (await folders(account))
  return list.find((f) => f.path === path)?.role ?? null
}
