import { encodePath } from 'imapflow/lib/tools.js'
import { graphFolders } from './graphmail.ts'
import * as cache from './cache.ts'
import * as cached from './cacheReading.ts'
import { deletesForGood, EXCHANGE_NAMES, GMAIL_OWN, OUTLOOK_ROLES, placeOf, roleByName, ROLE_NAMES } from './foldernames.ts'
import * as log from '../log.ts'
import { t } from '../text/words.ts'
import { about, imap, type MailAccount } from './imap.ts'
import { labelsAreFolders, providerOf } from './providers.ts'
import type { ImapFlow, ListResponse, NamespaceObject, StatusObject } from 'imapflow'
import type { Folder } from '../api/mail.js'
import { phrase } from '../text/i18n.ts'
import { accountName } from '../accounts/names.ts'

const SPECIAL_USE_ROLES: Record<string, string> = {
  '\\Inbox': 'inbox',
  '\\Flagged': 'starred',
  '\\Sent': 'sent',
  '\\Drafts': 'drafts',
  '\\Archive': 'archive',
  '\\All': 'all',
  '\\Junk': 'spam',
  '\\Trash': 'trash',
}

const SNOOZED = ['Snoozed', 'Dispatch Snoozed']

export const folderCache: Map<string, Folder[]> = new Map()

const lastListed = (account: MailAccount): Folder[] | null => folderCache.get(account.id) ?? cached.folderList(account.id)

export const keptFolders = (account: MailAccount): Folder[] => lastListed(account) ?? []

export function keepFolders(account: MailAccount, list: Folder[], delimiter: string | null = null) {
  folderCache.set(account.id, list)
  cache.saveFolderList(account.id, list, delimiter)
}

export const knownFolders = async (account: MailAccount) => lastListed(account) ?? (await listFolders(account))

let foldersHeld: (accountId: string) => boolean = () => false
export const holdFolders = (held: (accountId: string) => boolean) => (foldersHeld = held)

const STATUS_QUERY = { messages: true, uidNext: true, uidValidity: true, highestModseq: true }
const listedStatus: Map<string, { at: number; byPath: Map<string, StatusObject> }> = new Map()

export function statusesListedSince(accountId: string, since: number) {
  const listed = listedStatus.get(accountId)
  return listed && listed.at >= since ? listed.byPath : new Map<string, StatusObject>()
}

export async function listFolders(account: MailAccount): Promise<Folder[]> {
  if (foldersHeld(account.id) && lastListed(account)) return keptFolders(account)
  let listed: Awaited<ReturnType<typeof listOnServer>>
  try {
    listed = await listOnServer(account)
  } catch (error) {
    const kept = cached.folderList(account.id)
    if (!kept) throw error
    folderCache.set(account.id, kept)
    return kept
  }
  const { client, list } = listed
  const own = await foldersOf(account, client, list)
  const shown = withRoles(await asGraphLists(account, isExchange(account, client) ? exchangeOwnByName(own) : own))
  keepListed(account, shown, client.namespace?.delimiter ?? list.find((f) => f.delimiter)?.delimiter ?? null)
  return shown
}

async function listOnServer(account: MailAccount) {
  const client = await imap(account)
  const list = await client.list(client.capabilities.has('LIST-STATUS') ? { statusQuery: STATUS_QUERY } : {})
  const open = client.mailbox ? client.mailbox.path : null
  listedStatus.set(account.id, { at: Date.now(), byPath: new Map(list.flatMap((f) => (f.status && f.path !== open ? [[f.path, f.status]] : []))) })
  return { client, list }
}

async function foldersOf(account: MailAccount, client: ImapFlow, list: ListResponse[]) {
  const folders = list
    .filter((f) => !f.flags.has('\\Noselect') && !f.flags.has('\\NonExistent'))
    // Gmail's [Gmail] holds its system folders, though some accounts list it as a selectable folder.
    .filter((f) => !(labelsAreFolders(account) && !f.path.includes(f.delimiter) && GMAIL_OWN.test(f.path)))
    .map((f) => folderOf(client, f))
  for (const f of folders) if (f.shared) f.rights = await rightsIn(client, f.path)
  return folders
}

function folderOf(client: ImapFlow, f: ListResponse): Folder {
  const place = { path: f.path, name: f.name, parent: placeOf(f.path, f.delimiter).parent }
  const flagged = SPECIAL_USE_ROLES[f.specialUse ?? '']
  const shared = sharedOf(client, f.path)
  if (shared) return { ...place, role: null, shared: { ...shared, role: shared.inbox ? 'inbox' : (flagged ?? roleByName(f.name)) } }
  // ImapFlow gives Gmail's Important folder (\Important, RFC 8457) no special use.
  const role = f.path.toUpperCase() === 'INBOX' ? 'inbox' : (flagged ?? (f.flags.has('\\Important') ? 'important' : null))
  return { ...place, role }
}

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

let listedOtherwise: (accountId: string) => void = () => {}
export const onFoldersChanged = (changed: (accountId: string) => void) => (listedOtherwise = changed)

