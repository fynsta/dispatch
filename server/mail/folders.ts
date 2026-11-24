import { encodePath } from 'imapflow/lib/tools.js'
import { graphFolders } from './graphmail.ts'
import * as cache from './cache.ts'
import * as cached from './cacheReading.ts'
import { cleaned, deletesForGood, EXCHANGE_NAMES, GMAIL_OWN, holdsFolders, OUTLOOK_ROLES, refusal, roleByName, ROLE_NAMES } from './foldernames.ts'
import * as log from '../log.ts'
import * as reach from '../net/reach.ts'
import { t } from '../text/words.ts'
import { about, clients, imap, inMailbox, type MailAccount } from './imap.ts'
import { providerOf } from './providers.ts'
import type { ImapFlow, ListResponse, NamespaceObject, StatusObject } from 'imapflow'
import type { Folder, FolderSize } from '../api/mail.js'
import { phrase } from '../text/i18n.ts'
import { accountName } from '../accounts/names.ts'

export type Tree = { list: Folder[]; delimiter: string }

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

export const SNOOZED = ['Snoozed', 'Dispatch Snoozed']

export const noFolder = (account: MailAccount, role: string) => new Error(t('{account} has no {folder} folder.', { account: accountName(account), folder: ROLE_NAMES[role] ? t(ROLE_NAMES[role]) : role }))

export const folderCache: Map<string, Folder[]> = new Map()

const lastListed = (account: MailAccount): Folder[] | null => folderCache.get(account.id) ?? cached.folderList(account.id)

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

async function rightsIn(client: ImapFlow, path: string) {
  if (!client.capabilities?.has('ACL')) return null
  let rights: string | null = null
  try {
    // A raw command needs the folder name as the host has it (modified UTF-7 on IMAP4rev1); ImapFlow's own commands encode it. `exec` is missing from its types.
    const response = await (client as any).exec('MYRIGHTS', [{ type: 'STRING', value: encodePath(client, path) }], { untagged: { MYRIGHTS: async (u: { attributes?: { value?: unknown }[] }) => void (rights = String(u.attributes?.[1]?.value ?? '')) } })
    response.next()
  } catch {}
  return rights
}

let foldersWait: (accountId: string) => boolean = (): boolean => false
export const holdFolders = (waiting: (accountId: string) => boolean) => (foldersWait = waiting)

const STATUS_QUERY = { messages: true, uidNext: true, uidValidity: true, highestModseq: true }
const listedStatus: Map<string, { at: number; byPath: Map<string, StatusObject> }> = new Map()

export function statusesListedSince(accountId: string, since: number) {
  const listed = listedStatus.get(accountId)
  return listed && listed.at >= since ? listed.byPath : new Map<string, StatusObject>()
}

