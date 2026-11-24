import { findAccount, getAccount, listAccounts } from '../accounts/accounts.ts'
import * as cached from './cacheReading.ts'
import * as calendars from '../calendar/calendars.ts'
import { keepLinks } from '../calendar/links.ts'
import { addressesOf, identities } from './identities.ts'
import { enrich, fromCopy, messageOf, readMessage } from './reading.ts'
import { checked } from './checked.ts'
import { learnOrganizer, meetingOfMail } from './invitations.ts'
import * as outbox from './outbox.ts'
import { providerOf } from './providers.ts'
import { roleSearch } from './foldernames.ts'
import { idQuery } from '../text/addresses.ts'
import { isMe, serversOnly, tokens } from '../query.ts'
import * as sync from './sync.ts'
import { textSince } from './mailKeptSince.ts'
import type { MailAccount } from './imap.ts'
import type { Conversation, Folder, Item, Message, Moved, Summary } from '../api/mail.js'
import type { Back, Flag, To } from './outboxActions.ts'
import { FLAG_FIELDS } from './cache.ts'
import { splitsOf, type Split } from './splits.ts'
import type { SavedSearch } from '../api/settings.js'
import type { Parsed } from './messages.ts'
import * as cachePages from './cachePages.ts'
import * as reading from '../calendar/reading.ts'
import * as mailFolders from './folders.ts'
import * as finding from './finding.ts'
import { answeringMissing } from './answering.ts'
import * as mailMessages from './messages.ts'

type ConversationOf = { threadId?: string | null; ids?: string[] }
type Paged = { messages: Summary[]; next: string | number | null; left?: number }

export type MessageOptions = { whole?: boolean; writtenTo?: () => ReadonlyMap<string, string> }

/**
 * Where messages come from: each mail account (via the IMAP modules and the copy in cache.ts) and the sources other
 * areas add, such as the feeds (feeds/source.ts). Routes that list, read and flag messages talk to a source whatever its
 * kind, and move them through moving.ts; mail-only features (reply, drafts, snooze, mute) stay with the accounts.
 * `email` is how errors name it.
 */
export type Source = {
  id: string
  email: string
  folders(): Promise<Folder[]>
  page(path: string, at?: string | number | null, split?: Split | null, oldest?: boolean, size?: number): Promise<Paged>
  search(path: string, q: string, deep?: boolean, at?: string | null, most?: number): Promise<Omit<Paged, 'next'> & { next?: string | number | null; deeper?: boolean }>
  message(path: string, uid: number | string, options?: MessageOptions): Promise<Message>
  conversation(path: string, of: ConversationOf): Promise<Summary[]>
  inFolder(path: string, of: ConversationOf): Promise<Summary[]>
  setFlag(path: string, uids: (number | string)[], flag: keyof typeof FLAGS, value: boolean): Promise<unknown>
  unread(): Promise<number>
  move(folder: string, items: Item[], to: To): Promise<Moved | null>
  restore(move: Moved): Promise<Back[] | null>
} & ({ kind: 'mail'; account: MailAccount } | { kind: 'feeds' })

const added: Map<string, { source: Source; shown: () => boolean }> = new Map()

/** Adds a source besides the mail accounts, listed while `shown` says so. */
export const addSource = (source: Source, shown: () => boolean) => void added.set(source.id, { source, shown })

/** Every source: the mail accounts, then the sources added that are shown. */
export const all = (): Source[] => [...listAccounts().map(mailSource), ...[...added.values()].filter((a) => a.shown()).map((a) => a.source)]

/** The source with this ID; throws for an account that no longer exists. */
export const sourceOf = (id: string): Source => added.get(id)?.source ?? mailSource(getAccount(id))

/**
 * Where a role is listed for an account: a folder, or a search where there is no folder (Gmail's Done, see roleSearch);
 * on other accounts Starred is the starred mail wherever it is. Null if neither applies.
 */
export async function roleView(account: MailAccount, role: string): Promise<{ path?: string; query?: string } | null> {
  const query = roleSearch(account, role)
  if (query) return { query }
  const path = await mailFolders.folderFor(account, role).catch(() => undefined)
  if (path) return { path }
  if (role === 'starred') return { query: 'is:starred' }
  return null
}

const PAGE = 50

/**
 * Completes conversations ({ items, ids, threadId } each) with messages beyond their `items`, in the folders the items
 * are in: the list loads a conversation a page at a time, while Done, Delete, Move and Mute act on all of it. `only`
 * is a function mapping a conversation to the folders to search instead. Where the server can't say, only the items count.
 */
export async function restOf(threads: Conversation[], only = (t: Conversation) => t.items.map((i) => i.folder)) {
  const found: Item[] = []
  for (const thread of threads) {
    const known = new Set(thread.items.map((i) => `${i.accountId}\n${i.folder}\n${i.uid}`))
    for (const folder of new Set(only(thread))) {
      const accountId = thread.items[0].accountId
      const messages = await sourceOf(accountId)
        .inFolder(folder, { threadId: thread.threadId, ids: thread.ids ?? [] })
        .catch(() => [])
      for (const m of messages)
        if (!known.has(`${accountId}\n${folder}\n${m.uid}`) && !m.draft)
          found.push({ accountId, folder, uid: m.uid, messageId: m.messageId })
    }
  }
  return found
}

