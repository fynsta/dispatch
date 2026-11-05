import { getAccount, listAccounts } from '../accounts/accounts.ts'
import { settings } from '../settings.ts'
import * as cache from './cache.ts'
import * as calendars from '../calendar/calendars.ts'
import { keepLinks } from '../calendar/links.ts'
import * as feeds from '../feeds/feeds.ts'
import { addressesOf, identities } from '../accounts/identities.ts'
import { checked, enrich, fromCopy, messageOf, readMessage } from './reading.ts'
import { learnOrganizer, meetingOfMail } from './invitations.ts'
import * as mail from './mail.ts'
import * as outbox from './outbox.ts'
import { roleSearch } from './foldernames.ts'
import { serversOnly, tokens } from './query.ts'
import * as sync from './sync.ts'
import type { MailAccount } from './imap.ts'
import type { Back } from './outbox.ts'
import type { Conversation, Folder, Item, Message, Moved, Summary } from '../api/mail.js'
import type { Split } from './splits.ts'
import type { Parsed } from './messages.ts'

type ConversationOf = { threadId?: string | null; ids?: string[] }
type Paged = { messages: Summary[]; next: string | number | null; left?: number }

export type MessageOptions = { peek?: boolean; whole?: boolean; writtenTo?: () => Set<string> }

/**
 * Where messages come from: each mail account (via mail.ts and the copy in cache.ts) and the feeds (feeds.ts). Routes
 * that list, read and flag messages talk to a source whatever its kind, and move them through moving.ts; mail-only
 * features (reply, drafts, snooze, mute) stay in mail.ts and the accounts. `email` is how errors name it.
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
  restore(move: Moved): Promise<Back[] | null>
  unread(): Promise<number>
} & ({ kind: 'mail'; account: MailAccount } | { kind: 'feeds' })

export const FEEDS = feeds.ID

/** Whether feeds are enabled in Settings → Feeds: off until switched on, but on for anyone who followed feeds before the switch existed. */
export const feedsOn = () => settings().feeds ?? feeds.list().length > 0

/** Every source: the mail accounts, then the feeds when they are enabled and at least one is followed. */
export const all = (): Source[] => [...listAccounts().map(mailSource), ...(feedsOn() && feeds.list().length ? [feedSource] : [])]

/** The source with this ID; throws for an account that no longer exists. */
export const sourceOf = (id: string): Source => (id === FEEDS ? feedSource : mailSource(getAccount(id)))

/**
 * Where a role is listed for an account: a folder, or a search where there is no folder (Gmail's Done, see roleSearch);
 * on other accounts Starred is the starred mail wherever it is. Null if neither applies.
 */