export async function folders(account: MailAccount): Promise<Folder[]> {
  if (foldersWait(account.id) && lastListed(account)) return keptFolders(account)
  let list: ListResponse[]
  let client: ImapFlow
  try {
    client = await imap(account)
    list = await client.list(client.capabilities.has('LIST-STATUS') ? { statusQuery: STATUS_QUERY } : {})
    const open = client.mailbox ? client.mailbox.path : null
    listedStatus.set(account.id, { at: Date.now(), byPath: new Map(list.flatMap((f) => (f.status && f.path !== open ? [[f.path, f.status]] : []))) })
  } catch (error) {
    const kept: Folder[] | null = cached.folderList(account.id)
    if (!kept) throw error
    folderCache.set(account.id, kept)
    return kept
  }
  const result: Folder[] = list
    .filter((f) => !f.flags.has('\\Noselect') && !f.flags.has('\\NonExistent'))
    // Gmail's [Gmail] holds its system folders, though some accounts list it as a selectable folder.
    .filter((f) => !(providerOf(account).labels && !f.path.includes(f.delimiter) && GMAIL_OWN.test(f.path)))
    .map((f) => {
      const shared = sharedOf(client, f.path)
      // ImapFlow gives Gmail's Important folder (\Important, RFC 8457) no special use.
      const role =
        f.path.toUpperCase() === 'INBOX' ? 'inbox' : (ROLES[f.specialUse ?? ''] ?? (f.flags.has('\\Important') ? 'important' : SNOOZED.includes(f.name) ? 'snoozed' : null))
      return {
        path: f.path,
        name: f.name,
        role: shared ? null : role,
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
export const onFoldersChanged = (changed: (accountId: string) => void) => (listedOtherwise = changed)

const relisting: Set<string> = new Set()

export async function shownFolders(account: MailAccount): Promise<Folder[]> {
  const kept = lastListed(account)
  if (!kept) return folders(account)
  if (!relisting.has(account.id)) {
    relisting.add(account.id)
    folders(account).catch(() => {}).finally(() => relisting.delete(account.id))
  }
  return kept
}

export const graphMissing: Map<string, number> = new Map()

export const notMail: Map<string, Set<string>> = new Map()

const IN_SYNC_ISSUES = ['conflicts', 'localfailures', 'serverfailures']

export const isExchange = (account: MailAccount, client: ImapFlow | undefined) => providerOf(account).exchange ||/\bMicrosoft Exchange\b/i.test(client?.greeting ?? '')

export function exchangeOwn(folders: Folder[]) {
  const named = (f: Folder) => Object.keys(EXCHANGE_NAMES).find((key) => EXCHANGE_NAMES[key].includes(f.name))
  const syncIssues = folders.find((f) => !f.parent && named(f) === 'syncissues')?.path
  return folders.map((f) => {
    const builtIn = named(f)
    const placed = IN_SYNC_ISSUES.includes((builtIn as string)) ? syncIssues && f.parent === syncIssues : !f.parent
    if (!builtIn || !placed || f.role === 'inbox') return f
    return { ...f, builtIn, role: f.role ?? OUTLOOK_ROLES[builtIn] ?? null }
  })
}

function outlookSnoozes(folders: Folder[]) {
  if (!folders.some((f) => f.builtIn === 'scheduled')) return folders
  return folders.map((f) => (f.role === 'snoozed' && f.builtIn !== 'scheduled' ? { ...f, role: null } : f))
}

// Outlook's IMAP lists every mailbox folder, calendars, contacts and tasks included, with nothing to tell them from mail folders; Graph lists only mail folders.
async function mailFoldersOnly(account: MailAccount, folders: Folder[]): Promise<Folder[]> {
  if (!providerOf(account).exchange || (graphMissing.get(account.id) as number) > Date.now() - 10 * 60_000) return folders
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

export const knownFolders = async (account: MailAccount) => lastListed(account) ?? (await folders(account))

export async function isShared(account: MailAccount, path: string) {
  const list = await knownFolders(account).catch(() => [])
  return Boolean(list.find((f) => f.path === path)?.shared)
}

export async function folderFor(account: MailAccount, role: string) {
  const list = await knownFolders(account)
  return list.find((f) => f.role === role)?.path
}

const ROLE_WORDS: Record<string, string> = { inbox: phrase('inbox'), archive: phrase('Done folder'), trash: phrase('Trash'), spam: phrase('Spam folder') }

export async function destinationFor(account: MailAccount, path: string, role: string) {
  const list = await knownFolders(account)
  const from = list.find((f) => f.path === path)
  if (role === 'trash' && deletesForGood(from)) return path
  if (!from?.shared) return (await folderFor(account, role)) ?? (role === 'archive' ? await folderFor(account, 'all') : undefined)
  const shared = from.shared
  const theirs = list.find((f) => f.shared && f.shared.owner === shared.owner && f.shared.role === role)?.path
  if (!theirs) throw new Error(t('{owner} doesn’t share their {folder} with you, so this mail stays where it is.', { owner: shared.owner ?? t('Its owner'), folder: ROLE_WORDS[role] ? t(ROLE_WORDS[role]) : role }))
  return theirs
}

export async function snoozeFolder(account: MailAccount) {
  const known = await folderFor(account, 'snoozed')
  if (known) return known
  const client = await imap(account)
  for (const name of SNOOZED) {
    const made = await client.mailboxCreate(name).catch((error) => {
      if (reach.unreachable(error)) throw error
      log.warn('imap: could not make a folder', { ...about(account), name, error })
      return null
    })
    if (made) {
      await folders(account)
      return made.path
    }
  }
  throw new Error(t('{account} would not let Dispatch make a Snoozed folder.', { account: accountName(account) }))
}

export const within = (path: string, folder: string, delimiter: string) => path === folder || path.startsWith(folder + delimiter)

export function placeOf(path: string, delimiter: string | null | undefined) {
  const at = delimiter ? path.lastIndexOf(delimiter) : -1
  return at < 0 ? { name: path, parent: null } : { name: path.slice(at + (delimiter as string).length), parent: path.slice(0, at) }
}

export const delimiterOf = (accountId: string) => cache.folderDelimiter(accountId) ?? '/'

export const nameIn = (path: string, accountId: string) => placeOf(path, delimiterOf(accountId)).name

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

export const keptFolders = (account: MailAccount): Folder[] => lastListed(account) ?? []

export function keepFolders(account: MailAccount, list: Folder[]) {
  folderCache.set(account.id, list)
  cache.saveFolderList(account.id, list)
}

function nameOf(account: MailAccount, { list, delimiter }: Tree, name: string, parent: string | null, itself: string | null = null) {
  const refused = refusal({ account, list, delimiter, name, parent, itself })
  if (refused) throw new Error(t(refused.text, refused.values))
  return cleaned(name)
}

function ownFolder(account: MailAccount, { list, delimiter }: Tree, path: string) {
  const folder = list.find((f) => f.path === path)
  if (!folder) throw new Error(t('{account} has no folder “{folder}”.', { account: accountName(account), folder: path }))
  if (list.some((f) => f.role && within(f.path, path, delimiter))) throw new Error(t('{folder} is one of the folders mail goes to by itself, so it stays as it is.', { folder: folder.name }))
  return folder
}

export function parentOf(account: MailAccount, { list }: Pick<Tree, 'list'>, parent: string | null | undefined) {
  if (parent == null || parent === '') return null
  const folder = list.find((f) => f.path === parent)
  if (!folder) throw new Error(t('{account} has no folder “{folder}”.', { account: accountName(account), folder: parent }))
  if (!holdsFolders(account, folder))
    throw new Error(folder.role === 'inbox' ? t('Folders can’t go in the inbox here.') : t('Folders can’t go in {folder}.', { folder: folder.name }))
  return folder.path
}

export function newFolder(account: MailAccount, tree: Tree, name: string, parent: string | null = null) {
  const inside = parentOf(account, tree, parent)
  const clean = nameOf(account, tree, name, inside)
  const path = [inside, clean].filter(Boolean).join(tree.delimiter)
  return { path, name: clean, role: null, parent: inside }
}

export async function makeFolder(account: MailAccount, name: string, parent: string | null = null) {
  return makeFolderOnServer(account, newFolder(account, await folderTree(account), name, parent).path)
}

export async function makeFolderOnServer(account: MailAccount, path: string) {
  const made = await (await imap(account)).mailboxCreate(path)
  await folders(account)
  log.info('imap: made a folder', about(account))
  return made?.path ?? path
}

export function renamedFolder(account: MailAccount, tree: Tree, path: string,{ name, parent }: { name?: string; parent?: string | null } = {}) {
  const { list, delimiter } = tree
  const folder = ownFolder(account, tree, path)
  const inside = parent === undefined ? (folder.parent ?? null) : parentOf(account, tree, parent)
  if (inside && within(inside, path, delimiter)) throw new Error(t('A folder can’t go inside itself.'))
  const clean = nameOf(account, tree, name ?? folder.name, inside, path)
  const to = [inside, clean].filter(Boolean).join(delimiter)
  if (to === path) return { path, name: folder.name, parent: folder.parent ?? null, moved: [] }
  const moved = list.filter((f) => within(f.path, path, delimiter)).map((f) => ({ from: f.path, to: to + f.path.slice(path.length) }))
  return { path: to, name: clean, parent: inside, moved }
}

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

export async function renameFolderOnServer(account: MailAccount, from: string, to: string) {
  // Select the inbox first so no request has the folder being renamed open on this connection.
  await inMailbox(account, 'INBOX', (client) => client.mailboxRename(from, to))
}

export const subtree = ({ list, delimiter }: Tree, path: string) =>
  list
    .filter((f) => within(f.path, path, delimiter))
    .map((f) => f.path)
    .sort((a, b) => a.split(delimiter).length - b.split(delimiter).length)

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

export function doomedFolders(account: MailAccount, tree: Tree, path: string) {
  ownFolder(account, tree, path)
  return subtree(tree, path).reverse()
}

// Deepest first: some hosts refuse to delete a folder that has subfolders.
export async function deleteFolder(account: MailAccount, path: string) {
  const doomed = doomedFolders(account, await folderTree(account), path)
  await deleteFoldersOnServer(account, doomed, (p) => cache.dropFolder(account.id, p))
  log.info('imap: deleted a folder', { ...about(account), folders: doomed.length })
  return doomed
}

export async function deleteFoldersOnServer(account: MailAccount, paths: string[], gone: (path: string) => void = () => {}) {
  await inMailbox(account, 'INBOX', async (client) => {
    for (const p of paths) {
      await client.mailboxDelete(p).catch((error: { responseText?: string }) => {
        // Exchange returns this for a folder that has subfolders it doesn't list (Teams' own folders).
        if (/inferiors/i.test(error.responseText ?? '')) throw new Error(t('{account}’s server won’t delete {folder}: it holds folders the server doesn’t show.', { account: accountName(account), folder: p }))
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