const FLAGS = Object.fromEntries(Object.entries(FLAG_FIELDS).map(([flag, field]) => [field, flag])) as Record<'seen' | 'starred', Flag>

function mailSource(account: MailAccount): Source {
  return {
    id: account.id,
    email: account.email,
    kind: 'mail' as const,
    account,
    folders: () => mailFolders.shownFolders(account),
    // A folder whose cache is complete answers from it (and syncs); its cursor is then `cache:` plus the last message
    // loaded. With `split`, the inbox's mail is that of the named splits (splits.ts), which the cache can evaluate; until
    // the inbox is fully cached, a split is its search on the server and the inbox's own list is the whole inbox.
    async page(path: string, at?: string | number | null, split?: Split | null, oldest = false, size = PAGE) {
      if (at == null) sync.soon(account, path)
      if (split && !split.homes.length) return { messages: [], next: null }
      // The cache this cursor belonged to is gone (e.g. the folder was recreated and is syncing again): the list ends here.
      if (String(at ?? '').startsWith('cache:') && !cached.folder(account.id, path)?.complete)
        return { messages: [], next: null, left: 0 }
      if (cached.folder(account.id, path)?.complete && (at == null || String(at).startsWith('cache:')))
        return kept(account, path, at, await onServer(account, split), oldest, size)
      // Listed by the server (e.g. while the cache is first built): queued outbox actions run first, or the user's latest
      // change would appear undone. Offline, the server's list fails as it normally would.
      await outbox.ready(account.id).catch(() => {})
      if (split && !split.homes.includes(-1))
        return {
          messages:
            at == null
              ? await finding.search(account, path, `${split.queries[split.homes[0]]} in:inbox`, split.own, size)
              : [],
          next: null,
        }
      return finding.page(account, path, at, oldest, size)
    },
    search: (path: string, q: string, deep?: boolean, at?: string | null, most?: number) => find(account, path, q, deep, at, most),
    async message(path: string, uid: number | string, { writtenTo = () => new Map() }: MessageOptions = {}): Promise<Message> {
      let parsed: Parsed
      try {
        parsed = await readMessage(account, path, uid)
      } catch (error) {
        parsed = await fromCopy(account, path, uid, error)
      }
      const inSpam = (await mailFolders.roleOf(account, path).catch(() => null)) === 'spam'
      const found = await enrich(parsed, account, writtenTo(), inSpam)
      learnOrganizer(account, parsed)
      for (const [kind, bookings] of Object.entries(found.holds))
        checked('its links to its events', () => keepLinks(account.id, parsed.messageId, kind, bookings), null)
      if (found.gmailAdds) calendars.hurry(account.id, Date.parse(found.gmailAdds))
      return messageOf(parsed, found)
    },
    async conversation(path: string, { threadId, ids }: ConversationOf) {
      const folders = cached.isOpen() ? await finding.conversationFolders(account, path) : []
      if (folders.length && folders.every((p) => cached.folder(account.id, p)?.complete)) {
        const kept = cachePages.conversation(account.id, folders, { threadId, ids })
        // A folder synced later than the inbox, as Gmail's All Mail, may not hold yet what a new reply answers.
        if (!answeringMissing(kept).length) return kept
      }
      return finding.conversation(account, path, { threadId, ids })
    },
    // The conversation's messages that are in `path` itself, from the cache where it holds the whole folder.
    async inFolder(path: string, { threadId, ids }: ConversationOf) {
      if (cached.isOpen() && cached.folder(account.id, path)?.complete)
        return cachePages.conversation(account.id, [path], { threadId, ids })
      return finding.inConversation(account, path, { threadId, ids })
    },
    // Changes the server can't receive yet are queued in the outbox and shown as done in the cache.
    setFlag: (path: string, uids: (number | string)[], flag: keyof typeof FLAGS, value: boolean) => outbox.flag(account, path, uids, FLAGS[flag], value),
    unread: () => finding.unread(account),
    move: (folder: string, items: Item[], to: To) => outbox.move(account, folder, items, to),
    restore: (move: Moved) => outbox.restore(account, move),
  }
}

/**
 * A split's query as the cache can answer it: one with terms only the server can (larger:, category:, is:important…)
 * becomes the Message-IDs of the inbox mail the server finds for it, the newest SPLIT_MOST; left as written those terms
 * would match nothing. `own` is what `me` means.
 */
async function answerable(account: MailAccount, query: string, own: string[]) {
  if (!serversOnly(query, providerOf(account))) return query
  const found = await finding.search(account, 'INBOX', `${query} in:inbox`, own, SPLIT_MOST)
  return found.flatMap((m) => (m.messageId ? [idQuery(m.messageId)] : [])).join(' OR ') || 'rfc822msgid:none@dispatch.invalid'
}
const SPLIT_MOST = 500

