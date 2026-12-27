import { findAccount, getAccount, listAccounts } from '../accounts/accounts.ts'
import { perAccount } from '../accounts/peraccount.ts'
import { settings } from '../settings.ts'
import * as cached from './cacheReading.ts'
import * as cachePages from './cachePages.ts'
import * as finding from './finding.ts'
import * as mailFolders from './folders.ts'
import { roleSearch } from './foldernames.ts'
import * as identities from './identities.ts'
import type { MailAccount } from './imap.ts'
import { EVERY, FEEDS, newestFirst, oncePerMessage, pageOrder } from './listed.ts'
import { withKnownSenders } from './relevant.ts'
import * as schedule from './schedule.ts'
import { everyFound, sourceOf, type Source } from './sources.ts'
import { inboxOf, isInbox } from './splits.ts'
import type { Page, Summary, View } from '../api/mail.ts'
import type { SavedSearch } from '../api/settings.ts'
import type { SearchOrder } from '../api/mail.ts'

type Expand = (query: string) => Promise<string>
type Splitting = (searches: SavedSearch[]) => Promise<SavedSearch[]>

async function roleView(account: MailAccount, role: string): Promise<{ path?: string; query?: string } | null> {
  const query = roleSearch(account, role)
  if (query) return { query }
  const path = await mailFolders.folderFor(account, role).catch(() => undefined)
  if (path) return { path }
  if (role === 'starred') return { query: 'is:starred' }
  return null
}

async function sourcesOf({ account, folder, role, split, label, q }: View, withSplitMail: Splitting) {
  const inbox = isInbox({ account, folder, role, label }) && !q
  const searches = inbox ? await withSplitMail(settings().searches) : []
  const splitOf = (source: Source) => (inbox ? inboxOf(searches, source.id, split, 'account' in source ? identities.addressesOf(source.account) : []) : null)
  const byRole = role && !folder && account !== FEEDS
  const accounts = !account ? listAccounts() : byRole ? [getAccount(account)] : []
  const views = new Map(byRole ? await Promise.all(accounts.map(async (candidate) => [candidate.id, await roleView(candidate, role)] as const)) : [])
  const all = account && !byRole ? [sourceOf(account)] : accounts.filter((candidate) => !byRole || views.get(candidate.id)).map((candidate) => sourceOf(candidate.id))
  const pathOf = (source: Source) => folder ?? views.get(source.id)?.path ?? 'INBOX'
  const queryOf = (source: Source) => [q, views.get(source.id)?.query, label && `label:"${label}"`].filter(Boolean).join(' ') || undefined
  return { all, pathOf, splitOf, queryOf }
}

const onceEach = (messages: Summary[]) => oncePerMessage(messages, (m) => m.messageId ?? m.id)

function withoutSnoozedHere(messages: Summary[], q: string | undefined) {
  if (q) return messages
  const snoozedHere = schedule.snoozedHere()
  return messages.filter((m) => !snoozedHere(m))
}

export async function pageOf(view: View & { order?: SearchOrder; deep?: string; cursor?: string }, { expand, withSplitMail }: { expand: Expand; withSplitMail: Splitting }): Promise<Page> {
  const { order } = view
  const cursor = view.cursor ? JSON.parse(view.cursor) : null
  const { all, pathOf, splitOf, queryOf } = await sourcesOf(view, withSplitMail)
  const sources = all.filter((source) => !cursor || cursor[source.id])
  const bestToo = order === 'best' && !cursor && !view.deep
  const results = await perAccount(view.q ? 'search' : 'messages', sources, async (source) => {
    const asked = queryOf(source)
    if (!asked) return { accountId: source.id, ...(await source.page(pathOf(source), cursor?.[source.id], splitOf(source), order === 'oldest')) }
    const q = await expand(asked)
    const found = await source.search(pathOf(source), q, { deep: Boolean(view.deep), at: cursor?.[source.id], order })
    const best = bestToo ? await source.best(pathOf(source), q) : []
    return { accountId: source.id, next: null, ...found, messages: onceEach([...found.messages, ...best]) }
  })
  const next = Object.fromEntries(results.filter((r) => r.next).map((r) => [r.accountId, r.next]))
  const lefts = results.map((r) => r.left ?? (r.next ? undefined : 0))
  const messages = results.flatMap((r) => r.messages ?? [])
  return {
    messages: withoutSnoozedHere(view.q ? withKnownSenders(messages) : messages, view.q).sort(pageOrder(order)),
    cursor: Object.keys(next).length ? next : null,
    ...(lefts.every((n) => typeof n === 'number') && { left: lefts.reduce((a, b) => a + b, 0) }),
    errors: results.filter((r) => r.error),
    ...(results.some((r) => r.deeper) && { deeper: true }),
  }
}

export async function every(view: View, { expand, withSplitMail }: { expand: Expand; withSplitMail: Splitting }) {
  const { all, pathOf, splitOf, queryOf } = await sourcesOf(view, withSplitMail)
  const results = await perAccount(view.q ? 'search' : 'messages', all, async (source) => {
    const path = pathOf(source)
    const asked = queryOf(source)
    if (asked) return everyFound(source.search, path, await expand(asked))
    const messages = []
    let at: number | string | null | undefined
    do {
      const page = await source.page(path, at, splitOf(source), false, EVERY)
      messages.push(...page.messages)
      at = page.next
    } while (at != null && messages.length < EVERY)
    return { messages: messages.slice(0, EVERY), more: at != null }
  })
  return {
    messages: withoutSnoozedHere(results.flatMap((r) => r.messages ?? []), view.q).sort(newestFirst),
    ...(results.some((r) => r.more) && { more: true }),
    errors: results.filter((r) => r.error),
  }
}

export async function conversationSizes(conversations: { key: string; accountId: string; folder: string; threadId: string | null; ids?: string[] }[]) {
  const sizes: Record<string, number> = {}
  const where: Map<string, string[]> = new Map()
  for (const { key, accountId, folder, threadId, ids } of conversations) {
    if (accountId === FEEDS || !cached.isOpen() || !findAccount(accountId)) continue
    const at = `${accountId}\n${folder}`
    if (!where.has(at)) where.set(at, await finding.conversationFolders(getAccount(accountId), folder).catch(() => []))
    const folders = where.get(at) ?? []
    if (!cached.allCopied(accountId, folders)) continue
    sizes[key] = cachePages.conversation(accountId, folders, { threadId, ids: ids ?? [] }).filter((m) => !m.draft).length
  }
  return sizes
}
