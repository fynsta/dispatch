import { findAccount, getAccount, listAccounts } from '../accounts/accounts.ts'
import { perAccount } from '../accounts/peraccount.ts'
import { settings } from '../settings.ts'
import * as cached from './cacheReading.ts'
import * as cachePages from './cachePages.ts'
import * as finding from './finding.ts'
import * as identities from './identities.ts'
import { EVERY, FEEDS, newestFirst } from './listed.ts'
import * as schedule from './schedule.ts'
import { roleView, sourceOf, type Source } from './sources.ts'
import { inboxOf } from './splits.ts'
import type { ListOrder, Page, View } from '../api/mail.js'
import type { SavedSearch } from '../api/settings.js'

/*
 * What a view lists: a source's folder, or, with no folder, the inbox of one source or of all accounts. Without an
 * account: every account's inbox, or with `role` each account's folder with that role (e.g. Sent), skipping accounts
 * without one. With an account and `role`: that account's folder with the role. Starred, where an account has no such
 * folder, is its starred mail anywhere (`is:starred`); Gmail's Done is its mail outside the inbox (`in:done`); Snoozed
 * is empty until the first snooze creates it. A search runs `expand` on its query first (task mail).
 */

type Expand = (query: string) => Promise<string>
type Splitting = (searches?: SavedSearch[]) => Promise<SavedSearch[]>

/** The sources a view lists, with each one's folder, split and search. */
async function sourcesOf({ account, folder, role, split, q }: View, withSplitMail: Splitting) {
  // An inbox (one account's or all) lists what its splits leave, or with `split` that split's mail (splits.ts).
  const inbox = !folder && (!role || role === 'inbox') && !q && account !== FEEDS
  const searches = inbox ? await withSplitMail(settings().searches) : []
  const splitOf = (source: Source) => (inbox ? inboxOf(searches, source.id, split, 'account' in source ? identities.addressesOf(source.account) : []) : null)
  // With `role`: each account's folder with that role, or the search standing in for it (roleView).
  const byRole = role && !folder && account !== FEEDS
  const accounts = !account ? listAccounts() : byRole ? [getAccount(account)] : []
  const views = new Map(byRole ? await Promise.all(accounts.map(async (candidate) => [candidate.id, await roleView(candidate, role)] as const)) : [])
  const all = account && !byRole ? [sourceOf(account)] : accounts.filter((candidate) => !byRole || views.get(candidate.id)).map((candidate) => sourceOf(candidate.id))
  const pathOf = (source: Source) => folder ?? views.get(source.id)?.path ?? 'INBOX'
  const queryOf = (source: Source) => [q, views.get(source.id)?.query].filter(Boolean).join(' ') || undefined
  return { all, pathOf, splitOf, queryOf }
}

/** Mail the user snoozed only for themselves (in mail others read too) stays out until it wakes; a search finds it. */
const notSnoozedHere = (q: string | undefined) => {
  const snoozedHere = q ? () => false : schedule.snoozedHere()
  return (m: Parameters<typeof snoozedHere>[0]) => !snoozedHere(m)
}

/**
 * A page of a view, answered from the copy where it is complete (its cursor then `cache:` plus the number loaded). A
 * search is answered a page at a time too, with `deeper` set where the server may find more in mail older than the
 * retained plain text, which `deep` asks for. With `oldest` the page starts at the oldest message and goes forward.
 */
export async function pageOf(view: View & { order?: ListOrder; deep?: string; cursor?: string }, { expand, withSplitMail }: { expand: Expand; withSplitMail: Splitting }): Promise<Page> {
  const oldest = view.order === 'oldest'
  const cursor = view.cursor ? JSON.parse(view.cursor) : null
  const { all, pathOf, splitOf, queryOf } = await sourcesOf(view, withSplitMail)
  const sources = all.filter((source) => !cursor || cursor[source.id])
  const results = await perAccount(view.q ? 'search' : 'messages', sources, async (source) => {
    const asked = queryOf(source)
    if (asked) return { accountId: source.id, next: null, ...(await source.search(pathOf(source), await expand(asked), Boolean(view.deep), cursor?.[source.id])) }
    return { accountId: source.id, ...(await source.page(pathOf(source), cursor?.[source.id], splitOf(source), oldest)) }
  })
  const next = Object.fromEntries(results.filter((r) => r.next).map((r) => [r.accountId, r.next]))
  // How many come after this page, when every account can say.
  const lefts = results.map((r) => r.left ?? (r.next ? undefined : 0))
  return {
    messages: results.flatMap((r) => r.messages ?? []).filter(notSnoozedHere(view.q)).sort(oldest ? (a, b) => newestFirst(b, a) : newestFirst),
    cursor: Object.keys(next).length ? next : null,
    ...(lefts.every((n) => typeof n === 'number') && { left: lefts.reduce((a, b) => a + b, 0) }),
    errors: results.filter((r) => r.error),
    ...(results.some((r) => r.deeper) && { deeper: true }),
  }
}

/**
 * Every message of a view or search, not just a page, for acting on all of them: a search covers the copy and the
 * servers, up to EVERY per account, newest first; `more` is set where an account has more.
 */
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
  // Locally snoozed mail stays out, as in the list, so selecting all doesn't act on it for everyone.
  return {
    messages: results.flatMap((r) => r.messages ?? []).filter(notSnoozedHere(view.q)).sort(newestFirst),
    ...(results.some((r) => r.more) && { more: true }),
    errors: results.filter((r) => r.error),
  }
}

/**
 * The message count of each listed conversation (including replies in Sent or All Mail, excluding drafts), keyed as
 * asked; left out where the local copy doesn't hold every folder the conversation spans.
 */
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