function keepListed(account: MailAccount, shown: Folder[], delimiter: string | null) {
  const before = lastListed(account)
  keepFolders(account, shown, delimiter)
  if (before && JSON.stringify(before) !== JSON.stringify(shown)) listedOtherwise(account.id)
}

const askedAgainWhileRelisting: Map<string, boolean> = new Map()

export async function shownFolders(account: MailAccount): Promise<Folder[]> {
  const kept = lastListed(account)
  if (!kept) return listFolders(account)
  relist(account)
  return kept
}

function relist(account: MailAccount) {
  if (askedAgainWhileRelisting.has(account.id)) return void askedAgainWhileRelisting.set(account.id, true)
  askedAgainWhileRelisting.set(account.id, false)
  listFolders(account)
    .catch(() => {})
    .finally(() => {
      const again = askedAgainWhileRelisting.get(account.id)
      askedAgainWhileRelisting.delete(account.id)
      if (again) relist(account)
    })
}

export const graphFailedAt: Map<string, number> = new Map()

const GRAPH_RETRY = 10 * 60_000

const graphFailedLately = (account: MailAccount) => (graphFailedAt.get(account.id) ?? 0) > Date.now() - GRAPH_RETRY

export const notMail: Map<string, Set<string>> = new Map()

const IN_SYNC_ISSUES = ['conflicts', 'localfailures', 'serverfailures']

export const isExchange = (account: MailAccount, client: ImapFlow | undefined) => providerOf(account).exchange ||/\bMicrosoft Exchange\b/i.test(client?.greeting ?? '')

export function exchangeOwnByName(folders: Folder[]) {
  const named = (f: Folder) => Object.keys(EXCHANGE_NAMES).find((key) => EXCHANGE_NAMES[key].includes(f.name))
  const syncIssues = folders.find((f) => !f.parent && named(f) === 'syncissues')?.path
  return folders.map((f) => {
    const builtIn = named(f)
    const placed = IN_SYNC_ISSUES.includes((builtIn as string)) ? syncIssues && f.parent === syncIssues : !f.parent
    return builtIn && placed && f.role !== 'inbox' ? { ...f, builtIn } : f
  })
}

// Outlook's IMAP lists every mailbox folder, calendars, contacts and tasks included, with nothing to tell them from mail folders; Graph lists only mail folders.
async function asGraphLists(account: MailAccount, folders: Folder[]): Promise<Folder[]> {
  if (!providerOf(account).exchange || graphFailedLately(account)) return folders
  try {
    const known = notMail.get(account.id)
    let graphed = await graphFolders(account, { fresh: !known })
    const unlisted = () => folders.filter((f) => !f.role && !graphed.byPath.has(f.path.toLowerCase()))
    if (known && unlisted().some((f) => !known.has(f.path))) graphed = await graphFolders(account, { fresh: true })
    graphFailedAt.delete(account.id)
    const hidden = new Set(unlisted().map((f) => f.path))
    notMail.set(account.id, hidden)
    const markedByGraph = new Set(graphed.builtIn.values())
    return folders.flatMap((f) => {
      if (hidden.has(f.path)) return []
      const name = graphed.builtIn.get((graphed.byPath.get(f.path.toLowerCase()) as string))
      if (name) return OUTLOOK_ROLES[name] === null ? [] : [{ ...f, builtIn: name }]
      return [f.builtIn && markedByGraph.has(f.builtIn) ? { ...f, builtIn: undefined } : f]
    })
  } catch (error) {
    graphFailedAt.set(account.id, Date.now())
    log.warn('graph: could not list the mail folders', { ...about(account), error })
    return folders
  }
}

function withRoles(folders: Folder[]) {
  const held = new Set(folders.map((f) => f.role))
  const claims = (role: string) => {
    if (held.has(role)) return false
    held.add(role)
    return true
  }
  const withExchangeRoles = folders.map((f) => {
    const role = f.builtIn ? OUTLOOK_ROLES[f.builtIn] : null
    if (!role || f.role === role) return f
    if (!f.role && claims(role)) return { ...f, role }
    return { ...f, builtIn: undefined }
  })
  return withExchangeRoles.map((f) => (!f.role && !f.shared && SNOOZED.includes(f.name) && claims('snoozed') ? { ...f, role: 'snoozed' } : f))
}

export async function isShared(account: MailAccount, path: string) {
  const list = await knownFolders(account).catch(() => [])
  return Boolean(list.find((f) => f.path === path)?.shared)
}

export async function folderFor(account: MailAccount, role: string) {
  const list = await knownFolders(account)
  return list.find((f) => f.role === role)?.path
}

export async function roleOf(account: MailAccount, path: string) {
  const list = await knownFolders(account)
  return list.find((f) => f.path === path)?.role ?? null
}

export const noFolder = (account: MailAccount, role: string) => new Error(t('{account} has no {folder} folder.', { account: accountName(account), folder: ROLE_NAMES[role] ? t(ROLE_NAMES[role]) : role }))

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

export const delimiterOf = (accountId: string) => cache.folderDelimiter(accountId) ?? '/'

export const nameIn = (path: string, accountId: string) => placeOf(path, delimiterOf(accountId)).name

