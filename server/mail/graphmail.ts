import type { Account } from '../accounts/accounts.ts'
import { graph, graphPages, graphRefusal } from '../accounts/apis.ts'
import { fetchFrom, retryAfter, UPLOADING } from '../net/reach.ts'
import { GRAPH, graphUser, odataText } from '../accounts/graph.ts'
import { OUTLOOK_ROLES } from './foldernames.ts'
import { bracketed } from '../text/addresses.ts'
import { expiring } from '../expiring.ts'
import { onForget, onSignedInAgain } from '../forget.ts'
import { t } from '../text/words.ts'
import { MINUTE_MS } from '../text/dates.ts'

export async function sendMime(token: string, raw: Buffer, shared?: string) {
  const from = shared ? graphUser(shared) : 'me'
  const response = await fetchFrom('Microsoft', `${GRAPH}${from}/sendMail`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'text/plain' },
    body: raw.toString('base64'),
  }, UPLOADING)
  if (response.ok) return
  const answer = await response.json().catch(() => ({}))
  const { error } = answer
  if (error?.code === 'ErrorSendAsDenied')
    throw Object.assign(
      new Error(
        shared
          ? t('Your organization hasn’t let you send from {address}. An Exchange admin can give you Send As or Send on Behalf rights to it.', { address: shared })
          : t('Microsoft won’t send from that address: your mailbox has no Send As rights to it. An Exchange admin can grant them.'),
      ),
      { code: 'ErrorSendAsDenied' },
    )
  throw graphRefusal(response.status, answer, undefined, retryAfter(response.headers))
}

export async function graphMessages(account: Account, messageId: string, { folder, select = 'id', ...options }: { folder?: string; select?: string } & Parameters<typeof graph>[2] = {}) {
  const filter = `internetMessageId eq ${odataText(bracketed(messageId))}`
  const found = await graph(account, `me/${folder ? `mailFolders/${folder}/` : ''}messages?$filter=${encodeURIComponent(filter)}&$select=${select}`, options)
  return found?.value ?? []
}

export type GraphFolders = { byPath: Map<string, string>; byId: Map<string, string>; builtIn: Map<string, string>; archive: string | null }
const graphFolderCache = expiring<string, GraphFolders>(10 * MINUTE_MS)

export async function graphFolders(account: Account, { fresh = false } = {}): Promise<GraphFolders> {
  const known = graphFolderCache.get(account.id)
  if (!fresh && known) return known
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
  const builtIn: Map<string, string> = new Map()
  await Promise.all(
    Object.keys(OUTLOOK_ROLES).map(async (name) => {
      const folder = await graph(account, `me/mailFolders/${name}?$select=id`).catch(() => null)
      if (folder) builtIn.set(folder.id, name)
    }),
  )
  const archive = [...builtIn].find(([, name]) => name === 'archive')?.[0] ?? null
  const found = { byPath, byId, builtIn, archive }
  graphFolderCache.set(account.id, found)
  return found
}

export const forgetGraphFolders = (accountId: string) => graphFolderCache.delete(accountId)
onForget(forgetGraphFolders)
onSignedInAgain(forgetGraphFolders)