/** The inbox's splits (`split` as splits.ts defines it), each query `answerable`. */
const onServer = async (account: MailAccount, split?: Split | null) =>
  split && { ...split, queries: await Promise.all(split.queries.map((q) => answerable(account, q, split.own))) }

/**
 * The saved searches, those that split the account's inbox with their queries `answerable`, so what the unread counts and
 * notifications match the account's mail with is what its split lists hold; one the server can't answer now stays as written.
 */
export const answerableSplits = (account: MailAccount, searches: SavedSearch[] = []) => {
  const splitting = new Set(splitsOf(searches, account.id))
  const own = addressesOf(account)
  return Promise.all(searches.map(async (s) => (splitting.has(s) ? { ...s, query: await answerable(account, s.query, own).catch(() => s.query) } : s)))
}

/** A page of a cached folder, newest first (or `oldest` first), starting after the cursor `at` ("cache:date uid"), with the cursor for the next page and how many messages follow. */
function kept(account: MailAccount, path: string, at: string | number | null | undefined, split: Split | null | undefined, oldest: boolean, size = PAGE) {
  const key = at ? String(at).slice('cache:'.length) : null
  const after = key
    ? { date: key.slice(0, key.lastIndexOf(' ')), uid: Number(key.slice(key.lastIndexOf(' ') + 1)) }
    : null
  const { messages, left } = cachePages.pageAfter(account.id, path, after, size, split, oldest)
  const last = messages.at(-1)
  return { messages, next: left && last ? `cache:${last.woke ?? last.date} ${last.uid}` : null, left }
}

/**
 * Searches an account's mail: in the cache once its inbox is complete there (all folders except Spam and Trash unless
 * `in:` says otherwise), otherwise on the server, also for operators the cache can't answer such as larger:. The cache
 * stores plain text of recent mail only, so a word search can go `deeper`: with `deep` the server is asked too and can
 * find words in older mail. Paged from `at`, the previous page's cursor (`cache:` plus the last message shown, or the
 * server's, see `mail.searchPage`); at most `most` per page if given.
 */
async function find(account: MailAccount, path: string, q: string, deep?: boolean, at?: string | null, most?: number): Promise<{ messages: Summary[]; next: string | null; left: number; deeper?: boolean }> {
  // `me` (from:me) means any of the account's addresses.
  const own = tokens(q).some((t) => t.key && isMe(t.value))
    ? (await identities(account)).map((i) => i.email)
    : []
  // As for a folder's list: a cursor from a cache that is gone ends the search.
  if (String(at ?? '').startsWith('cache:') && !cached.folder(account.id, 'INBOX')?.complete)
    return { messages: [], next: null, left: 0 }
  const server = () => finding.searchPage(account, path, q, at, own, most)
  if (
    !cached.folder(account.id, 'INBOX')?.complete ||
    serversOnly(q, providerOf(account)) ||
    (!deep && String(at ?? '').startsWith('imap:'))
  )
    return server()
  const places = await finding.searchFolders(account, path, q)
  const known = places.filter((p) => cached.folder(account.id, p.path))
  // A folder the cache doesn't hold (e.g. a Gmail label) is searched entirely on the server.
  const everywhere = known.length < places.length
  if (deep) return finding.searchPage(account, path, everywhere ? q : `${q} before:${textSince()}`, at, own, most)
  const after = at ? JSON.parse(String(at).slice('cache:'.length)) : null
  const { messages, left } = cachePages.searchPage(account.id, known, q, { after, own, most })
  const last = messages.at(-1)
  return {
    messages,
    next: left && last
      ? `cache:${JSON.stringify({ date: last.date, uid: last.uid, folder: last.folder, id: last.messageId })}`
      : null,
    left,
    ...(!at && { deeper: everywhere || tokens(q).some((t) => !t.key) }),
  }
}

/**
 * Searches each of `accounts` in turn, as `find` does, and returns the first of the newest few results for which `read`
 * returns something, as { account, m, found }; null if none does.
 */
export async function firstFound<T>(accounts: MailAccount[], query: string, read: (account: MailAccount, m: Summary) => Promise<T | null | undefined | false>) {
  for (const account of accounts) {
    for (const m of (await find(account, 'INBOX', query, false, null, 5).catch(() => ({ messages: [] }))).messages) {
      const found = await read(account, m)
      if (found) return { account, m, found }
    }
  }
  return null
}

/**
 * The inbox mail that cancels event `id`: among the newest from its organizer naming it, in the account whose calendar
 * holds it. Only works while the calendar still holds the cancelled event.
 */
export async function callingOff(id: string): Promise<Item | null> {
  const event = reading.event(id)
  const organizer = event?.cancelled && event.organizer?.address
  const account = organizer && findAccount(calendars.accountIdOf(event.calendar))
  if (!account) return null
  const found = await firstFound([account], `in:inbox from:${organizer} "${event.summary.replace(/"/g, '')}"`, async (account, m) => {
    const parsed = await mailMessages.message(account, m.folder, m.uid).catch(() => null)
    return parsed && (await meetingOfMail(account, parsed))?.event === id
  })
  return found && { accountId: found.account.id, folder: found.m.folder, uid: found.m.uid, messageId: found.m.messageId ?? null }
}

