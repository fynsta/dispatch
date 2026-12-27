import { listAccounts, type Account } from '../accounts/accounts.ts'
import type { Summary } from '../api/mail.ts'
import type { SavedSearch } from '../api/settings.ts'
import { accountName } from '../accounts/names.ts'
import { perAccount } from '../accounts/peraccount.ts'
import { displayName } from '../text/addresses.ts'
import { loudIn } from '../unread.ts'
import { hasDoneFolder } from './folders.ts'
import { newestAcross } from './listed.ts'
import { sourceOf } from './sources.ts'
import { conversationsOf } from './threading.ts'

export async function menuBarMail(limit: number, searches: SavedSearch[]) {
  const accounts = listAccounts()
  const results = await perAccount('search', accounts, async (account) => {
    const loud = await loudIn(account, searches)
    return { account, hasDoneFolder: await hasDoneFolder(account, 'INBOX'), messages: (await sourceOf(account.id).search('INBOX', 'is:unread in:inbox', false)).messages.filter(loud) }
  })
  return latestUnread(results.filter((result) => result.messages), limit, accounts.length > 1)
}

export function latestUnread(results: { account: Account; hasDoneFolder: boolean; messages: Summary[] }[], limit: number, several: boolean) {
  const withDoneFolder = new Set(results.filter((result) => result.hasDoneFolder).map(({ account }) => account.id))
  return conversationsOf(newestAcross(results).filter((m) => !m.seen && !m.draft))
    .map((group) => group[0])
    .slice(0, limit)
    .map(({ account, ...m }) => ({
      id: m.id,
      accountId: m.accountId,
      folder: m.folder,
      uid: m.uid,
      messageId: m.messageId,
      parents: m.parents,
      threadId: m.threadId,
      from: displayName(m.from),
      subject: m.subject,
      preview: m.snippet ?? '',
      date: m.date,
      hasDoneFolder: withDoneFolder.has(m.accountId),
      ...(several && { account: accountName(account) }),
    }))
}
