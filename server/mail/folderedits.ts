import { encodePath, normalizePath } from 'imapflow/lib/tools.js'
import type { ImapFlow } from 'imapflow'
import * as cache from './cache.ts'
import { cleaned, holdsFolders, refusal, within } from './foldernames.ts'
import { folderFor, knownFolders, listFolders, specialUseOf } from './folders.ts'
import * as log from '../log.ts'
import * as reach from '../net/reach.ts'
import { t } from '../text/words.ts'
import { about, clients, imap, inMailbox, type MailAccount } from './imap.ts'
import type { Folder, FolderSize } from '../api/mail.ts'
import { accountName } from '../accounts/names.ts'

export type Tree = { list: Folder[]; delimiter: string }

export async function folderTree(account: MailAccount): Promise<Tree> {
  const { all: list } = await knownFolders(account)
  const kept = cache.folderDelimiter(account.id)
  if (kept) return { list, delimiter: kept }
  const client = await clients.get(account.id)?.catch(() => null)
  const delimiter =
    (client?.usable && client.namespace?.delimiter) ||
    (client?.usable && (await client.list()).find((f) => f.delimiter)?.delimiter) ||
    '/'
  return { list, delimiter }
}

const noSuchFolder = (account: MailAccount, path: string) => new Error(t('{account} has no folder “{folder}”.', { account: accountName(account), folder: path }))

function checkedName(account: MailAccount, { list, delimiter }: Tree, name: string, parent: string | null, itself: string | null = null) {
  const refused = refusal({ account, list, delimiter, name, parent, itself })
  if (refused) throw new Error(t(refused.text, refused.values))
  return cleaned(name)
}

function checkedParent(account: MailAccount, { list }: Tree, parent: string | null | undefined) {
  if (parent == null || parent === '') return null
  const folder = list.find((f) => f.path === parent)
  if (!folder) throw noSuchFolder(account, parent)
  if (!holdsFolders(account, folder))
    throw new Error(folder.role === 'inbox' ? t('Folders can’t go in the inbox here.') : t('Folders can’t go in {folder}.', { folder: folder.name }))
  return folder.path
}

function changeableFolder(account: MailAccount, { list, delimiter }: Tree, path: string) {
  const folder = list.find((f) => f.path === path)
  if (!folder) throw noSuchFolder(account, path)
  if (list.some((f) => f.role && within(f.path, path, delimiter))) throw new Error(t('{folder} is one of the folders mail goes to by itself, so it stays as it is.', { folder: folder.name }))
  return folder
}

const pathsWithin = ({ list, delimiter }: Tree, path: string) =>
  list
    .filter((f) => within(f.path, path, delimiter))
    .map((f) => f.path)
    .sort((a, b) => a.split(delimiter).length - b.split(delimiter).length)

export function newFolder(account: MailAccount, tree: Tree, name: string, parent: string | null = null) {
  const inside = checkedParent(account, tree, parent)
  const clean = checkedName(account, tree, name, inside)
  const path = [inside, clean].filter(Boolean).join(tree.delimiter)
  return { path, name: clean, role: null, parent: inside }
}

export async function makeFolderOnServer(account: MailAccount, path: string, role: string | null) {
  const client = await imap(account)
  if (!(await madeMarked(client, path, specialUseOf(role)))) await client.mailboxCreate(path)
  await listFolders(account)
  log.info('imap: made a folder', about(account))
}

async function madeMarked(client: ImapFlow, path: string, specialUse: string | undefined) {
  if (!specialUse || !client.capabilities.has('CREATE-SPECIAL-USE')) return false
  const name = normalizePath(client, path)
  try {
    // ImapFlow's mailboxCreate can't ask for a special use (RFC 6154); `exec` is missing from its types.
    const response = await (client as any).exec('CREATE', [{ type: 'ATOM', value: encodePath(client, name) }, [{ type: 'ATOM', value: 'USE' }, [{ type: 'ATOM', value: specialUse }]]])
    response.next()
  } catch {
    return false
  }
  await client.mailboxSubscribe(name)
  return true
}

export function renamedFolder(account: MailAccount, tree: Tree, path: string, { name, parent }: { name?: string; parent?: string | null }) {
  const { list, delimiter } = tree
  const folder = changeableFolder(account, tree, path)
  const inside = parent === undefined ? (folder.parent ?? null) : checkedParent(account, tree, parent)
  if (inside && within(inside, path, delimiter)) throw new Error(t('A folder can’t go inside itself.'))
  const clean = checkedName(account, tree, name ?? folder.name, inside, path)
  const to = [inside, clean].filter(Boolean).join(delimiter)
  if (to === path) return { path, name: folder.name, parent: folder.parent ?? null, moved: [] }
  const moved = list.filter((f) => within(f.path, path, delimiter)).map((f) => ({ from: f.path, to: to + f.path.slice(path.length) }))
  return { path: to, name: clean, parent: inside, moved }
}

export async function renameFolderOnServer(account: MailAccount, from: string, to: string) {
  // Select the inbox first so no request has the folder being renamed open on this connection.
  await inMailbox(account, 'INBOX', (client) => client.mailboxRename(from, to))
}

export async function folderSize(account: MailAccount, path: string): Promise<FolderSize> {
  const tree = await folderTree(account)
  if (path !== (await folderFor(account, 'trash'))) changeableFolder(account, tree, path)
  const inside = pathsWithin(tree, path)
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

// Deepest first: some hosts refuse to delete a folder that has subfolders.
export function foldersToDelete(account: MailAccount, tree: Tree, path: string) {
  changeableFolder(account, tree, path)
  return pathsWithin(tree, path).reverse()
}

export async function deleteFoldersOnServer(account: MailAccount, paths: string[]) {
  await inMailbox(account, 'INBOX', async (client) => {
    for (const p of paths) {
      await client.mailboxDelete(p).catch((error: { responseText?: string }) => {
        // Exchange returns this for a folder that has subfolders it doesn't list (Teams' own folders).
        if (/inferiors/i.test(error.responseText ?? '')) throw new Error(t('{account}’s server won’t delete {folder}: it holds folders the server doesn’t show.', { account: accountName(account), folder: p }))
        throw error
      })
    }
  })
  await listFolders(account)
}
