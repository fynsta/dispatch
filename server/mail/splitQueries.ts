import { addressesOf } from './identities.ts'
import * as finding from './finding.ts'
import { providerOf } from './providers.ts'
import { idQuery } from '../text/addresses.ts'
import { serversOnly } from '../query.ts'
import { splitsOf, type Split } from './splits.ts'
import type { MailAccount } from './imap.ts'
import type { SavedSearch } from '../api/settings.js'

const SPLIT_MOST = 500
const NOTHING = 'rfc822msgid:none@dispatch.invalid'

async function answerable(account: MailAccount, query: string, own: string[]) {
  if (!serversOnly(query, providerOf(account))) return query
  const found = await finding.search(account, 'INBOX', `${query} in:inbox`, own, SPLIT_MOST).catch(() => null)
  if (!found) return query
  return found.flatMap((m) => (m.messageId ? [idQuery(m.messageId)] : [])).join(' OR ') || NOTHING
}

export const answerableSplit = async (account: MailAccount, split?: Split | null) =>
  split && { ...split, queries: await Promise.all(split.queries.map((q) => answerable(account, q, split.own))) }

export const answerableSplits = (account: MailAccount, searches: SavedSearch[] = []) => {
  const splitting = new Set(splitsOf(searches, account.id))
  const own = addressesOf(account)
  return Promise.all(searches.map(async (s) => (splitting.has(s) ? { ...s, query: await answerable(account, s.query, own) } : s)))
}
