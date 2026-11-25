import { findAccount, getAccount, listAccounts } from '../accounts/accounts.ts'
import { perAccount } from '../accounts/peraccount.ts'
import { settings } from '../settings.ts'
import * as cached from './cacheReading.ts'
import * as cachePages from './cachePages.ts'
import * as finding from './finding.ts'
import * as identities from './identities.ts'
import { EVERY, FEEDS, newestFirst, oncePerMessage } from './listed.ts'
import { withKnown } from './relevant.ts'
import * as schedule from './schedule.ts'
import { roleView, sourceOf, type Source } from './sources.ts'
import { inboxOf, isInbox } from './splits.ts'
import type { Page, View } from '../api/mail.js'
import type { SavedSearch, SearchOrder } from '../api/settings.js'

type Expand = (query: string) => Promise<string>
type Splitting = (searches?: SavedSearch[]) => Promise<SavedSearch[]>

async function sourcesOf({ account, folder, role, split, q }: View, withSplitMail: Splitting) {
  const inbox = isInbox({ account, folder, role }) && !q
  const searches = inbox ? await withSplitMail(settings().searches) : []
  const splitOf = (source: Source) => (inbox ? inboxOf(searches, source.id, split, 'account' in source ? identities.addressesOf(source.account) : []) : null)
  const byRole = role && !folder && account !== FEEDS
  const accounts = !account ? listAccounts() : byRole ? [getAccount(account)] : []
  const views = new Map(byRole ? await Promise.all(accounts.map(async (candidate) => [candidate.id, await roleView(candidate, role)] as const)) : [])
  const all = account && !byRole ? [sourceOf(account)] : accounts.filter((candidate) => !byRole || views.get(candidate.id)).map((candidate) => sourceOf(candidate.id))
  const pathOf = (source: Source) => folder ?? views.get(source.id)?.path ?? 'INBOX'
  const queryOf = (source: Source) => [q, views.get(source.id)?.query].filter(Boolean).join(' ') || undefined
  return { all, pathOf, splitOf, queryOf }
}

const notSnoozedHere = (q: string | undefined) => {
  const snoozedHere = q ? () => false : schedule.snoozedHere()
  return (m: Parameters<typeof snoozedHere>[0]) => !snoozedHere(m)
}

export async function pageOf(view: View & { order?: SearchOrder; deep?: string; cursor?: string }, { expand, withSplitMail }: { expand: Expand; withSplitMail: Splitting }): Promise<Page> {
  const oldest = view.order === 'oldest'
  const cursor = view.cursor ? JSON.parse(view.cursor) : null
  const { all, pathOf, splitOf, queryOf } = await sourcesOf(view, withSplitMail)
  const sources = all.filter((source) => !cursor || cursor[source.id])
  const bestToo = view.order === 'best' && !cursor && !view.deep
  const results = await perAccount(view.q ? 'search' : 'messages', sources, async (source) => {
    const asked = queryOf(source)
    if (!asked) return { accountId: source.id, ...(await source.page(pathOf(source), cursor?.[source.id], splitOf(source), oldest)) }
    const q = await expand(asked)
    const found = await source.search(pathOf(source), q, Boolean(view.deep), cursor?.[source.id])
    const best = bestToo ? await source.best(pathOf(source), q) : []
    return { accountId: source.id, next: null, ...found, messages: oncePerMessage([...found.messages, ...best], (m) => m.messageId ?? m.id) }
  })
  const next = Object.fromEntries(results.filter((r) => r.next).map((r) => [r.accountId, r.next]))
  const lefts = results.map((r) => r.left ?? (r.next ? undefined : 0))
  const messages = results.flatMap((r) => r.messages ?? [])
  return {
    messages: (view.q ? messages.map((m) => withKnown(m)) : messages).filter(notSnoozedHere(view.q)).sort(oldest ? (a, b) => newestFirst(b, a) : newestFirst),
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
    if (asked) {
      const found = await source.search(path, await expand(asked), false, null, EVERY)
      const deeper = found.deeper ? (await source.search(path, await expand(asked), true, null, EVERY)).messages : []
      const messages = [...found.messages, ...deeper.filter((m) => !found.messages.some((f) => f.id === m.id || (m.messageId && f.messageId === m.messageId)))]
      return { messages: messages.slice(0, EVERY), more: messages.length > EVERY || found.messages.length === EVERY }
    }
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
    messages: results.flatMap((r) => r.messages ?? []).filter(notSnoozedHere(view.q)).sort(newestFirst),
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
    if (!folders.length || !folders.every((p) => cached.folder(accountId, p)?.complete)) continue
    sizes[key] = cachePages.conversation(accountId, folders, { threadId, ids: ids ?? [] }).filter((m) => !m.draft).length
  }
  return sizes
}