export async function roleView(account: MailAccount, role: string): Promise<{ path?: string; query?: string } | null> {
  const query = roleSearch(account.kind, role)
  if (query) return { query }
  const path = await mail.folderFor(account, role).catch(() => undefined)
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

const FLAGS = { seen: '\\Seen', starred: '\\Flagged' } as const

function mailSource(account: MailAccount): Source {
  return {
    id: account.id,
    email: account.email,
    kind: 'mail' as const,
    account,
    folders: () => mail.folders(account),
    // A folder whose cache is complete answers from it (and syncs); its cursor is then `cache:` plus the last message
    // loaded. With `split`, the inbox's mail is that of the named splits (splits.ts), which the cache can evaluate; until
    // the inbox is fully cached, a split is its search on the server and the inbox's own list is the whole inbox.
    async page(path: string, at?: string | number | null, split?: Split | null, oldest = false, size = PAGE) {
      if (at == null) sync.soon(account, path)
      if (split && !split.homes.length) return { messages: [], next: null }
      // The cache this cursor belonged to is gone (e.g. the folder was recreated and is syncing again): the list ends here.
      if (String(at ?? '').startsWith('cache:') && !cache.folder(account.id, path)?.complete)
        return { messages: [], next: null, left: 0 }
      if (cache.folder(account.id, path)?.complete && (at == null || String(at).startsWith('cache:')))
        return kept(account, path, at, await onServer(account, split), oldest, size)
      // Listed by the server (e.g. while the cache is first built): queued outbox actions run first, or the user's latest
      // change would appear undone. Offline, the server's list fails as it normally would.
      await outbox.ready(account.id).catch(() => {})
      if (split && !split.homes.includes(-1))
        return {
          messages:
            at == null
              ? await mail.search(account, path, `${split.queries[split.homes[0]]} in:inbox`, split.own, size)
              : [],
          next: null,
        }
      return mail.page(account, path, at, oldest, size)
    },
    search: (path: string, q: string, deep?: boolean, at?: string | null, most?: number) => find(account, path, q, deep, at, most),
    async message(path: string, uid: number | string, { peek, writtenTo = () => new Set<string>() }: MessageOptions = {}): Promise<Message> {
      let parsed: Parsed
      try {
        parsed = await readMessage(account, path, uid, { peek })
      } catch (error) {
        return fromCopy(account, path, uid, error, peek)
      }
      const found = await enrich(parsed, account, writtenTo())
      learnOrganizer(account, parsed)
      for (const [kind, bookings] of Object.entries(found.holds))
        checked('its links to its events', () => keepLinks(account.id, parsed.messageId, kind, bookings), null)
      if (found.gmailAdds) calendars.hurry(account.id, Date.parse(found.gmailAdds))
      return messageOf(parsed, found)
    },
    async conversation(path: string, { threadId, ids }: ConversationOf) {
      const folders = cache.isOpen() ? await mail.conversationFolders(account, path) : []
      if (folders.length && folders.every((p) => cache.folder(account.id, p)?.complete))
        return cache.conversation(account.id, folders, { threadId, ids })
      return mail.conversation(account, path, { threadId, ids })
    },
    // The conversation's messages that are in `path` itself, from the cache where it holds the whole folder.
    async inFolder(path: string, { threadId, ids }: ConversationOf) {
      if (cache.isOpen() && cache.folder(account.id, path)?.complete)
        return cache.conversation(account.id, [path], { threadId, ids })
      return mail.inConversation(account, path, { threadId, ids })
    },
    // Changes the server can't receive yet are queued in the outbox and shown as done in the cache.
    setFlag: (path: string, uids: (number | string)[], flag: keyof typeof FLAGS, value: boolean) => outbox.flag(account, path, uids, FLAGS[flag], value),
    restore: (move: Moved) => outbox.restore(account, move),
    unread: () => mail.unread(account),
  }
}

const feedSource = {
  id: FEEDS,
  email: 'Feeds',
  kind: 'feeds' as const,
  folders: async () => feeds.folders(),
  // Loading the first page of a feed folder fetches its feeds, like a mail folder syncing; see feeds.soon.
  page: async (path: string, at?: string | number | null, split?: Split | null, oldest?: boolean) => {
    if (at == null) feeds.soon(path).catch(() => {})
    return feeds.page(path, at, oldest)
  },
  search: async (path: string, q: string, deep?: boolean, at?: string | null, most?: number) => ({ messages: feeds.search(path, q, undefined, most), deeper: undefined }),
  message: async (path: string, uid: number | string, { peek, whole }: MessageOptions = {}): Promise<Message> => feeds.message(uid, { peek, whole }),
  // Each feed item is its own conversation.
  conversation: async () => [],
  inFolder: async () => [],
  setFlag: async (path: string, uids: (number | string)[], flag: string, value: boolean) => feeds.setFlag(uids, flag, value),
  restore: async (move: Moved) => feeds.restore(move),
  unread: async () => feeds.unread().INBOX,
}

/**
 * The inbox's splits (`split` as splits.ts defines it) with each query the cache can't answer (larger:, category:,
 * is:important…) replaced by the Message-IDs of the inbox mail the server finds for it, which the cache can match;
 * left as written those terms would match nothing. Only the newest of them (SPLIT_MOST).
 */
async function onServer(account: MailAccount, split?: Split | null) {
  const labels = account.kind === 'google'
  if (!split?.queries.some((q) => serversOnly(q, { labels }))) return split
  const queries = await Promise.all(
    split.queries.map(async (q) => {
      if (!serversOnly(q, { labels })) return q
      const found = await mail.search(account, 'INBOX', `${q} in:inbox`, split.own, SPLIT_MOST)
      return (
        found
          .flatMap((m) => (m.messageId ? [`rfc822msgid:${m.messageId.replace(/^<|>$/g, '')}`] : []))
          .join(' OR ') || 'rfc822msgid:none@dispatch.invalid'
      )
    }),
  )
  return { ...split, queries }
}
const SPLIT_MOST = 500

/** A page of a cached folder, newest first (or `oldest` first), starting after the cursor `at` ("cache:date uid"), with the cursor for the next page and how many messages follow. */
function kept(account: MailAccount, path: string, at: string | number | null | undefined, split: Split | null | undefined, oldest: boolean, size = PAGE) {
  const key = at ? String(at).slice('cache:'.length) : null
  const after = key
    ? { date: key.slice(0, key.lastIndexOf(' ')), uid: Number(key.slice(key.lastIndexOf(' ') + 1)) }
    : null
  const { messages, left } = cache.pageAfter(account.id, path, after, size, split, oldest)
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
  const own = tokens(q).some((t) => t.key && t.value.toLowerCase() === 'me')
    ? (await identities(account)).map((i) => i.email)
    : []
  // As for a folder's list: a cursor from a cache that is gone ends the search.
  if (String(at ?? '').startsWith('cache:') && !cache.folder(account.id, 'INBOX')?.complete)
    return { messages: [], next: null, left: 0 }
  const server = () => mail.searchPage(account, path, q, at, own, most)
  if (
    !cache.folder(account.id, 'INBOX')?.complete ||
    serversOnly(q, { labels: account.kind === 'google' }) ||
    (!deep && String(at ?? '').startsWith('imap:'))
  )
    return server()
  const places = await mail.searchFolders(account, path, q, { wide: true })
  const known = places.filter((p) => cache.folder(account.id, p.path))
  // A folder the cache doesn't hold (e.g. a Gmail label) is searched entirely on the server.
  const everywhere = known.length < places.length
  if (deep) return mail.searchPage(account, path, everywhere ? q : `${q} before:${sync.textSince()}`, at, own, most)
  const after = at ? JSON.parse(String(at).slice('cache:'.length)) : null
  const { messages, left } = cache.searchPage(account.id, known, q, { after, own, most })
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
 * Searches each of `accounts` in turn and returns the first of the newest few results for which `read` returns
 * something, as { account, m, found }; null if none does.
 */
export async function firstFound<T>(accounts: MailAccount[], query: string, read: (account: MailAccount, m: Awaited<ReturnType<typeof mail.search>>[number]) => Promise<T | null | undefined | false>) {
  for (const account of accounts) {
    for (const m of await mail.search(account, 'INBOX', query, addressesOf(account), 5).catch(() => [])) {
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
  const event = calendars.event(id)
  const organizer = event?.cancelled && event.organizer?.address
  const account = organizer && listAccounts().find((a: MailAccount) => a.id === calendars.accountIdOf(event.calendar))
  if (!account) return null
  const found = await firstFound([account], `in:inbox from:${organizer} "${event.summary.replace(/"/g, '')}"`, async (account, m) => {
    const parsed = await mail.message(account, m.folder, m.uid, { peek: true }).catch(() => null)
    return parsed && (await meetingOfMail(account, parsed))?.event === id
  })
  return found && { accountId: found.account.id, folder: found.m.folder, uid: found.m.uid, messageId: found.m.messageId ?? null }
}

