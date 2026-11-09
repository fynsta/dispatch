import type { Account } from '../accounts/accounts.ts'
import { graph, graphPages } from '../accounts/apis.ts'
import { OUTLOOK_ROLES } from './foldernames.ts'

/** The account's messages with Message-ID `messageId`, in `folder` (a Graph ID or well-known name such as `junkemail`) or anywhere, with the fields in `select`; other `options` go to graph(). */
export async function graphMessages(account: Account, messageId: string, { folder, select = 'id', ...options }: { folder?: string; select?: string } & Parameters<typeof graph>[2] = {}) {
  const filter = `internetMessageId eq '${`<${messageId.replace(/^<|>$/g, '')}>`.replace(/'/g, "''")}'`
  const found = await graph(account, `me/${folder ? `mailFolders/${folder}/` : ''}messages?$filter=${encodeURIComponent(filter)}&$select=${select}`, options)
  return found?.value ?? []
}

const FOLDERS_TTL = 10 * 60_000
export type GraphFolders = { byPath: Map<string, string>; byId: Map<string, string>; builtIn: Map<string, string>; archive: string | null; at: number }
const graphFolderCache: Map<string, GraphFolders> = new Map()

/**
 * Graph folder IDs by IMAP folder path, and the reverse, plus Outlook's built-in folders (`builtIn`: ID to Graph's
 * name). Graph lists only mail folders, whereas Outlook's IMAP also lists the mailbox's calendars, contacts, tasks and
 * notes. `fresh` bypasses the ten-minute cache.
 */
export async function graphFolders(account: Account, { fresh = false } = {}): Promise<GraphFolders> {
  const known = graphFolderCache.get(account.id)
  if (!fresh && known && known.at > Date.now() - FOLDERS_TTL) return known
  const byPath: Map<string, string> = new Map()
  const byId: Map<string, string> = new Map()
  const inbox = await graph(account, 'me/mailFolders/inbox?$select=id')
  const walk = async (path: string, parentPaths: string[]): Promise<void> => {
    const { items } = await graphPages((url) => graph(account, url), `${path}?$top=250&$select=id,displayName,childFolderCount`)
    for (const mailFolder of items) {
      // Outlook's IMAP names the inbox INBOX, and its subfolders either under INBOX or under the inbox's own name.
      const own = mailFolder.id === inbox.id ? ['INBOX'] : parentPaths.map((parent) => (parent ? `${parent}/${mailFolder.displayName}` : mailFolder.displayName))
      own.forEach((path) => byPath.set(path.toLowerCase(), mailFolder.id))
      byId.set(mailFolder.id, own[0])
      if (mailFolder.childFolderCount) await walk(`me/mailFolders/${mailFolder.id}/childFolders`, mailFolder.id === inbox.id ? ['INBOX', mailFolder.displayName] : own)
    }
  }
  await walk('me/mailFolders', [''])
  // A mailbox may lack some of Outlook's built-in folders.
  const builtIn: Map<string, string> = new Map()
  await Promise.all(
    Object.keys(OUTLOOK_ROLES).map(async (name) => {
      const folder = await graph(account, `me/mailFolders/${name}?$select=id`).catch(() => null)
      if (folder) builtIn.set(folder.id, name)
    }),
  )
  const archive = [...builtIn].find(([, name]) => name === 'archive')?.[0] ?? null
  const found = { byPath, byId, builtIn, archive, at: Date.now() }
  graphFolderCache.set(account.id, found)
  return found
}

/** Drops the cached Graph folder listing, e.g. after folders changed. */
export const forgetGraphFolders = (accountId: string) => graphFolderCache.delete(accountId)
